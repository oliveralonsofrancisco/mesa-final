// Genera test/fixtures/report-1..4.json y global.json con la forma del contrato (SPEC: coach.js).
// Las cuentas (score, accuracy, agregados) salen de las fórmulas del contrato; las manos y situaciones son inventadas pero plausibles.
// Uso: node test/make-fixtures.js
const fs = require('fs');
const path = require('path');
const E = require('../src/engine.js');
const P = (s) => (s ? E.parseCards(s) : []);
const OUT = path.join(__dirname, 'fixtures');

const LEAKS = {
  fold_too_much: ['Te retiras demasiado', 'Cuando el bote te ofrece buenas cuotas y tienes proyecto o pareja con equity, pagar o subir vale más que tirar la mano.'],
  call_too_loose: ['Pagas sin equity suficiente', 'Compara siempre tu equity con la que exige el bote: pagar con menos es regalar fichas, sobre todo en el river.'],
  missed_value: ['Pierdes valor con manos fuertes', 'Con una mano fuerte apuesta o sube: pasar o pagar deja que los rivales vean cartas gratis y no te paguen lo que podrían.'],
  over_bluff: ['Faroleas con EV negativo', 'Un farol solo rinde si se retiran con la frecuencia suficiente. Contra rivales que pagan mucho, renuncia a la mano.'],
  passive_draw: ['Juegas los proyectos en pasivo', 'Con un proyecto fuerte, subir añade fold equity: pagar a secas desperdicia esa vía de ganar el bote.'],
  bad_sizing: ['Tamaños de apuesta mal elegidos', 'El tipo de jugada era correcto, pero el tamaño no: ajústalo al tablero y a lo que quieres que pague el rival.'],
  preflop_loose: ['Juegas demasiadas manos antes del flop', 'Desde posición temprana el rango debe ser estrecho. Las manos débiles fuera de posición cuestan fichas en cada calle.'],
  preflop_tight: ['Eres demasiado tight antes del flop', 'Con pocas ciegas y en posición tardía conviene abrir más manos: te dejas robar demasiadas ciegas.'],
};
const VERDICTS = {
  'A+': 'Nivel de mesa final: casi todas tus decisiones fueron las que habría tomado el coach.',
  A: 'Juego sólido y muy consistente. Pulir un par de fugas te acerca a la élite.',
  B: 'Buen torneo: las bases son correctas, pero algunas decisiones caras te frenaron.',
  C: 'Juego aceptable con fugas claras. Corrige primero los errores caros de este informe.',
  D: 'Se te escaparon demasiadas fichas de EV. Vuelve a la base: pot odds y rangos de apertura.',
  E: 'Torneo muy irregular. Repasa las herramientas y juega con el coach siempre visible.',
};
const gradeOf = (sc) => (sc >= 90 ? 'A+' : sc >= 80 ? 'A' : sc >= 70 ? 'B' : sc >= 60 ? 'C' : sc >= 50 ? 'D' : 'E');
const prizeTable = (n) => (n <= 3 ? [1] : n <= 6 ? [0.65, 0.35] : [0.5, 0.3, 0.2]);
const round1 = (x) => Math.round(x * 10) / 10;

// Decisión a partir de opciones [label, evBB, type?, to?]
function decision(o) {
  const options = o.options.map(([label, evBB, type, to]) => (type ? { label, evBB, type, to } : { label, evBB }));
  const best = options.reduce((a, b) => (b.evBB > a.evBB ? b : a));
  const chosen = options.find((x) => x.label === o.chosen[0]);
  const lossBB = Math.max(0, best.evBB - chosen.evBB);
  const potOdds = o.toCall > 0 ? o.toCall / (o.pot + o.toCall) : 0;
  return {
    handNo: o.handNo, level: o.level, bb: o.bb, street: o.street, position: o.position,
    hole: P(o.hole), board: P(o.board), pot: o.pot, toCall: o.toCall, stackBB: o.stackBB, equity: o.equity,
    potOdds: Math.round(potOdds * 1000) / 1000,
    chosen: { type: o.chosen[1], to: o.chosen[2] || 0, label: o.chosen[3] || chosen.label },
    chosenEV: Math.round(chosen.evBB * o.bb), bestEV: Math.round(best.evBB * o.bb), bestLabel: best.label, bestType: o.bestType,
    evLoss: Math.round(lossBB * o.bb), evLossBB: round1(lossBB), correct: lossBB < 0.1,
    leak: o.leak || null, hintUsed: !!o.hint, options,
  };
}

// Historial de fichas: camino aleatorio con semilla que acaba en `end`
function chips(seed, hands, start, end, peakAt, peak) {
  const rng = E.makeRng(seed), pts = [{ handNo: 0, stack: start }];
  let cur = start;
  for (let i = 1; i <= hands; i++) {
    const t = i / hands;
    const target = peak && peakAt ? (t < peakAt ? start + (peak - start) * (t / peakAt) : peak + (end - peak) * ((t - peakAt) / (1 - peakAt))) : start + (end - start) * t;
    cur = cur + (target - cur) * 0.45 + (rng() - 0.5) * start * 0.34;
    cur = Math.max(end === 0 ? 40 : 60, Math.round(cur / 10) * 10);
    pts.push({ handNo: i, stack: i === hands ? end : cur });
  }
  return pts;
}

function build(c) {
  const decisions = Object.values(c.byStreet).reduce((a, b) => a + b.n, 0);
  const correct = Object.values(c.byStreet).reduce((a, b) => a + b.correct, 0);
  const evLossBB = round1(Object.values(c.byStreet).reduce((a, b) => a + b.evLossBB, 0));
  const accuracy = correct / decisions, per100 = (evLossBB / decisions) * 100;
  const score = Math.max(0, Math.min(100, Math.round(100 * (0.5 * accuracy + 0.5 * Math.exp(-per100 / 90)))));
  const grade = gradeOf(score);
  const table = prizeTable(c.numPlayers);
  const prizeShare = !c.abandoned || c.place <= table.length ? table[c.place - 1] || 0 : 0;
  const started = new Date(c.startedAt);
  return {
    id: c.id, version: 1, startedAt: c.startedAt, endedAt: new Date(started.getTime() + c.durationSec * 1000).toISOString(), durationSec: c.durationSec,
    difficulty: c.difficulty, coachMode: c.coachMode, hiddenProfiles: c.hiddenProfiles, numPlayers: c.numPlayers, startStack: c.startStack, startBB: c.startBB, blindSpeed: c.blindSpeed,
    place: c.place, won: c.place === 1 && !c.abandoned, itm: prizeShare > 0, prizeShare, abandoned: !!c.abandoned, handsPlayed: c.handsPlayed,
    decisions, correct, accuracy: Math.round(accuracy * 1000) / 1000, evLossTotal: Math.round(evLossBB * c.startBB * 2), evLossBB, evLossPer100: round1(per100),
    score, grade, verdict: VERDICTS[grade],
    byStreet: c.byStreet, byAction: c.byAction,
    leaks: c.leaks.map(([key, count, ev]) => ({ key, label: LEAKS[key][0], tip: LEAKS[key][1], count, evLossBB: ev })).sort((a, b) => b.evLossBB - a.evLossBB),
    topMistakes: c.mistakes.map(decision).sort((a, b) => b.evLossBB - a.evLossBB),
    bestPlays: c.best.map(decision),
    style: c.style, chipHistory: c.chipHistory, opponents: c.opponents, reading: c.reading || null, hintsUsed: c.hintsUsed || 0,
  };
}

const opp = (seat, name, profile, skill, place, vpip, pfr, af, hands) => ({ seat, name, profile, skill, place, vpip, pfr, af, hands });

// ---------- Informe 1: Normal, 6 jugadores, 3º ----------
const r1 = build({
  id: 'mf-20261124-1910', startedAt: '2026-11-24T18:10:00.000Z', durationSec: 1385, difficulty: 'normal', coachMode: 'peticion', hiddenProfiles: true,
  numPlayers: 6, startStack: 1500, startBB: 20, blindSpeed: 'turbo', place: 3, handsPlayed: 41, hintsUsed: 4,
  byStreet: { preflop: { n: 31, correct: 26, evLossBB: 3.4 }, flop: { n: 20, correct: 14, evLossBB: 7.1 }, turn: { n: 13, correct: 8, evLossBB: 5.2 }, river: { n: 8, correct: 6, evLossBB: 5.9 } },
  byAction: { fold: { n: 24, correct: 20, evLossBB: 2.7 }, check: { n: 14, correct: 12, evLossBB: 3.1 }, call: { n: 16, correct: 10, evLossBB: 8.9 }, bet: { n: 8, correct: 6, evLossBB: 2.4 }, raise: { n: 7, correct: 5, evLossBB: 3.9 }, allin: { n: 3, correct: 1, evLossBB: 0.6 } },
  leaks: [['call_too_loose', 5, 9.3], ['missed_value', 4, 4.8], ['over_bluff', 2, 3.4], ['fold_too_much', 3, 2.6], ['preflop_loose', 4, 1.5]],
  mistakes: [
    { handNo: 31, level: 6, bb: 120, street: 'river', position: 'BTN', hole: 'Kc Qh', board: 'Qd 8s 3c 7h 2d', pot: 2600, toCall: 900, stackBB: 24.3, equity: 0.12, leak: 'call_too_loose',
      options: [['Retirarse', 0], ['Pagar 900', -4.0], ['All-in 2.916', -9.4]], chosen: ['Pagar 900', 'call'], bestType: 'fold' },
    { handNo: 36, level: 6, bb: 120, street: 'river', position: 'BTN', hole: '7s 6s', board: 'Ac Kd 2h 9c 3d', pot: 1500, toCall: 0, stackBB: 17, equity: 0.04, leak: 'over_bluff', hint: true,
      options: [['Pasar', 0], ['Apostar 33 % bote', -1.0], ['Apostar 66 % bote', -3.9], ['Apostar 100 % bote', -5.1], ['All-in 2.040', -6.5]], chosen: ['Apostar 66 % bote', 'bet', 990], bestType: 'check' },
    { handNo: 22, level: 4, bb: 60, street: 'turn', position: 'CO', hole: 'Ah Ad', board: 'Kc 7d 2s 9h', pot: 420, toCall: 0, stackBB: 38, equity: 0.86, leak: 'missed_value',
      options: [['Pasar', 5.4], ['Apostar 33 % bote', 6.7], ['Apostar 66 % bote', 8.3], ['Apostar 100 % bote', 8.0], ['All-in 2.280', 5.1]], chosen: ['Pasar', 'check'], bestType: 'bet' },
    { handNo: 12, level: 3, bb: 40, street: 'flop', position: 'BB', hole: 'Kd Jd', board: 'Ts 9d 4c', pot: 340, toCall: 100, stackBB: 31, equity: 0.41, leak: 'fold_too_much',
      options: [['Retirarse', 0], ['Pagar 100', 1.3], ['Subir a 300', 2.1], ['All-in 1.240', -3.2]], chosen: ['Retirarse', 'fold'], bestType: 'raise' },
    { handNo: 7, level: 2, bb: 30, street: 'preflop', position: 'UTG', hole: '9h 3c', board: '', pot: 45, toCall: 30, stackBB: 50, equity: 0.3, leak: 'preflop_loose',
      options: [['Retirarse', 0], ['Pagar 30', -0.5], ['Subir a 90', -1.3], ['All-in 1.500', -5.8]], chosen: ['Subir a 90', 'raise', 90], bestType: 'fold' },
  ],
  best: [
    { handNo: 33, level: 6, bb: 120, street: 'river', position: 'SB', hole: 'Ac Qd', board: 'Qs Jh 9s 2d 5s', pot: 1900, toCall: 1100, stackBB: 21, equity: 0.18,
      options: [['Retirarse', 0], ['Pagar 1.100', -4.1], ['All-in 2.520', -9.0]], chosen: ['Retirarse', 'fold'], bestType: 'fold' },
    { handNo: 25, level: 5, bb: 80, street: 'turn', position: 'BB', hole: 'Th 9h', board: '8h 7d 2h Kc', pot: 900, toCall: 300, stackBB: 33, equity: 0.47,
      options: [['Retirarse', 0], ['Pagar 300', 2.6], ['Subir a 840', 1.9], ['All-in 2.640', -1.2]], chosen: ['Pagar 300', 'call'], bestType: 'call' },
    { handNo: 17, level: 3, bb: 40, street: 'flop', position: 'BTN', hole: 'Jc Js', board: 'Jd 6h 3c', pot: 240, toCall: 0, stackBB: 36, equity: 0.97,
      options: [['Pasar', 2.4], ['Apostar 33 % bote', 3.5], ['Apostar 66 % bote', 5.1], ['Apostar 100 % bote', 4.4], ['All-in 1.440', 2.0]], chosen: ['Apostar 66 % bote', 'bet', 160], bestType: 'bet' },
  ],
  style: { vpip: 0.31, pfr: 0.12, af: 1.4, wtsd: 0.27, wsd: 0.46, hands: 41 },
  chipHistory: chips(11, 41, 1500, 0, 0.6, 3300),
  opponents: [
    opp(1, 'Nacho_88', 'agresivo', 0.55, 1, 0.38, 0.27, 3.1, 41), opp(2, 'LaDoctora', 'solido', 0.62, 2, 0.22, 0.17, 2.2, 41),
    opp(3, 'ElTiburon', 'agresivo', 0.48, 4, 0.35, 0.25, 2.9, 38), opp(4, 'Pau.Pocket', 'pasivo', 0.4, 5, 0.47, 0.08, 0.7, 29), opp(5, 'RiverRat', 'pasivo', 0.35, 6, 0.5, 0.09, 0.8, 22),
  ],
  reading: { guesses: { 1: 'agresivo', 2: 'solido', 3: 'pasivo', 4: null, 5: 'pasivo' }, correct: 3, total: 5 },
});

// ---------- Informe 2: Difícil, 9 jugadores, campeón ----------
const r2 = build({
  id: 'mf-20261127-2230', startedAt: '2026-11-27T20:30:00.000Z', durationSec: 3120, difficulty: 'dificil', coachMode: 'siempre', hiddenProfiles: false,
  numPlayers: 9, startStack: 3000, startBB: 50, blindSpeed: 'rapido', place: 1, handsPlayed: 96,
  byStreet: { preflop: { n: 62, correct: 56, evLossBB: 3.9 }, flop: { n: 41, correct: 34, evLossBB: 5.2 }, turn: { n: 27, correct: 21, evLossBB: 4.1 }, river: { n: 18, correct: 13, evLossBB: 4.6 } },
  byAction: { fold: { n: 45, correct: 42, evLossBB: 1.9 }, check: { n: 28, correct: 24, evLossBB: 2.2 }, call: { n: 30, correct: 24, evLossBB: 5.5 }, bet: { n: 22, correct: 19, evLossBB: 3.1 }, raise: { n: 17, correct: 13, evLossBB: 4.0 }, allin: { n: 6, correct: 2, evLossBB: 1.1 } },
  leaks: [['bad_sizing', 6, 5.4], ['missed_value', 3, 4.1], ['call_too_loose', 3, 4.2], ['passive_draw', 2, 2.5], ['fold_too_much', 1, 1.6]],
  mistakes: [
    { handNo: 71, level: 8, bb: 200, street: 'river', position: 'BB', hole: 'Jh Th', board: 'Kd 4c 2s 9d 3h', pot: 1560, toCall: 480, stackBB: 36, equity: 0.09, leak: 'call_too_loose',
      options: [['Retirarse', 0, 'fold'], ['Pagar 480', -3.1, 'call'], ['Subir a 1.500', -6.4, 'raise', 1500]], chosen: ['Pagar 480', 'call'], bestType: 'fold' },
    { handNo: 58, level: 7, bb: 150, street: 'river', position: 'CO', hole: 'As Kc', board: 'Ah 7d 7c 2s Kd', pot: 1100, toCall: 0, stackBB: 44, equity: 0.92, leak: 'missed_value',
      options: [['Pasar', 3.3, 'check'], ['Apostar 33 % bote', 4.9, 'bet', 360], ['Apostar 66 % bote', 5.8, 'bet', 730], ['Apostar 100 % bote', 5.0, 'bet', 1100]], chosen: ['Pasar', 'check'], bestType: 'bet' },
    { handNo: 44, level: 6, bb: 120, street: 'flop', position: 'BTN', hole: 'Qh Qd', board: 'Js 8c 3h', pot: 600, toCall: 0, stackBB: 41, equity: 0.78, leak: 'bad_sizing',
      options: [['Pasar', 4.2, 'check'], ['Apostar 33 % bote', 6.1, 'bet', 200], ['Apostar 66 % bote', 5.8, 'bet', 400], ['Apostar 100 % bote', 3.9, 'bet', 600]], chosen: ['Apostar 100 % bote', 'bet', 600], bestType: 'bet' },
    { handNo: 30, level: 5, bb: 100, street: 'flop', position: 'BB', hole: 'Ah 5h', board: 'Kh 9h 2c', pot: 600, toCall: 150, stackBB: 38, equity: 0.44, leak: 'passive_draw', hint: true,
      options: [['Retirarse', 0, 'fold'], ['Pagar 150', 2.1, 'call'], ['Subir a 450', 3.6, 'raise', 450], ['All-in 3.800', 0.9, 'allin', 3800]], chosen: ['Pagar 150', 'call'], bestType: 'raise' },
  ],
  best: [
    { handNo: 80, level: 8, bb: 200, street: 'river', position: 'SB', hole: 'Kd Jd', board: 'Qh Jc 6d 2s 6c', pot: 2100, toCall: 700, stackBB: 40, equity: 0.31,
      options: [['Retirarse', 0, 'fold'], ['Pagar 700', 1.9, 'call'], ['All-in 8.000', -7.5, 'allin', 8000]], chosen: ['Pagar 700', 'call'], bestType: 'call' },
    { handNo: 52, level: 6, bb: 120, street: 'flop', position: 'UTG', hole: 'Ac Tc', board: 'Ks Kd 9h', pot: 1100, toCall: 520, stackBB: 33, equity: 0.22,
      options: [['Retirarse', 0, 'fold'], ['Pagar 520', -1.8, 'call'], ['Subir a 1.500', -4.4, 'raise', 1500]], chosen: ['Retirarse', 'fold'], bestType: 'fold' },
    { handNo: 39, level: 5, bb: 100, street: 'turn', position: 'BTN', hole: 'Jh Th', board: '9h 8d 2h Kc', pot: 1000, toCall: 0, stackBB: 45, equity: 0.54,
      options: [['Pasar', 4.6, 'check'], ['Apostar 66 % bote', 6.4, 'bet', 660], ['Apostar 100 % bote', 7.8, 'bet', 1000], ['All-in 4.500', 5.5, 'allin', 4500]], chosen: ['Apostar 100 % bote', 'bet', 1000], bestType: 'bet' },
  ],
  style: { vpip: 0.23, pfr: 0.17, af: 2.7, wtsd: 0.28, wsd: 0.53, hands: 96 },
  chipHistory: chips(27, 96, 3000, 27000, 0.5, 9200),
  opponents: [
    opp(1, 'Marga_AA', 'solido', 0.78, 2, 0.21, 0.16, 2.1, 80), opp(2, 'Mister_K', 'agresivo', 0.7, 3, 0.37, 0.29, 3.4, 77), opp(3, 'ZeroFold', 'pasivo', 0.66, 4, 0.46, 0.09, 0.8, 71),
    opp(4, 'Cuco', 'agresivo', 0.72, 5, 0.34, 0.26, 2.9, 64), opp(5, 'PocketSniper', 'solido', 0.8, 6, 0.2, 0.15, 2.0, 59), opp(6, 'LaDoctora', 'solido', 0.74, 7, 0.23, 0.17, 2.3, 48),
    opp(7, 'Nacho_88', 'agresivo', 0.68, 8, 0.4, 0.3, 3.2, 40), opp(8, 'RiverRat', 'pasivo', 0.64, 9, 0.52, 0.1, 0.7, 30),
  ],
});

// ---------- Informe 3: Pro, 4 jugadores, 4º, modo examen ----------
const r3 = build({
  id: 'mf-20261129-1305', startedAt: '2026-11-29T12:05:00.000Z', durationSec: 640, difficulty: 'pro', coachMode: 'examen', hiddenProfiles: true,
  numPlayers: 4, startStack: 1500, startBB: 20, blindSpeed: 'normal', place: 4, handsPlayed: 17,
  byStreet: { preflop: { n: 12, correct: 8, evLossBB: 4.9 }, flop: { n: 8, correct: 4, evLossBB: 8.1 }, turn: { n: 4, correct: 2, evLossBB: 4.3 }, river: { n: 2, correct: 1, evLossBB: 2.2 } },
  byAction: { fold: { n: 8, correct: 6, evLossBB: 1.8 }, check: { n: 3, correct: 3, evLossBB: 0 }, call: { n: 7, correct: 3, evLossBB: 8.4 }, bet: { n: 3, correct: 1, evLossBB: 3.2 }, raise: { n: 3, correct: 2, evLossBB: 2.1 }, allin: { n: 2, correct: 0, evLossBB: 4.0 } },
  leaks: [['call_too_loose', 3, 7.9], ['over_bluff', 2, 5.6], ['preflop_loose', 5, 4.2], ['fold_too_much', 1, 1.8]],
  mistakes: [
    { handNo: 14, level: 3, bb: 40, street: 'flop', position: 'BB', hole: 'Td 8d', board: 'Ac Kh 4s', pot: 360, toCall: 240, stackBB: 22, equity: 0.17, leak: 'call_too_loose',
      options: [['Retirarse', 0, 'fold'], ['Pagar 240', -3.2, 'call'], ['All-in 880', -6.4, 'allin', 880]], chosen: ['Pagar 240', 'call'], bestType: 'fold' },
    { handNo: 16, level: 3, bb: 40, street: 'turn', position: 'SB', hole: '8c 7c', board: 'Ad Kh 4s Jd', pot: 780, toCall: 0, stackBB: 17, equity: 0.06, leak: 'over_bluff',
      options: [['Pasar', 0, 'check'], ['Apostar 33 % bote', -1.8, 'bet', 260], ['Apostar 66 % bote', -3.6, 'bet', 520], ['All-in 680', -4.2, 'allin', 680]], chosen: ['Apostar 66 % bote', 'bet', 520], bestType: 'check' },
    { handNo: 17, level: 3, bb: 40, street: 'preflop', position: 'UTG', hole: 'Qd 7c', board: '', pot: 90, toCall: 0, stackBB: 12.5, equity: 0.34, leak: 'preflop_loose',
      options: [['Retirarse', 0, 'fold'], ['All-in 500', -2.6, 'allin', 500]], chosen: ['All-in 500', 'allin', 500], bestType: 'fold' },
    { handNo: 9, level: 2, bb: 30, street: 'river', position: 'CO', hole: 'Ks 9s', board: '9d 6h 2c Jc 3d', pot: 700, toCall: 420, stackBB: 36, equity: 0.2, leak: 'call_too_loose',
      options: [['Retirarse', 0, 'fold'], ['Pagar 420', -2.4, 'call'], ['Subir a 1.260', -6.0, 'raise', 1260]], chosen: ['Pagar 420', 'call'], bestType: 'fold' },
    { handNo: 5, level: 1, bb: 20, street: 'preflop', position: 'MP', hole: 'Js 4s', board: '', pot: 30, toCall: 20, stackBB: 75, equity: 0.31, leak: 'preflop_loose',
      options: [['Retirarse', 0, 'fold'], ['Pagar 20', -0.6, 'call'], ['Subir a 60', -1.4, 'raise', 60]], chosen: ['Pagar 20', 'call'], bestType: 'fold' },
  ],
  best: [
    { handNo: 11, level: 2, bb: 30, street: 'flop', position: 'BTN', hole: 'Kh Qh', board: 'Jh Th 4c', pot: 300, toCall: 0, stackBB: 48, equity: 0.62,
      options: [['Pasar', 4.0, 'check'], ['Apostar 66 % bote', 6.2, 'bet', 200], ['Apostar 100 % bote', 6.9, 'bet', 300], ['All-in 1.450', 5.9, 'allin', 1450]], chosen: ['Apostar 100 % bote', 'bet', 300], bestType: 'bet' },
  ],
  style: { vpip: 0.41, pfr: 0.1, af: 1.0, wtsd: 0.3, wsd: 0.33, hands: 17 },
  chipHistory: chips(5, 17, 1500, 0, 0, 0),
  opponents: [opp(1, 'PocketSniper', 'solido', 0.93, 1, 0.24, 0.19, 2.4, 17), opp(2, 'Mister_K', 'agresivo', 0.9, 2, 0.36, 0.3, 3.6, 17), opp(3, 'Marga_AA', 'solido', 0.88, 3, 0.21, 0.17, 2.1, 17)],
  reading: { guesses: { 1: 'agresivo', 2: 'agresivo', 3: null }, correct: 1, total: 3 },
});

// ---------- Informe 4: Principiante, 3 jugadores, abandonado en 2º ----------
const r4 = build({
  id: 'mf-20261201-2340', startedAt: '2026-12-01T21:40:00.000Z', durationSec: 1210, difficulty: 'principiante', coachMode: 'peticion', hiddenProfiles: false,
  numPlayers: 3, startStack: 1500, startBB: 20, blindSpeed: 'turbo', place: 2, abandoned: true, handsPlayed: 33, hintsUsed: 6,
  byStreet: { preflop: { n: 24, correct: 22, evLossBB: 1.2 }, flop: { n: 15, correct: 12, evLossBB: 3.4 }, turn: { n: 10, correct: 8, evLossBB: 2.6 }, river: { n: 6, correct: 4, evLossBB: 2.7 } },
  byAction: { fold: { n: 17, correct: 16, evLossBB: 0.6 }, check: { n: 11, correct: 10, evLossBB: 0.8 }, call: { n: 12, correct: 9, evLossBB: 3.9 }, bet: { n: 8, correct: 6, evLossBB: 2.2 }, raise: { n: 5, correct: 4, evLossBB: 1.6 }, allin: { n: 2, correct: 1, evLossBB: 0.8 } },
  leaks: [['call_too_loose', 3, 3.9], ['passive_draw', 2, 2.7], ['bad_sizing', 2, 2.0], ['fold_too_much', 1, 1.3]],
  mistakes: [
    { handNo: 27, level: 5, bb: 80, street: 'turn', position: 'BB', hole: '9c 8c', board: 'Kc 6c 2d Qs', pot: 800, toCall: 400, stackBB: 22, equity: 0.19, leak: 'call_too_loose',
      options: [['Retirarse', 0, 'fold'], ['Pagar 400', -1.9, 'call'], ['All-in 1.760', -3.8, 'allin', 1760]], chosen: ['Pagar 400', 'call'], bestType: 'fold' },
    { handNo: 19, level: 4, bb: 60, street: 'flop', position: 'BTN', hole: 'Ah Th', board: '9h 5h 3c', pot: 540, toCall: 180, stackBB: 28, equity: 0.4, leak: 'passive_draw', hint: true,
      options: [['Retirarse', 0, 'fold'], ['Pagar 180', 1.1, 'call'], ['Subir a 540', 2.6, 'raise', 540]], chosen: ['Pagar 180', 'call'], bestType: 'raise' },
    { handNo: 30, level: 6, bb: 120, street: 'river', position: 'SB', hole: 'Jd Jc', board: '4s 9d Kh 3c 2d', pot: 1300, toCall: 0, stackBB: 19, equity: 0.55, leak: 'bad_sizing',
      options: [['Pasar', 1.9, 'check'], ['Apostar 33 % bote', 2.4, 'bet', 430], ['Apostar 66 % bote', 3.1, 'bet', 860], ['Apostar 100 % bote', 1.6, 'bet', 1300]], chosen: ['Apostar 100 % bote', 'bet', 1300], bestType: 'bet' },
  ],
  best: [
    { handNo: 21, level: 4, bb: 60, street: 'preflop', position: 'SB', hole: 'Ks Jc', board: '', pot: 180, toCall: 120, stackBB: 20, equity: 0.46,
      options: [['Retirarse', 0, 'fold'], ['Pagar 120', 0.4, 'call'], ['All-in 1.200', 1.3, 'allin', 1200]], chosen: ['All-in 1.200', 'allin', 1200], bestType: 'allin' },
    { handNo: 24, level: 4, bb: 60, street: 'turn', position: 'BB', hole: 'Qh Td', board: 'Qc 8s 5d Ah', pot: 640, toCall: 320, stackBB: 24, equity: 0.17,
      options: [['Retirarse', 0, 'fold'], ['Pagar 320', -2.3, 'call'], ['Subir a 960', -4.9, 'raise', 960]], chosen: ['Retirarse', 'fold'], bestType: 'fold' },
  ],
  style: { vpip: 0.27, pfr: 0.2, af: 2.3, wtsd: 0.24, wsd: 0.5, hands: 33 },
  chipHistory: chips(41, 33, 1500, 1850, 0.7, 2300),
  opponents: [opp(1, 'Cuco', 'pasivo', 0.22, 1, 0.48, 0.07, 0.6, 33), opp(2, 'Pau.Pocket', 'agresivo', 0.18, 3, 0.4, 0.24, 2.7, 33)],
});

const reports = [r1, r2, r3, r4];

// ---------- Global (aggregate del contrato) ----------
function aggregate(list) {
  const n = list.length, sum = (f) => list.reduce((a, r) => a + f(r), 0);
  const decisions = sum((r) => r.decisions), evLoss = sum((r) => r.evLossBB), hands = sum((r) => r.handsPlayed);
  const prizes = sum((r) => r.prizeShare * r.numPlayers * 100); // premio = fracción del bote (numPlayers x 100)
  const byDifficulty = {};
  for (const r of list) {
    const d = (byDifficulty[r.difficulty] = byDifficulty[r.difficulty] || { n: 0, wins: 0, scoreSum: 0, placeSum: 0 });
    d.n++; d.wins += r.won ? 1 : 0; d.scoreSum += r.score; d.placeSum += r.place;
  }
  for (const k of Object.keys(byDifficulty)) { const d = byDifficulty[k]; byDifficulty[k] = { n: d.n, wins: d.wins, avgScore: round1(d.scoreSum / d.n), avgPlace: round1(d.placeSum / d.n) }; }
  const leakMap = {};
  for (const r of list) for (const l of r.leaks) {
    const a = (leakMap[l.key] = leakMap[l.key] || { key: l.key, label: l.label, tip: l.tip, count: 0, evLossBB: 0 });
    a.count += l.count; a.evLossBB = round1(a.evLossBB + l.evLossBB);
  }
  const weighted = (k) => sum((r) => r.style[k] * r.style.hands) / sum((r) => r.style.hands);
  return {
    tournaments: n, wins: sum((r) => (r.won ? 1 : 0)), itm: sum((r) => (r.itm ? 1 : 0)), itmRate: sum((r) => (r.itm ? 1 : 0)) / n,
    avgPlace: round1(sum((r) => r.place) / n), avgPlacePct: Math.round(sum((r) => r.place / r.numPlayers) / n * 1000) / 1000,
    roi: Math.round((prizes / (n * 100) - 1) * 1000) / 1000, // buy-in ficticio de 100 por torneo
    avgScore: round1(sum((r) => r.score) / n), bestScore: Math.max(...list.map((r) => r.score)),
    totalDecisions: decisions, accuracy: Math.round(sum((r) => r.correct) / decisions * 1000) / 1000, evLossPer100: round1(evLoss / decisions * 100), handsPlayed: hands,
    byDifficulty,
    trend: list.map((r, i) => ({ i: i + 1, date: r.endedAt, score: r.score, evLossPer100: r.evLossPer100, place: r.place, numPlayers: r.numPlayers })),
    leaks: Object.values(leakMap).sort((a, b) => b.evLossBB - a.evLossBB),
    style: { vpip: Math.round(weighted('vpip') * 1000) / 1000, pfr: Math.round(weighted('pfr') * 1000) / 1000, af: round1(weighted('af')), wtsd: Math.round(weighted('wtsd') * 1000) / 1000 },
    streaks: { currentWin: 0, bestWin: 1 },
  };
}
const g = aggregate(reports);

fs.mkdirSync(OUT, { recursive: true });
reports.forEach((r, i) => fs.writeFileSync(path.join(OUT, `report-${i + 1}.json`), JSON.stringify(r, null, 1)));
fs.writeFileSync(path.join(OUT, 'global.json'), JSON.stringify(g, null, 1));
console.log(reports.map((r) => `${r.id}: ${r.place}º de ${r.numPlayers}, nota ${r.score} (${r.grade}), acc ${r.accuracy}, EV/100 ${r.evLossPer100}`).join('\n'));
console.log('global:', JSON.stringify({ n: g.tournaments, wins: g.wins, itm: g.itm, roi: g.roi, avgScore: g.avgScore, acc: g.accuracy, ev100: g.evLossPer100, style: g.style }));
