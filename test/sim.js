// node test/sim.js [torneos=150] [semilla=1]
// Prueba de integración sin DOM: engine + ai + game + coach + store trabajando juntos.
//  A) N torneos completos con el héroe jugado por la IA (o siguiendo al coach, con jugadas al azar de vez en cuando).
//     En cada heroTurn se llama a PK.AI.analyze + Session.recordDecision. Se comprueba: sin excepciones, conservación de
//     fichas tras cada evento, gramática de eventos, vista del héroe sin cartas ajenas, opciones del coach legales, tiempos
//     de análisis, informes válidos (score, accuracy, sin NaN), reanudación a mitad de torneo y abandono.
//  B) Habilidad: (1) mesas mixtas de 6 (3 bots pro + 3 principiantes, el héroe alterna de grupo): el nivel alto debe ganar
//     claramente; (2) un mismo jugador fuerte contra mesas de cada dificultad: gana menos cuanto más difícil es la mesa.
//  C) VPIP / PFR / AF por perfil frente a los objetivos del contrato (mesas de 5 o más con skill medio).
// Termina con código 1 si falla alguna comprobación.
require('../src/engine.js');
require('../src/ai.js');
require('../src/game.js');
require('../src/coach.js');
require('../src/store.js');
const { Engine: E, AI, Game: G, Coach: C, Store } = globalThis.PK;

const N = Number(process.argv[2]) || 150;
const SEED = Number(process.argv[3]) || 1;
const N_SKILL = Math.max(600, N * 4);
const N_STYLE = 60;
const N_DIFF = 500;
const DIFFS = ['principiante', 'normal', 'dificil', 'pro'];
const PROFILES = ['solido', 'agresivo', 'pasivo'];
const HERO_SKILL = 0.75;

// ---------- Utilidades de comprobación ----------
let failures = 0;
const notes = [];
const fail = (msg) => { failures++; if (notes.length < 40) notes.push(msg); };
const ok = (cond, msg) => { if (!cond) fail(msg); return cond; };
const sum = (a, f) => a.reduce((s, x) => s + (f ? f(x) : x), 0);
const mean = (a) => (a.length ? sum(a) / a.length : 0);
const pct = (x, d = 1) => (x * 100).toFixed(d).replace('.', ',') + ' %';
const pick = (arr, rng) => arr[Math.floor(rng() * arr.length)];
// Primer número no finito (NaN / Infinity) de un objeto, o null
function badNumber(o, path) {
  path = path || '';
  if (typeof o === 'number') return Number.isFinite(o) ? null : path;
  if (o && typeof o === 'object') for (const k of Object.keys(o)) { const r = badNumber(o[k], path + '.' + k); if (r) return r; }
  return null;
}
const jsonClone = (o) => JSON.parse(JSON.stringify(o));

// ---------- Validaciones ----------
const CODE = { handStart: 'H', antes: 'A', post: 'P', deal: 'D', heroTurn: 'T', action: 'a', return: 'r', street: 'S', reveal: 'V', showdown: 'W', pot: '$', handEnd: 'E', tournamentEnd: 'X' };
// Un jugador que se queda all-in con el ante no pone ciega, de ahí P{0,2}. La acción del héroe la devuelve act(), no advance()
const HAND_GRAMMAR = /^HA?P{0,2}D[TarSV]*W?\$+EX?$/;

function checkState(tag, tour, total) {
  const st = tour.getState();
  const stacks = sum(st.players, (p) => p.stack);
  ok(stacks + st.pot === total, tag + ': fichas no se conservan (' + stacks + ' + bote ' + st.pot + ' != ' + total + ')');
  ok(st.players.every((p) => p.stack >= 0 && p.bet >= 0), tag + ': stack o apuesta negativos');
  ok(st.remaining === st.players.filter((p) => !p.out).length, tag + ': remaining incoherente');
  return st;
}

// El análisis cumple la forma del contrato y todas sus opciones son jugables con la Legal del héroe
function checkAnalysis(tag, an, legal) {
  const need = ['seat', 'street', 'hole', 'board', 'pot', 'toCall', 'stack', 'bb', 'position', 'oppCount', 'equity', 'win', 'tie', 'potOdds', 'requiredEquity', 'handName', 'strength', 'outs', 'draws', 'options', 'bestKey', 'bestEV', 'ranges', 'notes', 'model'];
  for (const k of need) if (!(k in an)) { fail(tag + ': Analysis sin ' + k); return; }
  ok(!badNumber(an.options) && !badNumber({ e: an.equity, w: an.win, t: an.tie, p: an.potOdds, r: an.requiredEquity, b: an.bestEV }), tag + ': Analysis con NaN');
  ok(an.equity >= 0 && an.equity <= 1 && an.win >= 0 && an.win + an.tie <= 1.0001, tag + ': equity fuera de 0..1');
  ok(an.options.length >= 1 && an.options.length <= 6, tag + ': ' + an.options.length + ' opciones');
  ok(new Set(an.options.map((o) => o.key)).size === an.options.length, tag + ': claves de opción repetidas');
  ok(new Set(an.options.map((o) => o.type + ':' + (o.to === undefined ? '' : o.to))).size === an.options.length, tag + ': opciones duplicadas');
  ok(an.options.some((o) => o.key === an.bestKey), tag + ': bestKey no está entre las opciones');
  ok(Math.abs(an.bestEV - Math.max(...an.options.map((o) => o.ev))) < 1e-6, tag + ': bestEV no es el máximo');
  ok(an.notes.length >= 1 && an.notes.length <= 5 && an.notes.every((x) => typeof x === 'string' && x.length > 3), tag + ': notas (' + an.notes.length + ')');
  for (const o of an.options) {
    ok(typeof o.label === 'string' && o.label.length > 0 && Number.isFinite(o.ev) && Number.isFinite(o.evBB), tag + ': opción mal formada ' + JSON.stringify(o));
    if (o.type === 'fold') ok(legal.canFold, tag + ': Retirarse no es legal');
    else if (o.type === 'check') ok(legal.canCheck, tag + ': Pasar no es legal');
    else if (o.type === 'call') ok(legal.canCall, tag + ': Pagar no es legal');
    else if (o.type === 'bet' || o.type === 'raise') ok(legal.canRaise && o.to >= legal.minRaiseTo && o.to <= legal.maxRaiseTo, tag + ': subida ilegal ' + o.type + ' ' + o.to + ' (min ' + legal.minRaiseTo + ', max ' + legal.maxRaiseTo + ')');
    else if (o.type === 'allin') ok(legal.stack > 0, tag + ': all-in sin fichas');
    else fail(tag + ': tipo de opción desconocido ' + o.type);
  }
}

function checkDecision(tag, d) {
  ok(d && d.chosen && typeof d.chosen.label === 'string' && d.chosen.label.length > 0, tag + ': Decision.chosen.label');
  ok(Number.isFinite(d.evLoss) && d.evLoss >= 0 && Number.isFinite(d.evLossBB) && d.evLossBB >= 0, tag + ': evLoss negativo o NaN');
  ok(typeof d.correct === 'boolean' && typeof d.hintUsed === 'boolean', tag + ': correct / hintUsed no son booleanos');
  ok(typeof d.bestLabel === 'string' && Number.isFinite(d.chosenEV) && Number.isFinite(d.bestEV), tag + ': Decision sin bestLabel / EV');
  ok(d.bestEV >= d.chosenEV - 1e-6, tag + ': el EV elegido supera al óptimo');
  if (d.correct) ok(d.evLoss === 0 && d.leak === null, tag + ': decisión correcta con pérdida o fuga');
  else ok(d.leak === null || C.LEAKS[d.leak], tag + ': fuga desconocida ' + d.leak);
  ok(!badNumber(d), tag + ': Decision con NaN en ' + badNumber(d));
}

const GRADE_OK = new Set(['A+', 'A', 'B', 'C', 'D', 'E', '—']); // '—' = muestra corta (informe provisional)
function checkReport(tag, r, ctx) {
  const bad = badNumber(r);
  ok(!bad, tag + ': informe con NaN/Infinity en ' + bad);
  ok(Number.isInteger(r.score) && r.score >= 0 && r.score <= 100, tag + ': score ' + r.score);
  ok(r.accuracy >= 0 && r.accuracy <= 1, tag + ': accuracy ' + r.accuracy);
  ok(r.decisions === ctx.decisions, tag + ': decisions ' + r.decisions + ' != ' + ctx.decisions);
  ok(r.correct <= r.decisions, tag + ': correct > decisions');
  ok(Math.abs(r.accuracy - (r.decisions ? r.correct / r.decisions : 0)) < 1e-3, tag + ': accuracy incoherente');
  ok(r.grade && GRADE_OK.has(r.grade.letter) && r.grade.letter === (!r.decisions ? 'E' : r.provisional ? '—' : C.grade(r.score).letter) && r.provisional === (r.decisions < C.MIN_DECISIONS) && typeof r.verdict === 'string' && r.verdict.length > 5, tag + ': nota ' + JSON.stringify(r.grade));
  ok(r.version === 1 && typeof r.id === 'string' && r.id.length >= 6 && /^[A-Za-z0-9_\-.~:@+]+$/.test(r.id), tag + ': id/version ' + r.id);
  ok(r.place >= 1 && r.place <= r.numPlayers, tag + ': place ' + r.place + ' de ' + r.numPlayers);
  ok(r.numPlayers === ctx.numPlayers, tag + ': numPlayers');
  ok(r.won === (!r.abandoned && r.place === 1), tag + ': won incoherente');
  const share = r.abandoned ? 0 : G.prizeTable(r.numPlayers)[r.place - 1] || 0;
  ok(r.prizeShare === share && r.itm === share > 0, tag + ': premio ' + r.prizeShare + ' vs ' + share);
  ok(r.abandoned === ctx.abandoned, tag + ': abandoned');
  ok(r.difficulty === ctx.difficulty && r.hiddenProfiles === ctx.hidden && r.coachMode === ctx.coachMode, tag + ': configuración en el informe');
  ok(r.startStack === ctx.startStack && r.startBB === ctx.startBB && r.blindSpeed === ctx.blindSpeed, tag + ': ajustes del torneo en el informe');
  ok(r.durationSec >= 0 && Date.parse(r.endedAt) >= Date.parse(r.startedAt), tag + ': fechas');
  ok(r.handsPlayed >= 1, tag + ': handsPlayed ' + r.handsPlayed);
  ok(r.evLossBB >= 0 && r.evLossTotal >= 0 && r.evLossPer100 >= 0, tag + ': pérdidas de EV negativas');
  for (const key of ['byStreet', 'byAction']) {
    const m = r[key];
    ok(m && sum(Object.values(m), (b) => b.n) === r.decisions && sum(Object.values(m), (b) => b.correct) === r.correct, tag + ': ' + key + ' no suma las decisiones');
  }
  ok(['preflop', 'flop', 'turn', 'river'].every((k) => r.byStreet[k]) && ['fold', 'check', 'call', 'bet', 'raise', 'allin'].every((k) => r.byAction[k]), tag + ': faltan calles o acciones');
  ok(Array.isArray(r.leaks) && sum(r.leaks, (l) => l.count) <= r.decisions - r.correct && r.leaks.every((l) => C.LEAKS[l.key] && l.label && l.tip), tag + ': fugas');
  ok(r.leaks.every((l, i) => i === 0 || r.leaks[i - 1].evLossBB >= l.evLossBB), tag + ': fugas sin ordenar por evLossBB');
  ok(r.topMistakes.length <= 5 && r.topMistakes.every((d, i) => !d.correct && (i === 0 || r.topMistakes[i - 1].evLossBB >= d.evLossBB) && Array.isArray(d.options)), tag + ': topMistakes');
  ok(r.bestPlays.length <= 3 && r.bestPlays.every((d) => d.correct), tag + ': bestPlays');
  ok(Array.isArray(r.chipHistory) && r.chipHistory.length >= (r.abandoned ? 1 : 2) && r.chipHistory[0].handNo === 0 && r.chipHistory.every((p) => Number.isFinite(p.handNo) && Number.isFinite(p.stack)), tag + ': chipHistory');
  const s = r.style;
  ok(s && s.vpip >= 0 && s.vpip <= 1 && s.pfr >= 0 && s.pfr <= s.vpip + 1e-9 && s.af >= 0 && s.wtsd >= 0 && s.wtsd <= 1 && s.wsd >= 0 && s.wsd <= 1, tag + ': style ' + JSON.stringify(s));
  ok(r.opponents.length === r.numPlayers - 1 && r.opponents.every((o) => PROFILES.includes(o.profile) && o.place >= 1 && o.place <= r.numPlayers), tag + ': opponents');
  ok(new Set([r.place].concat(r.opponents.map((o) => o.place))).size === r.numPlayers, tag + ': puestos repetidos ' + [r.place].concat(r.opponents.map((o) => o.place)).join(','));
  if (r.hiddenProfiles) ok(r.reading && r.reading.total === r.numPlayers - 1 && r.reading.correct <= r.reading.total, tag + ': reading');
  else ok(r.reading === null, tag + ': reading debía ser null');
  ok(r.hintsUsed === ctx.hints, tag + ': hintsUsed ' + r.hintsUsed + ' != ' + ctx.hints);
  const size = JSON.stringify(r).length;
  ok(size < 60000, tag + ': informe de ' + size + ' bytes');
  return size;
}

function checkGlobal(tag, g, reports) {
  const n = reports.length;
  ok(!badNumber(g), tag + ': Global con NaN en ' + badNumber(g));
  ok(g.tournaments === n && g.wins === reports.filter((r) => r.won).length && g.itm === reports.filter((r) => r.itm).length, tag + ': totales');
  // La tendencia y las notas medias solo cuentan informes completos y con muestra suficiente (no abandonados ni provisionales)
  const counted = reports.filter((r) => !r.abandoned && !r.provisional);
  ok(g.trend.length === counted.length && g.scored === counted.length && sum(Object.values(g.byDifficulty), (b) => b.n) === n, tag + ': trend / byDifficulty');
  ok(g.trend.every((p, i) => i === 0 || Date.parse(g.trend[i - 1].date) <= Date.parse(p.date)), tag + ': trend sin orden cronológico');
  if (n) {
    ok(g.avgPlace >= 1 && g.avgPlacePct >= 0 && g.avgPlacePct <= 1 && g.avgScore >= 0 && g.avgScore <= 100 && g.bestScore >= g.avgScore - 1e-9, tag + ': medias');
    ok(g.accuracy >= 0 && g.accuracy <= 1 && g.evLossPer100 >= 0 && g.roi >= -1, tag + ': accuracy / roi');
    ok(g.totalDecisions === sum(reports, (r) => r.decisions) && g.handsPlayed === sum(reports, (r) => r.handsPlayed), tag + ': decisiones / manos');
    ok(g.streaks && g.streaks.bestWin >= g.streaks.currentWin && g.streaks.bestItm >= g.streaks.currentItm, tag + ': rachas');
  }
}

// ---------- A) Torneos completos con el héroe y el coach ----------
const aiMs = [];
const botErrors = [];
const runs = []; // { diff, numPlayers, place }
let decisionsTotal = 0, optionsChecked = 0, cloneActs = 0, resumes = 0, abandons = 0, handsTotal = 0, eventsTotal = 0, reportSizeMax = 0, notFinished = 0;
const reports = [];
const T0 = Date.UTC(2026, 0, 5, 18, 0, 0);

function playHeroTournament(i) {
  const rng = E.makeRng(SEED * 100003 + i * 7919 + 11);
  const aiRng = E.makeRng(SEED * 131 + i * 17 + 3);
  const numBots = 1 + (i % 8);
  const difficulty = DIFFS[Math.floor(i / 8) % 4];
  const startBB = pick([20, 50, 100], rng);
  const startStack = pick([1000, 1500, 3000, 5000], rng);
  let blindSpeed = pick(['turbo', 'rapido', 'normal', 'turbo'], rng);
  if (i % 25 === 24) blindSpeed = 'sin'; // sin subida solo con pila corta para que acabe
  const stack = blindSpeed === 'sin' ? Math.min(startStack, 1500) : startStack;
  const bb = blindSpeed === 'sin' ? 100 : startBB;
  const hidden = rng() < 0.5;
  const coachMode = pick(['siempre', 'peticion', 'examen'], rng);
  const policy = i % 3 === 0 ? 'coach' : 'ai';
  const abandonAfter = i % 7 === 5 ? 2 + Math.floor(rng() * 14) : 0;
  const resumeAt = i % 5 === 2 ? 1 + Math.floor(rng() * 6) : 0;
  const bots = AI.makeBots(numBots, difficulty, E.makeRng(SEED * 7 + i));
  const startedAt = new Date(T0 + i * 3600e3).toISOString();
  const cfg = { seed: SEED * 5000 + i, numBots, startStack: stack, startBB: bb, blindSpeed, bots, hiddenProfiles: hidden, difficulty };
  const sessOpts = { difficulty, coachMode, hiddenProfiles: hidden, numPlayers: numBots + 1, startStack: stack, startBB: bb, blindSpeed, startedAt };
  const tag = 'torneo ' + i + ' (' + (numBots + 1) + ' jug., ' + difficulty + ', ' + blindSpeed + ', ' + policy + ')';
  const hooks = { decide: (view, seat) => AI.decide(view, seat, { rng: aiRng, difficulty, strict: true }) };
  let tour = new G.Tournament(cfg, hooks);
  let session = new C.Session(sessOpts);
  const total = (numBots + 1) * stack;
  let hand = [], decisions = 0, hints = 0, ended = null, abandoned = false;

  for (let guard = 0; guard < 200000; guard++) {
    const ev = tour.advance();
    if (!ev) break;
    eventsTotal++;
    if (!ok(typeof ev.handNo === 'number' && CODE[ev.type], tag + ': evento sin handNo o desconocido ' + JSON.stringify(ev).slice(0, 80))) continue;
    hand.push(CODE[ev.type]);
    const st = checkState(tag + ' ev ' + ev.type, tour, total);
    if (ev.type === 'handEnd') {
      handsTotal++;
      const seq = hand.join('');
      ok(HAND_GRAMMAR.test(seq), tag + ': orden de eventos inesperado ' + seq + ' (mano ' + ev.handNo + ')');
      ok(ev.eliminated.every((x) => x.place >= 2 && x.place <= numBots + 1), tag + ': puesto de eliminado fuera de rango');
      ok(Object.values(ev.net).reduce((a, b) => a + b, 0) === 0, tag + ': net no suma 0');
      hand = [];
    }
    if (ev.type === 'tournamentEnd') {
      ended = ev;
      ok(ev.reason === (ev.heroPlace === 1 ? 'heroWon' : 'heroOut') && ev.heroPlace >= 1 && ev.heroPlace <= numBots + 1, tag + ': tournamentEnd ' + JSON.stringify(ev));
      ok(st.over && st.heroPlace === ev.heroPlace, tag + ': estado final sin over / heroPlace');
      break;
    }
    if (ev.type !== 'heroTurn') continue;

    // --- Turno del héroe ---
    const legal = ev.legal;
    const view = tour.getView(0);
    ok(view.players.every((p) => p.isHero || p.revealed || p.hole.length === 0), tag + ': la vista del héroe enseña cartas tapadas');
    if (hidden) ok(view.players.every((p) => p.isHero || p.profile === null), tag + ': perfiles visibles con hiddenProfiles');
    ok(view.legal && view.legal.toCall === legal.toCall, tag + ': view.legal ausente o distinta de heroTurn.legal');
    const t0 = process.hrtime.bigint();
    let an;
    try { an = AI.analyze(view, 0, { iters: 3000, rng: aiRng, useProfiles: !hidden }); } catch (e) { fail(tag + ': analyze lanzó ' + e.message); break; }
    aiMs.push(Number(process.hrtime.bigint() - t0) / 1e6);
    checkAnalysis(tag + ' mano ' + view.handNo, an, legal);
    // Cada opción del análisis debe aceptarla game.act (se prueba en una copia del torneo)
    if (i % 4 === 0) {
      for (const o of an.options) {
        optionsChecked++;
        try { const copy = G.Tournament.fromJSON(jsonClone(tour.toJSON()), hooks); copy.act(0, { type: o.type, to: o.to }); cloneActs++; } catch (e) { fail(tag + ': game.act rechaza la opción "' + o.label + '": ' + e.message); }
      }
    }
    let action;
    if (policy === 'coach') {
      const best = rng() < 0.25 ? pick(an.options, rng) : an.options.find((o) => o.key === an.bestKey);
      action = { type: best.type, to: best.to };
    } else {
      const hv = tour.getView(0);
      hv.players[0].skill = HERO_SKILL; hv.players[0].profile = 'solido';
      action = AI.decide(hv, 0, { rng: aiRng, difficulty, strict: true });
    }
    if (rng() < 0.1) { session.markHint(); hints++; }
    let dec;
    try { dec = session.recordDecision(an, action, view); } catch (e) { fail(tag + ': recordDecision lanzó ' + e.message); dec = null; }
    if (dec) checkDecision(tag + ' mano ' + view.handNo, dec);
    decisions++; decisionsTotal++;
    try { tour.act(0, action); } catch (e) {
      fail(tag + ': act(' + JSON.stringify(action) + ') lanzó ' + e.message);
      tour.act(0, legal.canCheck ? { type: 'check' } : { type: 'fold' });
    }

    if (abandonAfter && decisions >= abandonAfter) { abandoned = true; break; }
    // Guardar y reanudar a mitad de torneo (como hace la app al recargar la página)
    if (resumeAt && decisions === resumeAt) {
      resumes++;
      const snapT = JSON.stringify(tour.toJSON()), snapS = JSON.stringify(session);
      tour = G.Tournament.fromJSON(JSON.parse(snapT), hooks);
      session = C.Session.fromJSON(JSON.parse(snapS));
      ok(session.decisions.length === decisions && session instanceof C.Session, tag + ': la sesión no sobrevive a JSON');
    }
  }
  const final = tour.getState();
  if (!abandoned && !ended) { notFinished++; fail(tag + ': el torneo no terminó'); return; }
  ok(tour.botErrors.length === 0, tag + ': errores de bots ' + JSON.stringify(tour.botErrors.slice(0, 2)));
  tour.botErrors.forEach((e) => botErrors.push(e));
  if (!abandoned) {
    const places = final.players.filter((p) => p.place).map((p) => p.place);
    ok(new Set(places).size === places.length, tag + ': puestos repetidos en players');
    ok(final.heroStackHistory.length >= 2 && final.heroStackHistory[0].handNo === 0, tag + ': heroStackHistory');
  }
  if (!decisions) return;

  // --- Informe ---
  const endedAt = new Date(Date.parse(startedAt) + (600 + Math.floor(rng() * 3000)) * 1000).toISOString();
  if (abandoned) { final.over = true; if (final.heroPlace == null) final.heroPlace = final.remaining; }
  const guesses = {};
  if (hidden) for (let s = 1; s <= numBots; s++) guesses[s] = pick(PROFILES.concat([null]), rng);
  let report;
  try { report = C.buildReport(final, session, { endedAt, abandoned, guesses }); } catch (e) { fail(tag + ': buildReport lanzó ' + e.stack); return; }
  if (abandoned) abandons++;
  reportSizeMax = Math.max(reportSizeMax, checkReport(tag, report, { decisions, numPlayers: numBots + 1, abandoned, difficulty, hidden, coachMode, startStack: stack, startBB: bb, blindSpeed, hints }));
  reports.push(report);
  if (!abandoned) runs.push({ diff: difficulty, n: numBots + 1, place: report.place });
}

console.log('Simulación de integración (semilla ' + SEED + ')');
let t0 = Date.now();
for (let i = 0; i < N; i++) {
  try { playHeroTournament(i); } catch (e) { fail('torneo ' + i + ': excepción ' + (e && e.stack)); }
}
const secA = (Date.now() - t0) / 1000;
console.log('\nA) ' + N + ' torneos con el héroe y el coach (' + secA.toFixed(0) + ' s)');
console.log('   ' + reports.length + ' informes (' + abandons + ' abandonados), ' + runs.length + ' torneos terminados, ' + handsTotal + ' manos, ' + eventsTotal + ' eventos, ' + decisionsTotal + ' decisiones del héroe');
console.log('   reanudaciones a mitad de torneo: ' + resumes + ' · opciones del coach probadas con game.act: ' + cloneActs + '/' + optionsChecked + ' · errores de bots: ' + botErrors.length + ' · torneos sin terminar: ' + notFinished);
const aiMean = mean(aiMs), aiMax = Math.max(...aiMs, 0);
console.log('   analyze (3000 iteraciones): media ' + aiMean.toFixed(1) + ' ms, máx. ' + aiMax.toFixed(1) + ' ms, informe más grande ' + (reportSizeMax / 1024).toFixed(1) + ' KB');
ok(aiMean < 150, 'analyze tarda de media ' + aiMean.toFixed(1) + ' ms (límite 150)');
ok(aiMax < 600, 'analyze tardó ' + aiMax.toFixed(0) + ' ms en el peor caso');
ok(decisionsTotal > N * 3, 'muy pocas decisiones del héroe (' + decisionsTotal + ')');

// Global y almacenamiento con los informes reales
checkGlobal('aggregate', C.aggregate(reports), reports);
checkGlobal('aggregate (vacío)', C.aggregate([]), []);
checkGlobal('aggregate (uno)', C.aggregate(reports.slice(0, 1)), reports.slice(0, 1));
ok(new Set(reports.map((r) => r.id)).size === reports.length, 'ids de informe repetidos');
const g = C.aggregate(reports);
console.log('   global: ' + g.tournaments + ' torneos, nota media ' + g.avgScore.toFixed(1) + ', precisión ' + pct(g.accuracy) + ', EV perdido ' + g.evLossPer100.toFixed(1) + ' BB/100, estilo VPIP ' + pct(g.style ? g.style.vpip : 0, 0) + ' PFR ' + pct(g.style ? g.style.pfr : 0, 0));
// Los dos grupos de decisión (coach y IA) deben dar notas muy distintas: el coach sigue su propia óptima
console.log('   por dificultad: ' + DIFFS.filter((d) => g.byDifficulty[d]).map((d) => G_label(d) + ' ' + g.byDifficulty[d].n + ' (puesto medio ' + g.byDifficulty[d].avgPlace.toFixed(2) + ')').join(' · '));
function G_label(d) { return AI.DIFFICULTIES[d].label; }

function victoriesByDifficulty() {
  console.log('   victorias del héroe por dificultad de la mesa (azar = media de 1/jugadores):');
  for (const d of DIFFS) {
    const rs = runs.filter((r) => r.diff === d);
    if (!rs.length) continue;
    const wins = rs.filter((r) => r.place === 1).length, chance = sum(rs, (r) => 1 / r.n);
    console.log('     ' + G_label(d).padEnd(13) + wins + '/' + rs.length + ' (azar ' + chance.toFixed(1) + ', ' + (chance ? (wins / chance).toFixed(2) : '-') + '×) · puesto relativo medio ' + pct(mean(rs.map((r) => (r.place - 1) / (r.n - 1))), 0));
  }
}
victoriesByDifficulty();

(async () => {
  await Store.init();
  ok(Store.mode === 'local', 'Store debería estar en modo local en Node');
  for (const r of reports) await Store.saveReport(r);
  const listed = await Store.listReports();
  ok(listed.length === reports.length, 'Store.listReports devolvió ' + listed.length + ' de ' + reports.length);
  ok(listed.every((r, i) => i === 0 || Date.parse(listed[i - 1].endedAt) >= Date.parse(r.endedAt)), 'Store.listReports sin orden de más reciente a más antiguo');
  checkGlobal('aggregate(Store)', C.aggregate(listed), listed);
  console.log('   Store (local): ' + listed.length + ' informes guardados y releídos');
  await Store.clearAll();
  ok((await Store.listReports()).length === 0, 'Store.clearAll no vació los informes');

  // ---------- B) Habilidad: pro vs principiante en mesas mixtas ----------
  // Todos los asientos los juega la IA. El torneo acaba al caer el héroe, así que el héroe alterna de grupo y se compara su puesto.
  function botsOnly(specs, seed, extra, onHand) {
    const rng = E.makeRng(seed * 7919 + 13);
    const cfg = Object.assign({ seed, numBots: specs.length - 1, startStack: 1500, startBB: 20, blindSpeed: 'rapido', bots: specs.slice(1).map((s, k) => ({ name: 'B' + (k + 1), profile: s.profile, skill: s.skill })) }, extra);
    const t = new G.Tournament(cfg, { decide: (view, seat) => AI.decide(view, seat, { rng, strict: true }) });
    t.players.forEach((p, k) => { p.profile = specs[k].profile; p.skill = specs[k].skill; });
    let before = null;
    for (let guard = 0; !t.isOver() && guard < 100000; guard++) {
      const ev = t.advance();
      if (!ev) break;
      if (ev.type === 'handStart' && onHand) before = t.players.map((p) => (p.inHand || !p.out ? Object.assign({}, p.stats) : null));
      if (ev.type === 'handEnd' && onHand && before) onHand(before, t.players, t.players.filter((p) => !p.out).length + ev.eliminated.length);
      if (ev.type === 'heroTurn') t.act(0, AI.decide(t.getView(0), 0, { rng, strict: true }));
    }
    return t;
  }

  t0 = Date.now();
  const res = { hi: { n: 0, place: 0, wins: 0 }, lo: { n: 0, place: 0, wins: 0 } };
  for (let i = 0; i < N_SKILL; i++) {
    const rng = E.makeRng(SEED * 9000 + i);
    const grp = i % 2 === 0 ? 'hi' : 'lo';
    const hi = AI.makeBots(3, 'pro', rng), lo = AI.makeBots(3, 'principiante', rng);
    const mine = grp === 'hi' ? hi : lo, other = grp === 'hi' ? lo : hi;
    const seats = [mine[0]].concat(E.shuffle(mine.slice(1).concat(other), rng));
    const t = botsOnly(seats, SEED * 3000 + i, {});
    ok(t.isOver(), 'mesa mixta ' + i + ' sin terminar');
    ok(t.botErrors.length === 0, 'mesa mixta ' + i + ': errores de bots');
    const place = t.getState().heroPlace;
    res[grp].n++; res[grp].place += place; if (place === 1) res[grp].wins++;
  }
  const pro = res.hi, prin = res.lo;
  console.log('\nB) Mesas mixtas de 6 (3 Pro + 3 Principiante), ' + N_SKILL + ' torneos (' + ((Date.now() - t0) / 1000).toFixed(0) + ' s)');
  console.log('   Pro           puesto medio ' + (pro.place / pro.n).toFixed(2) + ' · victorias ' + pro.wins + '/' + pro.n + ' (' + pct(pro.wins / pro.n) + ')');
  console.log('   Principiante  puesto medio ' + (prin.place / prin.n).toFixed(2) + ' · victorias ' + prin.wins + '/' + prin.n + ' (' + pct(prin.wins / prin.n) + ')   azar 16,7 %');
  ok(prin.place / prin.n - pro.place / pro.n >= 0.35, 'Pro no supera claramente a Principiante en puesto medio (' + (pro.place / pro.n).toFixed(2) + ' vs ' + (prin.place / prin.n).toFixed(2) + ')');
  ok(pro.wins / pro.n >= 1.4 * (prin.wins / prin.n) && pro.wins / pro.n > 0.17, 'Pro no gana claramente más torneos que Principiante');

  // Un mismo jugador (sólido, skill 0,8) contra 5 bots de cada dificultad
  t0 = Date.now();
  const byDiff = {};
  for (const d of DIFFS) {
    const acc2 = { n: 0, place: 0, wins: 0 };
    for (let i = 0; i < N_DIFF; i++) {
      const bots = AI.makeBots(5, d, E.makeRng(SEED * 500 + i));
      const t = botsOnly([{ profile: 'solido', skill: 0.8 }].concat(bots), SEED * 8000 + i, {});
      ok(t.isOver() && t.botErrors.length === 0, 'mesa ' + d + ' ' + i + ': sin terminar o con errores de bots');
      const place = t.getState().heroPlace;
      acc2.n++; acc2.place += place; if (place === 1) acc2.wins++;
    }
    byDiff[d] = acc2;
  }
  console.log('   Un jugador sólido (skill 0,8) contra mesas de 6 de cada dificultad, ' + N_DIFF + ' torneos por nivel (' + ((Date.now() - t0) / 1000).toFixed(0) + ' s)');
  for (const d of DIFFS) console.log('     ' + G_label(d).padEnd(13) + 'victorias ' + String(byDiff[d].wins).padStart(3) + '/' + byDiff[d].n + ' (' + pct(byDiff[d].wins / byDiff[d].n) + ') · puesto medio ' + (byDiff[d].place / byDiff[d].n).toFixed(2));
  ok(byDiff.principiante.wins > byDiff.pro.wins * 1.4, 'la mesa Principiante no es claramente más fácil que la Pro');
  ok(byDiff.pro.place > byDiff.principiante.place + 0.4 * byDiff.pro.n, 'el puesto medio contra Pro no es peor que contra Principiante');
  ok(byDiff.normal.place >= byDiff.principiante.place && byDiff.dificil.place >= byDiff.normal.place - 0.1 * byDiff.normal.n, 'la dificultad no crece de Principiante a Difícil');

  // ---------- C) Estilo por perfil ----------
  const TARGETS = { pasivo: { vpip: [0.38, 0.57], pfr: [0.04, 0.13], af: [0, 1] }, agresivo: { vpip: [0.28, 0.44], pfr: [0.2, 0.34], af: [2.5, 99] }, solido: { vpip: [0.15, 0.27], pfr: [0.11, 0.22], af: [1.5, 2.8] } };
  t0 = Date.now();
  const acc = {};
  for (let i = 0; i < N_STYLE; i++) {
    const order = E.shuffle(['solido', 'solido', 'agresivo', 'agresivo', 'pasivo', 'pasivo'], E.makeRng(SEED * 1000 + i));
    botsOnly(order.map((profile) => ({ profile, skill: 0.5 })), SEED * 1000 + i, {}, (before, players, alive) => {
      if (alive < 5) return;
      players.forEach((p, k) => {
        const b = before[k];
        if (!b) return;
        const a = acc[p.profile] || (acc[p.profile] = { hands: 0, vpip: 0, pfr: 0, bets: 0, calls: 0 });
        a.hands++; a.vpip += p.stats.vpip - b.vpip; a.pfr += p.stats.pfr - b.pfr; a.bets += p.stats.postBets - b.postBets; a.calls += p.stats.postCalls - b.postCalls;
      });
    });
  }
  console.log('\nC) Estilo por perfil, skill 0,5, mesas de 5+ jugadores (' + N_STYLE + ' torneos, ' + ((Date.now() - t0) / 1000).toFixed(0) + ' s)');
  for (const k of ['pasivo', 'agresivo', 'solido']) {
    const a = acc[k];
    if (!ok(a && a.hands > 500, 'sin manos suficientes para ' + k)) continue;
    const vpip = a.vpip / a.hands, pfr = a.pfr / a.hands, af = a.calls ? a.bets / a.calls : 99, T = TARGETS[k];
    const inr = (x, [lo, hi]) => x >= lo && x <= hi;
    console.log('   ' + k.padEnd(9) + String(a.hands).padStart(5) + ' manos · VPIP ' + pct(vpip) + ' · PFR ' + pct(pfr) + ' · AF ' + af.toFixed(2));
    ok(inr(vpip, T.vpip), k + ': VPIP ' + pct(vpip) + ' fuera de ' + T.vpip.join('-'));
    ok(inr(pfr, T.pfr), k + ': PFR ' + pct(pfr) + ' fuera de ' + T.pfr.join('-'));
    ok(inr(af, T.af), k + ': AF ' + af.toFixed(2) + ' fuera de ' + T.af.join('-'));
  }

  console.log('\n' + (failures ? failures + ' comprobación(es) fallida(s):\n - ' + notes.join('\n - ') : 'sim OK: todo correcto'));
  process.exit(failures ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
