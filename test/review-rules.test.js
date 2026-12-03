// node test/review-rules.test.js [filtro] — revisión adversarial de reglas y motor (engine.js, game.js, store.js).
// Cada prueba es independiente: un fallo se anota y se sigue con el resto. Sale con código 1 si alguna falla.
// `filtro` ejecuta solo las pruebas cuyo nombre lo contenga (p. ej. `node test/review-rules.test.js getView`).
// Un fallo aquí es una discrepancia reproducida con un oráculo independiente (evaluador de referencia, reparto por capas,
// modelo de apuestas hecho a partir del registro de acciones, mocks de db/localStorage), no una opinión.
const assert = require('assert');
const path = require('path');
// REVIEW_SRC permite apuntar a una copia mutada de src/ para comprobar que estas pruebas detectan errores reales
const SRC = process.env.REVIEW_SRC || path.join(__dirname, '..', 'src');
require(path.join(SRC, 'engine.js'));
const G = require(path.join(SRC, 'game.js'));
const E = globalThis.PK.Engine;
const { Tournament } = G;

const only = process.argv[2] || '';
const tests = [];
const t = (name, fn) => tests.push([name, fn]);

// ---------- Utilidades comunes ----------
const cards = (s) => E.parseCards(s);
const bots = (n) => Array.from({ length: n }, (_, i) => ({ name: 'Bot' + (i + 1), profile: ['solido', 'agresivo', 'pasivo'][i % 3], skill: 0.5 }));
const ALLIN = { type: 'allin' }, CALL = { type: 'call' }, CHECK = { type: 'check' }, FOLD = { type: 'fold' };
const RAISE = (to) => ({ type: 'raise', to });
const BET = (to) => ({ type: 'bet', to });
const sum = (a) => a.reduce((s, x) => s + x, 0);
const sign = (x) => (x > 0 ? 1 : x < 0 ? -1 : 0);

// Baraja guionizada: reparte a los asientos 0..n-1 (todos vivos) en el orden real (desde la izquierda del botón), luego el tablero.
function makeDeck(button, n, holes, board) {
  const order = [];
  for (let i = 1; i <= n; i++) order.push((button + i) % n);
  const h = order.map((s) => cards(holes[s]));
  const deck = [];
  for (let r = 0; r < 2; r++) for (let k = 0; k < n; k++) deck.push(h[k][r]);
  deck.push(...cards(board));
  for (let c = 0; c < 52; c++) if (!deck.includes(c)) deck.push(c);
  assert.equal(deck.length, 52);
  assert.equal(new Set(deck).size, 52, 'baraja con cartas repetidas');
  return deck;
}

// Ejecuta un guion [[asiento, acción], …] hasta el evento `until` (tipo o función (ev, eventos) => bool). Comprueba la conservación de fichas tras cada evento.
function scripted(cfg, script, until, hooks = {}) {
  const queue = script.slice();
  let tour = null;
  const take = (seat) => {
    assert(queue.length, 'el guion se ha quedado corto (turno del asiento ' + seat + ')');
    const [s, a] = queue.shift();
    assert.equal(seat, s, 'turno inesperado: tocaba al asiento ' + seat + ' y el guion esperaba al ' + s);
    return a;
  };
  const decide = (view, seat) => {
    if (hooks.onTurn) hooks.onTurn(seat, tour);
    return take(seat);
  };
  tour = new Tournament(Object.assign({ seed: 7 }, cfg), { decide });
  const total = sum(tour.players.map((p) => p.stack));
  const events = [];
  for (let i = 0; i < 3000; i++) {
    const ev = tour.advance();
    assert(ev, 'el torneo terminó antes de ' + until);
    events.push(ev);
    assert.equal(sum(tour.players.map((p) => p.stack)) + tour.pot, total, 'conservación de fichas tras ' + ev.type);
    if (ev.type === 'heroTurn') {
      if (hooks.onTurn) hooks.onTurn(0, tour);
      events.push(tour.act(0, take(0)));
      assert.equal(sum(tour.players.map((p) => p.stack)) + tour.pot, total, 'conservación de fichas tras la acción del héroe');
    }
    if (typeof until === 'function' ? until(ev, events) : ev.type === until) break;
  }
  assert.equal(queue.length, 0, 'sobran acciones en el guion: ' + JSON.stringify(queue));
  return { tour, events };
}
const find = (events, type) => events.filter((e) => e.type === type);
const stacks = (tour) => tour.players.map((p) => p.stack);

// Arranca un torneo directamente en el nivel `level` (útil para tener antes) reescribiendo el JSON serializado.
function startAtLevel(cfg, hooks, level) {
  const base = new Tournament(cfg, hooks);
  const obj = JSON.parse(JSON.stringify(base.toJSON()));
  const per = G.BLIND_SPEEDS[obj.cfg.blindSpeed].hands;
  obj.handNo = (level - 1) * per;
  return Tournament.fromJSON(obj, hooks);
}

// ======================================================================================
// 1. Evaluador contra un evaluador de referencia hecho de otra manera (mejor de las 21 combinaciones de 5 cartas)
// ======================================================================================
function ref5(cs) {
  const ranks = cs.map((c) => c >> 2).sort((a, b) => b - a);
  const flush = cs.every((c) => (c & 3) === (cs[0] & 3));
  const cnt = {};
  ranks.forEach((r) => { cnt[r] = (cnt[r] || 0) + 1; });
  const groups = Object.entries(cnt).map(([r, n]) => [+r, n]).sort((a, b) => b[1] - a[1] || b[0] - a[0]);
  let st = -1;
  if (new Set(ranks).size === 5) {
    if (ranks[0] - ranks[4] === 4) st = ranks[0];
    else if (ranks[0] === 12 && ranks[1] === 3 && ranks[4] === 0) st = 3; // rueda A-2-3-4-5
  }
  if (st >= 0 && flush) return [8, st];
  if (groups[0][1] === 4) return [7, groups[0][0], groups[1][0]];
  if (groups[0][1] === 3 && groups[1][1] === 2) return [6, groups[0][0], groups[1][0]];
  if (flush) return [5, ...ranks];
  if (st >= 0) return [4, st];
  if (groups[0][1] === 3) return [3, groups[0][0], ...groups.slice(1).map((g) => g[0])];
  if (groups[0][1] === 2 && groups[1][1] === 2) return [2, groups[0][0], groups[1][0], groups[2][0]];
  if (groups[0][1] === 2) return [1, groups[0][0], ...groups.slice(1).map((g) => g[0])];
  return [0, ...ranks];
}
const cmpArr = (a, b) => { for (let i = 0; i < Math.max(a.length, b.length); i++) { const d = (a[i] || 0) - (b[i] || 0); if (d) return d; } return 0; };
function ref7(cs) {
  let best = null;
  const n = cs.length;
  for (let a = 0; a < n; a++) for (let b = a + 1; b < n; b++) for (let c = b + 1; c < n; c++) for (let d = c + 1; d < n; d++) for (let e = d + 1; e < n; e++) {
    const v = ref5([cs[a], cs[b], cs[c], cs[d], cs[e]]);
    if (!best || cmpArr(v, best) > 0) best = v;
  }
  return best;
}

t('evaluador: casos raros con nombre (dos tríos, tres parejas, color de 6-7 cartas, escalera+color, rueda de color)', () => {
  const ev = (s) => E.evaluate(cards(s));
  const name = (s) => E.handName(ev(s));
  // dos tríos: full del trío alto con la pareja del bajo
  assert.equal(name('Ah Ad As Kh Kd Ks 2c'), 'Full de Ases y Reyes');
  assert.equal(name('2h 2d 2s 3h 3d 3s 9c'), 'Full de Treses y Doses');
  // trío + dos parejas: la pareja alta del full
  assert.equal(name('Ah Ad As Kh Kd Qs Qc'), 'Full de Ases y Reyes');
  // tres parejas: dobles parejas con la mejor pareja restante como kicker
  assert.equal(name('Ah Ad Kh Kd Qs Qc 2c'), 'Doble pareja, Ases y Reyes');
  assert.equal(ev('Ah Ad Kh Kd Qs Qc 2c'), ev('Ah Ad Kh Kd Qs Jc 9c'), 'AAKK con kicker Q (pareja de damas) = AAKK con kicker Q suelta');
  assert(ev('Ah Ad Kh Kd Qs Qc 2c') > ev('Ah Ad Kh Kd Js Jc 9c'), 'kicker Q mejor que kicker 9');
  assert(ev('Ah Ad Kh Kd Js Jc Qc') === ev('Ah Ad Kh Kd Qs Jc 9c'), 'tres parejas AAKKJJ + Q = AAKK + Q kicker');
  // color con 6 o 7 cartas del palo: solo cuentan las 5 mejores
  assert.equal(ev('Ah Kh Qh 9h 7h 3h 2h'), ev('Ah Kh Qh 9h 7h 4c 5d'), 'color A-K-Q-9-7 igual con 7 o con 5 del palo');
  assert(ev('Ah Kh Qh 9h 7h 3h 2h') > ev('Ah Kh Qh 9h 6h 5h 4h'), 'A K Q 9 7 > A K Q 9 6');
  assert.equal(name('Ah Kh Qh 9h 7h 3h 2h'), 'Color al A');
  assert.equal(ev('Kh Qh Jh 9h 7h 3h 2h') >> 20, 5);
  // 6 del palo que contienen una escalera NO de color con otra carta: es color, no escalera de color
  assert.equal(ev('5h 6h 7h 8h Kd 9c 2d') >> 20, 4, 'escalera 5-9 sin color de 5');
  assert.equal(ev('2h 5h 6h 7h 8h 9c 3d') >> 20, 5, 'color de 5 corazones + escalera mezclada = color');
  // escalera y color a la vez en 7 cartas pero la escalera no es del palo: gana el color
  assert.equal(name('2h 6h 9h Kh Jh Tc Qd'), 'Color al K');
  assert.equal(ev('2h 6h 9h Kh Jh Tc Qd') >> 20, 5);
  // escalera de color con una escalera mayor de otro palo a la vez
  assert.equal(name('5h 6h 7h 8h 9h Tc Jd'), 'Escalera de color al 9');
  // rueda de color: A-2-3-4-5 del mismo palo; es la escalera de color más baja
  assert.equal(name('Ah 2h 3h 4h 5h Kc Qd'), 'Escalera de color al 5');
  assert.equal(name('Ah 2h 3h 4h 5h 6c 7d'), 'Escalera de color al 5', 'la rueda de color pese a que hay escalera mayor de otro palo');
  assert(ev('Ah 2h 3h 4h 5h 6h Kc') > ev('Ah 2h 3h 4h 5h Kc Qd'), 'escalera de color al 6 > rueda de color');
  assert(ev('2h 3h 4h 5h 6h 7c 8d') < ev('Ah Kh Qh Jh Th 2c 3d'));
  assert.equal(name('Ah Kh Qh Jh Th 2c 3d'), 'Escalera real');
  // la escalera no da la vuelta (Q-K-A-2-3 no es escalera)
  assert.equal(ev('Qh Kd As 2c 3d 7h 9c') >> 20, 0);
  assert.equal(ev('Qh Kh Ah 2h 3h') >> 20, 5, 'color, no escalera de color');
  // rueda normal contra escalera al 6
  assert(ev('Ah 2c 3d 4s 5h 9c Kd') < ev('2h 3c 4d 5s 6h 9c Kd'));
  assert.equal(name('Ah 2c 3d 4s 5h 9c Kd'), 'Escalera al 5');
  // póker con trío de acompañante: kicker = carta mayor del trío
  assert.equal(name('Kh Kd Ks Kc Qh Qd Qs'), 'Póker de Reyes');
  assert.equal(ev('Kh Kd Ks Kc Qh Qd Qs'), ev('Kh Kd Ks Kc Qh 2d 3s'), 'póker de reyes con kicker Q');
  assert(ev('Kh Kd Ks Kc Ah 2d 3s') > ev('Kh Kd Ks Kc Qh Qd Qs'), 'kicker A mejor que Q');
  // full: trío alto con dos pares inferiores: la pareja más alta
  assert.equal(ev('9h 9d 9s 3h 3d 5s 5c') , ev('9h 9d 9s 5h 5d 2s 2c'));
  // carta alta, 7 cartas
  assert.equal(name('Ah Kd 9s 7c 5h 3d 2c'), 'Carta alta: A');
  assert(ev('Ah Kd 9s 7c 5h 3d 2c') > ev('Ah Kd 9s 7c 4h 3d 2c'));
  // evaluar con menos de 5 cartas (tablero parcial) no se rompe
  assert.equal(E.evaluate(cards('Ah Ad As')) >> 20, 3);
  assert.equal(E.evaluate(cards('Ah Ad')) >> 20, 1);
});

t('evaluador: 60.000 manos de 7 cartas contra el evaluador de referencia (categoría y orden)', () => {
  const rnd = E.makeRng(20260101);
  const pick = (pool, k) => { const p = pool.slice(); E.shuffle(p, rnd); return p.slice(0, k); };
  const all = E.newDeck();
  const gens = [
    () => pick(all, 7), // uniforme
    () => { const rs = pick([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12], 4 + Math.floor(rnd() * 3)); return pick(all.filter((c) => rs.includes(c >> 2)), 7); }, // pocos rangos: parejas, tríos, pókeres, fulls
    () => { const ss = pick([0, 1, 2, 3], 1 + Math.floor(rnd() * 2)); return pick(all.filter((c) => ss.includes(c & 3)), 7); }, // pocos palos: colores
    () => { const lo = Math.floor(rnd() * 9); return pick(all.filter((c) => (c >> 2) >= lo && (c >> 2) <= lo + 5), 7); }, // ventana de 6 rangos: escaleras
    () => { const lo = Math.floor(rnd() * 9), s = Math.floor(rnd() * 4); return pick(all.filter((c) => (c >> 2) >= lo && (c >> 2) <= lo + 6 && ((c & 3) === s || rnd() < 0.3)), 7); },
    () => { const s = Math.floor(rnd() * 4); const wheel = pick(all.filter((c) => (c & 3) === s && ((c >> 2) <= 3 || (c >> 2) === 12)), 5); return wheel.concat(pick(all.filter((c) => !wheel.includes(c)), 2)); }, // ruedas
  ];
  const seen = new Array(9).fill(0);
  let pairsChecked = 0, bestFiveChecked = 0;
  for (let g = 0; g < gens.length; g++) {
    let prev = null;
    for (let i = 0; i < 10000; i++) {
      const h = gens[g]();
      if (new Set(h).size !== h.length) continue;
      const mine = E.evaluate(h), ref = ref7(h);
      assert.equal(mine >> 20, ref[0], 'categoría distinta para ' + h.map(E.cardStr).join(' ') + ': motor ' + (mine >> 20) + ' referencia ' + ref[0]);
      seen[ref[0]]++;
      // el orden de dos manos distintas debe coincidir con la referencia
      if (prev) {
        const a = E.evaluate(prev.h), b = mine;
        assert.equal(sign(a - b), sign(cmpArr(prev.ref, ref)), 'orden distinto entre ' + prev.h.map(E.cardStr).join(' ') + ' y ' + h.map(E.cardStr).join(' '));
        pairsChecked++;
      }
      prev = { h, ref };
      // barajar las cartas no cambia el resultado y bestFive juega igual que las 7
      if (i % 20 === 0) {
        assert.equal(E.evaluate(E.shuffle(h.slice(), rnd)), mine, 'depende del orden de las cartas');
        const b5 = E.bestFive(h);
        assert.equal(b5.length, 5);
        assert(b5.every((c) => h.includes(c)));
        assert.equal(E.evaluate(b5), mine, 'bestFive no da la mejor mano');
        bestFiveChecked++;
      }
    }
  }
  for (let c = 0; c <= 8; c++) assert(seen[c] > 50, 'categoría ' + c + ' poco cubierta: ' + seen[c]);
  console.log('      categorías vistas ' + seen.join('/') + '; ' + pairsChecked + ' comparaciones; ' + bestFiveChecked + ' bestFive');
});

t('evaluador: dos manos con el mismo juego empatan exactamente y el kicker decide', () => {
  const ev = (s) => E.evaluate(cards(s));
  // el tablero juega: escalera real en la mesa
  assert.equal(ev('2c 3d As Ks Qs Js Ts'), ev('4c 5d As Ks Qs Js Ts'));
  // pareja de ases, kickers K Q J: la quinta carta (T) no cuenta aunque haya 7 cartas
  assert.equal(ev('Ah Ad Kc Qd Js 2c 3d'), ev('Ah Ad Kc Qd Js 4c 5d'));
  assert(ev('Ah Ad Kc Qd Js 2c 3d') > ev('Ah Ad Kc Qd Ts 9c 3d'));
  // doble pareja: kicker
  assert(ev('Ah Ad Kc Kd 9s 2c 3d') > ev('Ah Ad Kc Kd 8s 2c 3d'));
  // full: el trío manda sobre la pareja
  assert(ev('3h 3d 3s Ac Ad 2c 7d') < ev('4h 4d 4s 2c 2d 5c 7d'));
});

// ======================================================================================
// 2. computePots / awardPots
// ======================================================================================
// Referencia: se "pela" capa a capa lo que aportan los jugadores vivos (algoritmo distinto al de engine.js).
function refPots(contrib, folded) {
  const rem = contrib.slice(), pots = [];
  for (;;) {
    const live = [];
    for (let i = 0; i < rem.length; i++) if (!folded[i] && rem[i] > 0) live.push(i);
    if (!live.length) break;
    const m = Math.min(...live.map((i) => rem[i]));
    let amount = 0;
    for (let i = 0; i < rem.length; i++) { const take = Math.min(rem[i], m); amount += take; rem[i] -= take; }
    pots.push({ amount, eligible: live });
  }
  const left = sum(rem); // dinero muerto por encima del mayor nivel vivo
  if (left > 0) { if (pots.length) pots[pots.length - 1].amount += left; else pots.push({ amount: left, eligible: contrib.map((_, i) => i).filter((i) => !folded[i]) }); }
  const merged = [];
  for (const p of pots) {
    const last = merged[merged.length - 1];
    if (last && last.eligible.join() === p.eligible.join()) last.amount += p.amount; else merged.push({ amount: p.amount, eligible: p.eligible.slice() });
  }
  return merged;
}
function refAward(pots, scores, order) {
  const won = new Array(scores.length).fill(0);
  for (const p of pots) {
    const best = Math.max(...p.eligible.map((i) => scores[i]));
    const w = order.filter((i) => p.eligible.includes(i) && scores[i] === best);
    const base = Math.floor(p.amount / w.length);
    let rem = p.amount - base * w.length;
    for (const i of w) { won[i] += base + (rem > 0 ? 1 : 0); if (rem > 0) rem--; }
  }
  return won;
}

t('botes: 4 all-in de tamaños distintos + retirados con dinero muerto (valores a mano)', () => {
  // contribuciones: 0 = 800 (vivo, pagó), 1 = 10 (retirado), 2 = 20 (retirado), 3 = 120, 4 = 300, 5 = 550, 6 = 800
  const contrib = [800, 10, 20, 120, 300, 550, 800];
  const folded = [false, true, true, false, false, false, false];
  const pots = E.computePots(contrib, folded);
  assert.deepEqual(pots, [
    { amount: 630, eligible: [0, 3, 4, 5, 6] },
    { amount: 720, eligible: [0, 4, 5, 6] },
    { amount: 750, eligible: [0, 5, 6] },
    { amount: 500, eligible: [0, 6] },
  ]);
  assert.equal(sum(pots.map((p) => p.amount)), sum(contrib));
  // un retirado que puso más que un all-in corto: su dinero muerto sube de bote
  const p2 = E.computePots([100, 250, 400, 150], [false, false, false, true]);
  assert.deepEqual(p2, [{ amount: 400, eligible: [0, 1, 2] }, { amount: 350, eligible: [1, 2] }, { amount: 150, eligible: [2] }]);
  // un retirado que puso más que todos los vivos: el exceso va al último bote
  const p3 = E.computePots([100, 50, 200], [false, false, true]);
  assert.equal(sum(p3.map((p) => p.amount)), 350);
  assert.deepEqual(p3.map((p) => p.eligible), [[0, 1], [0]]);
  // todos al mismo nivel: un solo bote
  assert.deepEqual(E.computePots([50, 50, 50, 50], [false, false, false, false]), [{ amount: 200, eligible: [0, 1, 2, 3] }]);
  // jugadores sin aportar (eliminados antes de la mano)
  assert.deepEqual(E.computePots([0, 40, 40], [true, false, false]), [{ amount: 80, eligible: [1, 2] }]);
});

t('botes: 20.000 reparto aleatorios contra la referencia y conservación de fichas', () => {
  const rnd = E.makeRng(99);
  const r = (k) => Math.floor(rnd() * k);
  for (let it = 0; it < 20000; it++) {
    const n = 2 + r(8);
    const contrib = [], folded = [];
    const levels = Array.from({ length: 1 + r(5) }, () => 1 + r(40) * 5);
    for (let i = 0; i < n; i++) { contrib.push(rnd() < 0.15 ? 0 : levels[r(levels.length)] + (rnd() < 0.3 ? r(7) : 0)); folded.push(rnd() < 0.3); }
    if (folded.every(Boolean)) folded[r(n)] = false; // al menos un vivo
    const live = contrib.filter((c, i) => !folded[i]);
    if (!live.some((c) => c > 0)) continue; // un vivo sin aportar nada no se da en el juego
    const pots = E.computePots(contrib, folded);
    const exp = refPots(contrib, folded);
    assert.deepEqual(pots, exp, 'botes distintos de la referencia: contrib ' + JSON.stringify(contrib) + ' folded ' + JSON.stringify(folded));
    assert.equal(sum(pots.map((p) => p.amount)), sum(contrib), 'se pierden fichas');
    for (const p of pots) assert(p.eligible.length > 0 && p.eligible.every((i) => !folded[i]), 'bote sin elegibles');
    // reparto con puntuaciones aleatorias (con empates) y fichas impares desde un botón al azar
    const scores = contrib.map(() => r(4));
    const btn = r(n), order = Array.from({ length: n }, (_, k) => (btn + 1 + k) % n);
    const { won } = E.awardPots(pots, scores, order);
    assert.equal(sum(won), sum(contrib), 'awardPots pierde o crea fichas');
    assert.deepEqual(won, refAward(exp, scores, order), 'reparto distinto: contrib ' + JSON.stringify(contrib) + ' folded ' + JSON.stringify(folded) + ' scores ' + JSON.stringify(scores) + ' order ' + JSON.stringify(order));
  }
});

t('botes: empate a tres con fichas impares (2 sobrantes) y empate en bote lateral', () => {
  // 170 fichas entre 3 ganadores: 57 + 57 + 56, los 2 sobrantes a los dos primeros desde la izquierda del botón
  const pots = [{ amount: 170, eligible: [0, 1, 3] }];
  const order = [1, 2, 3, 0]; // botón en el asiento 0
  const { won, results } = E.awardPots(pots, [5, 5, -1, 5], order);
  assert.deepEqual(won, [56, 57, 0, 57]);
  assert.deepEqual(results[0].winners, [1, 3, 0]);
  // principal repartido entre 3, lateral entre 2 (impar): cada bote reparte sus sobrantes por separado
  const two = [{ amount: 100, eligible: [0, 1, 2] }, { amount: 51, eligible: [1, 2] }];
  const r2 = E.awardPots(two, [9, 9, 9], [1, 2, 0]);
  assert.deepEqual(r2.won, [33, 34 + 26, 33 + 25]); // 100 = 34 (asiento 1) + 33 + 33; 51 = 26 (asiento 1) + 25
  assert.equal(sum(r2.won), 151);
  // sin oddOrder se usa el orden de elegibles y no revienta
  assert.equal(sum(E.awardPots(two, [1, 1, 1]).won), 151);
});

// ======================================================================================
// 3. Escenarios guionizados de reglas (valores calculados a mano)
// ======================================================================================
const evLabel = (e) => (e.type === 'action' ? 'action:' + e.seat + ':' + e.action.type : e.type);

t('juego: 4 all-in de tamaños distintos + 2 retirados con dinero muerto, un ganador por bote', () => {
  const holes = { 0: '8h 8d', 1: '3c 5d', 2: '6c 7d', 3: 'Ah Ad', 4: 'Qh Qd', 5: 'Jh Jd', 6: 'Th Td' };
  const cfg = { numBots: 6, bots: bots(6), debugStacks: [1000, 1000, 1000, 120, 300, 550, 800], debugButton: 0, startBB: 20, debugDecks: [makeDeck(0, 7, holes, 'Kc Kd 9h 4s 2c')] };
  const { tour, events } = scripted(cfg, [[3, ALLIN], [4, ALLIN], [5, ALLIN], [6, ALLIN], [0, CALL], [1, FOLD], [2, FOLD]], 'handEnd');
  assert.deepEqual(find(events, 'pot').map((p) => [p.amount, p.winners]), [[630, [3]], [720, [4]], [750, [5]], [500, [6]]]);
  assert.deepEqual(stacks(tour), [200, 990, 980, 630, 720, 750, 500]);
  assert.deepEqual(find(events, 'reveal')[0].seats, [0, 3, 4, 5, 6], 'solo se enseñan los vivos');
  assert.equal(find(events, 'return').length, 0, 'las dos apuestas mayores coinciden: nada que devolver');
  assert.deepEqual(find(events, 'handEnd')[0].net, { 0: -800, 1: -10, 2: -20, 3: 510, 4: 420, 5: 200, 6: -300 });
  assert.deepEqual(find(events, 'handEnd')[0].eliminated, []);
});

t('juego: all-in corto preflop tras un limp no reabre al limpiador, pero la ciega grande sin actuar sí puede subir', () => {
  const holes = { 0: 'Ah Kd', 1: '7h 2d', 2: '8c 3d', 3: 'Qs Js' };
  const cfg = { numBots: 3, bots: bots(3), debugStacks: [30, 1000, 1000, 1000], debugButton: 0, startBB: 20, debugDecks: [makeDeck(0, 4, holes, '2c 5d 9h Ts 4c')] };
  const seen = [];
  const onTurn = (seat, tour) => seen.push([seat, tour.legalActions(seat)]);
  const { tour, events } = scripted(cfg, [[3, CALL], [0, ALLIN], [1, CALL], [2, CALL], [3, CALL]], 'street', { onTurn });
  const L = (k) => seen[k][1];
  assert.deepEqual(seen.map((s) => s[0]), [3, 0, 1, 2, 3]);
  // el héroe (30 fichas) solo puede subir "all-in" a 30: es una subida de 10 < ciega
  assert.deepEqual([L(1).canRaise, L(1).minRaiseTo, L(1).maxRaiseTo], [true, 30, 30]);
  // SB y BB no habían actuado: pueden subir, con mínimo = apuesta actual + última subida completa (20)
  assert.deepEqual([L(2).canRaise, L(2).minRaiseTo, L(2).toCall], [true, 50, 20]);
  assert.deepEqual([L(3).canRaise, L(3).minRaiseTo, L(3).toCall], [true, 50, 10]);
  // el limpiador (acción ya hecha) solo ve 10 fichas más: no se reabre
  assert.equal(L(4).canRaise, false, 'tras un all-in corto no se reabre la acción al que ya había actuado');
  assert.equal(L(4).toCall, 10);
  assert.throws(() => tour.act(3, RAISE(60)), /No es el turno|No puedes subir/);
  const a = find(events, 'action').find((e) => e.seat === 0);
  assert.deepEqual([a.action.type, a.action.to, a.action.allIn], ['raise', 30, true]);
});

t('juego: mínimo de subida tras varias subidas, en preflop y flop (restablecido por calle)', () => {
  const holes = { 0: 'Ah Kd', 1: '7h 2d', 2: '8c 3d', 3: 'Qs Js' };
  const cfg = { numBots: 3, bots: bots(3), startStack: 5000, debugButton: 0, startBB: 20, debugDecks: [makeDeck(0, 4, holes, '2c 5d 9h Ts 4c')] };
  const mins = [];
  const onTurn = (seat, tour) => { const l = tour.legalActions(seat); mins.push([seat, l.minRaiseTo, l.canRaise]); };
  const script = [
    [3, RAISE(60)], [0, RAISE(160)], [1, RAISE(260)], [2, FOLD], [3, CALL], [0, CALL], // preflop
    [1, BET(30)], [3, RAISE(60)], [0, RAISE(150)], [1, RAISE(240)], [3, FOLD], [0, CALL], // flop
  ];
  const { tour } = scripted(cfg, script, (ev, evs) => ev.type === 'street' && evs.filter((e) => e.type === 'street').length === 2, { onTurn });
  assert.deepEqual(mins, [
    [3, 40, true], [0, 100, true], [1, 260, true], [2, 360, true], [3, 360, true], [0, 360, true],
    [1, 20, true], [3, 60, true], [0, 90, true], [1, 240, true], [3, 330, true], [0, 330, true],
  ]);
  assert.equal(tour.getState().street, 'turn');
  // una subida por debajo del mínimo se rechaza sin tocar el estado
  const t2 = new Tournament(Object.assign({}, cfg, { debugDecks: [makeDeck(0, 4, holes, '2c 5d 9h Ts 4c')] }), { decide: () => CALL });
  let ev;
  do { ev = t2.advance(); } while (ev.type !== 'heroTurn');
  const before = JSON.stringify(t2.toJSON());
  assert.equal(ev.legal.minRaiseTo, 40);
  for (const bad of [RAISE(39), RAISE(20), RAISE(0), RAISE(-100), { type: 'raise' }, { type: 'raise', to: NaN }, { type: 'bet', to: 'abc' }, CHECK, { type: 'raise', to: Infinity }, { type: 'xyz' }, null, undefined]) {
    assert.throws(() => t2.act(0, bad), Error, 'debería rechazar ' + JSON.stringify(bad));
  }
  assert.throws(() => t2.act(1, CALL), /No es el turno/);
  assert.equal(JSON.stringify(t2.toJSON()), before, 'una acción rechazada no debe cambiar el estado');
  assert.equal(t2.act(0, RAISE(40)).action.to, 40, 'el mínimo exacto sí vale');
  // opción de la ciega grande: no se puede retirarse ni pagar cuando no hay nada que igualar
  const t3 = new Tournament({ numBots: 3, bots: bots(3), startStack: 5000, debugButton: 2, startBB: 20 }, { decide: () => CALL });
  do { ev = t3.advance(); } while (ev.type !== 'heroTurn');
  assert.equal(ev.legal.canCheck, true);
  const before3 = JSON.stringify(t3.toJSON());
  for (const bad of [FOLD, CALL, RAISE(39)]) assert.throws(() => t3.act(0, bad), Error, 'en la opción de la BB debería rechazar ' + JSON.stringify(bad));
  assert.equal(JSON.stringify(t3.toJSON()), before3);
  assert.equal(t3.act(0, CHECK).action.type, 'check');
});

t('juego: ante con all-in (quien no cubre el ante) no pone ciega y compite solo por el bote principal', () => {
  const holes = { 0: 'Kh Kd', 1: 'Ah Ad', 2: '7c 2d' };
  const cfg = { numBots: 2, bots: bots(2), debugStacks: [1000, 5, 1000], debugButton: 1, startBB: 20, blindSpeed: 'turbo', debugDecks: [makeDeck(2, 3, holes, '3s 5c 9d Jh 4c')] };
  const script = [[2, CALL], [0, CALL], [0, CHECK], [2, CHECK], [0, CHECK], [2, CHECK], [0, CHECK], [2, CHECK]];
  const { tour, events } = (() => {
    const queue = script.slice();
    const decide = (v, seat) => { const [s, a] = queue.shift(); assert.equal(s, seat); return a; };
    const tr = startAtLevel(cfg, { decide }, 4);
    const evs = [];
    for (let i = 0; i < 200; i++) {
      const ev = tr.advance();
      evs.push(ev);
      if (ev.type === 'heroTurn') { const [s, a] = queue.shift(); assert.equal(s, 0); evs.push(tr.act(0, a)); }
      if (ev.type === 'handEnd') break;
    }
    assert.equal(queue.length, 0);
    return { tour: tr, events: evs };
  })();
  const hs = events[0];
  assert.deepEqual([hs.level, hs.sb, hs.bb, hs.ante, hs.levelUp, hs.button, hs.sbSeat, hs.bbSeat], [4, 30, 60, 8, true, 2, 0, 1]);
  assert.deepEqual(find(events, 'antes')[0], { type: 'antes', perPlayer: 8, total: 21, handNo: 19 });
  assert.deepEqual(find(events, 'post').map((e) => [e.seat, e.kind, e.amount, e.allIn]), [[0, 'sb', 30, false]], 'la BB (all-in por el ante) no pone ciega');
  assert.deepEqual(find(events, 'pot').map((p) => [p.amount, p.winners]), [[15, [1]], [126, [0]]]);
  assert.deepEqual(stacks(tour), [1058, 15, 932]);
  assert.equal(tour.players[1].stats.allIns, 1);
  assert.equal(find(events, 'handEnd')[0].eliminated.length, 0);
});

t('juego: empate a tres con 170 fichas (57-57-56): las impares a los dos primeros a la izquierda del botón', () => {
  const holes = { 0: '2c 3d', 1: '4c 5d', 2: '6c 7d', 3: '8c 9d' };
  const cfg = { numBots: 3, bots: bots(3), debugStacks: [50, 50, 1000, 50], debugButton: 0, startBB: 20, debugDecks: [makeDeck(0, 4, holes, 'As Ks Qs Js Ts')] };
  const { tour, events } = scripted(cfg, [[3, ALLIN], [0, ALLIN], [1, ALLIN], [2, FOLD]], 'handEnd');
  const pot = find(events, 'pot');
  assert.equal(pot.length, 1);
  assert.deepEqual(pot[0].winners, [1, 3, 0]);
  assert.deepEqual([pot[0].shares[1], pot[0].shares[3], pot[0].shares[0]], [57, 57, 56]);
  assert.deepEqual(stacks(tour), [56, 57, 980, 57]);
});

t('juego: run-out cuando queda un solo jugador con fichas que ya igualó (y NO antes mientras haya dos activos)', () => {
  const holes = { 0: 'Qh Qd', 1: 'Kh Kd', 2: 'Ah Ad' };
  const cfg = { numBots: 2, bots: bots(2), debugStacks: [1000, 400, 30], debugButton: 0, startBB: 20, debugDecks: [makeDeck(0, 3, holes, '2c 7d 9h 4s 3d')] };
  const viewsAt = {};
  const { tour, events } = scripted(cfg, [[0, RAISE(100)], [1, CALL], [2, ALLIN], [1, ALLIN], [0, CALL]], (ev) => {
    return ev.type === 'handEnd';
  }, { onTurn: (seat, tr) => { if (seat === 1 && tr.getState().street === 'flop') viewsAt.flopTurn = tr.getView(0).players[2].hole.slice(); } });
  assert.deepEqual(events.map(evLabel).filter((x) => x !== 'heroTurn'), [
    'handStart', 'post', 'post', 'deal', 'action:0:raise', 'action:1:call', 'action:2:call', 'street',
    'action:1:bet', 'action:0:call', 'reveal', 'street', 'street', 'showdown', 'pot', 'pot', 'handEnd']);
  assert.deepEqual(viewsAt.flopTurn, [], 'el all-in corto no enseña sus cartas mientras haya apuestas entre dos jugadores');
  assert.deepEqual(find(events, 'reveal')[0].seats, [0, 1, 2]);
  assert.deepEqual(find(events, 'pot').map((p) => [p.amount, p.winners]), [[90, [2]], [740, [1]]]);
  assert.deepEqual(stacks(tour), [600, 740, 90]);
});

t('juego: quien gana sin showdown no enseña cartas (ni en la vista ni en el historial)', () => {
  const holes = { 0: 'Ah Ad', 1: 'Kh Kd', 2: 'Qh Qd' };
  const cfg = { numBots: 2, bots: bots(2), startStack: 5000, debugButton: 0, startBB: 20, debugDecks: [makeDeck(0, 3, holes, '2c 7d 9h 4s 3d')] };
  // el héroe sube, el SB paga, el BB se retira; en el flop el héroe apuesta y el SB se retira
  const { tour, events } = scripted(cfg, [[0, RAISE(60)], [1, CALL], [2, FOLD], [1, CHECK], [0, BET(100)], [1, FOLD]], 'handEnd');
  assert.equal(find(events, 'showdown').length, 0);
  assert.equal(find(events, 'reveal').length, 0);
  const pot = find(events, 'pot');
  assert(pot.every((p) => p.uncontested && p.handName === null), 'bote sin disputar');
  for (const seat of [1, 2]) {
    const v = tour.getView(seat);
    assert.deepEqual(v.players[0].hole, [], 'la vista del asiento ' + seat + ' no debe ver las cartas del ganador sin showdown');
    assert.equal(v.players[0].revealed, false);
  }
  assert.deepEqual(tour.getView(0).players[1].hole, []);
  assert.deepEqual(tour.getView(0).handHistory[0].showdown, []);
  assert.equal(tour.getView(1).handHistory.length, 0, 'el historial de manos es solo del héroe');
  // y el caso contrario: una apuesta en el river que no se paga tampoco enseña
  const holes2 = { 0: 'Ah Ad', 1: 'Kh Kd', 2: 'Qh Qd' };
  const cfg2 = { numBots: 2, bots: bots(2), startStack: 5000, debugButton: 0, startBB: 20, debugDecks: [makeDeck(0, 3, holes2, '2c 7d 9h 4s 3d')] };
  const r2 = scripted(cfg2, [[0, CALL], [1, CALL], [2, CHECK], [1, CHECK], [2, CHECK], [0, CHECK], [1, CHECK], [2, CHECK], [0, CHECK], [1, CHECK], [2, CHECK], [0, BET(200)], [1, FOLD], [2, FOLD]], 'handEnd');
  assert.equal(find(r2.events, 'showdown').length, 0);
  assert.deepEqual(r2.tour.getView(2).players[0].hole, []);
});

// Desarrolla un 3→2 con un bot eliminado en la mano 1 (kind = 'btn' | 'sb' | 'bb': su papel en esa mano) y devuelve los dos handStart
function threeToTwo(kind) {
  const board = 'As 9d 5h 8c Jd';
  let holes, st, btn, script, bust;
  if (kind === 'btn') { btn = 2; bust = 2; holes = { 0: '3c 4d', 1: 'Kh Kd', 2: '7s 2c' }; st = [1000, 1000, 60]; script = [[2, ALLIN], [0, FOLD], [1, CALL]]; }
  if (kind === 'sb') { btn = 0; bust = 1; holes = { 0: '3c 4d', 1: '7s 2c', 2: 'Kh Kd' }; st = [1000, 60, 1000]; script = [[0, FOLD], [1, ALLIN], [2, CALL]]; }
  if (kind === 'bb') { btn = 2; bust = 1; holes = { 0: 'Kh Kd', 1: '7s 2c', 2: '3c 4d' }; st = [1000, 60, 1000]; script = [[2, FOLD], [0, RAISE(100)], [1, ALLIN]]; }
  const cfg = { numBots: 2, bots: bots(2), debugStacks: st, debugButton: btn, startBB: 20, debugDecks: [makeDeck(btn, 3, holes, board)] };
  const { tour, events } = scripted(cfg, script, 'handEnd');
  assert.deepEqual(find(events, 'handEnd')[0].eliminated, [{ seat: bust, place: 3 }]);
  let hs2 = null, firstToAct = null;
  for (let i = 0; i < 50 && firstToAct === null; i++) {
    const ev = tour.advance();
    if (ev.type === 'handStart') hs2 = ev;
    if (ev.type === 'deal') firstToAct = tour.getState().toAct;
  }
  return { hs1: events[0], hs2, tour, bust, firstToAct };
}

t('heads-up tras eliminar a uno de tres (botón / SB / BB eliminado): roles válidos y orden de acción', () => {
  for (const kind of ['btn', 'sb', 'bb']) {
    const { hs1, hs2, tour, bust, firstToAct } = threeToTwo(kind);
    assert(hs2, 'no empieza la mano siguiente (' + kind + ')');
    const alive = [0, 1, 2].filter((s) => s !== bust);
    assert(alive.includes(hs2.button), kind + ': el botón debe ser un jugador vivo');
    assert.equal(hs2.sbSeat, hs2.button, kind + ': heads-up: el botón pone la SB');
    assert.equal(hs2.bbSeat, alive.find((s) => s !== hs2.button), kind + ': la otra persona pone la BB');
    const st = tour.getState();
    assert.equal(G.positionName(st, hs2.button), 'BTN');
    assert.equal(G.positionName(st, hs2.bbSeat), 'BB');
    assert.equal(G.positionName(st, bust), null);
    assert.equal(st.remaining, 2);
    assert.equal(firstToAct, hs2.button, kind + ': preflop actúa primero el botón (SB)');
    assert.equal(hs1.handNo + 1, hs2.handNo);
  }
});

t('heads-up tras 3→2: nadie debería poner la misma ciega en manos consecutivas', () => {
  const repeats = [];
  for (const kind of ['btn', 'sb', 'bb']) {
    const { hs1, hs2 } = threeToTwo(kind);
    if (hs2.bbSeat === hs1.bbSeat) repeats.push('eliminado el ' + kind + ': el asiento ' + hs1.bbSeat + ' pone la ciega grande dos manos seguidas (mano ' + hs1.handNo + ' y ' + hs2.handNo + ')');
    if (hs2.sbSeat === hs1.sbSeat) repeats.push('eliminado el ' + kind + ': el asiento ' + hs1.sbSeat + ' pone la ciega pequeña dos manos seguidas (mano ' + hs1.handNo + ' y ' + hs2.handNo + ')');
  }
  assert.deepEqual(repeats, []);
});

t('estadísticas vpip/pfr/sawFlop/wtsd/wsd/post* en tres manos guionizadas', () => {
  const holes = { 0: 'Ah Ad', 1: 'Kh Kd', 2: '7c 2d' };
  const cfg = {
    numBots: 2, bots: bots(2), startStack: 5000, debugButton: 0, startBB: 20,
    debugDecks: [makeDeck(0, 3, holes, '2c 7d 9h 4s 3d'), makeDeck(1, 3, holes, '2c 7d 9h 4s 3d'), makeDeck(2, 3, holes, '2c 8d 9h 4s 6d')],
  };
  const script = [
    // mano 1: el héroe sube, SB paga, BB se retira; flop: check, apuesta, pago; turn: check-check; river: apuesta, pago
    [0, RAISE(60)], [1, CALL], [2, FOLD], [1, CHECK], [0, BET(80)], [1, CALL], [1, CHECK], [0, CHECK], [1, BET(100)], [0, CALL],
    // mano 2 (botón 1): subida, 3-bet, la BB (héroe) se retira, 4-bet, el SB se retira
    [1, RAISE(60)], [2, RAISE(200)], [0, FOLD], [1, RAISE(600)], [2, FOLD],
    // mano 3 (botón 2): limp del botón, el SB (héroe) completa, la BB pasa; flop: el héroe apuesta y se retiran
    [2, CALL], [0, CALL], [1, CHECK], [0, BET(40)], [1, FOLD], [2, FOLD],
  ];
  let ends = 0;
  const { tour } = scripted(cfg, script, (ev) => ev.type === 'handEnd' && ++ends === 3);
  const S = (i) => tour.players[i].stats;
  const pick = (s, ks) => ks.map((k) => s[k]);
  const KS = ['hands', 'vpip', 'pfr', 'sawFlop', 'wtsd', 'wsd', 'postBets', 'postCalls', 'postChecks', 'postFolds', 'handsWon', 'allIns'];
  assert.deepEqual(pick(S(0), KS), [3, 2, 1, 2, 1, 1, 2, 1, 1, 0, 2, 0], 'héroe: ' + JSON.stringify(S(0)));
  assert.deepEqual(pick(S(1), KS), [3, 2, 1, 2, 1, 0, 1, 1, 2, 1, 1, 0], 'asiento 1: ' + JSON.stringify(S(1)));
  assert.deepEqual(pick(S(2), KS), [3, 2, 1, 1, 0, 0, 0, 0, 0, 1, 0, 0], 'asiento 2: ' + JSON.stringify(S(2)));
});

// ======================================================================================
// 4. Árbitro independiente: reconstruye las reglas desde el flujo de eventos (sin leer el estado interno del
//    torneo salvo para comparar) y exige que el motor coincida en cada turno y en cada mano.
// ======================================================================================
const zeroStats = () => ({ hands: 0, vpip: 0, pfr: 0, sawFlop: 0, wtsd: 0, wsd: 0, postBets: 0, postCalls: 0, postChecks: 0, postFolds: 0, handsWon: 0, allIns: 0 });
const num6 = (arr) => { const a = arr.slice(); while (a.length < 6) a.push(0); return a.reduce((x, y) => x * 13 + y, 0); };

function makeReferee(tour) {
  const n = tour.players.length;
  const levels = G.buildLevels(tour.cfg.startBB);
  const per = G.BLIND_SPEEDS[tour.cfg.blindSpeed].hands;
  const total = sum(tour.players.map((p) => p.stack));
  const R = { cover: { returns: 0, reveals: 0, uncontested: 0, sidePots3: 0, blindAllIn: 0, anteAllIn: 0, noReopen: 0, lenient: 0, ties: 0, hands: 0, doubleBust: 0, antes: 0 }, expStats: Array.from({ length: n }, zeroStats), botErrorsExpected: 0 };
  let H = null, prev = null, handsDone = 0;
  const fail = (msg) => { throw new Error('[mano ' + (H ? H.handNo : '-') + '] ' + msg); };
  const need = (c, msg) => { if (!c) fail(msg); };
  const live = () => { const o = []; for (let i = 0; i < n; i++) if (H.inHand[i] && !H.folded[i]) o.push(i); return o; };
  const active = () => live().filter((i) => !H.allIn[i]);
  const needsAction = (i) => {
    if (!H.inHand[i] || H.folded[i] || H.allIn[i]) return false;
    if (H.bet[i] < H.curBet) return true;
    if (H.acted[i]) return false;
    return active().some((j) => j !== i);
  };
  const nextActor = (from) => {
    if (live().length <= 1) return -1;
    for (let k = 1; k <= n; k++) { const s = (from + k) % n; if (needsAction(s)) return s; }
    return -1;
  };
  const nextAlive = (from) => { for (let k = 1; k <= n; k++) { const s = (from + k) % n; if (H.inHand[s]) return s; } return -1; };
  const potNow = () => sum(H.contrib);
  const legalModel = (seat) => {
    const owe = H.curBet - H.bet[seat], stack = H.stack[seat];
    const toCall = Math.max(0, Math.min(owe, stack));
    const reopened = H.actedTo[seat] === null || H.curBet - H.actedTo[seat] >= H.lastFull;
    const canRaise = stack > owe && reopened && active().some((j) => j !== seat);
    const allInTo = H.bet[seat] + stack;
    return { toCall, canRaise, minRaiseTo: canRaise ? Math.min(H.curBet + H.lastFull, allInTo) : allInTo, maxRaiseTo: allInTo, owe, stack, reopened };
  };
  const expectedReturn = () => {
    const idx = [];
    for (let i = 0; i < n; i++) if (H.inHand[i]) idx.push(i);
    idx.sort((a, b) => H.contrib[b] - H.contrib[a]);
    const top = idx[0], delta = H.contrib[top] - (idx.length > 1 ? H.contrib[idx[1]] : 0);
    return delta > 0 && !H.folded[top] ? { seat: top, amount: delta } : null;
  };
  const afterRound = () => {
    const ret = expectedReturn();
    if (ret) { H.expect = ['return']; return; }
    if (live().length <= 1) H.expect = ['pot'];
    else if (H.street === 'river') H.expect = ['showdown'];
    else if (active().length >= 2) H.expect = ['street'];
    else H.expect = [H.revealed ? 'street' : 'reveal'];
  };
  const setActor = (from) => {
    H.toAct = nextActor(from);
    if (H.toAct < 0) afterRound(); else H.expect = ['heroTurn', 'action'];
    const S = tour.getState();
    need(S.toAct === H.toAct, 'el motor espera al asiento ' + S.toAct + ' y el árbitro al ' + H.toAct + ' (calle ' + H.street + ', acciones ' + H.log.join(','));
  };

  // El motor se compara en cada turno (también el de los bots): legal debe coincidir con el modelo
  R.checkTurn = (seat, L) => {
    need(H && H.expect && H.expect.includes('action'), 'turno de ' + seat + ' en un momento inesperado');
    need(H.toAct === seat, 'turno del asiento ' + seat + ' pero el árbitro esperaba al ' + H.toAct);
    const m = legalModel(seat);
    const got = { toCall: L.toCall, canRaise: L.canRaise, minRaiseTo: L.minRaiseTo, maxRaiseTo: L.maxRaiseTo, canFold: L.canFold, canCheck: L.canCheck, canCall: L.canCall, isBet: L.isBet, pot: L.pot, currentBet: L.currentBet, myBet: L.myBet, stack: L.stack };
    const exp = { toCall: m.toCall, canRaise: m.canRaise, minRaiseTo: m.minRaiseTo, maxRaiseTo: m.maxRaiseTo, canFold: m.toCall > 0, canCheck: m.toCall === 0, canCall: m.toCall > 0, isBet: H.curBet === 0, pot: potNow(), currentBet: H.curBet, myBet: H.bet[seat], stack: H.stack[seat] };
    assert.deepEqual(got, exp, '[mano ' + H.handNo + '] legalActions(' + seat + ') distinto del modelo en ' + H.street + ' (acciones ' + H.log.join(',') + ')');
    if (!m.canRaise && m.stack > m.owe && m.owe > 0) R.cover.noReopen++;
    return m;
  };
  // Acción que debería resultar de una acción "mal formada" de un bot (el motor las corrige en vez de lanzar)
  R.lenientExpect = (seat, raw) => {
    const m = legalModel(seat), canCheck = m.toCall === 0, canCall = m.toCall > 0;
    const fb = canCheck ? { type: 'check' } : { type: 'call' };
    const t0 = raw && raw.type;
    if (t0 === 'fold') return canCall ? { type: 'fold' } : { type: 'check' };
    if (t0 === 'check') return canCheck ? { type: 'check' } : fb;
    if (t0 === 'call') return canCall ? { type: 'call' } : { type: 'check' };
    if (t0 === 'bet' || t0 === 'raise' || t0 === 'allin') {
      if (!m.canRaise) return t0 === 'allin' && m.stack <= m.owe && canCall ? { type: 'call' } : fb;
      let to = t0 === 'allin' ? m.maxRaiseTo : Math.round(Number(raw.to));
      if (!Number.isFinite(to)) return fb;
      if (to >= m.maxRaiseTo) to = m.maxRaiseTo; else if (to < m.minRaiseTo) to = m.minRaiseTo;
      return { type: H.curBet === 0 ? 'bet' : 'raise', to };
    }
    return fb;
  };
  R.expectSub = (seat, exp) => { H.sub = { seat, exp }; R.cover.lenient++; };

  R.onEvent = (ev) => {
    const S = tour.getState();
    const types = ev.type;
    if (H && H.expect) need(H.expect.includes(types) || types === 'tournamentEnd', 'evento ' + types + ' inesperado; se esperaba ' + H.expect.join('|') + ' (calle ' + H.street + ')');
    switch (types) {
      case 'handStart': {
        if (prev) need(ev.handNo === prev.handNo + 1, 'handNo no consecutivo');
        H = { handNo: ev.handNo, log: [], expect: null, posts: [], won: new Array(n).fill(0), potSum: 0, potEvents: 0, px: Array.from({ length: n }, () => ({ vpip: false, pfr: false, win: false, ws: false, ai: false })), revealed: false, sub: null };
        H.inHand = S.players.map((p) => !p.out);
        H.startStack = S.players.map((p) => p.stack);
        H.stack = H.startStack.slice(); H.bet = new Array(n).fill(0); H.contrib = new Array(n).fill(0);
        H.folded = new Array(n).fill(false); H.allIn = new Array(n).fill(false);
        H.street = 'preflop'; H.board = []; H.curBet = 0; H.lastFull = 0;
        H.acted = new Array(n).fill(false); H.actedTo = new Array(n).fill(null);
        const alive = []; for (let i = 0; i < n; i++) if (H.inHand[i]) alive.push(i);
        need(alive.length >= 2, 'mano con menos de dos jugadores');
        need(alive.every((i) => H.startStack[i] > 0), 'jugador vivo sin fichas');
        H.button = ev.button;
        if (prev) {
          const was = H.button; H.button = prev.button; H.button = nextAlive(prev.button);
          // Excepción al pasar a heads-up: nadie repite ciega, así que la BB anterior pasa a SB (botón); si ya no está, sigue el botón anterior
          if (prev.players >= 3 && alive.length === 2) { if (H.inHand[prev.bbSeat]) H.button = prev.bbSeat; else if (H.inHand[prev.button]) H.button = prev.button; }
          need(was === H.button, 'el botón debe pasar al siguiente jugador vivo (o, al pasar a heads-up, a quien puso la BB): era ' + prev.button + ' y salió ' + was + ' (esperado ' + H.button + ')');
        }
        need(H.inHand[H.button], 'el botón está en un eliminado');
        if (alive.length === 2) { H.sbSeat = H.button; H.bbSeat = nextAlive(H.button); } else { H.sbSeat = nextAlive(H.button); H.bbSeat = nextAlive(H.sbSeat); }
        assert.deepEqual([ev.sbSeat, ev.bbSeat], [H.sbSeat, H.bbSeat], '[mano ' + H.handNo + '] ciegas mal asignadas con ' + alive.length + ' vivos');
        const idx = per > 0 ? Math.min(29, Math.floor((H.handNo - 1) / per)) : 0, lv = levels[idx];
        assert.deepEqual([ev.level, ev.sb, ev.bb, ev.ante], [lv.level, lv.sb, lv.bb, lv.ante], '[mano ' + H.handNo + '] nivel/ciegas');
        need(ev.levelUp === (H.handNo > 1 && idx !== (prev ? prev.idx : 0)), 'levelUp incorrecto');
        need(ev.nextLevelIn === (per > 0 && idx < 29 ? per - ((H.handNo - 1) % per) : 0), 'nextLevelIn incorrecto: ' + ev.nextLevelIn);
        H.idx = idx; H.sb = lv.sb; H.bb = lv.bb; H.ante = lv.ante; H.lastFull = lv.bb;
        for (const i of alive) R.expStats[i].hands++;
        H.expect = lv.ante > 0 ? ['antes'] : ['post'];
        // las posiciones nombradas deben ser coherentes con los roles
        const nm = (s) => G.positionName(S, s);
        need(nm(H.button) === 'BTN', 'posición del botón: ' + nm(H.button));
        if (alive.length > 2) { need(nm(H.sbSeat) === 'SB' && nm(H.bbSeat) === 'BB', 'posiciones SB/BB: ' + nm(H.sbSeat) + '/' + nm(H.bbSeat)); } else need(nm(H.bbSeat) === 'BB', 'posición de la BB heads-up');
        for (let i = 0; i < n; i++) if (!H.inHand[i]) need(nm(i) === null, 'un eliminado tiene posición');
        break;
      }
      case 'antes': {
        let tot = 0;
        for (let i = 0; i < n; i++) if (H.inHand[i]) {
          const a = Math.min(H.ante, H.stack[i]);
          H.stack[i] -= a; H.contrib[i] += a; tot += a;
          if (H.stack[i] === 0) { H.allIn[i] = true; R.cover.anteAllIn++; if (!H.px[i].ai) { H.px[i].ai = true; R.expStats[i].allIns++; } }
        }
        assert.deepEqual([ev.perPlayer, ev.total], [H.ante, tot], '[mano ' + H.handNo + '] antes');
        R.cover.antes++;
        H.expect = ['post', 'deal'];
        break;
      }
      case 'post': {
        const kind = ev.kind, seat = kind === 'sb' ? H.sbSeat : H.bbSeat;
        need(!H.posts.some((p) => p.kind === kind) && (kind === 'sb' || H.posts.some((p) => p.kind === 'sb') || H.stack[H.sbSeat] === 0), 'orden de ciegas');
        const amt = Math.min(kind === 'sb' ? H.sb : H.bb, H.stack[seat]);
        assert.deepEqual([ev.seat, ev.amount, ev.allIn], [seat, amt, amt === H.stack[seat]], '[mano ' + H.handNo + '] post ' + kind);
        need(amt > 0, 'post de 0 fichas');
        H.stack[seat] -= amt; H.bet[seat] += amt; H.contrib[seat] += amt;
        if (H.stack[seat] === 0) { H.allIn[seat] = true; R.cover.blindAllIn++; if (!H.px[seat].ai) { H.px[seat].ai = true; R.expStats[seat].allIns++; } }
        H.posts.push({ kind, seat });
        H.expect = ['post', 'deal'];
        break;
      }
      case 'deal': {
        // las ciegas que faltan solo pueden faltar si el jugador ya estaba sin fichas tras el ante
        for (const [kind, seat] of [['sb', H.sbSeat], ['bb', H.bbSeat]]) {
          if (!H.posts.some((p) => p.kind === kind)) need(H.stack[seat] === 0, 'falta el post de la ' + kind + ' del asiento ' + seat + ' que tiene ' + H.stack[seat]);
        }
        H.curBet = Math.max(H.bb, ...H.bet);
        H.acted.fill(false); H.actedTo.fill(null); H.lastFull = H.bb;
        const held = new Set();
        for (let i = 0; i < n; i++) {
          const hole = S.players[i].hole;
          need(hole.length === (H.inHand[i] ? 2 : 0), 'asiento ' + i + ' tiene ' + hole.length + ' cartas');
          for (const c of hole) { need(!held.has(c), 'carta repetida ' + c); held.add(c); }
        }
        setActor(H.bbSeat);
        break;
      }
      case 'heroTurn': {
        need(ev.seat === 0 && H.toAct === 0, 'heroTurn en un turno que no es del héroe');
        R.checkTurn(0, ev.legal);
        H.expect = ['action'];
        break;
      }
      case 'action': {
        const seat = ev.seat, a = ev.action, m = legalModel(seat);
        need(H.toAct === seat, 'actúa el asiento ' + seat + ' pero tocaba al ' + H.toAct);
        let amount = 0;
        switch (a.type) {
          case 'fold': need(m.owe > 0, 'fold sin apuesta que igualar'); H.folded[seat] = true; break;
          case 'check': need(m.owe <= 0, 'check con apuesta que igualar'); break;
          case 'call': need(m.owe > 0, 'call sin apuesta'); amount = Math.min(m.owe, m.stack); break;
          case 'bet': case 'raise': {
            need(m.canRaise, a.type + ' no permitido por el modelo (acciones ' + H.log.join(',') + ')');
            need((a.type === 'bet') === (H.curBet === 0), 'bet/raise mal clasificado');
            amount = a.to - H.bet[seat];
            need(a.to > H.curBet && amount <= m.stack, 'importe imposible ' + JSON.stringify(a));
            need(a.to >= m.minRaiseTo || a.to === m.maxRaiseTo, 'subida por debajo del mínimo: ' + a.to + ' < ' + m.minRaiseTo);
            break;
          }
          default: fail('tipo de acción desconocido ' + a.type);
        }
        need(a.amount === amount, 'amount ' + a.amount + ' ≠ ' + amount + ' (' + a.type + ')');
        H.stack[seat] -= amount; H.bet[seat] += amount; H.contrib[seat] += amount;
        if (H.stack[seat] === 0 && !H.allIn[seat]) { H.allIn[seat] = true; if (!H.px[seat].ai) { H.px[seat].ai = true; R.expStats[seat].allIns++; } }
        need(a.to === H.bet[seat] && a.allIn === H.allIn[seat], 'to/allIn de la acción: ' + JSON.stringify(a));
        if (a.type === 'bet' || a.type === 'raise') {
          const inc = a.to - H.curBet;
          if (inc >= H.lastFull) { H.lastFull = inc; for (let i = 0; i < n; i++) if (i !== seat) H.acted[i] = false; }
          H.curBet = a.to;
        }
        H.acted[seat] = true; H.actedTo[seat] = H.curBet;
        need(ev.pot === potNow(), 'pot del evento ' + ev.pot + ' ≠ ' + potNow());
        H.log.push(seat + ':' + a.type + (a.to ? '@' + a.to : ''));
        // estadísticas esperadas
        const st = R.expStats[seat];
        if (H.street === 'preflop') {
          if ((a.type === 'call' || a.type === 'bet' || a.type === 'raise') && !H.px[seat].vpip) { H.px[seat].vpip = true; st.vpip++; }
          if ((a.type === 'bet' || a.type === 'raise') && !H.px[seat].pfr) { H.px[seat].pfr = true; st.pfr++; }
        } else if (a.type === 'bet' || a.type === 'raise') st.postBets++;
        else if (a.type === 'call') st.postCalls++;
        else if (a.type === 'check') st.postChecks++;
        else st.postFolds++;
        if (H.sub && H.sub.seat === seat) {
          const e = H.sub.exp;
          need(a.type === e.type || ((a.type === 'bet' || a.type === 'raise') && (e.type === 'bet' || e.type === 'raise')), 'acción de bot mal corregida: se esperaba ' + JSON.stringify(e) + ' y salió ' + JSON.stringify(a));
          if (e.to !== undefined) need(a.to === e.to, 'subida de bot mal corregida a ' + a.to + ' en vez de ' + e.to);
        }
        H.sub = null;
        setActor(seat);
        break;
      }
      case 'return': {
        const ex = expectedReturn();
        need(ex && ex.seat === ev.seat && ex.amount === ev.amount, 'return ' + JSON.stringify([ev.seat, ev.amount]) + ' ≠ esperado ' + JSON.stringify(ex));
        H.contrib[ev.seat] -= ev.amount; H.stack[ev.seat] += ev.amount; H.bet[ev.seat] = Math.max(0, H.bet[ev.seat] - ev.amount);
        if (H.stack[ev.seat] > 0) H.allIn[ev.seat] = false;
        R.cover.returns++;
        afterRound();
        break;
      }
      case 'reveal': {
        assert.deepEqual(ev.seats, live(), '[mano ' + H.handNo + '] reveal debe enseñar a todos los vivos y solo a ellos');
        need(active().length < 2 && H.street !== 'river', 'reveal con apuestas pendientes');
        H.revealed = true; R.cover.reveals++;
        H.expect = ['street'];
        break;
      }
      case 'street': {
        const next = { preflop: 'flop', flop: 'turn', turn: 'river' }[H.street];
        need(ev.street === next, 'calle ' + ev.street + ' tras ' + H.street);
        need(ev.newCards.length === (next === 'flop' ? 3 : 1), 'nº de cartas nuevas');
        assert.deepEqual(ev.board, H.board.concat(ev.newCards));
        const seenC = new Set(H.board);
        for (const c of ev.newCards) { need(!seenC.has(c) && !S.players.some((p) => p.hole.includes(c)), 'carta del tablero repetida con otra visible/propia ' + c); }
        const holes = S.players.flatMap((p) => p.hole);
        for (const c of ev.newCards) need(!holes.includes(c), 'carta del tablero en la mano de alguien');
        H.board = ev.board.slice(); H.street = next;
        H.bet.fill(0); H.curBet = 0; H.lastFull = H.bb; H.acted.fill(false); H.actedTo.fill(null);
        need(S.pot === potNow(), 'pot del estado ' + S.pot + ' ≠ ' + potNow());
        if (next === 'flop') for (const i of live()) R.expStats[i].sawFlop++;
        if (active().length >= 2) setActor(H.button);
        else { H.toAct = -1; H.expect = [next === 'river' ? 'showdown' : 'street']; need(H.revealed, 'run-out sin reveal'); }
        break;
      }
      case 'showdown': {
        need(H.board.length === 5, 'showdown sin 5 cartas en el tablero');
        assert.deepEqual(ev.hands.map((h) => h.seat), live(), '[mano ' + H.handNo + '] showdown debe incluir a todos los vivos');
        H.scores = new Array(n).fill(-1);
        for (const h of ev.hands) {
          assert.deepEqual(h.hole, S.players[h.seat].hole);
          H.scores[h.seat] = num6(ref7(h.hole.concat(H.board)));
          R.expStats[h.seat].wtsd++;
        }
        // el orden relativo del motor debe ser el de la referencia
        for (const a of ev.hands) for (const b of ev.hands) need(sign(a.score - b.score) === sign(H.scores[a.seat] - H.scores[b.seat]), 'orden en el showdown distinto del de referencia');
        H.showdown = true;
        H.expect = ['pot'];
        break;
      }
      case 'pot': {
        H.potEvents++;
        need(sum(Object.values(ev.shares)) === ev.amount, 'shares ≠ amount');
        need(ev.shares && ev.winners.every((w) => ev.shares[w] > 0) && Object.keys(ev.shares).length === ev.winners.length, 'ganadores/shares incoherentes');
        H.potSum += ev.amount;
        for (const w of ev.winners) {
          H.won[w] += ev.shares[w];
          if (!H.px[w].win) { H.px[w].win = true; R.expStats[w].handsWon++; }
          if (!ev.uncontested && !H.px[w].ws) { H.px[w].ws = true; R.expStats[w].wsd++; }
        }
        if (ev.uncontested) R.cover.uncontested++;
        if (ev.winners.length > 1) R.cover.ties++;
        if (ev.index >= 2) R.cover.sidePots3++;
        H.expect = ['pot', 'handEnd'];
        break;
      }
      case 'handEnd': {
        R.cover.hands++;
        const lv = live();
        const contrib = H.contrib;
        const totalPot = sum(contrib);
        need(H.potSum === totalPot, 'la suma de los botes repartidos ' + H.potSum + ' ≠ lo aportado ' + totalPot);
        let won;
        if (lv.length === 1) { won = new Array(n).fill(0); won[lv[0]] = totalPot; need(!H.showdown, 'showdown con un solo vivo'); }
        else {
          const order = Array.from({ length: n }, (_, k) => (H.button + 1 + k) % n);
          won = refAward(refPots(contrib, H.folded.map((f, i) => f || !H.inHand[i])), H.scores, order);
        }
        const net = {};
        for (let i = 0; i < n; i++) if (H.inHand[i]) net[i] = won[i] - contrib[i];
        assert.deepEqual(ev.net, net, '[mano ' + H.handNo + '] resultado neto distinto del reparto de referencia (contrib ' + JSON.stringify(contrib) + ')');
        assert.deepEqual(H.won, won, '[mano ' + H.handNo + '] pot events distinto del reparto de referencia');
        const finalStack = H.startStack.map((s, i) => (H.inHand[i] ? s + net[i] : s));
        assert.deepEqual(S.players.map((p) => p.stack), finalStack, '[mano ' + H.handNo + '] stacks finales');
        need(S.pot === 0, 'bote residual ' + S.pot);
        const bust = [];
        for (let i = 0; i < n; i++) if (H.inHand[i] && finalStack[i] === 0) bust.push(i);
        bust.sort((a, b) => H.startStack[b] - H.startStack[a] || a - b);
        const before = H.inHand.filter(Boolean).length;
        assert.deepEqual(ev.eliminated, bust.map((s, i) => ({ seat: s, place: before - bust.length + 1 + i })), '[mano ' + H.handNo + '] eliminados / puestos');
        if (bust.length > 1) R.cover.doubleBust++;
        // estadísticas del motor frente a las derivadas de los eventos
        for (let i = 0; i < n; i++) assert.deepEqual(S.players[i].stats, R.expStats[i], '[mano ' + H.handNo + '] estadísticas del asiento ' + i);
        prev = { handNo: H.handNo, button: H.button, idx: H.idx, bbSeat: H.bbSeat, players: H.inHand.filter(Boolean).length };
        H.expect = ['handStart', 'tournamentEnd'];
        handsDone++;
        break;
      }
      case 'tournamentEnd': {
        const alive = S.players.filter((p) => !p.out);
        if (S.players[0].out) need(ev.reason === 'heroOut' && ev.heroPlace === S.players[0].place, 'fin: héroe eliminado');
        else need(ev.reason === 'heroWon' && ev.heroPlace === 1 && alive.length === 1, 'fin: héroe gana');
        H.expect = [];
        break;
      }
      default: fail('evento desconocido ' + types);
    }
    // invariantes comunes a todos los eventos
    assert.equal(sum(tour.players.map((p) => p.stack)) + tour.pot, total, 'conservación de fichas tras ' + types);
  };
  R.hands = () => handsDone;
  return R;
}

// Política aleatoria sesgada a all-ins; con una probabilidad se emiten acciones mal formadas para probar la capa tolerante de los bots
function pickAction(L, rnd, mode) {
  const shortStack = L.stack <= 12 * mode.bb;
  const r = rnd();
  if (L.canRaise) {
    const pAll = shortStack ? mode.allin * 3 : mode.allin;
    if (r < pAll) return { type: 'allin' };
    if (r < pAll + mode.raise) {
      const span = L.maxRaiseTo - L.minRaiseTo;
      const to = rnd() < 0.5 ? L.minRaiseTo : L.minRaiseTo + Math.floor(rnd() * (span + 1));
      return { type: L.isBet ? 'bet' : 'raise', to };
    }
  }
  if (L.canFold && rnd() < mode.fold) return { type: 'fold' };
  return L.canCheck ? { type: 'check' } : { type: 'call' };
}

function runRefereed(cfg, seedN, opts = {}) {
  const rnd = E.makeRng(seedN * 7919 + 13);
  const mode = Object.assign({ allin: 0.06, raise: 0.25, fold: 0.3, weird: 0.08, bb: 50 }, opts.mode || {});
  let R = null, tour = null;
  const decide = (view, seat) => {
    const L = view.legal;
    R.checkTurn(seat, L);
    assert.deepEqual(L, tour.legalActions(seat), 'view.legal ≠ legalActions');
    if (rnd() < mode.weird) {
      const kinds = ['foldAny', 'checkAny', 'callAny', 'lowRaise', 'hugeRaise', 'allinAny', 'garbage', 'nothing', 'throw'];
      const k = kinds[Math.floor(rnd() * kinds.length)];
      let raw;
      switch (k) {
        case 'foldAny': raw = { type: 'fold' }; break;
        case 'checkAny': raw = { type: 'check' }; break;
        case 'callAny': raw = { type: 'call' }; break;
        case 'lowRaise': raw = { type: 'raise', to: Math.max(0, L.minRaiseTo - 1 - Math.floor(rnd() * 30)) }; break;
        case 'hugeRaise': raw = { type: 'raise', to: 1e9 }; break;
        case 'allinAny': raw = { type: 'allin' }; break;
        case 'garbage': raw = { type: 'zzz', to: 5 }; break;
        case 'nothing': raw = null; break;
        default: raw = null;
      }
      if (k === 'throw') { R.botErrorsExpected++; R.expectSub(seat, R.lenientExpect(seat, null)); throw new Error('fallo simulado del bot'); }
      R.expectSub(seat, R.lenientExpect(seat, raw));
      return raw;
    }
    return pickAction(L, rnd, mode);
  };
  const hooks = { decide };
  tour = opts.level ? startAtLevel(cfg, hooks, opts.level) : new Tournament(cfg, hooks);
  R = makeReferee(tour);
  for (let i = 0; i < 100000; i++) {
    const ev = tour.advance();
    if (!ev) break;
    R.onEvent(ev);
    if (ev.type === 'heroTurn') {
      const a = pickAction(ev.legal, rnd, mode);
      R.onEvent(tour.act(0, a));
    }
  }
  assert(tour.isOver(), 'el torneo no terminó');
  assert.equal(tour.botErrors.length, R.botErrorsExpected, 'errores de bot registrados: ' + tour.botErrors.length + ' esperados ' + R.botErrorsExpected + ' (' + tour.botErrors.slice(0, 3) + ')');
  return R;
}

t('árbitro: 500 torneos de 2 a 9 jugadores con stacks desiguales (legalidad, botes, ciegas, antes, estadísticas, puestos)', () => {
  const cover = {};
  let hands = 0;
  for (let i = 0; i < 500; i++) {
    const rnd = E.makeRng(555 + i);
    const n = 2 + (i % 8);
    const stacksCfg = Array.from({ length: n }, () => 10 + Math.floor(rnd() * rnd() * 2500));
    const startBB = [20, 50, 100][i % 3];
    const cfg = { seed: 9000 + i, numBots: n - 1, bots: bots(n - 1), debugStacks: stacksCfg, startStack: 1000, startBB, blindSpeed: ['turbo', 'rapido', 'normal'][i % 3], hiddenProfiles: i % 2 === 0, debugButton: Math.floor(rnd() * n) };
    let R;
    try {
      R = runRefereed(cfg, i, { level: i % 3 === 0 ? 4 + (i % 5) : 0, mode: { bb: startBB, allin: i % 4 === 0 ? 0.12 : 0.05 } });
    } catch (e) { e.message = 'torneo ' + i + ' (n=' + n + ', stacks ' + JSON.stringify(stacksCfg) + ', bb ' + startBB + '): ' + e.message; throw e; }
    hands += R.hands();
    for (const k of Object.keys(R.cover)) cover[k] = (cover[k] || 0) + R.cover[k];
  }
  for (const k of ['returns', 'reveals', 'uncontested', 'sidePots3', 'blindAllIn', 'anteAllIn', 'noReopen', 'lenient', 'ties', 'doubleBust', 'antes']) assert(cover[k] > 0, 'el árbitro no ha cubierto: ' + k + ' ' + JSON.stringify(cover));
  console.log('      ' + hands + ' manos; cobertura ' + JSON.stringify(cover));
});

t('árbitro: 200 torneos con stacks profundos y juego tranquilo (muchas manos multiway con varias calles)', () => {
  const cover = {};
  let hands = 0, streets = 0;
  for (let i = 0; i < 200; i++) {
    const rnd = E.makeRng(31000 + i);
    const n = 3 + (i % 7);
    const stacksCfg = Array.from({ length: n }, () => 1500 + Math.floor(rnd() * 5000));
    const startBB = [20, 50, 100][i % 3];
    const cfg = { seed: 77000 + i, numBots: n - 1, bots: bots(n - 1), debugStacks: stacksCfg, startBB, blindSpeed: ['turbo', 'rapido', 'normal'][(i >> 1) % 3], debugButton: Math.floor(rnd() * n) };
    let R;
    try { R = runRefereed(cfg, 5000 + i, { mode: { bb: startBB, allin: 0.012, raise: 0.14, fold: 0.18, weird: 0.03 } }); } catch (e) { e.message = 'torneo ' + i + ' (n=' + n + '): ' + e.message; throw e; }
    hands += R.hands();
    for (const k of Object.keys(R.cover)) cover[k] = (cover[k] || 0) + R.cover[k];
  }
  assert(cover.reveals > 0 && cover.returns > 0 && cover.ties > 0, 'cobertura insuficiente ' + JSON.stringify(cover));
  console.log('      ' + hands + ' manos; cobertura ' + JSON.stringify(cover));
});

t('árbitro: stacks diminutos (1-30 fichas) con antes y ciegas imposibles de cubrir, desde el nivel 4 al 12', () => {
  const cover = {};
  let hands = 0;
  for (let i = 0; i < 300; i++) {
    const rnd = E.makeRng(88000 + i);
    const n = 2 + (i % 8);
    const stacksCfg = Array.from({ length: n }, () => 1 + Math.floor(rnd() * 30));
    const startBB = [20, 50, 100][i % 3];
    const cfg = { seed: 99000 + i, numBots: n - 1, bots: bots(n - 1), debugStacks: stacksCfg, startStack: 10, startBB, blindSpeed: 'turbo', debugButton: Math.floor(rnd() * n) };
    let R;
    try { R = runRefereed(cfg, 8000 + i, { level: 4 + (i % 9), mode: { bb: startBB, allin: 0.3, raise: 0.2, fold: 0.2, weird: 0.04 } }); } catch (e) { e.message = 'torneo ' + i + ' (n=' + n + ', stacks ' + JSON.stringify(stacksCfg) + ', bb ' + startBB + '): ' + e.message; throw e; }
    hands += R.hands();
    for (const k of Object.keys(R.cover)) cover[k] = (cover[k] || 0) + R.cover[k];
  }
  assert(cover.anteAllIn > 100 && cover.blindAllIn > 50, 'cobertura insuficiente ' + JSON.stringify(cover));
  console.log('      ' + hands + ' manos; cobertura ' + JSON.stringify(cover));
});

// ======================================================================================
// 5. getView: barrido de todos los eventos y de todas las decisiones de bot de muchos torneos
// ======================================================================================
const PROFILE_WORDS = ['solido', 'agresivo', 'pasivo'];
// Primer camino dentro de `obj` cuyo valor es una cadena de perfil
function findProfile(obj, pathStr) {
  if (typeof obj === 'string') return PROFILE_WORDS.includes(obj) ? pathStr : null;
  if (Array.isArray(obj)) { for (let i = 0; i < obj.length; i++) { const r = findProfile(obj[i], pathStr + '[' + i + ']'); if (r) return r; } return null; }
  if (obj && typeof obj === 'object') { for (const k of Object.keys(obj)) { const r = findProfile(obj[k], pathStr ? pathStr + '.' + k : k); if (r) return r; } }
  return null;
}
const INTERNAL_KEYS = ['deck', 'deckPos', 'rngState', 'dbg', 'potPlan', 'handWin', 'px', 'phase', 'levels', 'hooks', 'showdownInfo', 'contested', 'debugDecks'];

// Comprueba una vista concreta contra el estado completo; `kinds` elige qué fugas se miran
function viewLeaks(tour, seat, view, kinds) {
  const full = tour.getState(), out = [];
  if (kinds.cards) {
    const hidden = [];
    for (const p of view.players) {
      const f = full.players[p.seat];
      const visible = p.seat === seat || f.revealed;
      if (!visible && p.hole.length) out.push('asiento ' + p.seat + ' visible para ' + seat + ' sin estar revelado');
      if (visible && JSON.stringify(p.hole) !== JSON.stringify(f.hole)) out.push('cartas visibles incorrectas del asiento ' + p.seat);
      if (!visible && f.hole.length === 2) hidden.push(f.hole);
    }
    // (el historial de manos pasadas puede repetir pares de cartas de otras manos: se revisa aparte)
    const json = JSON.stringify(Object.assign({}, view, { handHistory: [] }));
    for (const [a, b] of hidden) if (json.includes('[' + a + ',' + b + ']') || json.includes('[' + b + ',' + a + ']')) out.push('las cartas tapadas ' + E.cardStr(a) + E.cardStr(b) + ' aparecen en la vista de ' + seat);
    for (const k of INTERNAL_KEYS) if (k in view) out.push('la vista expone el campo interno ' + k);
    if (seat !== 0 && view.handHistory.length) out.push('la vista de un bot incluye el historial del héroe');
    // la última mano del historial solo enseña cartas de quien llegó a showdown
    const last = view.handHistory[view.handHistory.length - 1];
    if (seat === 0 && last && last.handNo === full.handNo && full.street === 'idle') {
      const shown = full.players.filter((p) => p.inHand && p.revealed).map((p) => p.seat);
      if (JSON.stringify(last.showdown.map((x) => x.seat)) !== JSON.stringify(shown) && !(last.showdown.length === 0 && shown.length <= 1)) out.push('el historial enseña a ' + JSON.stringify(last.showdown.map((x) => x.seat)) + ' pero solo estaban revelados ' + JSON.stringify(shown));
    }
    if (view.legal && (view.toAct !== seat)) out.push('legal presente fuera de turno');
  }
  if (kinds.profiles && tour.cfg.hiddenProfiles) {
    const copy = JSON.parse(JSON.stringify(view));
    copy.players[seat].profile = null; // el propio perfil sí puede verse
    const where = findProfile(copy, '');
    if (where) out.push('perfil oculto visible en ' + where);
  }
  return out;
}

function sweepViews(kinds, nTournaments, firstProblem) {
  const problems = new Map();
  const note = (msg) => { if (!problems.has(msg)) problems.set(msg, 0); problems.set(msg, problems.get(msg) + 1); };
  let views = 0, hands = 0;
  for (let i = 0; i < nTournaments; i++) {
    const rnd = E.makeRng(404 + i);
    const n = 2 + (i % 8);
    const cfg = { seed: 12000 + i, numBots: n - 1, bots: bots(n - 1), startStack: [400, 1500, 3000][i % 3], startBB: [20, 50][i % 2], blindSpeed: 'turbo', hiddenProfiles: i % 2 === 0, difficulty: 'normal' };
    let tour = null;
    const mode = { allin: 0.07, raise: 0.25, fold: 0.3, bb: cfg.startBB };
    const check = (seat, v) => { views++; for (const m of viewLeaks(tour, seat, v, kinds)) note(m); };
    tour = new Tournament(cfg, { decide: (view, seat) => { check(seat, view); return pickAction(view.legal, rnd, mode); } });
    for (let k = 0; k < 20000; k++) {
      const ev = tour.advance();
      if (!ev) break;
      if (ev.type === 'handEnd') hands++;
      check(0, tour.getView(0));
      const s2 = 1 + Math.floor(rnd() * (n - 1));
      check(s2, tour.getView(s2));
      if (['deal', 'reveal', 'showdown', 'pot', 'handEnd'].includes(ev.type)) for (let s = 0; s < n; s++) check(s, tour.getView(s));
      if (ev.type === 'heroTurn') tour.act(0, pickAction(ev.legal, rnd, mode));
    }
    if (firstProblem && problems.size) break;
  }
  return { problems, views, hands };
}

t('getView: cartas ajenas, mazo y estado interno nunca visibles (barrido de 200 torneos y de cada decisión de bot)', () => {
  const { problems, views, hands } = sweepViews({ cards: true }, 200, false);
  assert.equal(problems.size, 0, 'fugas de cartas: ' + JSON.stringify([...problems.entries()].slice(0, 5)));
  console.log('      ' + views + ' vistas comprobadas en ' + hands + ' manos');
});

t('getView: los perfiles ocultos no aparecen en ningún sitio de la vista (modo lectura)', () => {
  const { problems } = sweepViews({ profiles: true }, 40, true);
  assert.equal(problems.size, 0, 'la vista con perfiles ocultos aún contiene el perfil real: ' + JSON.stringify([...problems.entries()].slice(0, 5)));
});

t('getView: la vista de un bot no permite reconstruir las cartas tapadas (la semilla del torneo no debe ir en la vista)', () => {
  let rebuilt = 0, total = 0;
  for (let i = 0; i < 20; i++) {
    const n = 3 + (i % 4);
    const tour = new Tournament({ seed: 3000 + i * 17, numBots: n - 1, bots: bots(n - 1), startStack: 20000, startBB: 20, blindSpeed: 'sin', hiddenProfiles: true }, { decide: () => CALL });
    let ev;
    for (let k = 0; k < 4 + (i % 5); k++) { do { ev = tour.advance(); if (ev.type === 'heroTurn') tour.act(0, ev.legal.canCheck ? CHECK : CALL); } while (ev.type !== 'deal'); }
    const view = tour.getView(1);
    const full = tour.getState();
    // un atacante solo usa lo que ve: la vista (y el RNG público mulberry32 + barajado de engine.js)
    const sd = view.config && view.config.seed;
    if (sd === undefined) continue;
    let st = sd >>> 0;
    const rand = () => { st = (st + 0x6d2b79f5) >>> 0; let x = st; x = Math.imul(x ^ (x >>> 15), x | 1); x ^= x + Math.imul(x ^ (x >>> 7), x | 61); return ((x ^ (x >>> 14)) >>> 0) / 4294967296; };
    rand(); // el botón inicial
    let deck = null;
    for (let h = 1; h <= view.handNo; h++) deck = E.shuffle(E.newDeck(), rand);
    const order = [];
    for (let k = 1; k <= full.numPlayers; k++) order.push((view.button + k) % full.numPlayers);
    const pred = {};
    let pos = 0;
    for (let r = 0; r < 2; r++) for (const s of order) (pred[s] = pred[s] || []).push(deck[pos++]);
    for (const p of full.players) if (p.seat !== 1) { total++; if (JSON.stringify(pred[p.seat]) === JSON.stringify(p.hole)) rebuilt++; }
  }
  assert.equal(rebuilt, 0, 'con view.config.seed se reconstruyen ' + rebuilt + ' de ' + total + ' manos tapadas de los rivales');
});

t('getView: modificar la vista devuelta no altera el torneo (copias profundas)', () => {
  const tour = new Tournament({ seed: 5, numBots: 3, bots: bots(3), startStack: 3000 }, { decide: () => CALL });
  let ev;
  do { ev = tour.advance(); } while (ev.type !== 'heroTurn');
  const before = JSON.stringify(tour.toJSON());
  for (const seat of [0, 1, 2]) {
    const v = tour.getView(seat);
    v.players.forEach((p) => { p.stack = 0; p.hole.push(1); p.stats.hands = 99; if (p.lastAction) p.lastAction.amount = -1; });
    v.board.push(5); v.actions.push({ x: 1 }); v.heroStackHistory.push({}); v.handHistory.push({}); v.config.bots = null; v.config.startStack = 1;
    if (v.legal) v.legal.canRaise = !v.legal.canRaise;
  }
  const st = tour.getState();
  st.players[0].stack = 0; st.board.push(7); st.config.numBots = 99;
  const l = ev.legal; l.toCall = -5;
  assert.equal(JSON.stringify(tour.toJSON()), before, 'las vistas/estado comparten referencias con el torneo');
  const j = tour.toJSON(); j.players[0].stack = 5; j.cfg.numBots = 0; j.deck.length = 0;
  assert.equal(JSON.stringify(tour.toJSON()), before, 'toJSON comparte referencias con el torneo');
});

// ======================================================================================
// 6. toJSON / fromJSON en cada paso (mitad de mano, de run-out, de reparto de botes…)
// ======================================================================================
function pureAction(L, view, seat) {
  let h = 2166136261;
  for (const x of [view.handNo, seat, view.actions.length, view.pot, view.board.length, ...view.players.map((p) => p.stack + p.bet * 3)]) { h ^= x | 0; h = Math.imul(h, 16777619); h ^= h >>> 13; h = Math.imul(h, 0x5bd1e995); }
  const rnd = E.makeRng(h >>> 0);
  return pickAction(L, rnd, { allin: 0.08, raise: 0.25, fold: 0.3, bb: 50 });
}
function runPureSteps(tour, max) {
  const steps = [], snaps = [];
  for (let i = 0; i < max; i++) {
    const ev = tour.advance();
    if (!ev) break;
    const evs = [ev];
    if (ev.type === 'heroTurn') evs.push(tour.act(0, pureAction(ev.legal, tour.getView(0), 0)));
    steps.push(evs);
    snaps.push(JSON.stringify(tour.toJSON()));
  }
  return { steps, snaps };
}

t('toJSON/fromJSON: reanudar tras CADA paso (incluidos heroTurn, run-out y reparto de botes) reproduce el resto exacto', () => {
  let cuts = 0;
  const phases = {};
  for (const [seedN, n] of [[1, 2], [2, 3], [3, 5], [4, 9], [5, 4], [6, 7], [7, 2], [8, 6]]) {
    const cfg = { seed: 600 + seedN, numBots: n - 1, bots: bots(n - 1), startStack: 500, startBB: 50, blindSpeed: 'turbo', hiddenProfiles: seedN % 2 === 0 };
    const hooks = { decide: (view, seat) => pureAction(view.legal, view, seat) };
    const ref = runPureSteps(new Tournament(cfg, hooks), 100000);
    const stride = Math.max(1, Math.floor(ref.snaps.length / 150));
    for (let k = 0; k < ref.snaps.length; k += stride) {
      const obj = JSON.parse(ref.snaps[k]);
      phases[obj.phase] = (phases[obj.phase] || 0) + 1;
      const b = Tournament.fromJSON(obj, hooks);
      assert.equal(JSON.stringify(b.toJSON()), ref.snaps[k], 'el estado restaurado difiere en el paso ' + k);
      const rest = runPureSteps(b, 100000);
      assert.deepEqual(rest.steps, ref.steps.slice(k + 1), 'secuencia distinta tras reanudar en el paso ' + k + ' (fase ' + obj.phase + ', torneo ' + seedN + ')');
      assert.equal(rest.snaps.length ? rest.snaps[rest.snaps.length - 1] : ref.snaps[k], ref.snaps[ref.snaps.length - 1], 'estado final distinto');
      cuts++;
    }
  }
  assert(cuts > 150, 'pocos cortes ' + cuts);
  for (const ph of ['bet', 'runout', 'pots', 'handEnd', 'showdown', 'next']) assert(phases[ph] > 0, 'no se ha cortado en la fase ' + ph + ' ' + JSON.stringify(phases));
  console.log('      ' + cuts + ' cortes; fases ' + JSON.stringify(phases));
});

t('toJSON/fromJSON: resultado con JSON.parse(JSON.stringify()) y campos opcionales; fromJSON no comparte referencias', () => {
  const hooks = { decide: () => CALL };
  const a = new Tournament({ seed: 9, numBots: 2, bots: bots(2), hiddenProfiles: true }, hooks);
  for (let i = 0; i < 9; i++) { const ev = a.advance(); if (ev.type === 'heroTurn') a.act(0, CALL); }
  const obj = JSON.parse(JSON.stringify(a));
  const b = Tournament.fromJSON(obj, hooks);
  obj.players[0].stack = 1; obj.cfg.bots.length = 0; obj.deck.length = 0;
  assert.equal(JSON.stringify(b.toJSON()), JSON.stringify(a.toJSON()), 'fromJSON comparte referencias con el objeto de entrada');
  assert(b.getView(1).players.every((p) => p.seat === 1 || p.profile === null));
  // todos los campos son datos planos: sin funciones ni undefined ni NaN
  const walk = (x, pth) => {
    if (typeof x === 'function' || x === undefined || (typeof x === 'number' && !Number.isFinite(x))) throw new Error('valor no serializable en ' + pth + ': ' + String(x));
    if (x && typeof x === 'object') for (const k of Object.keys(x)) walk(x[k], pth + '.' + k);
  };
  walk(a.toJSON(), 'torneo');
});

// ======================================================================================
// 7. store.js con mocks de window.claude (db + user) y localStorage
// ======================================================================================
function mkLocalStorage(limitBytes) {
  const data = new Map();
  const size = () => [...data].reduce((s, [k, v]) => s + k.length + v.length, 0);
  return {
    data,
    getItem: (k) => (data.has(k) ? data.get(k) : null),
    setItem(k, v) {
      v = String(v);
      const next = size() - (data.has(k) ? k.length + data.get(k).length : 0) + k.length + v.length;
      if (limitBytes && next > limitBytes) { const e = new Error('cuota'); e.name = 'QuotaExceededError'; throw e; }
      data.set(k, v);
    },
    removeItem: (k) => { data.delete(k); },
  };
}
// db con rutas validadas, latencia configurable y errores inyectables (una vez por llamada o siempre)
function mkDb() {
  const docs = new Map(), calls = [];
  const fail = { set: [], get: [], delete: [] }, always = {}, latency = { get: 0, set: 0, delete: 0 };
  const hang = { get: false };
  const wait = (ms) => (ms ? new Promise((r) => setTimeout(r, ms)) : null);
  const inject = (op) => {
    if (always[op]) throw { code: always[op], message: always[op] };
    if (fail[op].length) { const e = fail[op].shift(); if (e) throw { code: e, message: e }; }
  };
  const segs = (p) => p.split('/');
  const check = (p, even) => {
    if (segs(p).some((s) => !/^[A-Za-z0-9_\-.~:@+]{1,200}$/.test(s) || /^\.+$/.test(s))) throw new TypeError('segmento no válido en ' + p);
    if ((segs(p).length % 2 === 0) !== even) throw new TypeError('número de segmentos incorrecto en ' + p);
  };
  const mkDoc = (p) => {
    check(p, true);
    return {
      id: segs(p).pop(),
      async set(data) { calls.push(['set', p]); await wait(latency.set); inject('set'); assert(Buffer.byteLength(JSON.stringify(data)) <= 256 * 1024, 'documento > 256 KiB'); docs.set(p, JSON.stringify(data)); },
      async delete() { calls.push(['delete', p]); await wait(latency.delete); inject('delete'); docs.delete(p); },
      async get() { const d = docs.get(p); return { id: segs(p).pop(), exists: !!d, data: () => (d ? JSON.parse(d) : undefined) }; },
      collection: (name) => mkCol(p + '/' + name),
    };
  };
  const mkCol = (p) => {
    check(p, false);
    return {
      doc: (id) => mkDoc(p + '/' + id),
      async get() {
        calls.push(['get', p]);
        if (hang.get) return new Promise(() => {});
        await wait(latency.get);
        inject('get');
        const out = [];
        for (const [k, v] of docs) if (k.startsWith(p + '/') && !k.slice(p.length + 1).includes('/')) out.push({ id: k.slice(p.length + 1), exists: true, data: () => JSON.parse(v) });
        return { docs: out, size: out.length, empty: !out.length };
      },
    };
  };
  return { doc: mkDoc, collection: mkCol, docs, calls, fail, always, latency, hang };
}
const toastLog = [];
function storeSetup({ cloud, uid = 'u_rev1', limit, claudeObj } = {}) {
  toastLog.length = 0;
  delete globalThis.claude;
  globalThis.localStorage = mkLocalStorage(limit);
  globalThis.PK = globalThis.PK || {};
  globalThis.PK.UI = { toast: (m, k) => toastLog.push([m, k]) };
  let db = null;
  if (claudeObj) globalThis.claude = claudeObj;
  else if (cloud) {
    db = mkDb();
    globalThis.claude = { use: async (name) => (name === 'db' ? db : name === 'user' ? { id: async () => uid } : null) };
  }
  const file = path.join(SRC, 'store.js');
  delete require.cache[require.resolve(file)];
  const Store = require(file);
  Store.config.timeoutMs = 80; Store.config.retryMinMs = 0; Store.config.retryMaxMs = 1;
  return { Store, db, ls: globalThis.localStorage };
}
const mkRep = (i, extra = {}) => Object.assign({
  id: 'r' + i, version: 1, startedAt: new Date(Date.UTC(2026, 10, 1 + i, 20)).toISOString(), endedAt: new Date(Date.UTC(2026, 10, 1 + i, 21)).toISOString(),
  place: 1 + (i % 5), score: 40 + i, chipHistory: [{ handNo: 0, stack: 1500 }, { handNo: 1, stack: 1600 }], topMistakes: [{ handNo: 3, evLossBB: 2 }], bestPlays: [], leaks: [],
}, extra);
const colPath = (uid) => 'data/users/' + uid + '/profile/tournaments/';
const putCloud = (db, rep, uid = 'u_rev1') => db.docs.set(colPath(uid) + rep.id, JSON.stringify(rep));
const idsOf = (list) => list.map((r) => r.id);

t('store local: sin window.claude, orden mezclando endedAt ISO/número/ausente, duplicados y sin id', async () => {
  const { Store } = storeSetup({});
  assert.deepEqual(await Store.init(), { mode: 'local' });
  const base = Date.UTC(2026, 10, 10);
  await Store.saveReport(mkRep(1, { endedAt: base + 3000 }));             // número
  await Store.saveReport(mkRep(2, { endedAt: new Date(base + 5000).toISOString() })); // ISO
  await Store.saveReport(mkRep(3, { endedAt: undefined, startedAt: new Date(base + 4000).toISOString() })); // sin endedAt: usa startedAt
  await Store.saveReport(mkRep(2, { endedAt: new Date(base + 5000).toISOString(), score: 99 })); // mismo id: sustituye
  const res = await Store.saveReport({ place: 2, endedAt: base + 9000 }); // sin id
  assert.deepEqual(res, { local: true, cloud: false });
  const list = await Store.listReports();
  assert.equal(list.length, 4, 'duplicado o pérdida: ' + idsOf(list));
  assert.equal(list[0].place, 2, 'el informe sin id (el más reciente) va primero');
  assert.deepEqual(idsOf(list).slice(1), ['r2', 'r3', 'r1']);
  assert.equal(list.find((r) => r.id === 'r2').score, 99, 'guardar con el mismo id debe sustituir');
  assert(typeof list[0].id === 'string' && list[0].id.length > 3, 'se asigna un id al informe que no lo tenía');
  assert.equal(await Store.deleteReport('no-existe'), true);
  assert.equal((await Store.listReports()).length, 4);
  assert.equal(await Store.clearAll(), true);
  assert.deepEqual(await Store.listReports(), []);
  assert.equal(toastLog.length, 0);
});

t('store nube: fusión nube/local por id (unión sin duplicados, sube lo local, ids con caracteres raros)', async () => {
  const { Store, db, ls } = storeSetup({ cloud: true });
  // nube: A, B, un doc sin id en el cuerpo y otro ilegible; local: B (versión vieja), C, y un id con "/"
  putCloud(db, mkRep(1, { id: 'A' }));
  putCloud(db, mkRep(2, { id: 'B', score: 77 }));
  db.docs.set(colPath('u_rev1') + 'solo-doc-id', JSON.stringify({ endedAt: Date.UTC(2026, 11, 1), place: 3 }));
  ls.setItem('mf.reports', JSON.stringify([mkRep(2, { id: 'B', score: 11 }), mkRep(3, { id: 'C' }), mkRep(4, { id: 'x/y' })]));
  const list = await Store.listReports();
  await Store.flush();
  assert.deepEqual(new Set(idsOf(list)), new Set(['A', 'B', 'C', 'x/y', 'solo-doc-id']), 'union incorrecta: ' + idsOf(list));
  assert.equal(list.length, 5, 'duplicados: ' + idsOf(list));
  assert.equal(list.find((r) => r.id === 'B').score, 77, 'si el id está en la nube, manda la nube');
  assert(db.docs.has(colPath('u_rev1') + 'C'), 'C solo estaba en local y debe subir');
  assert(db.docs.has(colPath('u_rev1') + 'x_y'), 'el id "x/y" se adapta a la ruta');
  // segunda lectura: ya no hay nada que subir y el id original ("x/y") sigue siendo el mismo, sin duplicar
  const before = db.calls.filter((c) => c[0] === 'set').length;
  const list2 = await Store.listReports();
  await Store.flush();
  assert.equal(list2.length, 5, 'tras volver a leer aparecen duplicados: ' + idsOf(list2));
  assert.equal(db.calls.filter((c) => c[0] === 'set').length, before, 'vuelve a subir informes que ya están en la nube (ids sanitizados)');
});

t('store nube: reintento una vez ante unavailable (set, get y delete) y tras dos fallos seguidos se queda en local sin perder nada', async () => {
  const { Store, db } = storeSetup({ cloud: true });
  assert.equal((await Store.init()).mode, 'cloud');
  db.fail.set.push('unavailable');
  assert.deepEqual(await Store.saveReport(mkRep(1)), { local: true, cloud: true });
  db.fail.set.push('unavailable', 'unavailable');
  assert.deepEqual(await Store.saveReport(mkRep(2)), { local: true, cloud: false }, 'dos fallos: queda solo en local');
  assert.equal(Store.mode, 'cloud', 'unavailable no desactiva la nube');
  db.fail.get.push('unavailable');
  let list = await Store.listReports();
  await Store.flush();
  assert.deepEqual(new Set(idsOf(list)), new Set(['r1', 'r2']));
  assert(db.docs.has(colPath('u_rev1') + 'r2'), 'r2 se sube en la siguiente lectura');
  db.fail.get.push('unavailable', 'unavailable');
  list = await Store.listReports();
  assert.equal(list.length, 2, 'sin nube se muestra lo local');
  db.fail.delete.push('unavailable');
  assert.equal(await Store.deleteReport('r1'), true);
  assert(!db.docs.has(colPath('u_rev1') + 'r1'));
  db.fail.delete.push('unavailable', 'unavailable');
  assert.equal(await Store.deleteReport('r2'), false, 'el borrado en la nube falló dos veces');
  assert(toastLog.some(([m]) => /No se ha podido borrar/.test(m)));
});

t('store nube: errores inesperados (internal, permission_denied) se reintentan una vez y no tumban la cola', async () => {
  const { Store, db } = storeSetup({ cloud: true });
  await Store.init();
  db.fail.set.push('internal', 'internal');
  const p1 = Store.saveReport(mkRep(1));
  const p2 = Store.saveReport(mkRep(2));
  const p3 = Store.saveReport(mkRep(3));
  const res = await Promise.all([p1, p2, p3]);
  assert.deepEqual(res.map((r) => r.cloud), [false, true, true], 'el fallo del primero no debe afectar a los siguientes de la cola');
  assert(db.docs.has(colPath('u_rev1') + 'r2') && db.docs.has(colPath('u_rev1') + 'r3'));
  assert.equal(db.docs.has(colPath('u_rev1') + 'r1'), false);
  assert.equal(idsOf(await Store.listReports()).length, 3);
  await Store.flush();
  assert(db.docs.has(colPath('u_rev1') + 'r1'), 'r1 se recupera en la siguiente lectura');
});

t('store nube: un uid con caracteres no válidos para la ruta, claude.use que lanza o devuelve null → modo local', async () => {
  for (const claudeObj of [
    { use: async (n) => (n === 'db' ? mkDb() : { id: async () => 'u con espacios/raros' }) },
    { use: () => { throw new Error('boom'); } },
    { use: async () => null },
    { use: async (n) => (n === 'db' ? mkDb() : { id: async () => '' }) },
    { use: async (n) => (n === 'db' ? mkDb() : { id: async () => 12345 }) },
    { use: async (n) => (n === 'db' ? mkDb() : { id: () => { throw new Error('sin id'); } }) },
    { use: async (n) => (n === 'db' ? mkDb() : {}) },
    {},
  ]) {
    const { Store } = storeSetup({ claudeObj });
    assert.equal((await Store.init()).mode, 'local', JSON.stringify(Object.keys(claudeObj)));
    await Store.saveReport(mkRep(1));
    assert.equal((await Store.listReports()).length, 1);
  }
});

t('store nube: Store.mode vuelve a local si se revoca el permiso y init() no se queda con un resultado obsoleto', async () => {
  const { Store, db } = storeSetup({ cloud: true });
  assert.equal((await Store.init()).mode, 'cloud');
  db.always.set = 'revoked';
  await Store.saveReport(mkRep(1));
  assert.equal(Store.mode, 'local');
  assert.equal((await Store.init()).mode, 'local', 'init() devuelve cloud aunque la nube ya se haya perdido');
});

t('store nube: borrar todo mientras una lectura está en curso no debe resucitar el historial', async () => {
  const { Store, db, ls } = storeSetup({ cloud: true });
  await Store.init();
  putCloud(db, mkRep(1));
  ls.setItem('mf.reports', JSON.stringify([mkRep(1), mkRep(2)])); // r2 solo en local
  db.latency.get = 25;
  const p1 = Store.listReports();   // la lectura tarda
  const p2 = Store.clearAll();      // el usuario pulsa "Borrar historial" mientras tanto
  await Promise.all([p1, p2]);
  await Store.flush();
  db.latency.get = 0;
  const after = await Store.listReports();
  await Store.flush();
  assert.deepEqual(idsOf(after), [], 'tras "Borrar historial" reaparecen: ' + idsOf(after));
  assert.equal(db.docs.size, 0, 'la nube tampoco debe conservar nada');
});

t('store nube: con la cuota llena no se avisa una vez por informe en cada lectura del historial', async () => {
  const { Store, db } = storeSetup({ cloud: true });
  await Store.init();
  db.always.set = 'quota_exceeded';
  for (let i = 1; i <= 4; i++) await Store.saveReport(mkRep(i));
  assert.equal(toastLog.length, 4, 'un aviso por guardado');
  toastLog.length = 0;
  for (let k = 0; k < 3; k++) { await Store.listReports(); await Store.flush(); }
  assert(toastLog.length <= 1, 'al abrir Estadísticas 3 veces con 4 informes pendientes salen ' + toastLog.length + ' avisos idénticos');
});

t('store nube: la nube que no responde no bloquea (get/set colgados) y las escrituras locales siguen intactas', async () => {
  const { Store, db } = storeSetup({ cloud: true });
  await Store.init();
  db.hang.get = true;
  const t0 = Date.now();
  const list = await Store.listReports();
  assert(Date.now() - t0 < 1500, 'tarda demasiado sin nube');
  assert.deepEqual(list, []);
  await Store.saveReport(mkRep(1));
  db.hang.get = true;
  assert.equal((await Store.listReports()).length, 1, 'con la nube colgada se muestra lo local');
});

t('store local: localStorage lleno conserva el informe nuevo íntegro y no revienta; getSettings/progress con basura', async () => {
  const { Store, ls } = storeSetup({ limit: 9000 });
  for (let i = 1; i <= 12; i++) await Store.saveReport(mkRep(i, { chipHistory: Array.from({ length: 80 }, (_, k) => ({ handNo: k, stack: 1000 + k })) }));
  const list = await Store.listReports();
  assert(list.length >= 1, 'sin informes');
  assert.equal(list[0].id, 'r12', 'el más reciente debe conservarse');
  assert(list[0].chipHistory.length === 80 || list[0].chipHistory.length === 20, 'longitud inesperada');
  ls.setItem('mf.settings', '[1,2,3]');
  assert.deepEqual(Store.getSettings(), {});
  ls.setItem('mf.progress', '"texto"');
  assert.equal(Store.loadProgress(), null);
  assert.deepEqual(Store.saveSettings(null), {});
  assert.deepEqual(Store.saveSettings({ a: 1 }), { a: 1 });
  assert.deepEqual(Store.saveSettings({ b: 2 }), { a: 1, b: 2 });
});

// ======================================================================================
// 8. buildLevels, ciegas cortas encadenadas y API del motor (clases, equity exacta)
// ======================================================================================
t('buildLevels: 30 niveles enteros, crecientes, bb = 2·sb y ante coherente para cualquier ciega inicial razonable', () => {
  for (const startBB of [2, 3, 4, 5, 6, 7, 8, 10, 12, 15, 20, 25, 30, 40, 50, 60, 80, 99, 100, 150, 200, 500, 1000, 5000, 100000, 123456]) {
    const lv = G.buildLevels(startBB);
    assert.equal(lv.length, 30, 'niveles con ' + startBB);
    for (let i = 0; i < 30; i++) {
      const l = lv[i];
      assert.equal(l.level, i + 1);
      for (const k of ['sb', 'bb', 'ante']) assert(Number.isInteger(l[k]) && l[k] >= 0, 'startBB ' + startBB + ' nivel ' + l.level + ': ' + k + ' = ' + l[k]);
      assert(l.sb >= 1 && l.bb >= 2 && l.bb >= l.sb, 'ciegas no válidas en el nivel ' + l.level + ' de ' + startBB);
      if (i > 0) { assert(l.bb > lv[i - 1].bb && l.sb > lv[i - 1].sb, 'no crece en el nivel ' + l.level + ' de ' + startBB); assert.equal(l.bb, 2 * l.sb); }
      assert.equal(l.ante === 0, i < 3, 'ante en el nivel ' + l.level + ' de ' + startBB);
      if (i >= 3) assert(l.ante >= 1 && l.ante <= l.sb, 'ante ' + l.ante + ' fuera de rango en el nivel ' + l.level + ' de ' + startBB + ' (sb ' + l.sb + ')');
    }
    assert.equal(lv[0].bb, startBB);
    assert.equal(lv[0].sb, Math.floor(startBB / 2));
  }
  // entradas raras: se normalizan a algo usable
  for (const bad of [undefined, null, NaN, 0, 1, -5, '50', 20.7]) { const lv = G.buildLevels(bad); assert(lv.every((l) => Number.isInteger(l.bb) && l.bb > 0), 'buildLevels(' + bad + ')'); }
});

t('buildLevels: los 30 niveles siguen siendo válidos con la ciega inicial máxima que admite la configuración (1e9)', () => {
  // Tournament admite startBB hasta 1e9 (clampInt), así que sus niveles deben existir también
  const t1 = new Tournament({ numBots: 1, startStack: 1e9, startBB: 1e9, seed: 1 }, { decide: () => CHECK });
  const bad = t1.levels.filter((l) => !(Number.isInteger(l.sb) && l.sb > 0 && Number.isInteger(l.bb) && l.bb > 0));
  assert.equal(bad.length, 0, 'niveles inválidos: ' + JSON.stringify(bad.slice(0, 2)) + ' … (' + bad.length + ' de 30)');
  const b2 = G.buildLevels(2e6).filter((l) => !(Number.isInteger(l.sb) && l.sb > 0 && Number.isInteger(l.bb) && l.bb > 0));
  assert.equal(b2.length, 0, 'buildLevels(2e6) tiene ' + b2.length + ' niveles inválidos');
});

t('juego: SB y BB sin fichas para cubrir sus ciegas (all-in por 4 y por 12) y sus botes laterales', () => {
  const holes = { 0: 'Jh Jd', 1: 'Ah Ad', 2: 'Kh Kd', 3: 'Qh Qd' };
  const cfg = { numBots: 3, bots: bots(3), debugStacks: [1000, 4, 12, 1000], debugButton: 0, startBB: 20, debugDecks: [makeDeck(0, 4, holes, '2c 7d 9h 4s 3d')] };
  const seen = [];
  const { tour, events } = scripted(cfg, [[3, RAISE(60)], [0, CALL], [3, CHECK], [0, CHECK], [3, CHECK], [0, CHECK], [3, CHECK], [0, CHECK]], 'handEnd', { onTurn: (seat, tr) => { const l = tr.legalActions(seat); seen.push([seat, l.toCall, l.minRaiseTo]); } });
  assert.deepEqual(find(events, 'post').map((e) => [e.seat, e.kind, e.amount, e.allIn]), [[1, 'sb', 4, true], [2, 'bb', 12, true]]);
  assert.deepEqual(seen[0], [3, 20, 40], 'quien actúa debe igualar la ciega grande COMPLETA (20) y la subida mínima es a 40');
  assert.deepEqual(find(events, 'pot').map((p) => [p.amount, p.winners]), [[16, [1]], [24, [2]], [96, [3]]]);
  assert.deepEqual(stacks(tour), [940, 16, 24, 1036]);
});

t('motor: clases de mano, combos y percentiles coherentes (169 clases, 1326 combos, cuadrícula = classOf)', () => {
  assert.equal(E.CLASSES.length, 169);
  assert.equal(new Set(E.CLASSES).size, 169);
  assert.equal(sum(E.CLASSES.map(E.combosOfClass)), 1326);
  assert.equal(E.TOP_PCT[E.PREFLOP_ORDER[168]], 1);
  let prevPct = 0;
  for (const c of E.PREFLOP_ORDER) { assert(E.TOP_PCT[c] > prevPct); prevPct = E.TOP_PCT[c]; }
  for (let i = 0; i < 13; i++) for (let j = 0; j < 13; j++) {
    const ri = 12 - i, rj = 12 - j;
    const c1 = ri * 4, c2 = i === j ? rj * 4 + 1 : i < j ? rj * 4 : rj * 4 + 1; // pareja y offsuit: palos distintos; suited: mismo palo
    assert.equal(E.classOf(c1, c2), E.gridClass(i, j), 'celda ' + i + ',' + j);
    assert.equal(E.classOf(c2, c1), E.gridClass(i, j), 'classOf debe ser simétrica');
  }
  assert(Math.abs(E.topPct(E.parseCard('As'), E.parseCard('Ah')) - 6 / 1326) < 1e-12);
  assert.equal(sum(E.rangeClasses(1).map(E.combosOfClass)), 1326);
  assert.equal(E.rangeClasses(0.2, 0.1).every((c) => E.TOP_PCT[c] > 0.1 && E.TOP_PCT[c] <= 0.2), true);
  assert(E.PREFLOP_EQ.AA > E.PREFLOP_EQ.KK && E.PREFLOP_EQ.KK > E.PREFLOP_EQ['72o']);
});

t('motor: headsUp exacta (flop, turn, river) y equity Monte Carlo coinciden con la enumeración de referencia', () => {
  const exact = (h1, h2, board) => {
    const used = new Set([...h1, ...h2, ...board]);
    const pool = E.newDeck().filter((c) => !used.has(c));
    let w1 = 0, w2 = 0, tie = 0, n = 0;
    const run = (extra) => {
      const b = board.concat(extra);
      const c = cmpArr(ref7(h1.concat(b)), ref7(h2.concat(b)));
      if (c > 0) w1++; else if (c < 0) w2++; else tie++;
      n++;
    };
    const need = 5 - board.length;
    if (need === 0) run([]);
    else if (need === 1) for (const c of pool) run([c]);
    else for (let i = 0; i < pool.length; i++) for (let j = i + 1; j < pool.length; j++) run([pool[i], pool[j]]);
    return { p1: w1 / n, p2: w2 / n, tie: tie / n, n };
  };
  for (const [a, b, bd] of [['Ah Kh', 'Qs Qd', '2h 7h Tc'], ['9s 9d', 'Ac Kc', '9h Kd 2c 4s'], ['As Ks', 'Qh Jh', '2c 3d 4h 5s 9c'], ['Ah 2h', '2c 2d', 'Ad Kc 7s'], ['7c 7d', '7h 7s', '2c 3d 9h']]) {
    const h1 = cards(a), h2 = cards(b), board = cards(bd);
    const ex = exact(h1, h2, board), got = E.headsUp(h1, h2, board);
    for (const k of ['p1', 'p2', 'tie']) assert(Math.abs(ex[k] - got[k]) < 1e-12, a + ' vs ' + b + ' en ' + bd + ': ' + k + ' motor ' + got[k] + ' referencia ' + ex[k]);
    assert(Math.abs(got.eq1 + got.eq2 - 1) < 1e-12);
  }
  // equity del héroe contra un rival aleatorio en el river, contra la enumeración de todas las manos rivales
  const hero = cards('Ah Kd'), board = cards('Ac 7d 2h 9s 3c');
  const used = new Set([...hero, ...board]);
  const pool = E.newDeck().filter((c) => !used.has(c));
  let eqSum = 0, m = 0;
  for (let i = 0; i < pool.length; i++) for (let j = i + 1; j < pool.length; j++) {
    const c = cmpArr(ref7(hero.concat(board)), ref7([pool[i], pool[j]].concat(board)));
    eqSum += c > 0 ? 1 : c === 0 ? 0.5 : 0; m++;
  }
  const mc = E.equity({ hero, board, opps: [null], iters: 60000, rng: E.makeRng(11) });
  assert(Math.abs(mc.equity - eqSum / m) < 0.01, 'equity MC ' + mc.equity + ' vs exacta ' + eqSum / m);
  assert(Math.abs(mc.win + mc.tie / 2 - mc.equity) < 1e-9 && Math.abs(mc.win + mc.tie + mc.lose - 1) < 1e-9);
  // con cartas muertas y un rival con un rango estrecho no puede devolver NaN ni salirse de [0,1]
  const r = E.equity({ hero: cards('Ah As'), board: [], opps: [{ max: 0.05 }, { min: 0.5 }], iters: 4000, rng: E.makeRng(5), dead: cards('Kh Kd') });
  assert(r.equity > 0 && r.equity < 1 && Number.isFinite(r.equity));
});

// ---------- Ejecución ----------
(async () => {
  let ok = 0;
  const failed = [];
  for (const [name, fn] of tests) {
    if (only && !name.includes(only)) continue;
    const t0 = Date.now();
    try {
      await fn();
      ok++;
      console.log('  ok    ' + name + ' (' + (Date.now() - t0) + ' ms)');
    } catch (e) {
      failed.push(name);
      const msg = String((e && e.stack) || e).split('\n').slice(0, 6).join('\n          ');
      console.log('  FALLO ' + name + '\n          ' + msg);
    }
  }
  console.log('\nreview-rules: ' + ok + ' ok, ' + failed.length + ' con fallos');
  process.exit(failed.length ? 1 : 0);
})();
