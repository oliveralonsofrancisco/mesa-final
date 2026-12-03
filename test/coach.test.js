// node test/coach.test.js — Session.recordDecision, buildReport, aggregate, grade y LEAKS
const assert = require('assert');
const { E, makeView, ZERO_STATS } = require('./ai-helpers.js');
require('../src/ai.js');
const Coach = require('../src/coach.js');
const AI = globalThis.PK.AI;

let groups = 0;
const t = (name, fn) => { const t0 = Date.now(); fn(); groups++; console.log('  ok  ' + name + ' (' + (Date.now() - t0) + ' ms)'); };
const act = (seat, street, type, amount, to, pot, toCall) => ({ seat, street, type, amount, to, pot, toCall });
const analyze = (v) => AI.analyze(v, v.toAct, { iters: 3000 });
const opt = (an, key) => an.options.find((o) => o.key === key);

// Situaciones con una respuesta clara (el análisis es el real de ai.js)
const SPOTS = {
  aaUtg: () => makeView({ n: 6, button: 3, hole: 'Ah Ad', players: [{}, {}, {}, {}, { bet: 10 }, { bet: 20 }] }),
  trash3bet: () => makeView({ n: 6, seat: 5, button: 3, hole: '7h 2d', lastRaise: 140,
    players: [{ bet: 60, totalIn: 60 }, { folded: true }, { bet: 200, totalIn: 200 }, { folded: true }, { folded: true, totalIn: 10 }, { bet: 20 }],
    actions: [act(0, 'preflop', 'raise', 60, 60, 30, 20), act(2, 'preflop', 'raise', 200, 200, 90, 60)] }),
  airRiver: () => makeView({ n: 2, button: 1, street: 'river', board: 'Ks Qd 8h 5s 3c', hole: '7c 2d', pot: 800, players: [{ stack: 1600, totalIn: 200 }, { stack: 1200, bet: 400, totalIn: 600, profile: 'solido' }],
    actions: [act(0, 'river', 'check', 0, 0, 400, 0), act(1, 'river', 'bet', 400, 400, 400, 0)] }),
  setFlop: () => makeView({ n: 2, button: 1, street: 'flop', board: '7d Kc 2s', hole: '7s 7h', pot: 150, players: [{ stack: 1850, totalIn: 75 }, { stack: 1850, totalIn: 75 }] }),
  flushDraw: () => makeView({ n: 2, button: 0, street: 'flop', board: '9h 6h 2c', hole: 'Ah 5h', pot: 400, players: [{ stack: 1800, totalIn: 200 }, { stack: 1700, bet: 100, totalIn: 300 }],
    actions: [act(1, 'flop', 'bet', 100, 100, 300, 0)] }),
  flushDrawFree: () => makeView({ n: 2, button: 0, street: 'flop', board: '9h 6h 2c', hole: 'Ah 5h', pot: 300, players: [{ stack: 1800, totalIn: 150 }, { stack: 1800, totalIn: 150 }],
    actions: [act(1, 'flop', 'check', 0, 0, 300, 0)] }),
  nutsRiver: () => makeView({ n: 2, button: 1, street: 'river', board: 'Qh Jh 2h 7c 3d', hole: 'Ah Kh', pot: 400, players: [{ stack: 1600, totalIn: 200 }, { stack: 1600, totalIn: 200 }] }),
  utgTrash: () => makeView({ n: 6, button: 3, hole: '7h 2d', players: [{}, {}, {}, {}, { bet: 10 }, { bet: 20 }] }),
};
const rec = (s, spot, action) => { const v = SPOTS[spot](); const an = analyze(v); return { d: s.recordDecision(an, action, v), an, v }; };
const newSession = (o) => new Coach.Session(Object.assign({ difficulty: 'normal', coachMode: 'siempre', hiddenProfiles: false, numPlayers: 6, startStack: 1500, startBB: 20, blindSpeed: 'normal', startedAt: '2026-12-01T10:00:00.000Z' }, o));

t('recordDecision: la jugada óptima es correcta y no pierde EV', () => {
  const s = newSession();
  for (const [spot, ty] of [['aaUtg', 'raise'], ['trash3bet', 'fold'], ['airRiver', 'fold'], ['utgTrash', 'fold']]) {
    const v = SPOTS[spot](), an = analyze(v);
    const b = an.options.find((o) => o.key === an.bestKey);
    assert.equal(b.type, ty, spot);
    const d = s.recordDecision(an, { type: b.type, to: b.to }, v);
    assert(d.correct && d.evLoss === 0 && d.evLossBB === 0 && d.leak === null, spot);
    assert.equal(d.chosenEV, Math.round(an.bestEV * 100) / 100);
    assert.equal(d.chosen.label, b.label);
    assert.equal(d.bestLabel, b.label);
  }
  assert.equal(s.decisions.length, 4);
});

t('recordDecision: campos del contrato y tipos', () => {
  const s = newSession();
  const { d, an } = rec(s, 'aaUtg', { type: 'fold' });
  for (const k of ['handNo', 'level', 'bb', 'street', 'position', 'hole', 'board', 'pot', 'toCall', 'stackBB', 'equity', 'potOdds', 'chosen', 'chosenEV', 'bestEV', 'bestLabel', 'bestType', 'evLoss', 'evLossBB', 'correct', 'leak', 'hintUsed']) assert(k in d, 'falta ' + k);
  assert.equal(d.street, 'preflop'); assert.equal(d.position, 'UTG'); assert.equal(d.bb, 20); assert.equal(d.stackBB, 100);
  assert.deepEqual(d.hole, an.hole); assert(d.evLoss > 0 && Math.abs(d.evLossBB - d.evLoss / 20) < 0.01 && d.correct === false);
  assert.equal(d.chosen.type, 'fold'); assert.equal(d.chosenEV, 0); assert.equal(d.bestType, 'raise'); assert(d.why.length > 10);
  assert(d.options.length === an.options.length && d.options.every((o) => 'label' in o && 'evBB' in o));
});

t('clasificación de fugas', () => {
  const s = newSession();
  assert.equal(rec(s, 'aaUtg', { type: 'fold' }).d.leak, 'preflop_tight');
  assert.equal(rec(s, 'trash3bet', { type: 'call' }).d.leak, 'preflop_loose');
  assert.equal(rec(s, 'airRiver', { type: 'call' }).d.leak, 'call_too_loose');
  assert.equal(rec(s, 'setFlop', { type: 'check' }).d.leak, 'missed_value');
  assert.equal(rec(s, 'flushDraw', { type: 'fold' }).d.leak, 'fold_too_much');
  assert.equal(rec(s, 'flushDraw', { type: 'call' }).d.leak, null, 'pagar con color al as ante 1/3 es correcto');
  assert.equal(rec(s, 'flushDrawFree', { type: 'check' }).d.leak, 'passive_draw');
  assert.equal(rec(s, 'airRiver', { type: 'allin' }).d.leak, 'over_bluff');
  assert.equal(rec(s, 'nutsRiver', { type: 'bet', to: 405 }).d.leak, null, 'una apuesta de valor razonable no es fuga');
  const tiny = rec(s, 'nutsRiver', { type: 'bet', to: 22 }).d; // apuesta ridícula con los nuts
  assert.equal(tiny.leak, 'bad_sizing'); assert(!tiny.correct && tiny.evLossBB > 1);
  assert.equal(rec(s, 'nutsRiver', { type: 'check' }).d.leak, 'missed_value');
  for (const d of s.decisions) if (d.leak) assert(Coach.LEAKS[d.leak], d.leak);
});

t('acciones normalizadas: raise=bet según el contexto, all-in y pagar sin apuesta', () => {
  const s = newSession();
  const v = SPOTS.nutsRiver(), an = analyze(v);
  const b66 = opt(an, 'bet66');
  const d1 = s.recordDecision(an, { type: 'raise', to: b66.to }, v); // la UI puede mandar 'raise' en vez de 'bet'
  assert.equal(d1.chosen.type, 'bet'); assert.equal(d1.chosenEV, Math.round(b66.ev * 100) / 100);
  const d2 = s.recordDecision(an, { type: 'allin' }, v);
  assert.equal(d2.chosen.type, 'allin'); assert.equal(d2.chosen.to, 1600);
  const d3 = s.recordDecision(an, { type: 'bet', to: 1600 }, v); // apostar todo = all-in
  assert.equal(d3.chosen.type, 'allin');
  const d4 = s.recordDecision(an, { type: 'call' }, v); // sin apuesta delante = pasar
  assert.equal(d4.chosen.type, 'check');
  const d5 = s.recordDecision(an, { type: 'bet', to: 333 }, v); // tamaño libre: usa evOfAction
  assert.equal(d5.chosen.type, 'bet'); assert(/Apostar 333/.test(d5.chosen.label), d5.chosen.label);
  assert.equal(d5.chosenEV, Math.round(AI.evOfAction(an, { type: 'bet', to: 333 }).ev * 100) / 100);
});

t('pistas: markHint marca solo la decisión actual', () => {
  const s = newSession();
  s.markHint();
  assert.equal(rec(s, 'aaUtg', { type: 'raise', to: 60 }).d.hintUsed, true);
  assert.equal(rec(s, 'aaUtg', { type: 'raise', to: 60 }).d.hintUsed, false);
  s.markHint(); s.markHint();
  assert.equal(rec(s, 'utgTrash', { type: 'fold' }).d.hintUsed, true);
  assert.equal(s.hintsUsed, 2);
});

t('Session sobrevive a JSON (guardado del torneo en curso)', () => {
  const s = newSession();
  rec(s, 'aaUtg', { type: 'fold' }); s.markHint(); rec(s, 'setFlop', { type: 'check' });
  const copy = JSON.parse(JSON.stringify(s));
  const a = Coach.Session.fromJSON(copy);
  assert.deepEqual(a.decisions, s.decisions);
  assert.equal(a.hintsUsed, 1); assert.equal(a.startedAt, s.startedAt);
  const b = Object.assign(new Coach.Session({ numPlayers: 6 }), copy); // ruta alternativa de la app
  assert.equal(b.decisions.length, 2);
  rec(a, 'utgTrash', { type: 'fold' });
  assert.equal(a.decisions.length, 3);
});

// ---------- Informe ----------
function finalState(o) {
  const n = o.numPlayers || 6;
  const players = [];
  for (let i = 0; i < n; i++) {
    const hero = i === 0;
    const place = hero ? o.heroPlace : o.places ? o.places[i] : i + 1 <= o.heroPlace ? i + 1 : i + 1;
    players.push({ seat: i, name: hero ? 'Tú' : 'Rival ' + i, isHero: hero, profile: hero ? null : ['solido', 'agresivo', 'pasivo'][i % 3], skill: hero ? null : 0.5, stack: o.stacks ? o.stacks[i] : 0, place: hero ? o.heroPlace : (o.places ? o.places[i] : null),
      stats: hero ? Object.assign(ZERO_STATS(), o.heroStats || { hands: 40, vpip: 10, pfr: 6, sawFlop: 9, wtsd: 4, wsd: 2, postBets: 18, postCalls: 9 }) : Object.assign(ZERO_STATS(), { hands: 30 + i, vpip: 6 + i, pfr: 3 + i, postBets: 5 + i, postCalls: 4 }) });
    void place;
  }
  return { handNo: o.handNo || 41, numPlayers: n, remaining: o.remaining === undefined ? 1 : o.remaining, heroSeat: 0, heroPlace: o.heroPlace === undefined ? null : o.heroPlace, players, over: true,
    heroStackHistory: (o.history || [1500, 1620, 1380, 1900, 2400]).map((stack, i) => ({ handNo: i * 10, stack })) };
}
// Torneo sintético: mezcla de aciertos y errores de varios tipos
function playedSession(opts) {
  const s = newSession(opts);
  const plan = [
    ['aaUtg', { type: 'raise', to: 60 }], ['aaUtg', { type: 'fold' }], ['trash3bet', { type: 'fold' }], ['trash3bet', { type: 'call' }], ['airRiver', { type: 'fold' }], ['airRiver', { type: 'call' }],
    ['airRiver', { type: 'fold' }], ['setFlop', { type: 'check' }], ['flushDraw', { type: 'call' }], ['flushDraw', { type: 'fold' }], ['nutsRiver', { type: 'bet', to: 400 }], ['nutsRiver', { type: 'check' }],
    ['utgTrash', { type: 'fold' }], ['utgTrash', { type: 'fold' }], ['utgTrash', { type: 'raise', to: 60 }], ['nutsRiver', { type: 'bet', to: 22 }],
  ];
  plan.forEach(([spot, a], i) => { const v = SPOTS[spot](); v.handNo = i + 1; s.recordDecision(analyze(v), a, v); });
  return s;
}

// Añade jugadas óptimas hasta alcanzar la muestra mínima (por debajo el informe es provisional y no lleva letra)
function padToMinimum(s) {
  let i = s.decisions.length;
  while (s.decisions.length < Coach.MIN_DECISIONS) { const v = SPOTS.aaUtg(); v.handNo = ++i; s.recordDecision(analyze(v), { type: 'raise', to: 60 }, v); }
  return s;
}

t('buildReport: puntuación, nota, agregados y estructura', () => {
  const s = padToMinimum(playedSession());
  const st = finalState({ heroPlace: 3, remaining: 3, places: [null, 6, 5, null, 4, 1] });
  const r = Coach.buildReport(st, s, { endedAt: '2026-12-01T10:41:30.000Z', abandoned: false, guesses: {} });
  const n = s.decisions.length, correct = s.decisions.filter((d) => d.correct).length;
  const evBB = s.decisions.reduce((a, d) => a + d.evLossBB, 0);
  assert.equal(r.version, 1); assert.equal(r.decisions, n); assert.equal(r.correct, correct);
  assert(Math.abs(r.accuracy - correct / n) < 1e-3);
  assert(Math.abs(r.evLossBB - evBB) < 0.02 && Math.abs(r.evLossPer100 - (evBB / n) * 100) < 0.05);
  const expected = Math.round(100 * (0.5 * (correct / n) + 0.5 * Math.exp(-((evBB / n) * 100) / 90)));
  assert(Math.abs(r.score - expected) <= 1, 'score ' + r.score + ' vs ' + expected);
  assert.equal(r.grade.letter, Coach.grade(r.score).letter); assert.equal(r.verdict, r.grade.verdict); assert(r.verdict.length > 10);
  assert.equal(r.place, 3); assert.equal(r.won, false); assert.equal(r.itm, false); assert.equal(r.prizeShare, 0); assert.equal(r.abandoned, false); // en mesas de 6 solo cobran los dos primeros (65/35)
  assert.equal(r.numPlayers, 6); assert.equal(r.difficulty, 'normal'); assert.equal(r.startStack, 1500); assert.equal(r.blindSpeed, 'normal');
  assert.equal(r.durationSec, 41 * 60 + 30); assert.equal(r.startedAt, '2026-12-01T10:00:00.000Z'); assert.equal(r.endedAt, '2026-12-01T10:41:30.000Z');
  assert.equal(r.handsPlayed, 40);
  assert.equal(r.reading, null); assert.equal(r.hintsUsed, 0); assert(typeof r.id === 'string' && r.id.length > 6);
  // por calle y por acción: suman el total
  assert.deepEqual(Object.keys(r.byStreet), ['preflop', 'flop', 'turn', 'river']);
  assert.deepEqual(Object.keys(r.byAction), ['fold', 'check', 'call', 'bet', 'raise', 'allin']);
  for (const m of [r.byStreet, r.byAction]) {
    assert.equal(Object.values(m).reduce((a, b) => a + b.n, 0), n);
    assert.equal(Object.values(m).reduce((a, b) => a + b.correct, 0), correct);
    assert(Math.abs(Object.values(m).reduce((a, b) => a + b.evLossBB, 0) - evBB) < 0.1);
  }
  const extra = n - 16; // jugadas preflop añadidas por padToMinimum (subidas con AA)
  assert.equal(r.byStreet.preflop.n, 7 + extra); assert.equal(r.byStreet.river.n, 6);
  assert.equal(r.byAction.raise.n, 2 + extra); assert.equal(r.byAction.allin.n, 0);
  // estilo del héroe
  assert.deepEqual(Object.keys(r.style).sort(), ['af', 'hands', 'pfr', 'vpip', 'wsd', 'wtsd']);
  assert(Math.abs(r.style.vpip - 10 / 40) < 1e-9 && Math.abs(r.style.pfr - 6 / 40) < 1e-9 && Math.abs(r.style.af - 2) < 1e-9 && Math.abs(r.style.wtsd - 4 / 9) < 1e-9 && Math.abs(r.style.wsd - 0.5) < 1e-9);
  assert.deepEqual(r.chipHistory.map((p) => p.stack), [1500, 1620, 1380, 1900, 2400]);
  // JSON plano y pequeño
  const json = JSON.stringify(r);
  assert(json.length < 60 * 1024, 'informe de ' + json.length + ' bytes');
  assert.deepEqual(JSON.parse(json), r);
});

t('buildReport: fugas, errores más caros y mejores jugadas', () => {
  const s = playedSession();
  const r = Coach.buildReport(finalState({ heroPlace: 2, remaining: 2, places: [null, 6, 5, 4, 3, null] }), s, { endedAt: '2026-12-01T11:00:00.000Z', abandoned: false });
  // fugas ordenadas por coste y con textos
  assert(r.leaks.length >= 5);
  for (let i = 1; i < r.leaks.length; i++) assert(r.leaks[i - 1].evLossBB >= r.leaks[i].evLossBB);
  for (const l of r.leaks) { assert(l.label && l.tip && l.count > 0 && l.evLossBB > 0 && Coach.LEAKS[l.key]); }
  assert.equal(r.leaks.reduce((a, l) => a + l.count, 0), s.decisions.filter((d) => d.leak).length);
  assert(Math.abs(r.leaks.reduce((a, l) => a + l.evLossBB, 0) - r.evLossBB) < 0.2);
  // errores más caros: ≤ 5, ordenados, todos incorrectos y con opciones resumidas
  assert(r.topMistakes.length === 5);
  for (let i = 1; i < r.topMistakes.length; i++) assert(r.topMistakes[i - 1].evLossBB >= r.topMistakes[i].evLossBB);
  const worst = Math.max(...s.decisions.map((d) => d.evLossBB));
  assert.equal(r.topMistakes[0].evLossBB, worst);
  for (const d of r.topMistakes) { assert(!d.correct && d.leak && d.options.length >= 2 && d.options.every((o) => typeof o.label === 'string' && Number.isFinite(o.evBB)) && d.hole.length === 2); }
  // mejores jugadas: ≤ 3, aciertos con margen
  assert(r.bestPlays.length >= 1 && r.bestPlays.length <= 3);
  for (const d of r.bestPlays) assert(d.correct && d.marginBB >= 1, JSON.stringify([d.chosen, d.marginBB]));
  for (let i = 1; i < r.bestPlays.length; i++) assert(r.bestPlays[i - 1].marginBB >= r.bestPlays[i].marginBB * 0.7);
});

t('buildReport: ganar, abandonar y modo lectura de rivales', () => {
  const s = newSession({ hiddenProfiles: true });
  s.markHint(); rec(s, 'aaUtg', { type: 'raise', to: 60 });
  const won = Coach.buildReport(finalState({ heroPlace: 1, remaining: 1, places: [null, 6, 5, 4, 3, 2] }), s, { endedAt: '2026-12-01T10:30:00.000Z', abandoned: false, guesses: { 1: 'agresivo', 2: 'solido', 3: 'pasivo', 4: null } });
  assert(won.won && won.itm && won.place === 1 && won.prizeShare === 0.65 && won.hintsUsed === 1 && won.hiddenProfiles === true);
  assert.equal(won.reading.total, 5);
  // perfiles reales: asiento i -> [solido, agresivo, pasivo][i % 3] => 1 agresivo, 2 pasivo, 3 solido, 4 agresivo, 5 pasivo
  assert.equal(won.reading.correct, 1); assert.equal(won.reading.guessed, 3);
  assert.deepEqual(won.opponents.map((o) => o.place).sort(), [2, 3, 4, 5, 6]);
  assert(won.opponents.every((o) => ['solido', 'agresivo', 'pasivo'].includes(o.profile) && o.hands > 0 && o.vpip > 0 && o.skill === 0.5));
  // abandonar: el puesto son los jugadores que quedaban, sin premio ni victoria
  const ab = Coach.buildReport(finalState({ heroPlace: 4, remaining: 4, places: [null, 6, 5, null, null, null], stacks: [800, 0, 0, 1500, 2600, 2100] }), newSession(), { endedAt: '2026-12-01T10:10:00.000Z', abandoned: true });
  assert(ab.abandoned && !ab.won && !ab.itm && ab.prizeShare === 0 && ab.place === 4);
  assert.equal(ab.decisions, 0); assert.equal(ab.score, 0); assert.equal(ab.grade.letter, 'E'); assert(/Sin decisiones/.test(ab.verdict));
  assert.deepEqual(ab.opponents.map((o) => o.place).sort(), [1, 2, 3, 5, 6]);
  assert.equal(ab.opponents.find((o) => o.seat === 4).place, 1); // el que más fichas tiene
  // 3 jugadores: premio único
  const three = Coach.buildReport(finalState({ numPlayers: 3, heroPlace: 1, remaining: 1, places: [null, 3, 2] }), newSession({ numPlayers: 3 }), { endedAt: '2026-12-01T10:20:00.000Z' });
  assert.equal(three.prizeShare, 1);
});

t('grade: umbrales de nota', () => {
  const cases = [[100, 'A+'], [90, 'A+'], [89, 'A'], [80, 'A'], [79, 'B'], [70, 'B'], [69, 'C'], [60, 'C'], [59, 'D'], [50, 'D'], [49, 'E'], [0, 'E']];
  for (const [sc, letter] of cases) { const g = Coach.grade(sc); assert.equal(g.letter, letter, String(sc)); assert(typeof g.verdict === 'string' && g.verdict.length > 10); }
  assert.equal(new Set(cases.map(([sc]) => Coach.grade(sc).verdict)).size, 6);
  assert.deepEqual(Object.keys(Coach.LEAKS).sort(), ['bad_sizing', 'call_too_loose', 'fold_too_much', 'missed_value', 'over_bluff', 'passive_draw', 'preflop_loose', 'preflop_tight']);
  for (const l of Object.values(Coach.LEAKS)) assert(l.label.length > 5 && l.tip.length > 30);
});

// ---------- Global ----------
function fakeReport(o) {
  return Object.assign({
    id: 'r' + Math.random(), version: 1, startedAt: '2026-11-01T10:00:00.000Z', endedAt: '2026-11-01T10:30:00.000Z', difficulty: 'normal', numPlayers: 6, place: 3, won: false, itm: true, prizeShare: 0.2,
    abandoned: false, handsPlayed: 40, decisions: 50, correct: 35, evLossBB: 10, evLossPer100: 20, score: 70,
    leaks: [{ key: 'missed_value', label: Coach.LEAKS.missed_value.label, tip: 't', count: 3, evLossBB: 4 }], style: { vpip: 0.25, pfr: 0.15, af: 2, wtsd: 0.3, wsd: 0.5, hands: 40 },
  }, o);
}
t('aggregate: totales, ROI, tendencia, dificultades, fugas y rachas', () => {
  const reports = [
    fakeReport({ endedAt: '2026-11-03T10:00:00.000Z', place: 1, won: true, prizeShare: 0.5, score: 82, difficulty: 'dificil', evLossBB: 6, evLossPer100: 12, decisions: 50, correct: 44,
      leaks: [{ key: 'missed_value', label: 'x', tip: 'y', count: 2, evLossBB: 3 }, { key: 'over_bluff', label: 'x', tip: 'y', count: 1, evLossBB: 5 }], style: { vpip: 0.2, pfr: 0.14, af: 2.5, wtsd: 0.25, hands: 60 }, handsPlayed: 60 }),
    fakeReport({ endedAt: '2026-11-01T10:00:00.000Z', place: 5, itm: false, prizeShare: 0, score: 50, difficulty: 'normal', evLossBB: 16, evLossPer100: 32, decisions: 50, correct: 25 }),
    fakeReport({ endedAt: '2026-11-02T10:00:00.000Z', place: 2, itm: true, prizeShare: 0.3, score: 66, difficulty: 'normal', evLossBB: 10, evLossPer100: 20, decisions: 50, correct: 35 }),
    fakeReport({ endedAt: '2026-11-04T10:00:00.000Z', place: 1, won: true, prizeShare: 0.5, score: 90, difficulty: 'dificil', evLossBB: 4, evLossPer100: 8, decisions: 50, correct: 46, numPlayers: 6,
      leaks: [{ key: 'over_bluff', label: 'x', tip: 'y', count: 4, evLossBB: 2 }], style: { vpip: 0.3, pfr: 0.2, af: 3, wtsd: 0.35, hands: 20 }, handsPlayed: 20 }),
    fakeReport({ endedAt: '2026-11-05T10:00:00.000Z', place: 1, won: true, prizeShare: 1, score: 78, difficulty: 'pro', numPlayers: 3, evLossBB: 8, evLossPer100: 16, decisions: 50, correct: 38, handsPlayed: 30 }),
  ];
  const g = Coach.aggregate(reports);
  assert.equal(g.tournaments, 5); assert.equal(g.wins, 3); assert.equal(g.itm, 4); assert(Math.abs(g.itmRate - 0.8) < 1e-12);
  assert(Math.abs(g.avgPlace - (1 + 5 + 2 + 1 + 1) / 5) < 1e-12);
  // posición relativa: 0 = ganar, 1 = último → (0 + 4/5 + 1/5 + 0 + 0) / 5
  assert(Math.abs(g.avgPlacePct - 1.0 / 5) < 1e-12);
  // ROI: premio = prizeShare × jugadores × 100 por 100 de buy-in
  const prize = 0.5 * 600 + 0 + 0.3 * 600 + 0.5 * 600 + 1 * 300;
  assert(Math.abs(g.roi - (prize / 500 - 1)) < 1e-12, 'roi ' + g.roi);
  assert(Math.abs(g.avgScore - (82 + 50 + 66 + 90 + 78) / 5) < 1e-12 && g.bestScore === 90);
  assert.equal(g.totalDecisions, 250); assert(Math.abs(g.accuracy - (44 + 25 + 35 + 46 + 38) / 250) < 1e-12);
  assert(Math.abs(g.evLossPer100 - ((6 + 16 + 10 + 4 + 8) / 250) * 100) < 1e-9);
  assert.equal(g.handsPlayed, 60 + 40 + 40 + 20 + 30);
  assert.deepEqual(g.byDifficulty.normal, { n: 2, wins: 0, avgScore: 58, avgPlace: 3.5 });
  assert.deepEqual(g.byDifficulty.dificil, { n: 2, wins: 2, avgScore: 86, avgPlace: 1 });
  assert.equal(g.byDifficulty.pro.n, 1);
  // tendencia cronológica
  assert.deepEqual(g.trend.map((p) => p.i), [1, 2, 3, 4, 5]);
  assert.deepEqual(g.trend.map((p) => p.score), [50, 66, 82, 90, 78]);
  assert.deepEqual(g.trend.map((p) => p.place), [5, 2, 1, 1, 1]);
  assert(g.trend.every((p) => p.date && 'evLossPer100' in p && 'numPlayers' in p));
  // fugas acumuladas ordenadas por coste
  const lk = Object.fromEntries(g.leaks.map((l) => [l.key, l]));
  assert.equal(lk.missed_value.count, 2 + 3 * 3); assert.equal(lk.over_bluff.count, 5);
  assert.equal(lk.over_bluff.evLossBB, 7); assert.equal(lk.over_bluff.label, Coach.LEAKS.over_bluff.label);
  for (let i = 1; i < g.leaks.length; i++) assert(g.leaks[i - 1].evLossBB >= g.leaks[i].evLossBB);
  // estilo ponderado por manos (60, 40, 40, 20, 40): solo los que tienen style.hands
  const hs = [60, 40, 40, 20, 40];
  assert.equal(g.style.hands, 200);
  const vp = [0.2, 0.25, 0.25, 0.3, 0.25];
  assert(Math.abs(g.style.vpip - vp.reduce((a, v, i) => a + v * hs[i], 0) / 200) < 1e-9);
  for (const k of ['pfr', 'af', 'wtsd']) assert(Number.isFinite(g.style[k]));
  // rachas: orden cronológico 5(no) 2(itm) 1 1 1 → 3 victorias seguidas al final
  assert.equal(g.streaks.currentWin, 3); assert.equal(g.streaks.bestWin, 3); assert.equal(g.streaks.currentItm, 4); assert.equal(g.streaks.bestItm, 4);
  assert(Math.abs(g.recentScore - g.avgScore) < 1e-9);
});

t('aggregate: sin informes, uno solo, abandonos y dificultad personalizada', () => {
  const e = Coach.aggregate([]);
  assert.equal(e.tournaments, 0); assert.equal(e.wins, 0); assert.equal(e.roi, 0); assert.deepEqual(e.trend, []); assert.deepEqual(e.leaks, []); assert.equal(e.style, null);
  assert.deepEqual(Coach.aggregate(undefined).streaks, { currentWin: 0, bestWin: 0, currentItm: 0, bestItm: 0 });
  const one = Coach.aggregate([fakeReport({ difficulty: null, abandoned: true, itm: false, prizeShare: 0, place: 4 })]);
  assert.equal(one.tournaments, 1); assert(one.byDifficulty.personalizado && one.byDifficulty.personalizado.n === 1);
  assert(Math.abs(one.roi - -1) < 1e-12);
  // el mismo conjunto de informes en otro orden da lo mismo
  const a = fakeReport({ endedAt: '2026-11-01T10:00:00.000Z', score: 60 }), b = fakeReport({ endedAt: '2026-11-02T10:00:00.000Z', score: 80 });
  assert.deepEqual(Coach.aggregate([a, b]).trend.map((p) => p.score), Coach.aggregate([b, a]).trend.map((p) => p.score));
});

t('flujo completo: torneo real con game.js → informe y global', () => {
  let Game = null;
  try { Game = require('../src/game.js'); } catch (e) { Game = null; }
  if (!Game) { console.log('        (sin src/game.js: se omite)'); return; }
  const reports = [];
  for (let i = 0; i < 3; i++) {
    const rng = E.makeRng(40 + i);
    const bots = AI.makeBots(5, 'normal', rng);
    const cfg = { seed: 700 + i, numBots: 5, startStack: 1500, startBB: 20, blindSpeed: 'turbo', bots, hiddenProfiles: i === 1, difficulty: 'normal' };
    const session = new Coach.Session({ difficulty: 'normal', coachMode: 'siempre', hiddenProfiles: cfg.hiddenProfiles, numPlayers: 6, startStack: 1500, startBB: 20, blindSpeed: 'turbo', startedAt: new Date(Date.UTC(2026, 11, 1 + i)).toISOString() });
    const tour = new Game.Tournament(cfg, { decide: (view, seat) => AI.decide(view, seat, { rng, strict: true }) });
    let nd = 0;
    for (let g = 0; !tour.isOver() && g < 30000; g++) {
      const ev = tour.advance();
      if (!ev) break;
      if (ev.type === 'heroTurn') {
        const view = tour.getView(0);
        const an = AI.analyze(view, 0, { iters: 500, rng, useProfiles: !cfg.hiddenProfiles });
        const b = an.options.find((o) => o.key === an.bestKey);
        // el héroe de la prueba juega la mejor jugada y, una de cada cuatro veces, la peor sin llegar al all-in (para que no se acabe el torneo al instante)
        const worst = an.options.filter((o) => o.type !== 'allin').sort((x, y) => x.ev - y.ev)[0];
        const pick = nd++ % 4 === 3 && worst ? worst : b;
        session.recordDecision(an, { type: pick.type, to: pick.to }, view);
        tour.act(0, { type: pick.type, to: pick.to });
      }
    }
    const st = tour.getState();
    const r = Coach.buildReport(st, session, { endedAt: new Date(Date.UTC(2026, 11, 1 + i, 1)).toISOString(), abandoned: false, guesses: { 1: 'solido' } });
    assert.equal(r.place, st.heroPlace); assert(r.decisions >= 3 && r.score >= 0 && r.score <= 100 && r.opponents.length === 5);
    assert.equal(r.reading !== null, i === 1);
    assert(JSON.stringify(r).length < 60 * 1024);
    reports.push(r);
  }
  const g = Coach.aggregate(reports);
  // La tendencia y las medias de nota solo cuentan los informes con muestra suficiente (los provisionales quedan fuera)
  const counted = reports.filter((r) => !r.provisional && !r.abandoned);
  assert.equal(g.tournaments, 3); assert(g.totalDecisions >= 9 && g.trend.length === counted.length && g.scored === counted.length);
  assert(reports.every((r) => r.provisional === r.decisions < Coach.MIN_DECISIONS));
  console.log('        3 torneos reales: notas ' + reports.map((r) => r.grade.letter + ' ' + r.score).join(', ') + '; puestos ' + reports.map((r) => r.place).join(', '));
});

// ---------- Revisión: muestra mínima, juego pasivo, fugas y textos ----------
t('muestra mínima: con pocas decisiones el informe es provisional, sin letra y fuera de las medias', () => {
  const s = newSession();
  for (let i = 0; i < 3; i++) rec(s, 'utgTrash', { type: 'fold' });
  const r = Coach.buildReport(finalState({ heroPlace: 4, remaining: 4, places: [null, 6, 5, null, null, null] }), s, { endedAt: '2026-12-01T10:05:00.000Z', abandoned: true });
  assert.equal(r.provisional, true); assert.equal(r.grade.letter, '—'); assert(/Muestra corta/.test(r.verdict));
  const full = Coach.buildReport(finalState({ heroPlace: 2, remaining: 2, places: [null, 6, 5, 4, 3, 1] }), padToMinimum(newSession()), { endedAt: '2026-12-01T11:00:00.000Z', abandoned: false });
  assert.equal(full.provisional, false);
  const g = Coach.aggregate([Object.assign({}, r, { score: 100 }), Object.assign({}, full, { score: 60 }), Object.assign({}, full, { id: 'otro', score: 70, endedAt: '2026-12-02T11:00:00.000Z' })]);
  assert.equal(g.tournaments, 3); assert.equal(g.scored, 2);
  assert.equal(g.bestScore, 70); assert.equal(g.avgScore, 65); assert.equal(g.trend.length, 2);
  // los informes guardados antes de existir el campo se juzgan por su nº de decisiones
  const old = [{ id: 'a', score: 100, decisions: 3, place: 1, numPlayers: 6, prizeShare: 0.65 }, { id: 'b', score: 50, decisions: 80, place: 2, numPlayers: 6, prizeShare: 0.35 }];
  assert.equal(Coach.aggregate(old).avgScore, 50);
});

t('retirarse siempre no da buena nota: con VPIP bajo la nota queda limitada a E', () => {
  const s = padToMinimum(newSession());
  const st = finalState({ heroPlace: 3, remaining: 3, places: [null, 6, 5, null, 4, 1], heroStats: { hands: 40, vpip: 1, pfr: 0, sawFlop: 1, wtsd: 0, wsd: 0, postBets: 0, postCalls: 0 } });
  const r = Coach.buildReport(st, s, { endedAt: '2026-12-01T10:41:30.000Z', abandoned: false });
  assert.equal(r.passive, true); assert(r.score <= 49, 'nota ' + r.score); assert.equal(r.grade.letter, 'E'); assert(/pocas manos/.test(r.verdict));
  const normal = Coach.buildReport(finalState({ heroPlace: 3, remaining: 3, places: [null, 6, 5, null, 4, 1] }), padToMinimum(newSession()), { endedAt: '2026-12-01T10:41:30.000Z', abandoned: false });
  assert.equal(normal.passive, false); assert(normal.score > 49);
});

t('una apertura preflop con EV negativo es «Entras con demasiadas manos», no un farol; y un farol con EV positivo no es fuga', () => {
  const v = SPOTS.utgTrash(), an = analyze(v);
  const d = newSession().recordDecision(an, { type: 'raise', to: 60 }, v);
  assert(!d.correct && d.chosenEV < 0 && d.leak === 'preflop_loose', JSON.stringify([d.correct, d.chosenEV, d.leak]));
  assert(!/Faroleas/.test(Coach.LEAKS[d.leak].label));
  // postflop: apostar 1/3 con una mano en el límite donde pasar es algo mejor (EV elegido positivo): sin fuga de farol
  const vr = SPOTS.flushDrawFree(), ar = analyze(vr);
  const dr = newSession().recordDecision(ar, { type: 'bet', to: Math.round(vr.pot * 0.2) }, vr);
  assert(dr.leak !== 'over_bluff' || dr.chosenEV < 0, 'over_bluff con EV positivo: ' + JSON.stringify([dr.leak, dr.chosenEV]));
});

t('la explicación de pagar sin equity suficiente cita los números reales', () => {
  const v = SPOTS.airRiver(), an = analyze(v);
  const d = newSession().recordDecision(an, { type: 'call' }, v);
  assert(d.leak === 'call_too_loose' && d.equity < d.potOdds, JSON.stringify([d.leak, d.equity, d.potOdds]));
  assert(/^Pagaste con \d+ % de equity cuando necesitabas \d+ %/.test(d.why), d.why);
});

console.log('coach OK', groups, 'grupos');
