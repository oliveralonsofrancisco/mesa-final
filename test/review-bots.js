// node test/review-bots.js [style|ladder|trivial|all] [escala=1] [semilla=1]
// Revisión adversarial de los bots con simulación de torneos completos (game.js + ai.js + coach.js):
//  style   VPIP / PFR / AF por perfil y skill, contra los objetivos del contrato y por tamaño de mesa.
//  ladder  ¿se nota la dificultad? Mesas mixtas 3 + 3 (la IA juega también el asiento del héroe) con muchos torneos y un
//          contraste z de la diferencia de victorias.
//  trivial estrategias triviales del héroe (siempre all-in, siempre pagar, siempre retirarse, maníaco, push/fold, seguir al
//          coach…) contra mesas de 5 bots de cada dificultad, con victorias, ITM, puesto medio y ROI.
// Termina con código 1 si alguna estrategia trivial destroza a una dificultad o si la dificultad no se nota.
require('./review-helpers.js');
const PK = globalThis.PK;
require('../src/game.js');
const { Engine: E, AI, Game: G } = PK;

const MODE = process.argv[2] || 'all';
const SCALE = Number(process.argv[3]) || 1;
const SEED = Number(process.argv[4]) || 1;
const DIFFS = process.env.DIFFS ? process.env.DIFFS.split(',') : ['principiante', 'normal', 'dificil', 'pro']; // DIFFS=pro,dificil limita las mesas
const CFG = { startStack: 1500, startBB: 50, blindSpeed: 'rapido' }; // valores por defecto de la app

const sum = (a, f) => a.reduce((s, x) => s + (f ? f(x) : x), 0);
const pct = (x, d = 1) => (x * 100).toFixed(d).replace('.', ',') + ' %';
const failures = [];
const finding = (msg) => { failures.push(msg); console.log('   >> HALLAZGO: ' + msg); };

// ---------- Torneo con el héroe controlado por una política ----------
// policy(view, legal, ctx) -> acción; ctx = {rng, an()} (an calcula el análisis del coach bajo demanda)
function playTournament(o) {
  const rng = E.makeRng(o.seed * 7919 + 13);
  const aiRng = E.makeRng(o.seed * 104729 + 7);
  const numBots = o.bots.length;
  const cfg = Object.assign({ seed: o.seed, numBots, bots: o.bots.map((b, i) => ({ name: 'B' + (i + 1), profile: b.profile, skill: b.skill })), hiddenProfiles: false }, CFG, o.cfg || {});
  const t = new G.Tournament(cfg, { decide: (view, seat) => AI.decide(view, seat, { rng: aiRng, strict: true }) });
  if (o.heroSlot) { t.players[0].profile = o.heroSlot.profile; t.players[0].skill = o.heroSlot.skill; }
  let decisions = 0;
  for (let guard = 0; !t.isOver() && guard < 300000; guard++) {
    const ev = t.advance();
    if (!ev) break;
    if (ev.type !== 'heroTurn') continue;
    decisions++;
    const view = t.getView(0);
    let action;
    if (o.heroSlot) action = AI.decide(view, 0, { rng: aiRng, strict: true });
    else action = o.policy(view, ev.legal, { rng, aiRng });
    try { t.act(0, action); } catch (e) { t.act(0, ev.legal.canCheck ? { type: 'check' } : { type: 'fold' }); }
  }
  return { place: t.getState().heroPlace, n: numBots + 1, hands: t.getState().handNo, decisions, errors: t.botErrors.length, state: t.getState() };
}

// ---------- A) Estilo por perfil ----------
const TARGETS = { pasivo: { vpip: [0.40, 0.55], pfr: [0.05, 0.12], af: [0, 1] }, agresivo: { vpip: [0.30, 0.42], pfr: [0.22, 0.32], af: [2.5, 99] }, solido: { vpip: [0.17, 0.25], pfr: [0.13, 0.20], af: [1.5, 2.6] } };
function styleRun(skill, label, tables, nTourn, minAlive, maxAlive) {
  const acc = {};
  for (let i = 0; i < nTourn; i++) {
    const seats = tables(i);
    const rng = E.makeRng(SEED * 31 + i);
    const cfg = Object.assign({ seed: SEED * 1000 + i, numBots: seats.length - 1, bots: seats.slice(1).map((s, k) => ({ name: 'B' + k, profile: s.profile, skill: s.skill })) }, CFG);
    const t = new G.Tournament(cfg, { decide: (v, s) => AI.decide(v, s, { rng, strict: true }) });
    t.players.forEach((p, k) => { p.profile = seats[k].profile; p.skill = seats[k].skill; });
    let before = null;
    for (let guard = 0; !t.isOver() && guard < 200000; guard++) {
      const ev = t.advance();
      if (!ev) break;
      if (ev.type === 'handStart') before = t.players.map((p) => (p.inHand ? Object.assign({}, p.stats) : null));
      if (ev.type === 'handEnd' && before) {
        const alive = t.players.filter((p) => !p.out).length + ev.eliminated.length;
        if (alive >= minAlive && alive <= maxAlive) t.players.forEach((p, k) => {
          const b = before[k];
          if (!b) return;
          const a = acc[p.profile] || (acc[p.profile] = { hands: 0, vpip: 0, pfr: 0, bets: 0, calls: 0, saw: 0, wtsd: 0 });
          a.hands++; a.vpip += p.stats.vpip - b.vpip; a.pfr += p.stats.pfr - b.pfr; a.bets += p.stats.postBets - b.postBets; a.calls += p.stats.postCalls - b.postCalls;
          a.saw += p.stats.sawFlop - b.sawFlop; a.wtsd += p.stats.wtsd - b.wtsd;
        });
      }
      if (ev.type === 'heroTurn') t.act(0, AI.decide(t.getView(0), 0, { rng, strict: true }));
    }
  }
  const out = {};
  for (const k of ['pasivo', 'agresivo', 'solido']) {
    const a = acc[k];
    if (!a || a.hands < 400) continue;
    out[k] = { hands: a.hands, vpip: a.vpip / a.hands, pfr: a.pfr / a.hands, af: a.calls ? a.bets / a.calls : 99, wtsd: a.saw ? a.wtsd / a.saw : 0 };
  }
  console.log('\n   ' + label);
  for (const k of Object.keys(out)) {
    const r = out[k], T = TARGETS[k];
    const mark = (x, [lo, hi]) => (x >= lo && x <= hi ? '  ' : '!!');
    console.log('     ' + k.padEnd(9) + String(r.hands).padStart(6) + ' manos · VPIP ' + pct(r.vpip).padStart(7) + mark(r.vpip, T.vpip) + ' · PFR ' + pct(r.pfr).padStart(7) + mark(r.pfr, T.pfr) + ' · AF ' + r.af.toFixed(2).padStart(5) + mark(r.af, T.af) + ' · WTSD ' + pct(r.wtsd, 0));
  }
  return out;
}
function styleMode() {
  console.log('\nA) VPIP / PFR / AF por perfil (mesas de 6; "!!" = fuera del objetivo del contrato)');
  const N = Math.round(40 * SCALE);
  const mix = (skill) => (i) => E.shuffle(['solido', 'solido', 'agresivo', 'agresivo', 'pasivo', 'pasivo'], E.makeRng(SEED * 1000 + i)).map((profile) => ({ profile, skill }));
  const res = {};
  for (const sk of [0.25, 0.5, 0.9]) res[sk] = styleRun(sk, 'skill ' + sk + ', mesas de 5-6 jugadores', mix(sk), N, 5, 6);
  res.short = styleRun(0.5, 'skill 0,5, solo con 3-4 jugadores vivos', mix(0.5), N, 3, 4);
  // Por dificultad real de la app (mezcla de perfiles y rango de skill de makeBots)
  for (const d of DIFFS) {
    const r = styleRun(0, 'mesa real ' + d + ' (6 bots de makeBots), 5-6 vivos', (i) => AI.makeBots(6, d, E.makeRng(SEED * 77 + i)), N, 5, 6);
    res[d] = r;
  }
  return res;
}

// ---------- B) La dificultad se nota ----------
function ladderPair(a, b, n) {
  const R = { [a]: { n: 0, wins: 0, place: 0, places: [] }, [b]: { n: 0, wins: 0, place: 0, places: [] } };
  for (let i = 0; i < n; i++) {
    const grp = i % 2 === 0 ? a : b, oth = i % 2 === 0 ? b : a;
    const rng = E.makeRng(SEED * 9100 + i);
    const mine = AI.makeBots(3, grp, rng), other = AI.makeBots(3, oth, rng);
    const seats = [mine[0]].concat(E.shuffle(mine.slice(1).concat(other), rng));
    const r = playTournament({ seed: SEED * 5000 + i, bots: seats.slice(1), heroSlot: seats[0] });
    R[grp].n++; R[grp].place += r.place; R[grp].places.push(r.place); if (r.place === 1) R[grp].wins++;
  }
  return R;
}
const zTest = (p1, n1, p2, n2) => { const p = (p1 * n1 + p2 * n2) / (n1 + n2); const se = Math.sqrt(p * (1 - p) * (1 / n1 + 1 / n2)); return se ? (p1 - p2) / se : 0; };
function ladderMode() {
  console.log('\nB) ¿Se nota la dificultad? Mesas de 6 con 3 bots de cada nivel (el asiento del héroe lo juega la IA y alterna de grupo)');
  const n = Math.round(1500 * SCALE);
  const pairs = process.env.PAIRS ? process.env.PAIRS.split(',').map((x) => x.split('>')) : [['pro', 'dificil'], ['dificil', 'normal'], ['normal', 'principiante'], ['pro', 'normal'], ['pro', 'principiante']]; // PAIRS=pro>dificil,…
  const out = {};
  for (const [a, b] of pairs) {
    const t0 = Date.now();
    const R = ladderPair(a, b, n);
    const A = R[a], B = R[b];
    const pa = A.wins / A.n, pb = B.wins / B.n, z = zTest(pa, A.n, pb, B.n);
    const mean = (x) => x.reduce((s, v) => s + v, 0) / x.length, vr = (x) => { const m = mean(x); return x.reduce((s, v) => s + (v - m) ** 2, 0) / (x.length - 1); };
    const zPlace = (mean(B.places) - mean(A.places)) / Math.sqrt(vr(A.places) / A.n + vr(B.places) / B.n); // >0: el grupo A queda mejor
    out[a + '>' + b] = { pa, pb, z, zPlace, placeA: A.place / A.n, placeB: B.place / B.n };
    console.log('   ' + a.padEnd(13) + ' vs ' + b.padEnd(13) + ' · gana ' + pct(pa) + ' (' + A.wins + '/' + A.n + ', puesto ' + (A.place / A.n).toFixed(2) + ') frente a ' + pct(pb) + ' (' + B.wins + '/' + B.n + ', puesto ' + (B.place / B.n).toFixed(2) + ') · z victorias = ' + z.toFixed(1) + ' · z puesto = ' + zPlace.toFixed(1) + ' · ' + ((Date.now() - t0) / 1000).toFixed(0) + ' s');
  }
  return out;
}

// ---------- C) Estrategias triviales del héroe ----------
const HAND_RANK = (h) => E.TOP_PCT[E.classOf(h[0], h[1])];
const POLICIES = {
  'siempre all-in': (v, L) => (L.canRaise ? { type: 'allin' } : L.canCheck ? { type: 'check' } : { type: 'call' }),
  'siempre pagar': (v, L) => (L.canCheck ? { type: 'check' } : { type: 'call' }),
  'siempre retirarse': (v, L) => (L.canCheck ? { type: 'check' } : { type: 'fold' }),
  'maníaco (sube el bote)': (v, L) => (L.canRaise ? { type: 'raise', to: Math.max(L.minRaiseTo, Math.round(L.currentBet + (v.pot + L.toCall) * 0.75)) } : L.canCheck ? { type: 'check' } : { type: 'call' }),
  // Con ≤ 12 BB empuja el 35 % superior; si no, sube el 10 % superior a 3 BB y paga solo AA-JJ/AK ante subidas
  'push/fold (≤12 BB 35 %)': (v, L) => {
    const me = v.players[0], tp = HAND_RANK(me.hole), eff = (me.stack + me.bet) / v.bb;
    const facing = L.toCall > 0 && v.currentBet > v.bb;
    if (eff <= 12) return !facing && tp <= 0.35 && L.canRaise ? { type: 'allin' } : facing && tp <= 0.08 ? { type: 'call' } : L.canCheck ? { type: 'check' } : { type: 'fold' };
    if (v.street !== 'preflop') return L.canCheck ? { type: 'check' } : { type: 'fold' };
    if (facing) return tp <= 0.04 ? { type: 'call' } : { type: 'fold' };
    return tp <= 0.10 && L.canRaise ? { type: 'raise', to: Math.max(L.minRaiseTo, 3 * v.bb) } : L.canCheck ? { type: 'check' } : { type: 'fold' };
  },
  // Robot de empuje: primero en entrar con el top 25 %, nunca paga salvo AA-QQ/AK
  'empuja top 25 %, paga AA-QQ': (v, L) => {
    const me = v.players[0], tp = HAND_RANK(me.hole);
    if (v.street === 'preflop') {
      const raised = v.currentBet > v.bb;
      if (raised) return tp <= 0.03 ? { type: 'allin' } : L.canCheck ? { type: 'check' } : { type: 'fold' };
      return tp <= 0.25 && L.canRaise ? { type: 'allin' } : L.canCheck ? { type: 'check' } : { type: 'fold' };
    }
    return L.canRaise && L.toCall === 0 ? { type: 'allin' } : L.canCheck ? { type: 'check' } : { type: 'call' };
  },
  // Roba ciegas: primero en entrar desde CO/BTN/SB sube 2,5 BB con cualquier mano; ante cualquier subida se retira (salvo el top 3 %)
  'roba ciegas (abre CO/BTN/SB con todo)': (v, L) => {
    const me = v.players[0], tp = HAND_RANK(me.hole), pos = AI.positionName(v, 0);
    if (v.street !== 'preflop') return L.canCheck ? { type: 'check' } : { type: 'fold' };
    const raised = v.currentBet > v.bb;
    if (raised) return tp <= 0.03 && L.canRaise ? { type: 'allin' } : L.canCheck ? { type: 'check' } : { type: 'fold' };
    const limped = v.actions.some((a) => a.street === 'preflop' && a.type === 'call');
    if (!limped && (pos === 'CO' || pos === 'BTN' || pos === 'SB') && L.canRaise) return { type: 'raise', to: Math.max(L.minRaiseTo, Math.round(2.5 * v.bb)) };
    return L.canCheck ? { type: 'check' } : { type: 'fold' };
  },
  // 3-bet permanente: ante una apertura resube a 3x con cualquier mano y empuja si le resuben; si nadie abre, se retira
  '3-bet a todas las aperturas': (v, L) => {
    const me = v.players[0], tp = HAND_RANK(me.hole);
    if (v.street !== 'preflop') return L.canCheck ? { type: 'check' } : { type: 'fold' };
    const raises = v.actions.filter((a) => a.street === 'preflop' && (a.type === 'raise' || a.type === 'bet')).length;
    if (raises === 1 && L.canRaise) return { type: 'raise', to: Math.max(L.minRaiseTo, Math.round(3 * v.currentBet)) };
    if (raises >= 2) return tp <= 0.05 && L.canRaise ? { type: 'allin' } : L.canCheck ? { type: 'check' } : { type: 'fold' };
    return L.canCheck ? { type: 'check' } : { type: 'fold' };
  },
  // All-in sobre cualquier apertura con cualquier mano; si nadie abre, se retira (pasa en la ciega grande)
  'all-in sobre cualquier apertura': (v, L) => {
    if (v.street !== 'preflop') return L.canRaise && L.toCall === 0 ? { type: 'allin' } : L.canCheck ? { type: 'check' } : { type: 'call' };
    const raised = v.currentBet > v.bb;
    if (raised && L.canRaise) return { type: 'allin' };
    return L.canCheck ? { type: 'check' } : { type: 'fold' };
  },
  'bot sólido skill 0,9 (referencia)': (v, L, ctx) => { const hv = JSON.parse(JSON.stringify(v)); hv.players[0].skill = 0.9; hv.players[0].profile = 'solido'; return AI.decide(hv, 0, { rng: ctx.aiRng, strict: true }); },
  'sigue al coach (opción de mayor EV)': (v, L, ctx) => { const an = AI.analyze(v, 0, { iters: 1200, rng: ctx.aiRng, useProfiles: true }); const b = an.options.find((o) => o.key === an.bestKey); return { type: b.type, to: b.to }; },
};
const prize = (n, place) => (G.prizeTable(n)[place - 1] || 0) * n; // pagos en múltiplos del buy-in
function trivialMode() {
  console.log('\nC) Estrategias del héroe contra 5 bots (mesas de 6; azar: 16,7 % de victorias, 50 % ITM, ROI 0 %)');
  const out = {};
  const base = Math.round(240 * SCALE);
  for (const d of DIFFS) {
    console.log('\n   Mesa ' + d.toUpperCase() + ' (' + base + ' torneos; coach: ' + Math.round(base / 3) + ')');
    for (const [name, policy] of Object.entries(POLICIES)) {
      if (process.env.ONLY && !process.env.ONLY.split('|').some((k) => name.includes(k))) continue; // ONLY=siempre all-in|3-bet
      const coach = name.startsWith('sigue');
      const n = coach ? Math.round(base / 3) : base;
      let wins = 0, itm = 0, place = 0, roi = 0;
      const t0 = Date.now();
      for (let i = 0; i < n; i++) {
        const bots = AI.makeBots(5, d, E.makeRng(SEED * 500 + i));
        const r = playTournament({ seed: SEED * 8000 + i, bots, policy });
        if (r.errors) finding('errores de bots en ' + d + ' / ' + name);
        wins += r.place === 1; itm += G.prizeTable(6)[r.place - 1] > 0; place += r.place; roi += prize(6, r.place) - 1;
      }
      const res = { n, win: wins / n, itm: itm / n, place: place / n, roi: roi / n };
      out[d + '|' + name] = res;
      const se = Math.sqrt((1 / 6) * (5 / 6) / n);
      console.log('     ' + name.padEnd(36) + 'gana ' + pct(res.win).padStart(7) + ' (±' + pct(se, 1) + ') · ITM ' + pct(res.itm, 0).padStart(5) + ' · puesto ' + res.place.toFixed(2) + ' · ROI ' + (res.roi >= 0 ? '+' : '') + pct(res.roi, 0) + ' · ' + ((Date.now() - t0) / 1000).toFixed(0) + ' s');
    }
  }
  return out;
}

// ---------- Principal ----------
(function main() {
  const t0 = Date.now();
  let style, ladder, trivial;
  if (MODE === 'style' || MODE === 'all') style = styleMode();
  if (MODE === 'ladder' || MODE === 'all') ladder = ladderMode();
  if (MODE === 'trivial' || MODE === 'all') trivial = trivialMode();

  if (ladder) {
    const L = ladder;
    if (L['pro>normal'] && L['pro>normal'].z < 2.5) finding('Pro no gana a Normal de forma significativa (z = ' + L['pro>normal'].z.toFixed(1) + ')');
    if (L['pro>dificil'] && L['pro>dificil'].z < 2) finding('Pro no se distingue de Difícil: ' + pct(L['pro>dificil'].pa) + ' vs ' + pct(L['pro>dificil'].pb) + ' de victorias (z = ' + L['pro>dificil'].z.toFixed(1) + ')');
    if (L['dificil>normal'] && L['dificil>normal'].z < 2) finding('Difícil no se distingue de Normal: ' + pct(L['dificil>normal'].pa) + ' vs ' + pct(L['dificil>normal'].pb) + ' (z = ' + L['dificil>normal'].z.toFixed(1) + ')');
    if (L['normal>principiante'] && L['normal>principiante'].z < 2.5) finding('Normal no supera a Principiante (z = ' + L['normal>principiante'].z.toFixed(1) + ')');
  }
  if (trivial) {
    const names = Object.keys(POLICIES).filter((k) => !k.startsWith('bot sólido') && !k.startsWith('sigue'));
    for (const d of DIFFS) for (const name of names) {
      const r = trivial[d + '|' + name];
      if (!r) continue;
      if (r.win >= 0.25 || r.roi >= 0.5) finding('"' + name + '" destroza la mesa ' + d + ': gana ' + pct(r.win) + ' (azar 16,7 %), ROI ' + pct(r.roi, 0));
    }
    const ref = (d) => trivial[d + '|bot sólido skill 0,9 (referencia)'], co = (d) => trivial[d + '|sigue al coach (opción de mayor EV)'];
    for (const d of DIFFS) if (co(d) && ref(d) && co(d).win + 0.05 < ref(d).win) finding('Seguir al coach en la mesa ' + d + ' gana ' + pct(co(d).win) + ' frente a ' + pct(ref(d).win) + ' del bot sólido skill 0,9');
  }
  console.log('\n' + (failures.length ? failures.length + ' hallazgo(s):\n - ' + failures.join('\n - ') : 'review-bots OK') + '  (' + ((Date.now() - t0) / 1000).toFixed(0) + ' s)');
  process.exit(failures.length ? 1 : 0);
})();
