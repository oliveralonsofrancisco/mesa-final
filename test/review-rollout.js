// node test/review-rollout.js [torneos=100] [semilla=1] [dificultad=normal] [volcado.json]
// Validación contrafactual del coach contra los bots reales (sin teoría de por medio):
//  En cada turno del héroe se calcula PK.AI.analyze y, para CADA opción que ofrece el coach, se clona el torneo, se juega esa
//  opción y se termina la mano con los bots de verdad (el héroe sigue después con una política fija). La ganancia real de esa
//  mano (en fichas, relativa a retirarse) se compara con el EV que prometía el coach y la probabilidad de que todos se retiren
//  con la que supuso (fe). Las cartas por venir son las mismas en todas las ramas, así que la comparación es pareada.
// Sale con código 1 si el coach promete mucho más de lo que se cobra o si la fold equity supuesta se aleja demasiado de la real.
const { E, collectRollouts } = require('./review-helpers.js');

const N = Number(process.argv[2]) || 100;
const SEED = Number(process.argv[3]) || 1;
const DIFF = process.argv[4] || 'normal';
const DUMP = process.argv[5] || null;

const mean = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0);
const se = (a) => { if (a.length < 2) return 0; const m = mean(a); return Math.sqrt(mean(a.map((x) => (x - m) ** 2)) / a.length); };
const f2 = (x) => (x >= 0 ? '+' : '') + x.toFixed(2);
const pct = (x) => (x * 100).toFixed(0) + ' %';
const failures = [];
const finding = (msg) => { failures.push(msg); console.log('   >> HALLAZGO: ' + msg); };

const t0 = Date.now();
const rows = collectRollouts({ n: N, seed: SEED, diff: DIFF });
console.log('Rollouts contra bots ' + DIFF + ': ' + N + ' torneos, ' + rows.length + ' decisiones, ' + ((Date.now() - t0) / 1000).toFixed(0) + ' s');
if (DUMP) require('fs').writeFileSync(DUMP, JSON.stringify(rows));

const opt = (r, key) => r.options.find((o) => o.key === key);
const best = (r) => opt(r, r.bestKey);
const passive = (r) => r.options.find((o) => o.type === 'call' || o.type === 'check');
const fold = (r) => r.options.find((o) => o.type === 'fold');
const isAgg = (o) => o.type === 'bet' || o.type === 'raise' || o.type === 'allin';

// ---------- 1) Fold equity ----------
console.log('\n1) Fold equity: probabilidad de que todos se retiren ante la acción, supuesta por el coach (fe) vs real');
const agg = rows.flatMap((r) => r.options.filter((o) => isAgg(o) && o.fe !== undefined).map((o) => Object.assign({ street: r.street, fac: r.toCall > 0, bb: r.bb, toCallR: r.toCall, opp: r.opp }, o)));
const feLine = (label, fn) => {
  const a = agg.filter(fn);
  if (a.length < 40) return null;
  const c = mean(a.map((x) => x.fe)), r = mean(a.map((x) => (x.foldAll ? 1 : 0)));
  console.log('   ' + label.padEnd(50) + String(a.length).padStart(6) + ' · coach ' + pct(c).padStart(5) + ' · real ' + pct(r).padStart(5));
  return { n: a.length, coach: c, real: r };
};
const fe = {};
fe.threeBet = feLine('preflop: subir 2,5x ante UNA apertura (3-bet)', (x) => x.street === 'preflop' && x.fac && x.toCallR > x.bb && x.key === 'raise25');
fe.threeBet3 = feLine('preflop: subir 3x ante UNA apertura (3-bet)', (x) => x.street === 'preflop' && x.fac && x.toCallR > x.bb && x.key === 'raise30');
fe.shoveVsOpen = feLine('preflop: all-in ante una apertura', (x) => x.street === 'preflop' && x.fac && x.toCallR > x.bb && x.type === 'allin');
for (const st of ['flop', 'turn', 'river']) for (const k of ['bet33', 'bet66', 'bet100']) fe[st + k] = feLine(st + ': apostar ' + k.slice(3) + ' % del bote a 1 rival', (x) => x.street === st && !x.fac && x.opp === 1 && x.key === k);

// ---------- 2) EV prometido vs cobrado ----------
console.log('\n2) EV prometido vs ganancia real (BB, relativa a retirarse)');
const all = rows.flatMap((r) => r.options.map((o) => Object.assign({ street: r.street, toCall: r.toCall, isBest: o.key === r.bestKey }, o)));
const line = (label, a) => a.length && console.log('   ' + label.padEnd(54) + String(a.length).padStart(6) + ' · coach ' + f2(mean(a.map((x) => x.evBB))).padStart(7) + ' · real ' + f2(mean(a.map((x) => x.realBB))).padStart(7) + ' (±' + se(a.map((x) => x.realBB)).toFixed(2) + ')');
for (const ty of ['check', 'call', 'bet', 'raise', 'allin']) line('opciones de tipo ' + ty, all.filter((x) => x.type === ty));
for (const [lo, hi] of [[-99, -5], [-5, -1], [-1, 0], [0, 1], [1, 999]]) line('agresivas con EV coach en [' + lo + ',' + hi + ')', all.filter((x) => isAgg(x) && x.evBB >= lo && x.evBB < hi));

console.log('\n3) ¿La mejor opción gana más que la alternativa? (diferencia real en BB por decisión)');
const cmp = (label, set, a, b) => {
  const d = set.filter((r) => a(r) && b(r)).map((r) => ({ coach: a(r).evBB - b(r).evBB, real: a(r).realBB - b(r).realBB }));
  if (d.length < 30) return null;
  const out = { n: d.length, coach: mean(d.map((x) => x.coach)), real: mean(d.map((x) => x.real)), se: se(d.map((x) => x.real)) };
  console.log('   ' + label.padEnd(64) + String(out.n).padStart(6) + ' · promete ' + f2(out.coach).padStart(7) + ' · real ' + f2(out.real).padStart(7) + ' (±' + out.se.toFixed(2) + ')');
  return out;
};
const res = {};
res.foldVsRaisePre = cmp('preflop ante apuesta: mejor retirarse vs subir 2,5x (3-bet)', rows.filter((r) => r.street === 'preflop' && r.toCall > r.bb && best(r).type === 'fold'), best, (r) => opt(r, 'raise25'));
res.foldVsCallPre = cmp('preflop ante apuesta: mejor retirarse vs pagar', rows.filter((r) => r.street === 'preflop' && r.toCall > 0 && best(r).type === 'fold'), best, passive);
res.checkVsBet = cmp('postflop sin apuesta: mejor pasar vs apostar 66 %', rows.filter((r) => r.street !== 'preflop' && r.toCall === 0 && best(r).type === 'check'), best, (r) => opt(r, 'bet66'));
res.checkVsBetRiver = cmp('river sin apuesta: mejor pasar vs apostar 66 %', rows.filter((r) => r.street === 'river' && r.toCall === 0 && best(r).type === 'check'), best, (r) => opt(r, 'bet66'));
res.betVsCheck = cmp('postflop sin apuesta: mejor apostar/all-in vs pasar', rows.filter((r) => r.street !== 'preflop' && r.toCall === 0 && isAgg(best(r))), best, passive);
res.raiseVsCall = cmp('postflop ante apuesta: mejor subir/all-in vs pagar', rows.filter((r) => r.street !== 'preflop' && r.toCall > 0 && isAgg(best(r))), best, passive);
res.foldVsCallPost = cmp('postflop ante apuesta: mejor retirarse vs pagar', rows.filter((r) => r.street !== 'preflop' && r.toCall > 0 && best(r).type === 'fold'), best, passive);

console.log('\n4) Política fija para todas las decisiones (BB por decisión; el coach frente a atajos triviales)');
const policies = {
  'sigue al coach': (r) => best(r).realBB,
  'pagar/pasar siempre': (r) => (passive(r) || fold(r)).realBB,
  'all-in siempre que se pueda': (r) => (r.options.find((o) => o.type === 'allin') || passive(r) || fold(r)).realBB,
  'oráculo (mejor rama real)': (r) => Math.max(...r.options.map((o) => o.realBB)),
};
for (const [name, fn] of Object.entries(policies)) {
  const v = rows.map(fn);
  console.log('   ' + name.padEnd(34) + f2(mean(v)).padStart(7) + ' BB/decisión (±' + se(v).toFixed(2) + ')');
}

// ---------- Criterios de fallo ----------
const feBad = (o, msg) => { if (o && o.real > 2 * o.coach + 0.15) finding(msg + ': el coach supone que se retiran ' + pct(o.coach) + ' y se retiran ' + pct(o.real) + ' (n = ' + o.n + ')'); };
feBad(fe.threeBet, 'fold equity de la 3-bet 2,5x'); feBad(fe.threeBet3, 'fold equity de la 3-bet 3x'); feBad(fe.shoveVsOpen, 'fold equity del all-in ante apertura');
feBad(fe.riverbet33, 'fold equity de apostar 33 % en el river'); feBad(fe.riverbet66, 'fold equity de apostar 66 % en el river');
const over = (o, msg) => { if (o && o.coach > 1 && o.real < 0.4 * o.coach) finding(msg + ': el coach promete ' + f2(o.coach) + ' BB de ventaja y se cobran ' + f2(o.real) + ' (±' + o.se.toFixed(2) + ', n = ' + o.n + ')'); };
over(res.checkVsBet, 'pasar en vez de apostar 66 %'); over(res.foldVsRaisePre, 'retirarse en vez de resubir (preflop)');
if (res.foldVsRaisePre && res.foldVsRaisePre.real < -3 * Math.max(res.foldVsRaisePre.se, 0.1)) finding('retirarse preflop ante una apertura rinde menos que resubir: ' + f2(res.foldVsRaisePre.real) + ' BB de media (±' + res.foldVsRaisePre.se.toFixed(2) + ', n = ' + res.foldVsRaisePre.n + ')');
console.log('\n' + (failures.length ? failures.length + ' hallazgo(s):\n - ' + failures.join('\n - ') : 'review-rollout OK'));
process.exit(failures.length ? 1 : 0);
