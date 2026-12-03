require('../src/engine.js');
const E = globalThis.PK.Engine;
const assert = require('assert');
const ev = (s) => E.evaluate(E.parseCards(s));
const cat = (s) => E.categoryOf(ev(s));
let n = 0; const t = (name, fn) => { fn(); n++; };
t('categorías', () => {
  assert.equal(cat('As Ks Qs Js Ts 2c 3d'), 8);
  assert.equal(cat('5h 4h 3h 2h Ah Kc Kd'), 8);
  assert.equal(cat('9c 9d 9h 9s 2c 3d 4h'), 7);
  assert.equal(cat('9c 9d 9h 2s 2c 3d 4h'), 6);
  assert.equal(cat('9c 9d 9h 2s 2c 3d 3h'), 6);
  assert.equal(cat('9c 9d 9h 8s 8c 8d 4h'), 6);
  assert.equal(cat('Ac Jc 9c 4c 2c 3d 3h'), 5);
  assert.equal(cat('Ac 2d 3h 4s 5c Kd Qh'), 4);
  assert.equal(cat('Tc Jd Qh Ks Ac 2d 3h'), 4);
  assert.equal(cat('Qc Kd Ah 2s 3c 7d 8h'), 0);
  assert.equal(cat('9c 9d 9h 2s 7c Kd Qh'), 3);
  assert.equal(cat('9c 9d 2h 2s 7c 7d Qh'), 2);
  assert.equal(cat('9c 9d 2h 3s 7c Kd Qh'), 1);
});
t('comparaciones', () => {
  assert(ev('Ac 2d 3h 4s 5c Kd Qh') < ev('2c 3d 4h 5s 6c Kd Qh'));       // rueda < escalera al 6
  assert(ev('Ah Ad Kc Qd Jh 3s 2c') > ev('Ah Ad Kc Qd Th 3s 2c'));       // kicker
  assert.equal(ev('Ah Ad Kc Qd Jh 3s 2c'), ev('As Ac Kd Qh Jc 4s 2d'));  // empate (5ª carta irrelevante)
  assert(ev('9c 9d 2h 2s 7c 7d Qh') > ev('9c 9d 2h 2s 7c 6d Jh'));       // doble pareja: 99 77 Q > 99 22 J
  assert(ev('Kc Kd Kh 3s 3c 2d 2h') === ev('Kc Kd Kh 3s 3c 4d 5h'));     // full igual
  assert(ev('Ac Jc 9c 4c 2c') > ev('Ac Jc 9c 4c 3d 2d'));
  assert(ev('Ac Kc 9c 4c 2c 3c') > ev('Ac Qc Jc Tc 8c'));
});
t('nombres', () => {
  assert.equal(E.handName(ev('As Ks Qs Js Ts 2c 3d')), 'Escalera real');
  assert.equal(E.handName(ev('9c 9d 9h 2s 2c 3d 4h')), 'Full de Nueves y Doses');
});
t('equity conocida', () => {
  const r = E.equity({ hero: E.parseCards('Ah Ad'), opps: [null], iters: 30000, rng: E.makeRng(1) });
  assert(Math.abs(r.equity - 0.852) < 0.01, r.equity);
  const hu = E.headsUp(E.parseCards('Ah Kh'), E.parseCards('Qs Qd'));
  assert(Math.abs(hu.eq1 - 0.46) < 0.015, hu.eq1);
  const ex = E.headsUp(E.parseCards('Ah Kh'), E.parseCards('Qs Qd'), E.parseCards('2h 7h Qc'));
  assert(ex.n === 990);
});
t('outs', () => {
  const o = E.outs(E.parseCards('Ah Kh'), E.parseCards('2h 7h Qc'));
  // 9 de color + 3 ases + 3 reyes + 4 jotas para escalera? (no hay T: A K Q _ T no) -> 9 + 6 = 15
  assert.equal(o.count, 15, o.count);
  const d = E.drawInfo(E.parseCards('9c 8d'), E.parseCards('7h 6s 2c'));
  assert(d.oesd && !d.flushDraw);
  const g = E.drawInfo(E.parseCards('9c 8d'), E.parseCards('Jh 7s 2c'));
  assert(g.gutshot && !g.oesd);
  assert(Math.abs(E.outsProbability(9, 3) - 0.3497) < 0.001);
});
t('outs: el color son 9 y la escalera abierta 8 aunque el tablero tenga pareja (la doble pareja no cuenta)', () => {
  const fd = E.outs(E.parseCards('8h 5h'), E.parseCards('Kh Kd 2h'));
  assert.equal(fd.count, 9, 'color con tablero emparejado: ' + fd.count);
  assert.deepEqual(Object.keys(fd.byCategory), ['5']);
  const oe = E.outs(E.parseCards('Jh Td'), E.parseCards('9c 8s 8d'));
  assert.equal(oe.count, 8, 'escalera abierta con tablero emparejado: ' + oe.count);
  // una parejita buscando set solo tiene 2 outs (no las cartas que dan doble pareja)
  assert.equal(E.outs(E.parseCards('5h 5d'), E.parseCards('Ac 9s 2d')).count, 2);
  // dos overcards: seis cartas que dan pareja alta
  assert.equal(E.outs(E.parseCards('Ah Kd'), E.parseCards('Qc 7s 2d')).count, 6);
});
t('botes laterales', () => {
  // A all-in 100, B 300, C 300 (C retirado tras poner 50)
  const pots = E.computePots([100, 300, 50], [false, false, true]);
  assert.deepEqual(pots, [{ amount: 250, eligible: [0, 1] }, { amount: 200, eligible: [1] }]);
  const p2 = E.computePots([100, 250, 400, 400], [false, false, false, false]);
  assert.deepEqual(p2, [{ amount: 400, eligible: [0, 1, 2, 3] }, { amount: 450, eligible: [1, 2, 3] }, { amount: 300, eligible: [2, 3] }]);
  const aw = E.awardPots(p2, [10, 50, 20, 20], [0, 1, 2, 3]);
  assert.deepEqual(aw.won, [0, 850, 150, 150]);
  const odd = E.awardPots([{ amount: 101, eligible: [0, 1] }], [5, 5], [1, 0]);
  assert.deepEqual(odd.won, [50, 51]);
});
t('velocidad', () => {
  const t0 = Date.now();
  E.equity({ hero: E.parseCards('Ah Kd'), board: E.parseCards('Qs 7d 2c'), opps: [{ max: 0.3 }, { max: 0.5 }], iters: 3000, rng: E.makeRng(3) });
  const ms = Date.now() - t0; console.log('  3000 iters, 2 rivales con rango:', ms, 'ms'); assert(ms < 400);
});
console.log('engine OK', n, 'grupos');
