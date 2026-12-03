// node test/ai.test.js — bots (decide), coach (analyze/evOfAction), makeBots y observedProfile
const assert = require('assert');
const { E, makeView, illegalReason, ZERO_STATS } = require('./ai-helpers.js');
require('../src/ai.js');
const AI = globalThis.PK.AI;

let groups = 0;
const t = (name, fn) => {
  const t0 = process.hrtime.bigint();
  fn();
  groups++;
  console.log('  ok  ' + name + ' (' + (Number(process.hrtime.bigint() - t0) / 1e6).toFixed(0) + ' ms)');
};
const ms = (fn) => { const t0 = process.hrtime.bigint(); const r = fn(); return [Number(process.hrtime.bigint() - t0) / 1e6, r]; };
const best = (an) => an.options.find((o) => o.key === an.bestKey);
const opt = (an, key) => an.options.find((o) => o.key === key);
const A = (view, seat, o) => AI.analyze(view, seat === undefined ? view.toAct : seat, Object.assign({ iters: 3000 }, o));
const act = (seat, street, type, amount, to, pot, toCall) => ({ seat, street, type, amount, to, pot, toCall });

// ---------- Escenarios de sanidad del coach ----------
const UTG6 = (hole) => makeView({ n: 6, button: 3, hole, players: [{}, {}, {}, {}, { bet: 10 }, { bet: 20 }] }); // héroe (asiento 0) en UTG, nadie ha abierto

t('AA en UTG sin abrir: la mejor opción es subir', () => {
  const an = A(UTG6('Ah Ad'));
  assert.equal(an.position, 'UTG');
  assert.equal(best(an).type, 'raise', 'mejor = ' + best(an).label);
  assert(best(an).evBB > 2, 'EV ' + best(an).evBB);
  assert(opt(an, 'fold').ev === 0 && opt(an, 'call').ev < best(an).ev);
  assert(an.handName.startsWith('AA'));
});

t('manos débiles en UTG se tiran (72o, 94o, J8o, Q7o)', () => {
  for (const h of ['7h 2d', '9h 4s', 'Jh 8d', 'Qh 7d']) assert.equal(best(A(UTG6(h))).type, 'fold', h);
});

t('72o ante subida y resubida: retirarse', () => {
  const v = makeView({ n: 6, seat: 5, button: 3, hole: '7h 2d', lastRaise: 140,
    players: [{ bet: 60, totalIn: 60 }, { folded: true }, { bet: 200, totalIn: 200 }, { folded: true }, { folded: true, totalIn: 10 }, { bet: 20 }],
    actions: [act(0, 'preflop', 'raise', 60, 60, 30, 20), act(1, 'preflop', 'fold'), act(2, 'preflop', 'raise', 200, 200, 90, 60), act(3, 'preflop', 'fold'), act(4, 'preflop', 'fold')] });
  const an = A(v);
  assert.equal(best(an).type, 'fold');
  assert.equal(an.toCall, 180);
  assert(Math.abs(an.requiredEquity - 180 / (290 + 180)) < 1e-9);
  assert(an.ranges.some((r) => /3-bet/.test(r.desc)), 'debe describir la resubida');
});

t('proyecto de color al as en el flop ante 1/3 de bote con stacks profundos: retirarse NO es lo mejor', () => {
  const v = makeView({ n: 2, button: 0, street: 'flop', board: '9h 6h 2c', hole: 'Ah 5h', pot: 400, players: [{ stack: 1800, totalIn: 200 }, { stack: 1700, bet: 100, totalIn: 300 }],
    actions: [act(1, 'flop', 'bet', 100, 100, 300, 0)] });
  const an = A(v);
  assert.notEqual(best(an).type, 'fold');
  assert(opt(an, 'call').ev > 0, 'pagar debe ser +EV: ' + opt(an, 'call').evBB);
  assert(an.outs && an.outs.count >= 9 && an.draws.flushDraw);
  assert(an.notes.some((n) => /Regla del 4/.test(n)), 'debe explicar la regla del 4');
});

t('nuts en el river sin apuesta delante: apostar', () => {
  const v = makeView({ n: 2, button: 1, street: 'river', board: 'Qh Jh 2h 7c 3d', hole: 'Ah Kh', pot: 400, players: [{ stack: 1600, totalIn: 200 }, { stack: 1600, totalIn: 200 }] });
  const an = A(v);
  assert(['bet', 'allin'].includes(best(an).type), best(an).label);
  assert(an.equity > 0.99 && opt(an, 'check').ev < best(an).ev);
});

t('aire en el river ante apuesta del tamaño del bote de un rival sólido: retirarse', () => {
  const v = makeView({ n: 2, button: 1, street: 'river', board: 'Ks Qd 8h 5s 3c', hole: '7c 2d', pot: 800,
    players: [{ stack: 1600, totalIn: 200 }, { stack: 1200, bet: 400, totalIn: 600, profile: 'solido' }],
    actions: [act(0, 'river', 'check', 0, 0, 400, 0), act(1, 'river', 'bet', 400, 400, 400, 0)] });
  const an = A(v);
  assert.equal(best(an).type, 'fold');
  assert(an.equity < 0.1);
  assert(an.notes.some((n) => /Pot odds: pagas 400 para ganar 800/.test(n)));
});

t('set en el flop: apostar o subir (sin apuesta y ante apuesta)', () => {
  const free = makeView({ n: 2, button: 1, street: 'flop', board: '7d Kc 2s', hole: '7s 7h', pot: 150, players: [{ stack: 1850, totalIn: 75 }, { stack: 1850, totalIn: 75 }] });
  const a1 = A(free);
  assert(['bet', 'raise', 'allin'].includes(best(a1).type), best(a1).label);
  assert(opt(a1, 'check').ev < best(a1).ev);
  const facing = makeView({ n: 2, button: 0, street: 'flop', board: '7d Kc 2s', hole: '7s 7h', pot: 225, players: [{ stack: 1850, totalIn: 75 }, { stack: 1775, bet: 75, totalIn: 150 }],
    actions: [act(1, 'flop', 'bet', 75, 75, 150, 0)] });
  const a2 = A(facing);
  assert(['raise', 'allin'].includes(best(a2).type), best(a2).label);
  assert(opt(a2, 'call').ev > 0 && opt(a2, 'call').ev < best(a2).ev);
});

t('con pocas ciegas solo hay retirarse/pagar/all-in (y una subida pequeña)', () => {
  const v = makeView({ n: 3, seat: 0, button: 0, hole: 'Ah 9d', players: [{ stack: 180, bet: 0 }, { stack: 2000, bet: 10 }, { stack: 2000, bet: 20 }, ].map((p, i) => Object.assign(p, i === 0 ? {} : {})) });
  v.players[0].stack = 180; // 9 BB
  const an = A(v);
  assert(an.options.length <= 4 && an.options.some((o) => o.type === 'allin'));
  assert(an.options.every((o) => o.type !== 'raise' || o.amount < 0.4 * v.players[0].stack));
});

// Rangos de apertura que recomienda el coach por posición (mesa de 6, todos se retiran hasta el héroe, 100 BB)
t('rangos preflop del coach: abrir más cuanto más tarde y defender la ciega grande', () => {
  const holeFor = (cls) => {
    const r1 = E.RANKS.indexOf(cls[0]), r2 = E.RANKS.indexOf(cls[1]);
    return cls.length === 2 ? [E.makeCard(r1, 0), E.makeCard(r2, 1)] : cls[2] === 's' ? [E.makeCard(r1, 0), E.makeCard(r2, 0)] : [E.makeCard(r1, 0), E.makeCard(r2, 1)];
  };
  const order = [3, 4, 5, 0, 1, 2]; // orden de acción preflop con el botón en el asiento 0
  const pct = { UTG: 0, HJ: 0, CO: 0, BTN: 0, SB: 0 };
  const seatOf = { BTN: 0, SB: 1, UTG: 3, HJ: 4, CO: 5 };
  for (const pos of Object.keys(pct)) {
    let combos = 0;
    for (const cls of E.CLASSES) {
      const h = holeFor(cls);
      const players = [0, 1, 2, 3, 4, 5].map((i) => Object.assign(order.indexOf(i) < order.indexOf(seatOf[pos]) ? { folded: true } : {}, i === 1 ? { bet: 10 } : i === 2 ? { bet: 20 } : {}));
      const v = makeView({ n: 6, seat: seatOf[pos], button: 0, hole: h.map(E.cardStr).join(' '), players });
      const an = AI.analyze(v, seatOf[pos], { iters: 800 });
      const b = best(an);
      if (b.type === 'raise' || b.type === 'bet') combos += E.combosOfClass(cls);
    }
    pct[pos] = combos / 13.26;
  }
  console.log('        abre: ' + Object.entries(pct).map(([k, v]) => k + ' ' + v.toFixed(0) + '%').join(', '));
  assert(pct.UTG >= 8 && pct.UTG <= 20 && pct.BTN >= 28 && pct.BTN <= 52 && pct.SB >= 28 && pct.SB <= 60, JSON.stringify(pct));
  assert(pct.UTG <= pct.HJ + 2 && pct.HJ < pct.CO && pct.CO < pct.BTN, 'cada posición más tardía abre más: ' + JSON.stringify(pct));
  // BB ante apertura del botón a 2,5 BB: se defiende (paga o resube) entre un tercio y dos tercios de las manos, y sube con los premium
  let defend = 0;
  for (const cls of E.CLASSES) {
    const h = holeFor(cls);
    const v = makeView({ n: 6, seat: 2, button: 0, hole: h.map(E.cardStr).join(' '), players: [{ bet: 50 }, { folded: true, totalIn: 10 }, { bet: 20 }, { folded: true }, { folded: true }, { folded: true }],
      actions: [act(3, 'preflop', 'fold'), act(4, 'preflop', 'fold'), act(5, 'preflop', 'fold'), act(0, 'preflop', 'raise', 50, 50, 30, 20), act(1, 'preflop', 'fold')] });
    const b = best(AI.analyze(v, 2, { iters: 800 }));
    if (b.type !== 'fold') defend += E.combosOfClass(cls);
    if (['AA', 'KK', 'QQ'].includes(cls)) assert(b.type === 'raise' || b.type === 'allin', cls + ' debe resubir: ' + b.label);
    if (cls === '72o' || cls === '82o') assert.equal(b.type, 'fold', cls);
  }
  console.log('        defiende la BB ante el botón: ' + (defend / 13.26).toFixed(0) + '%');
  assert(defend / 13.26 > 33 && defend / 13.26 < 66, 'defensa ' + defend / 13.26);
});

// ---------- Contrato de Analysis y EV ----------
function spots() {
  return [
    UTG6('Ah Kd'),
    makeView({ n: 4, button: 0, street: 'turn', board: 'Ks 7d 2c 9h', hole: 'Qh Jh', pot: 300, players: [{ stack: 1850, totalIn: 100 }, { stack: 1850, totalIn: 100 }, { stack: 1850, totalIn: 100, folded: true }, { stack: 1850, totalIn: 100 }], toAct: 0 }),
    makeView({ n: 3, seat: 0, button: 2, street: 'flop', board: 'Jc Tc 4d', hole: 'Ac Kd', pot: 360, players: [{ stack: 1700, totalIn: 120 }, { stack: 1560, bet: 140, totalIn: 260 }, { stack: 1700, totalIn: 120 }],
      actions: [act(2, 'flop', 'check', 0, 0, 360, 0), act(1, 'flop', 'bet', 140, 140, 360, 0)] }),
    makeView({ n: 2, button: 0, street: 'river', board: 'As Kd 7c 3h 2s', hole: 'Ac Qd', pot: 600, players: [{ stack: 1400, totalIn: 300 }, { stack: 1000, bet: 600, totalIn: 900 }],
      actions: [act(1, 'river', 'bet', 600, 600, 600, 0)] }),
  ];
}
t('Analysis: estructura, opciones y notas', () => {
  for (const v of spots()) {
    const an = A(v);
    const need = ['seat', 'street', 'hole', 'board', 'pot', 'toCall', 'stack', 'bb', 'position', 'oppCount', 'equity', 'win', 'tie', 'potOdds', 'requiredEquity', 'handName', 'strength', 'outs', 'draws', 'options', 'bestKey', 'bestEV', 'ranges', 'notes', 'model'];
    for (const k of need) assert(k in an, 'falta ' + k);
    assert(an.options.length >= 2 && an.options.length <= 6);
    assert.equal(new Set(an.options.map((o) => o.key)).size, an.options.length, 'claves repetidas');
    assert.equal(new Set(an.options.map((o) => o.type + ':' + o.to)).size, an.options.length, 'opciones duplicadas');
    const maxTo = v.players[v.toAct].bet + v.players[v.toAct].stack;
    for (const o of an.options) {
      assert(Number.isFinite(o.ev) && Number.isFinite(o.evBB) && typeof o.label === 'string' && o.label.length > 0);
      assert(o.evBB === o.ev / v.bb);
      if (o.to !== undefined) assert(o.to <= maxTo, 'opción mayor que all-in');
    }
    assert.equal(an.bestEV, Math.max(...an.options.map((o) => o.ev)));
    assert(an.notes.length >= 2 && an.notes.length <= 4, 'notas: ' + an.notes.length);
    for (const n of an.notes) assert(typeof n === 'string' && n.length > 8 && !/NaN|undefined|Infinity/.test(n), n);
    assert(an.equity >= 0 && an.equity <= 1 && Math.abs(an.win + an.tie - an.equity) <= an.tie + 1e-9);
    const C = Math.min(an.toCall, an.stack);
    assert(Math.abs(an.potOdds - (C > 0 ? C / (an.pot + C) : 0)) < 1e-12 && an.requiredEquity === an.potOdds);
    assert(an.ranges.length === an.oppCount);
  }
});

t('evOfAction(analysis, acción de una opción) == ev de esa opción (y tamaños libres)', () => {
  for (const v of spots()) {
    const an = A(v);
    for (const o of an.options) {
      const r = AI.evOfAction(an, { type: o.type, to: o.to });
      assert.equal(r.ev, o.ev, o.label);
      assert.equal(r.evBB, o.evBB);
    }
    // tamaños libres: razonables y continuos
    const bets = an.options.filter((o) => o.type === 'bet' || o.type === 'raise');
    if (bets.length) {
      const a = bets[0], r = AI.evOfAction(an, { type: a.type, to: a.to + 7 });
      assert(Number.isFinite(r.ev) && Math.abs(r.ev - a.ev) < Math.abs(a.ev) * 0.35 + 50, 'salto entre tamaños: ' + r.ev + ' vs ' + a.ev);
    }
    assert.equal(AI.evOfAction(an, { type: 'fold' }).ev, 0);
    assert.equal(typeof AI.labelOf(an, { type: 'allin' }), 'string');
  }
});

t('notas coherentes: el veredicto de pot odds sigue a la equity realizable y nunca dice «a tu favor» con Retirarse como mejor opción', () => {
  const holes = ['Ah Kd', '9h 9d', 'Qh Jh', '7h 2d', 'Kd Qs', '6h 5h', 'Ac 4c', 'Td 9s'];
  const boards = ['', 'Ks 7d 2c', 'Qd 8h 3s', '9c 6h 4d Js', 'Ah 8c 5d 2s 9h'];
  let favor = 0, checked = 0;
  for (const hole of holes) for (const board of boards) {
    const street = board.split(' ').filter(Boolean).length;
    const used = new Set(E.parseCards(hole + ' ' + board));
    if (used.size !== E.parseCards(hole + ' ' + board).length) continue;
    const pre = street === 0;
    const v = makeView({ n: 2, button: pre ? 1 : 0, street: ['preflop', 'preflop', 'flop', 'turn', 'river'][street === 0 ? 0 : street - 2], board, hole, pot: pre ? 30 : 300,
      players: [{ stack: 1800, bet: pre ? 20 : 0, totalIn: pre ? 20 : 100 }, { stack: 1700, bet: pre ? 40 : 100, totalIn: pre ? 40 : 200, profile: 'solido' }],
      actions: pre ? [] : [act(1, ['flop', 'turn', 'river'][Math.max(0, street - 3)], 'bet', 100, 100, 200, 0)], seat: 0 });
    let an;
    try { an = A(v, 0); } catch (e) { continue; }
    if (!(an.toCall > 0)) continue;
    checked++;
    const n0 = an.notes.find((x) => x.startsWith('Pot odds'));
    assert(n0, 'falta la nota de pot odds');
    const gap = an.realEquity - an.requiredEquity, says = /sale a tu favor/.test(n0) ? 'favor' : /no compensa/.test(n0) ? 'no' : 'justo';
    assert.equal(says === 'favor', gap >= 0.02, n0);
    assert.equal(says === 'no', gap <= -0.02, n0);
    assert(an.realEquity <= an.equity + 1e-12, 'la equity realizable no puede superar la bruta');
    if (says === 'favor') { favor++; assert.notEqual(best(an).type, 'fold', 'a tu favor y retirarse: ' + n0); }
  }
  assert(checked >= 12 && favor >= 1, 'muestra insuficiente: ' + checked + ' / ' + favor);
});

t('river: pagar con equity por encima de las pot odds nunca sale con EV negativo (sin descuento de realización)', () => {
  const board = 'Kc 8d 3h 5s 2c', used = new Set(E.parseCards(board));
  let n = 0;
  for (let a = 0; a < 52; a += 3) for (let b = a + 1; b < 52; b += 5) {
    if (used.has(a) || used.has(b)) continue;
    const hole = E.cardStr(a) + ' ' + E.cardStr(b);
    const v = makeView({ n: 2, button: 1, street: 'river', board, hole, pot: 600, players: [{ stack: 1600, totalIn: 200 }, { stack: 1400, bet: 200, totalIn: 400, profile: 'solido' }], actions: [act(1, 'river', 'bet', 200, 200, 400, 0)] });
    const an = A(v, 0, { iters: 1200 }), call = an.options.find((o) => o.type === 'call');
    n++;
    if (an.equity > an.potOdds + 0.005) assert(call.ev >= -1e-6, hole + ': equity ' + an.equity.toFixed(3) + ' > ' + an.potOdds.toFixed(3) + ' pero EV de pagar ' + call.evBB.toFixed(2) + ' BB');
  }
  assert(n >= 60, 'pocas manos probadas: ' + n);
});

t('la nota de outs desglosa lo que cuenta: un color con el tablero emparejado son 9 outs, no 15', () => {
  const v = makeView({ n: 2, button: 0, street: 'flop', board: 'Kh Kd 2h', hole: '8h 5h', pot: 300, players: [{ stack: 1850, totalIn: 150 }, { stack: 1700, bet: 100, totalIn: 250 }], actions: [act(1, 'flop', 'bet', 100, 100, 200, 0)] });
  const an = A(v, 0);
  assert.equal(an.outs.count, 9);
  const note = an.notes.find((x) => /outs/.test(x));
  assert(note && /Tienes 9 outs \(color\)/.test(note) && /9 × 4 = 36 %/.test(note), note);
});

t('el análisis es determinista y no lee cartas ajenas', () => {
  const v = spots()[2];
  const a1 = A(v), a2 = A(v);
  assert.deepEqual(a1.options.map((o) => o.ev), a2.options.map((o) => o.ev));
  // aunque una vista trajera las cartas de un rival, el resultado no puede cambiar
  const peek = JSON.parse(JSON.stringify(v));
  peek.players[1].hole = E.parseCards('As Ad');
  assert.deepEqual(A(peek).options.map((o) => o.ev), a1.options.map((o) => o.ev));
  const b1 = AI.decide(v, 0, { rng: E.makeRng(5), strict: true });
  assert.deepEqual(AI.decide(peek, 0, { rng: E.makeRng(5), strict: true }), b1);
});

t('perfiles visibles vs ocultos: useProfiles cambia los rangos estimados', () => {
  const mk = (profile) => makeView({ n: 2, button: 1, street: 'river', board: 'Ks Qd 8h 5s 3c', hole: '7c 2d', pot: 800,
    players: [{ stack: 1600, totalIn: 200 }, { stack: 1200, bet: 400, totalIn: 600, profile }],
    actions: [act(1, 'river', 'bet', 400, 400, 400, 0)] });
  const pasivo = A(mk('pasivo'), 0, { useProfiles: true }), hidden = A(mk('pasivo'), 0, { useProfiles: false });
  assert(pasivo.ranges[0].width < hidden.ranges[0].width, 'un pasivo que apuesta tiene el rango más fuerte: ' + pasivo.ranges[0].width + ' vs ' + hidden.ranges[0].width);
  const agr = A(mk('agresivo'), 0, { useProfiles: true });
  assert(agr.ranges[0].width > pasivo.ranges[0].width);
});

// ---------- Tiempos ----------
t('analyze < 150 ms con 3000 iteraciones y decide < 30 ms', () => {
  const heavy = [
    makeView({ n: 6, seat: 0, button: 5, street: 'flop', board: 'Ts 9s 4d', hole: 'Jh Qh', pot: 420, players: [{ stack: 1800, totalIn: 100 }, { stack: 1800, totalIn: 100 }, { folded: true, totalIn: 20 }, { stack: 1800, totalIn: 100 }, { stack: 1700, bet: 100, totalIn: 200 }, { stack: 1800, totalIn: 100 }],
      actions: [act(1, 'flop', 'check', 0, 0, 320, 0), act(3, 'flop', 'check', 0, 0, 320, 0), act(4, 'flop', 'bet', 100, 100, 320, 0)] }),
    makeView({ n: 5, seat: 0, button: 4, street: 'turn', board: 'Ks 7d 2c 9h', hole: 'Qs Js', pot: 500, players: [{ stack: 1800, totalIn: 100 }, { stack: 1800, totalIn: 100 }, { stack: 1800, totalIn: 100 }, { stack: 1700, bet: 200, totalIn: 300 }, { stack: 1700, totalIn: 100 }],
      actions: [act(1, 'turn', 'check', 0, 0, 300, 0), act(2, 'turn', 'check', 0, 0, 300, 0), act(3, 'turn', 'bet', 200, 200, 300, 0)] }),
    UTG6('Ah Kd'),
  ];
  let worstA = 0;
  for (let rep = 0; rep < 8; rep++) for (const v of heavy) worstA = Math.max(worstA, ms(() => AI.analyze(v, 0, { iters: 3000, rng: E.makeRng(rep + 1), useProfiles: true }))[0]);
  console.log('        analyze (3000 iters): peor de ' + 8 * heavy.length + ' = ' + worstA.toFixed(1) + ' ms');
  assert(worstA < 150, 'analyze tardó ' + worstA + ' ms');
  let worstD = 0, total = 0, n = 0;
  const rng = E.makeRng(99);
  for (const v of heavy.concat(spots())) for (const skill of [0.1, 0.5, 0.95]) for (const profile of ['solido', 'agresivo', 'pasivo']) {
    const vv = JSON.parse(JSON.stringify(v));
    Object.assign(vv.players[vv.toAct], { skill, profile });
    const [d] = ms(() => AI.decide(vv, vv.toAct, { rng, strict: true }));
    worstD = Math.max(worstD, d); total += d; n++;
  }
  console.log('        decide: media ' + (total / n).toFixed(2) + ' ms, peor ' + worstD.toFixed(1) + ' ms');
  assert(worstD < 30, 'decide tardó ' + worstD + ' ms');
});

// ---------- Bots: acciones siempre legales ----------
function randomView(rng) {
  const r = (a, b) => a + Math.floor(rng() * (b - a + 1));
  const n = r(2, 9), bb = [20, 50, 100, 400][r(0, 3)];
  const street = ['preflop', 'flop', 'turn', 'river'][r(0, 3)];
  const deck = E.shuffle(E.newDeck(), rng);
  const boardLen = { preflop: 0, flop: 3, turn: 4, river: 5 }[street];
  const seat = r(0, n - 1);
  const players = [];
  for (let i = 0; i < n; i++) {
    const kind = rng();
    const stack = kind < 0.12 ? r(0, 3) * bb : kind < 0.35 ? r(1, 14) * bb + r(0, bb - 1) : r(15, 200) * bb;
    players.push({ stack, folded: i !== seat && rng() < 0.3, out: false, allIn: false, skill: rng(), profile: ['solido', 'agresivo', 'pasivo'][r(0, 2)] });
  }
  // asegurar un rival vivo
  if (players.every((p, i) => i === seat || p.folded)) players[(seat + 1) % n].folded = false;
  const cur = street === 'preflop' ? r(1, 12) * bb : rng() < 0.5 ? 0 : r(1, 20) * bb;
  const total = [];
  players.forEach((p, i) => {
    const wanted = i === seat ? (rng() < 0.5 ? 0 : r(0, cur)) : p.folded ? 0 : rng() < 0.6 ? cur : r(0, cur);
    p.bet = Math.min(wanted, p.stack + wanted); // lo apostado no excede lo que tenía
    if (p.bet > cur) p.bet = cur;
    p.totalIn = p.bet + r(0, 3) * bb;
    if (p.stack === 0 && !p.folded && i !== seat) p.allIn = true;
  });
  players.forEach((p) => { total.push(p.totalIn); });
  const lastRaise = Math.max(bb, r(1, 6) * bb);
  const pot = total.reduce((a, b) => a + b, 0) + r(0, 5) * bb;
  const hole = deck.slice(0, 2), board = deck.slice(2, 2 + boardLen);
  const v = makeView({ n, seat, bb, street, board: board.map(E.cardStr).join(' '), hole: hole.map(E.cardStr).join(' '), pot, lastRaise, players, button: r(0, n - 1), handNo: r(1, 50) });
  // estadísticas de los rivales para ejercitar el uso de lo observado
  v.players.forEach((p) => { if (rng() < 0.5) p.stats = Object.assign(ZERO_STATS(), { hands: r(0, 80), vpip: r(0, 40), pfr: r(0, 20), postBets: r(0, 30), postCalls: r(0, 30), postFolds: r(0, 30) }); });
  if (v.players[seat].stack === 0) v.players[seat].stack = bb; // el héroe del turno tiene fichas
  return v;
}
t('decide devuelve acciones legales en 2000 vistas aleatorias válidas', () => {
  const rng = E.makeRng(2024);
  const kinds = {};
  for (let i = 0; i < 2000; i++) {
    const v = randomView(rng);
    const seat = v.toAct;
    const a = AI.decide(v, seat, { rng, strict: true });
    const why = illegalReason(v, seat, a);
    assert.equal(why, null, 'vista ' + i + ': ' + JSON.stringify(a) + ' -> ' + why + ' | stack ' + v.players[seat].stack + ' bet ' + v.players[seat].bet + ' cur ' + v.currentBet + ' min ' + v.minRaiseTo);
    kinds[a.type] = (kinds[a.type] || 0) + 1;
  }
  console.log('        acciones elegidas: ' + JSON.stringify(kinds));
  assert(kinds.fold > 50 && kinds.call > 50 && (kinds.raise || 0) + (kinds.bet || 0) > 50 && kinds.check > 50);
});

t('analyze funciona en vistas aleatorias y sus opciones son legales', () => {
  const rng = E.makeRng(77);
  for (let i = 0; i < 150; i++) {
    const v = randomView(rng);
    const seat = v.toAct;
    const an = AI.analyze(v, seat, { iters: 400, rng });
    assert(an.options.length >= 1 && an.options.every((o) => Number.isFinite(o.ev)), 'vista ' + i);
    for (const o of an.options) {
      const a = { type: o.type, to: o.to };
      assert.equal(illegalReason(v, seat, a), null, 'opción ' + o.label + ' ilegal en vista ' + i);
    }
    assert(an.notes.every((n) => !/NaN|undefined/.test(n)));
  }
});

t('push/fold con pocas ciegas a skill alto', () => {
  const mk = (hole, pos) => {
    const v = makeView({ n: 6, seat: 0, button: 0, bb: 100, hole, players: [{ stack: 800 }, { bet: 50, stack: 4000 }, { bet: 100, stack: 4000 }, { folded: true }, { folded: true }, { folded: true }] }); // héroe BTN con 8 BB
    Object.assign(v.players[0], { skill: 0.95, profile: 'solido' });
    return v;
  };
  const rng = E.makeRng(3);
  const acts = (hole) => { const c = {}; for (let i = 0; i < 40; i++) { const a = AI.decide(mk(hole), 0, { rng, strict: true }); c[a.type] = (c[a.type] || 0) + 1; } return c; };
  assert((acts('Ah 5d').allin || 0) >= 36, 'A5o con 8 BB en el botón debe empujar: ' + JSON.stringify(acts('Ah 5d')));
  assert((acts('7h 2d').fold || 0) >= 38, '72o debe retirarse: ' + JSON.stringify(acts('7h 2d')));
});

t('skill alto explota al héroe que se retira mucho (más faroles)', () => {
  const mk = (foldy) => {
    const v = makeView({ n: 2, seat: 1, button: 0, street: 'flop', board: 'Kd 8c 3s', hole: '6h 5h', pot: 200, players: [{ stack: 1900, totalIn: 100 }, { stack: 1900, totalIn: 100 }] });
    Object.assign(v.players[1], { skill: 0.95, profile: 'solido' });
    v.players[0].stats = Object.assign(ZERO_STATS(), { hands: 40, vpip: 14, pfr: 8, postFolds: foldy ? 24 : 4, postCalls: foldy ? 4 : 24, postBets: 6 });
    return v;
  };
  const freq = (foldy) => { const rng = E.makeRng(11); let b = 0; for (let i = 0; i < 400; i++) { const a = AI.decide(mk(foldy), 1, { rng, strict: true }); if (a.type === 'bet' || a.type === 'raise' || a.type === 'allin') b++; } return b / 400; };
  const f1 = freq(true), f2 = freq(false);
  assert(f1 > f2 + 0.1, 'farolea ' + f1 + ' vs ' + f2);
});

// ---------- Integración con el torneo real (si existe src/game.js) ----------
let Game = null;
try { Game = require('../src/game.js'); } catch (e) { Game = null; }
if (Game) {
  t('bots dentro de Tournament: ninguna acción ilegal según view.legal y sin errores', () => {
    let decisions = 0, hands = 0;
    for (let i = 0; i < 30; i++) {
      const rng = E.makeRng(500 + i);
      const bots = AI.makeBots(1 + (i % 8), ['principiante', 'normal', 'dificil', 'pro'][i % 4], rng);
      const hooks = {
        decide(view, seat) {
          const a = AI.decide(view, seat, { rng, strict: true });
          const L = view.legal;
          assert(L && L.seat === seat, 'la vista del bot debe traer legal');
          const ok = a.type === 'fold' ? L.canFold : a.type === 'check' ? L.canCheck : a.type === 'call' ? L.canCall
            : L.canRaise && (a.type === 'allin' || (a.to >= L.minRaiseTo && a.to <= L.maxRaiseTo));
          assert(ok, 'acción ilegal ' + JSON.stringify(a) + ' con ' + JSON.stringify(L));
          decisions++;
          return a;
        },
      };
      const tour = new Game.Tournament({ seed: 900 + i, numBots: bots.length, startStack: 1500, startBB: 20, blindSpeed: 'turbo', bots, hiddenProfiles: i % 2 === 0 }, hooks);
      for (let g = 0; !tour.isOver() && g < 30000; g++) {
        const ev = tour.advance();
        if (!ev) break;
        if (ev.type === 'handEnd') hands++;
        if (ev.type === 'heroTurn') {
          // el héroe también se juega con la IA y se analiza con el coach
          const an = AI.analyze(tour.getView(0), 0, { iters: 300, rng, useProfiles: !tour.cfg.hiddenProfiles });
          assert(an.options.length >= 1);
          tour.act(0, an.bestKey ? { type: best(an).type, to: best(an).to } : { type: 'fold' });
        }
      }
      assert.deepEqual(tour.botErrors, []);
    }
    console.log('        ' + decisions + ' decisiones de bot y ' + hands + ' manos sin acciones ilegales');
    assert(decisions > 500);
  });
}

// ---------- makeBots, perfiles y estadísticas observadas ----------
t('makeBots: nombres únicos, perfiles y skill según dificultad', () => {
  for (const d of Object.keys(AI.DIFFICULTIES)) {
    const D = AI.DIFFICULTIES[d];
    assert(D.label && D.desc && D.skill.length === 2 && Math.abs(Object.values(D.mix).reduce((a, b) => a + b, 0) - 1) < 1e-9);
    const count = { solido: 0, agresivo: 0, pasivo: 0 };
    for (let k = 0; k < 300; k++) {
      const n = 1 + (k % 8);
      const bots = AI.makeBots(n, d, E.makeRng(k));
      assert.equal(bots.length, n);
      assert.equal(new Set(bots.map((b) => b.name)).size, n);
      for (const b of bots) {
        assert(b.skill >= D.skill[0] - 1e-9 && b.skill <= D.skill[1] + 1e-9, d + ' skill ' + b.skill);
        assert(AI.PROFILES[b.profile] && typeof b.name === 'string' && b.name.length > 0);
        count[b.profile]++;
      }
    }
    const tot = count.solido + count.agresivo + count.pasivo;
    for (const k of Object.keys(count)) assert(Math.abs(count[k] / tot - D.mix[k]) < 0.06, d + ' mezcla ' + k + ': ' + count[k] / tot);
  }
  const o = AI.makeBots(6, 'normal', E.makeRng(1), { pasivo: 1, skill: [0.9, 0.9] });
  assert(o.every((b) => b.profile === 'pasivo' && b.skill === 0.9));
  assert(Object.keys(AI.PROFILES).sort().join() === 'agresivo,pasivo,solido' && AI.PROFILES.solido.letter === 'S' && AI.PROFILES.agresivo.letter === 'A' && AI.PROFILES.pasivo.letter === 'P');
});

t('observedProfile: tasas y perfil estimado', () => {
  const mk = (hands, vpip, pfr, bets, calls) => AI.observedProfile({ hands, vpip, pfr, postBets: bets, postCalls: calls });
  const p = mk(30, 14, 3, 5, 14), a = mk(30, 11, 8, 20, 6), s = mk(30, 6, 5, 12, 6);
  assert(p.guess === 'pasivo' && a.guess === 'agresivo' && s.guess === 'solido', [p.guess, a.guess, s.guess].join());
  assert(Math.abs(p.vpip - 14 / 30) < 1e-12 && Math.abs(a.af - 20 / 6) < 1e-12 && p.hands === 30);
  assert.equal(mk(5, 3, 1, 2, 2).guess, null);
  assert.equal(AI.observedProfile({}).hands, 0);
  assert.equal(AI.observedProfile(undefined).guess, null);
});

console.log('ai OK', groups, 'grupos');
