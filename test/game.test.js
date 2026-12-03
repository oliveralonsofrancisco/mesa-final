// node test/game.test.js — pruebas del torneo (reglas, botes, eliminaciones, invariantes, serialización)
require('../src/engine.js');
const G = require('../src/game.js');
const assert = require('assert');
const E = globalThis.PK.Engine;
const { Tournament } = G;

let groups = 0;
const t = (name, fn) => {
  const t0 = Date.now();
  fn();
  groups++;
  console.log('  ok  ' + name + ' (' + (Date.now() - t0) + ' ms)');
};

// ---------- Utilidades ----------
const cards = (s) => E.parseCards(s);

// Baraja guionizada: reparte a los asientos 0..n-1 (todos vivos) en el orden real (desde la izquierda del botón),
// luego el tablero, y rellena el resto con las cartas sobrantes.
function makeDeck(button, n, holes, board) {
  const order = [];
  for (let i = 1; i <= n; i++) order.push((button + i) % n);
  const h = order.map((s) => cards(holes[s]));
  const deck = [];
  for (let r = 0; r < 2; r++) for (let k = 0; k < n; k++) deck.push(h[k][r]);
  deck.push(...cards(board));
  for (let c = 0; c < 52; c++) if (!deck.includes(c)) deck.push(c);
  assert.equal(deck.length, 52);
  assert.equal(new Set(deck).size, 52);
  return deck;
}

// Verifica con reglas propias (independientes de game.js) que una acción es legal con ese `legal`
function isLegal(L, a) {
  switch (a.type) {
    case 'fold': return L.canFold;
    case 'check': return L.canCheck;
    case 'call': return L.canCall;
    case 'allin': return L.canRaise || (L.canCall && L.stack <= L.currentBet - L.myBet);
    case 'bet': case 'raise': return L.canRaise && a.to >= L.minRaiseTo && a.to <= L.maxRaiseTo;
    default: return false;
  }
}

// Total de fichas del torneo y comprobación de invariantes sobre el estado completo
function totalChips(tour) { return tour.players.reduce((s, p) => s + p.stack, 0) + tour.pot; }
function checkInvariants(tour, total, label) {
  const st = tour.getState();
  const stacks = st.players.reduce((s, p) => s + p.stack, 0);
  assert.equal(stacks + st.pot, total, label + ': conservación de fichas');
  assert(st.pot >= 0, label + ': bote negativo');
  for (const p of st.players) {
    assert(Number.isInteger(p.stack) && p.stack >= 0, label + ': stack no válido ' + p.stack);
    assert(p.bet >= 0 && p.bet <= p.totalIn, label + ': apuesta fuera de rango');
    if (p.inHand && !p.out && p.stack === 0) assert(p.allIn, label + ': stack 0 sin all-in');
    assert(st.currentBet >= p.bet, label + ': apuesta mayor que la apuesta a pagar');
  }
  // (mientras se reparten los botes, `pot` baja pero totalIn se conserva)
  if (['preflop', 'flop', 'turn', 'river'].includes(st.street) && tour.phase !== 'pots' && tour.phase !== 'handEnd') {
    assert.equal(st.players.reduce((s, p) => s + p.totalIn, 0), st.pot, label + ': bote = suma de aportaciones');
  }
  const v = tour.getView(0);
  for (const p of v.players) if (p.seat !== 0) assert(p.hole.length === 0 || p.revealed, label + ': cartas ajenas visibles');
}

// Ejecuta un torneo con acciones guionizadas [[asiento, acción], …]; devuelve los eventos hasta el evento `until`
function scripted(cfg, script, until, opts = {}) {
  const queue = script.slice();
  let tour = null;
  const take = (seat) => {
    assert(queue.length, 'el guion se ha quedado corto (turno del asiento ' + seat + ')');
    const [s, a] = queue.shift();
    assert.equal(seat, s, 'turno inesperado: tocaba al asiento ' + seat + ' y el guion esperaba al ' + s);
    return a;
  };
  const decide = (view, seat) => {
    const a = take(seat);
    assert(isLegal(tour.legalActions(seat), a), 'acción guionizada ilegal para el asiento ' + seat + ': ' + JSON.stringify(a));
    return a;
  };
  tour = new Tournament(Object.assign({ seed: 7, heroName: 'Tú' }, cfg), { decide });
  const total = totalChips(tour);
  const events = [];
  for (let i = 0; i < 2000; i++) {
    const ev = tour.advance();
    assert(ev, 'el torneo terminó antes de ' + until);
    events.push(ev);
    checkInvariants(tour, total, 'evento ' + i + ' (' + ev.type + ')');
    if (ev.type === 'heroTurn') {
      if (opts.onHeroTurn) opts.onHeroTurn(ev, tour);
      const a = take(0);
      assert(isLegal(ev.legal, a), 'acción del héroe ilegal: ' + JSON.stringify(a));
      const ae = tour.act(0, a);
      events.push(ae);
      checkInvariants(tour, total, 'acción del héroe');
    }
    if (ev.type === until) break;
  }
  assert.equal(queue.length, 0, 'sobran acciones en el guion: ' + JSON.stringify(queue));
  return { tour, events, total };
}
const types = (events) => events.map((e) => e.type + (e.type === 'action' ? ':' + e.seat + ':' + e.action.type : ''));
const find = (events, type) => events.filter((e) => e.type === type);
const bots = (n) => Array.from({ length: n }, (_, i) => ({ name: 'Bot' + (i + 1), profile: 'solido', skill: 0.5 }));
const ALLIN = { type: 'allin' }, CALL = { type: 'call' }, CHECK = { type: 'check' }, FOLD = { type: 'fold' };
const RAISE = (to) => ({ type: 'raise', to });

// ---------- Estructura de ciegas, posiciones, premios ----------
t('buildLevels', () => {
  for (const startBB of [20, 50, 100]) {
    const lv = G.buildLevels(startBB);
    assert.equal(lv.length, 30);
    assert.equal(lv[0].bb, startBB);
    assert.equal(lv[0].sb, startBB / 2);
    for (let i = 0; i < 30; i++) {
      assert.equal(lv[i].level, i + 1);
      assert.equal(lv[i].bb, lv[i].sb * 2, 'bb = 2·sb');
      if (i > 0) {
        const r = lv[i].bb / lv[i - 1].bb;
        assert(r >= 1.25 && r <= 1.7, 'salto de ciegas ×' + r.toFixed(2) + ' en el nivel ' + (i + 1));
      }
      if (i < 3) assert.equal(lv[i].ante, 0);
      else {
        assert(lv[i].ante >= 1);
        assert(Math.abs(lv[i].ante - lv[i].bb / 8) <= lv[i].bb / 8 * 0.3 + 1, 'ante ≈ bb/8');
      }
    }
    const geo = Math.pow(lv[29].bb / lv[0].bb, 1 / 29);
    assert(geo > 1.38 && geo < 1.52, 'crecimiento medio ×' + geo.toFixed(3));
  }
  assert.deepEqual(G.BLIND_SPEEDS.turbo, { label: 'Turbo', hands: 6 });
  assert.equal(G.BLIND_SPEEDS.sin.hands, 0);
});

t('prizeTable', () => {
  assert.deepEqual(G.prizeTable(2), [1]);
  assert.deepEqual(G.prizeTable(3), [1]);
  for (const n of [4, 5, 6]) assert.deepEqual(G.prizeTable(n), [0.65, 0.35]);
  for (const n of [7, 8, 9]) assert.deepEqual(G.prizeTable(n), [0.5, 0.3, 0.2]);
});

t('positionName', () => {
  const mk = (n, button) => ({ button, players: Array.from({ length: n }, (_, seat) => ({ seat, out: false })) });
  const names = (n, button) => Array.from({ length: n }, (_, s) => G.positionName(mk(n, button), s));
  assert.deepEqual(names(2, 0), ['BTN', 'BB']);
  assert.deepEqual(names(2, 1), ['BB', 'BTN']);
  assert.deepEqual(names(3, 0), ['BTN', 'SB', 'BB']);
  assert.deepEqual(names(6, 2), ['HJ', 'CO', 'BTN', 'SB', 'BB', 'UTG'].map((x, i) => x));
  assert.deepEqual(names(9, 0), ['BTN', 'SB', 'BB', 'UTG', 'UTG+1', 'MP', 'MP', 'HJ', 'CO']);
  assert.deepEqual(names(5, 4), ['SB', 'BB', 'UTG', 'CO', 'BTN']);
  // con jugadores eliminados se cuenta solo a los vivos
  const st = mk(4, 0);
  st.players[1].out = true;
  assert.deepEqual([0, 1, 2, 3].map((s) => G.positionName(st, s)), ['BTN', null, 'SB', 'BB']);
});

// ---------- (a) Escenarios guionizados ----------
t('side pot de 3 jugadores con dos all-in distintos', () => {
  // Hero BTN 1000, SB 300, BB 600. Gana el bote principal el SB (AA) y el lateral el BB (KK sobre QQ del hero)
  const holes = { 0: 'Qh Qd', 1: 'Ah Ad', 2: 'Kh Kd' };
  const cfg = { numBots: 2, bots: bots(2), startStack: 1000, debugStacks: [1000, 300, 600], debugButton: 0, startBB: 20, debugDecks: [makeDeck(0, 3, holes, 'Ts 7c 2d 5s 3h')] };
  const { tour, events } = scripted(cfg, [[0, ALLIN], [1, ALLIN], [2, ALLIN]], 'handEnd');
  assert.deepEqual(types(events), ['handStart', 'post', 'post', 'deal', 'heroTurn', 'action:0:raise', 'action:1:call', 'action:2:call',
    'return', 'reveal', 'street', 'street', 'street', 'showdown', 'pot', 'pot', 'handEnd']);
  const hs = events[0];
  assert.deepEqual([hs.button, hs.sbSeat, hs.bbSeat, hs.level, hs.sb, hs.bb, hs.ante, hs.levelUp], [0, 1, 2, 1, 10, 20, 0, false]);
  assert.deepEqual(find(events, 'return')[0], { type: 'return', seat: 0, amount: 400, handNo: 1 });
  assert.deepEqual(find(events, 'reveal')[0].seats, [0, 1, 2]);
  assert.deepEqual(find(events, 'street').map((e) => [e.street, e.newCards.length, e.board.length]), [['flop', 3, 3], ['turn', 1, 4], ['river', 1, 5]]);
  const pots = find(events, 'pot');
  assert.deepEqual(pots.map((p) => [p.index, p.amount, p.winners, p.uncontested, p.handName]), [[0, 900, [1], false, 'Pareja de Ases'], [1, 600, [2], false, 'Pareja de Reyes']]);
  const sd = find(events, 'showdown')[0];
  assert.deepEqual(sd.hands.map((h) => h.seat).sort(), [0, 1, 2]);
  assert(sd.hands.every((h) => h.best5.length === 5 && h.hole.length === 2));
  const end = find(events, 'handEnd')[0];
  assert.deepEqual(end.net, { 0: -600, 1: 600, 2: 0 });
  assert.deepEqual(end.eliminated, []);
  assert.deepEqual(tour.players.map((p) => p.stack), [400, 900, 600]);
  assert.equal(end.heroStack, 400);
  // el all-in de SB y BB: las ciegas ya puestas cuentan
  assert.deepEqual(events.filter((e) => e.type === 'action').map((e) => [e.action.amount, e.action.to, e.action.allIn]), [[1000, 1000, true], [290, 300, true], [580, 600, true]]);
});

t('eliminación doble en la misma mano: puestos por stack inicial', () => {
  // 4 jugadores. SB (seat 1, 300) y BB (seat 2, 800) caen a la vez ante el hero (AA). Mejor puesto al que tenía más: seat 2.
  const holes = { 0: 'Ah Ad', 1: 'Qh Qd', 2: 'Kh Kd', 3: '8h 4c' };
  const cfg = { numBots: 3, bots: bots(3), debugStacks: [2000, 300, 800, 1000], debugButton: 0, startBB: 20, debugDecks: [makeDeck(0, 4, holes, '2c 7d 9h Jd 3s')] };
  const { tour, events } = scripted(cfg, [[3, FOLD], [0, ALLIN], [1, ALLIN], [2, ALLIN]], 'handEnd');
  const end = find(events, 'handEnd')[0];
  assert.deepEqual(end.eliminated, [{ seat: 2, place: 3 }, { seat: 1, place: 4 }]);
  assert.deepEqual(tour.players.map((p) => [p.out, p.place]), [[false, null], [true, 4], [true, 3], [false, null]]);
  assert.equal(tour.getState().remaining, 2);
  assert(!tour.isOver());
  // return de lo que nadie igualó: 2000 - 800
  assert.deepEqual(find(events, 'return')[0], { type: 'return', seat: 0, amount: 1200, handNo: 1 });
  assert.deepEqual(find(events, 'pot').map((p) => [p.amount, p.winners]), [[900, [0]], [1000, [0]]]);
  assert.deepEqual(tour.players.map((p) => p.stack), [3100, 0, 0, 1000]);
  assert.deepEqual(end.net, { 0: 1100, 1: -300, 2: -800, 3: 0 });
});

t('heads-up: botón, ciegas y orden de acción (botón = héroe)', () => {
  const holes = { 0: 'Ah Kd', 1: '7s 2c' };
  const cfg = { numBots: 1, bots: bots(1), debugButton: 0, startBB: 20, debugDecks: [makeDeck(0, 2, holes, 'Qs 9d 4h 3c 8s')] };
  const script = [[0, CALL], [1, CHECK], [1, CHECK], [0, CHECK], [1, CHECK], [0, CHECK], [1, CHECK], [0, CHECK]];
  const { tour, events } = scripted(cfg, script, 'handEnd', {
    onHeroTurn: (ev, tr) => {
      if (tr.getState().street === 'preflop') {
        assert.equal(ev.legal.toCall, 10);
        assert.equal(ev.legal.minRaiseTo, 40);
        assert.equal(ev.legal.canCheck, false);
      }
    },
  });
  const hs = events[0];
  assert.deepEqual([hs.button, hs.sbSeat, hs.bbSeat], [0, 0, 1]);
  assert.deepEqual(find(events, 'post').map((e) => [e.seat, e.kind, e.amount]), [[0, 'sb', 10], [1, 'bb', 20]]);
  // preflop actúa primero el botón (SB); postflop, primero la ciega grande
  const order = events.filter((e) => e.type === 'action').map((e) => e.seat);
  assert.deepEqual(order, [0, 1, 1, 0, 1, 0, 1, 0]);
  assert.equal(G.positionName(tour.getState(), 0), 'BTN');
  assert.equal(G.positionName(tour.getState(), 1), 'BB');
  // estadísticas: el SB pagó (vpip), la BB solo pasó
  assert.deepEqual([tour.players[0].stats.vpip, tour.players[1].stats.vpip, tour.players[0].stats.pfr], [1, 0, 0]);
  assert.deepEqual([tour.players[0].stats.postChecks, tour.players[1].stats.postChecks, tour.players[0].stats.sawFlop], [3, 3, 1]);
  assert.deepEqual(find(events, 'pot').map((p) => [p.amount, p.winners]), [[40, [0]]]);
});

t('heads-up con el botón en el rival, y rotación a la mano siguiente', () => {
  const holes = { 0: 'Ah Kd', 1: '7s 2c' };
  const d1 = makeDeck(1, 2, holes, 'Qs 9d 4h 3c 8s');
  const cfg = { numBots: 1, bots: bots(1), debugButton: 1, startBB: 20, debugDecks: [d1, makeDeck(0, 2, holes, 'Qs 9d 4h 3c 8s')] };
  // Mano 1: el rival es botón/SB y sube; el héroe (BB) se retira. Mano 2: botón del héroe; el héroe actúa primero.
  const script = [[1, RAISE(60)], [0, FOLD]];
  const { tour, events } = scripted(cfg, script, 'handEnd');
  assert.deepEqual([events[0].button, events[0].sbSeat, events[0].bbSeat], [1, 1, 0]);
  assert.deepEqual(find(events, 'post').map((e) => [e.seat, e.kind]), [[1, 'sb'], [0, 'bb']]);
  assert.equal(events.find((e) => e.type === 'heroTurn').legal.toCall, 40);
  // el SB subió a 60 y la BB se retira: se devuelve lo que no igualó la BB (60 - 20)
  assert.deepEqual(find(events, 'return')[0], { type: 'return', seat: 1, amount: 40, handNo: 1 });
  assert.deepEqual(tour.players.map((p) => p.stack), [1480, 1520]);
  const rest = [];
  for (let i = 0; i < 40; i++) {
    const ev = tour.advance();
    rest.push(ev);
    if (ev.type === 'heroTurn') { assert.equal(ev.legal.toCall, 10); tour.act(0, FOLD); break; }
  }
  const hs2 = rest[0];
  assert.deepEqual([hs2.type, hs2.handNo, hs2.button, hs2.sbSeat, hs2.bbSeat], ['handStart', 2, 0, 0, 1]);
});

t('ciega que no se puede cubrir: BB corta en heads-up', () => {
  const holes = { 0: 'Ah Ad', 1: '7s 2c' };
  const cfg = { numBots: 1, bots: bots(1), debugStacks: [1000, 15], debugButton: 0, startBB: 20, debugDecks: [makeDeck(0, 2, holes, 'Qs 9d 4h 3c 8s')] };
  const { tour, events } = scripted(cfg, [[0, CALL]], 'tournamentEnd', {
    onHeroTurn: (ev) => {
      assert.equal(ev.legal.toCall, 10);
      assert.equal(ev.legal.canRaise, false, 'nadie puede responder a una subida: no se puede subir');
    },
  });
  assert.deepEqual(find(events, 'post').map((e) => [e.seat, e.kind, e.amount, e.allIn]), [[0, 'sb', 10, false], [1, 'bb', 15, true]]);
  // el héroe pagó 20 y el rival solo pudo poner 15: se devuelven 5
  assert.deepEqual(find(events, 'return')[0], { type: 'return', seat: 0, amount: 5, handNo: 1 });
  assert.deepEqual(find(events, 'pot').map((p) => [p.amount, p.winners]), [[30, [0]]]);
  const end = find(events, 'handEnd')[0];
  assert.deepEqual(end.eliminated, [{ seat: 1, place: 2 }]);
  const fin = events[events.length - 1];
  assert.deepEqual([fin.type, fin.heroPlace, fin.reason], ['tournamentEnd', 1, 'heroWon']);
  assert(tour.isOver());
  assert.equal(tour.advance(), null);
  assert.equal(tour.getState().heroPlace, 1);
  assert.equal(tour.players[0].stack, 1015);
});

t('ciega pequeña que no cubre y BB que gana sin showdown', () => {
  // 3 jugadores: el SB solo tiene 7 fichas; el hero (BTN) se retira y la BB queda sola frente a un all-in ya cubierto
  const holes = { 0: '3h 4d', 1: 'Ah Ad', 2: 'Kh Kd' };
  const cfg = { numBots: 2, bots: bots(2), debugStacks: [1000, 7, 1000], debugButton: 0, startBB: 20, debugDecks: [makeDeck(0, 3, holes, 'Ts 7c 2d 5s 9h')] };
  const { tour, events } = scripted(cfg, [[0, FOLD]], 'handEnd');
  assert.deepEqual(find(events, 'post').map((e) => [e.seat, e.amount, e.allIn]), [[1, 7, true], [2, 20, false]]);
  // BB (1000) solo necesita jugar contra el all-in de 7: se devuelven 13 y se juega el bote de 14 + 0
  assert.deepEqual(find(events, 'return')[0], { type: 'return', seat: 2, amount: 13, handNo: 1 });
  assert.deepEqual(types(events).slice(0, 12), ['handStart', 'post', 'post', 'deal', 'heroTurn', 'action:0:fold', 'return', 'reveal', 'street', 'street', 'street', 'showdown']);
  assert.deepEqual(find(events, 'pot').map((p) => [p.amount, p.winners]), [[14, [1]]]); // SB gana con AA: 7 + 7 de la BB
  assert.equal(tour.players[1].stack, 14);
  assert.equal(tour.players[2].stack, 993);
});

t('all-in corto que no reabre la acción', () => {
  // Botón = seat 2. Hero SB, seat 1 BB. Flop: hero apuesta 100, seat 1 paga, seat 2 (110 de stack) va all-in por 110 (subida de 10).
  const holes = { 0: 'Ah Kd', 1: 'Qh Qd', 2: '9s 9c' };
  const cfg = { numBots: 2, bots: bots(2), debugStacks: [1000, 1000, 130], debugButton: 2, startBB: 20, debugDecks: [makeDeck(2, 3, holes, '2c 7d Jh 3s 4d')] };
  let flopTurns = 0;
  const script = [[2, CALL], [0, CALL], [1, CHECK], [0, { type: 'bet', to: 100 }], [1, CALL], [2, ALLIN], [0, CALL], [1, CALL],
    [0, CHECK], [1, CHECK], [0, CHECK], [1, CHECK]];
  // después del all-in corto el turno vuelve a seat 0 y seat 1 que ya habían actuado: solo pueden pagar o retirarse
  const { tour, events } = scripted(cfg, script, 'handEnd', {
    onHeroTurn: (ev, tr) => {
      const st = tr.getState();
      if (st.street !== 'flop') return;
      flopTurns++;
      if (flopTurns === 1) {
        assert.deepEqual([ev.legal.isBet, ev.legal.minRaiseTo, ev.legal.canCheck, ev.legal.canRaise], [true, 20, true, true]);
      } else {
        assert.equal(st.currentBet, 110);
        assert.deepEqual([ev.legal.toCall, ev.legal.canRaise, ev.legal.canCall, ev.legal.canFold], [10, false, true, true]);
        assert.throws(() => tr.act(0, RAISE(400)), /No puedes subir/);
        assert.throws(() => tr.act(0, ALLIN), /No puedes subir/);
        assert.throws(() => tr.act(1, CALL), /No es el turno/);
        assert.throws(() => tr.act(0, CHECK), /No puedes pasar/);
      }
    },
  });
  assert.equal(flopTurns, 2);
  const acts = events.filter((e) => e.type === 'action');
  const flop = acts.filter((e, i) => i >= 3 && i < 8);
  assert.deepEqual(flop.map((e) => [e.seat, e.action.type, e.action.amount, e.action.to, e.action.allIn]),
    [[0, 'bet', 100, 100, false], [1, 'call', 100, 100, false], [2, 'raise', 110, 110, true], [0, 'call', 10, 110, false], [1, 'call', 10, 110, false]]);
  // ni siquiera con el all-in en la calle siguiente se vuelve a subir (turn y river: dos jugadores activos)
  assert.equal(find(events, 'reveal').length, 0);
  const pots = find(events, 'pot');
  assert.deepEqual(pots.map((p) => [p.amount, p.winners]), [[390, [1]]]); // QQ gana (set de... pareja de damas > 99? 9s 9c vs QQ: QQ mejor)
  assert.equal(tour.players.reduce((s, p) => s + p.stack, 0), 2130);
});

t('all-in cortos acumulados que suman una subida completa sí reabren la acción', () => {
  // Botón seat 3. Flop: hero apuesta 100; seat 1 paga; seat 2 all-in a 150 (+50) y seat 3 all-in a 220 (+70): cada uno es corto,
  // pero desde los 100 de la apuesta del héroe hay +120 acumulados (más que una subida de 100): el héroe puede subir.
  const holes = { 0: 'Ah Ad', 1: 'Qh Qd', 2: '9s 9c', 3: '8h 8d' };
  const cfg = { numBots: 3, bots: bots(3), debugStacks: [1000, 1000, 170, 240], debugButton: 3, startBB: 20, debugDecks: [makeDeck(3, 4, holes, '2c 7d Jh 3s 4d')] };
  const script = [[2, CALL], [3, CALL], [0, CALL], [1, CHECK], [0, { type: 'bet', to: 100 }], [1, CALL], [2, ALLIN], [3, ALLIN], [0, CALL], [1, CALL],
    [0, CHECK], [1, CHECK], [0, CHECK], [1, CHECK]];
  let flopTurns = 0;
  const { tour, events } = scripted(cfg, script, 'handEnd', {
    onHeroTurn: (ev, tr) => {
      if (tr.getState().street !== 'flop') return;
      flopTurns++;
      if (flopTurns === 2) assert.deepEqual([ev.legal.toCall, ev.legal.canRaise, ev.legal.minRaiseTo, ev.legal.maxRaiseTo], [120, true, 320, 980]);
    },
  });
  assert.equal(flopTurns, 2);
  assert.deepEqual(find(events, 'pot').map((p) => [p.amount, p.winners]), [[680, [0]], [210, [0]]]);
  assert.deepEqual(tour.players.map((p) => p.stack), [1000 - 240 + 890, 1000 - 240, 0, 0]);
});

t('mínimo de subida y subidas completas que reabren', () => {
  // Botón seat 1: SB seat 2, BB hero. Orden preflop: seat 1, seat 2, hero.
  const holes = { 0: 'Ah Kd', 1: '7s 2c', 2: 'Qh Qd' };
  const cfg = { numBots: 2, bots: bots(2), startStack: 1000, debugButton: 1, startBB: 20, debugDecks: [makeDeck(1, 3, holes, '2d 7d Jh 3s 4d')] };
  const script = [[1, RAISE(60)], [2, RAISE(150)], [0, FOLD], [1, FOLD]];
  let turn = 0;
  const { tour, events } = scripted(cfg, script, 'handEnd', {
    onHeroTurn: (ev, tr) => {
      turn++;
      // 60 (+40) y 150 (+90): la siguiente subida mínima es a 240; contra 150 desde 20 de ciega hay que pagar 130
      assert.deepEqual([ev.legal.toCall, ev.legal.minRaiseTo, ev.legal.maxRaiseTo, ev.legal.canRaise, ev.legal.isBet], [130, 240, 1000, true, false]);
      assert.equal(tr.getState().minRaiseTo, 240);
      assert.throws(() => tr.act(0, RAISE(200)), /subida mínima es a 240/);
      assert.throws(() => tr.act(0, { type: 'raise', to: NaN }), /no válido/);
    },
  });
  assert.equal(turn, 1);
  assert.deepEqual(find(events, 'return')[0], { type: 'return', seat: 2, amount: 90, handNo: 1 });
  assert.deepEqual(find(events, 'pot').map((p) => [p.amount, p.winners, p.uncontested, p.handName]), [[140, [2], true, null]]);
  assert.deepEqual(tour.players.map((p) => p.stack), [980, 940, 1080]);
  assert.equal(find(events, 'showdown').length, 0, 'sin showdown no se enseñan cartas');
  assert(tour.players.every((p) => !p.revealed));
  // vista del héroe: no ve las cartas de los demás
  const v = tour.getView(0);
  assert.deepEqual([v.players[1].hole, v.players[2].hole], [[], []]);
  assert.equal(v.players[0].hole.length, 2);
});

t('empate con reparto y ficha impar a la izquierda del botón', () => {
  // Ciegas 15/30. Hero BTN sube a 60, SB se retira (15 muertos), BB paga: bote 135 entre BB y héroe con la misma mano.
  const holes = { 0: 'Ah Kd', 1: '5h 6c', 2: 'As Kc' };
  const cfg = { numBots: 2, bots: bots(2), startStack: 1500, debugButton: 0, startBB: 30, debugDecks: [makeDeck(0, 3, holes, 'Qs Jd 9h 7d 2c')] };
  const script = [[0, RAISE(60)], [1, FOLD], [2, CALL], [2, CHECK], [0, CHECK], [2, CHECK], [0, CHECK], [2, CHECK], [0, CHECK]];
  const { tour, events } = scripted(cfg, script, 'handEnd');
  assert.deepEqual(find(events, 'post').map((e) => e.amount), [15, 30]);
  const pot = find(events, 'pot')[0];
  assert.equal(pot.amount, 135);
  assert.deepEqual(pot.winners, [2, 0], 'la ficha impar es para el primero a la izquierda del botón: el BB (asiento 2) antes que el botón');
  assert.deepEqual(pot.shares, { 2: 68, 0: 67 });
  assert.deepEqual(tour.players.map((p) => p.stack), [1500 - 60 + 67, 1500 - 15, 1500 - 60 + 68]);
  const s = tour.players.map((p) => p.stats);
  assert.deepEqual(s.map((x) => [x.hands, x.vpip, x.pfr, x.sawFlop, x.wtsd, x.wsd, x.handsWon]), [[1, 1, 1, 1, 1, 1, 1], [1, 0, 0, 0, 0, 0, 0], [1, 1, 0, 1, 1, 1, 1]]);
  assert.deepEqual(s.map((x) => [x.postBets, x.postCalls, x.postChecks, x.postFolds]), [[0, 0, 3, 0], [0, 0, 0, 0], [0, 0, 3, 0]]);
  // postflop actúa primero el primer activo a la izquierda del botón: el SB ya se retiró, abre el BB
  const flopFirst = events.filter((e) => e.type === 'action')[3];
  assert.equal(flopFirst.seat, 2);
  // historial de la mano
  const hh = tour.getState().handHistory;
  assert.equal(hh.length, 1);
  assert.deepEqual([hh[0].handNo, hh[0].bb, hh[0].heroStart, hh[0].heroEnd, hh[0].winners.length, hh[0].showdown.length], [1, 30, 1500, 1507, 2, 2]);
  assert.deepEqual(tour.getState().heroStackHistory, [{ handNo: 0, stack: 1500 }, { handNo: 1, stack: 1507 }]);
});

t('apuesta no igualada devuelta tras un all-in corto y runout', () => {
  // Botón seat 0. Flop: seat 1 apuesta 300, seat 2 (100 de stack) se pone all-in por 100, seat 0 se retira.
  const holes = { 0: '3h 4d', 1: 'Qh Qd', 2: 'Ah Ad' };
  const cfg = { numBots: 2, bots: bots(2), debugStacks: [1000, 1000, 120], debugButton: 0, startBB: 20, debugDecks: [makeDeck(0, 3, holes, '2c 7d Jh 9s 8d')] };
  const script = [[0, CALL], [1, CALL], [2, CHECK], [1, { type: 'bet', to: 300 }], [2, ALLIN], [0, FOLD]];
  const { tour, events } = scripted(cfg, script, 'handEnd');
  const afterFold = types(events).slice(types(events).indexOf('action:0:fold'));
  assert.deepEqual(afterFold, ['action:0:fold', 'return', 'reveal', 'street', 'street', 'showdown', 'pot', 'handEnd']);
  assert.deepEqual(find(events, 'return')[0], { type: 'return', seat: 1, amount: 200, handNo: 1 });
  assert.deepEqual(find(events, 'reveal')[0].seats, [1, 2]);
  assert.deepEqual(find(events, 'street').map((e) => e.street), ['flop', 'turn', 'river']);
  const pot = find(events, 'pot')[0];
  assert.deepEqual([pot.amount, pot.winners], [260, [2]]); // 120 + 120 + 20 del héroe retirado: AA gana
  assert.deepEqual(tour.players.map((p) => p.stack), [980, 880, 260]);
});

t('fold-around preflop: la BB recupera su exceso y gana las ciegas', () => {
  const holes = { 0: '3h 4d', 1: '5h 6c', 2: 'As Kc' };
  const cfg = { numBots: 2, bots: bots(2), startStack: 1000, debugButton: 0, startBB: 20, debugDecks: [makeDeck(0, 3, holes, 'Qs Jd 9h 7d 2c')] };
  const { tour, events } = scripted(cfg, [[0, FOLD], [1, FOLD]], 'handEnd');
  assert.deepEqual(types(events), ['handStart', 'post', 'post', 'deal', 'heroTurn', 'action:0:fold', 'action:1:fold', 'return', 'pot', 'handEnd']);
  assert.deepEqual(find(events, 'return')[0], { type: 'return', seat: 2, amount: 10, handNo: 1 });
  const pot = find(events, 'pot')[0];
  assert.deepEqual([pot.amount, pot.winners, pot.uncontested, pot.handName], [20, [2], true, null]);
  assert.deepEqual(find(events, 'handEnd')[0].net, { 0: 0, 1: -10, 2: 10 });
  assert.deepEqual(tour.players.map((p) => p.stats.postFolds), [0, 0, 0]);
  // la BB que gana sin que nadie suba no cuenta como vpip
  assert.deepEqual(tour.players.map((p) => p.stats.vpip), [0, 0, 0]);
  assert.deepEqual(tour.players.map((p) => p.stats.handsWon), [0, 0, 1]);
});

t('acciones ilegales lanzan Error; fuera de turno también', () => {
  const holes = { 0: 'Ah Kd', 1: '7s 2c' };
  const cfg = { numBots: 1, bots: bots(1), debugButton: 0, startBB: 20, debugDecks: [makeDeck(0, 2, holes, 'Qs 9d 4h 3c 8s')] };
  const tour = new Tournament(Object.assign({ seed: 1 }, cfg), { decide: () => CHECK });
  assert.throws(() => tour.act(0, CALL), /No es el turno/); // aún no ha empezado la mano
  let ev;
  while ((ev = tour.advance()).type !== 'heroTurn');
  assert.throws(() => tour.act(1, CHECK), /No es el turno/);
  assert.throws(() => tour.act(0, CHECK), /No puedes pasar/);
  assert.throws(() => tour.act(0, RAISE(30)), /subida mínima es a 40/);
  assert.throws(() => tour.act(0, { type: 'dance' }), /desconocida/);
  assert.throws(() => tour.act(0, null), /desconocida/);
  const ok = tour.act(0, RAISE(5000)); // por encima del stack: se ajusta a all-in
  assert.deepEqual([ok.type, ok.action.type, ok.action.to, ok.action.allIn], ['action', 'raise', 1500, true]);
  assert.equal(ok.handNo, 1);
  // un bot que devuelve basura no rompe el torneo: se degrada a pasar/pagar
  const tour2 = new Tournament({ seed: 2, numBots: 2, bots: bots(2) }, { decide: () => ({ type: 'raise', to: -5 }) });
  for (let i = 0; i < 300; i++) { const e = tour2.advance(); if (!e || e.type === 'heroTurn') break; }
  const tour3 = new Tournament({ seed: 2, numBots: 2, bots: bots(2) }, { decide: () => { throw new Error('IA rota'); } });
  for (let i = 0; i < 300; i++) { const e = tour3.advance(); if (!e) break; if (e.type === 'heroTurn') tour3.act(0, e.legal.canCheck ? CHECK : CALL); }
  assert(tour3.botErrors.length > 0 && /IA rota/.test(tour3.botErrors[0]));
});

t('antes desde el nivel 4 y subida de nivel', () => {
  const cfg = { seed: 11, numBots: 2, bots: bots(2), blindSpeed: 'turbo', startStack: 5000, startBB: 20 };
  // todos se retiran siempre que pueden y pasan si no
  const tour = new Tournament(cfg, { decide: (v) => (v.legal.canCheck ? CHECK : FOLD) });
  const total = totalChips(tour);
  const starts = [];
  let sawAntes = null;
  for (let i = 0; i < 4000 && starts.length < 20; i++) {
    const ev = tour.advance();
    checkInvariants(tour, total, 'ev ' + i);
    if (ev.type === 'handStart') starts.push(ev);
    if (ev.type === 'antes' && !sawAntes) sawAntes = ev;
    if (ev.type === 'heroTurn') tour.act(0, tour.getState().currentBet > tour.getState().players[0].bet ? FOLD : CHECK);
  }
  const lv = G.buildLevels(20);
  assert.deepEqual(starts.map((s) => s.level), [1, 1, 1, 1, 1, 1, 2, 2, 2, 2, 2, 2, 3, 3, 3, 3, 3, 3, 4, 4]);
  assert.deepEqual(starts.map((s) => s.levelUp), starts.map((s, i) => i === 6 || i === 12 || i === 18));
  assert.deepEqual(starts.map((s) => s.nextLevelIn).slice(0, 8), [6, 5, 4, 3, 2, 1, 6, 5]);
  assert.deepEqual([starts[18].sb, starts[18].bb, starts[18].ante], [lv[3].sb, lv[3].bb, lv[3].ante]);
  assert(starts[18].ante > 0 && starts[17].ante === 0);
  assert(sawAntes && sawAntes.perPlayer === lv[3].ante && sawAntes.total === lv[3].ante * 3, JSON.stringify(sawAntes));
  assert.equal(tour.getState().handsPerLevel, 6);
});

t('sin subida de ciegas', () => {
  const tour = new Tournament({ seed: 3, numBots: 1, bots: bots(1), blindSpeed: 'sin', startStack: 100000, startBB: 20 }, { decide: (v) => (v.legal.canCheck ? CHECK : FOLD) });
  let last = null;
  for (let i = 0; i < 1500; i++) {
    const ev = tour.advance();
    if (ev.type === 'handStart') last = ev;
    if (ev.type === 'heroTurn') tour.act(0, ev.legal.canCheck ? CHECK : FOLD);
  }
  assert(last.handNo > 40);
  assert.deepEqual([last.level, last.bb, last.ante, last.nextLevelIn, last.levelUp], [1, 20, 0, 0, false]);
});

// ---------- (b) Torneos aleatorios ----------
// Oráculo independiente del reparto en un showdown: capa a capa según lo aportado por los jugadores que siguen vivos.
// contrib[i] = aportación total (tras devolver lo no igualado), folded[i], score[i] (solo vivos), order = asientos desde la izquierda del botón.
function expectedWinnings(contrib, folded, score, order) {
  const n = contrib.length, won = new Array(n).fill(0);
  const levels = [...new Set(contrib.filter((c, i) => !folded[i] && c > 0))].sort((a, b) => a - b);
  let prev = 0;
  levels.forEach((lvl, k) => {
    let amount = 0;
    for (let i = 0; i < n; i++) amount += Math.max(0, Math.min(contrib[i], lvl) - prev);
    // lo que aportaron retirados por encima del último nivel vivo se suma al último bote
    if (k === levels.length - 1) for (let i = 0; i < n; i++) amount += Math.max(0, contrib[i] - Math.max(lvl, prev));
    const elig = [];
    for (let i = 0; i < n; i++) if (!folded[i] && contrib[i] >= lvl) elig.push(i);
    const best = Math.max(...elig.map((i) => score[i]));
    const winners = order.filter((i) => elig.includes(i) && score[i] === best);
    const base = Math.floor(amount / winners.length);
    let rem = amount - base * winners.length;
    for (const w of winners) { won[w] += base + (rem > 0 ? 1 : 0); if (rem > 0) rem--; }
    prev = lvl;
  });
  return won;
}

// Elige una acción legal al azar, sesgada para que haya all-ins (calm = juego tranquilo: manos más largas y con más calles)
function randomAction(L, rnd, calm) {
  const r = rnd();
  if (L.canRaise) {
    if (r < (calm ? 0.025 : 0.14)) return { type: 'allin' };
    if (r < (calm ? 0.16 : 0.40)) {
      const to = rnd() < 0.5 ? L.minRaiseTo : L.minRaiseTo + Math.floor(rnd() * (L.maxRaiseTo - L.minRaiseTo + 1));
      return { type: L.isBet ? 'bet' : 'raise', to };
    }
  }
  if (L.canFold && r < (calm ? 0.32 : 0.58)) return { type: 'fold' };
  return L.canCheck ? { type: 'check' } : { type: 'call' };
}

function randomTournament(i) {
  const rnd = E.makeRng(1000 + i);
  const calm = i % 5 >= 2;
  const n = 2 + (i % 8); // 2..9 jugadores
  const cfg = {
    seed: 5000 + i, numBots: n - 1, bots: bots(n - 1), startStack: [500, 1500, 3000][i % 3], startBB: [20, 50, 100][(i >> 1) % 3],
    blindSpeed: ['turbo', 'rapido', 'normal'][(i >> 2) % 3], hiddenProfiles: i % 2 === 0,
  };
  const tour = new Tournament(cfg, { decide: (view, seat) => {
    const L = view.legal, me = view.players[seat];
    assert.equal(L.toCall, Math.min(view.currentBet - me.bet, me.stack), 'toCall');
    assert.equal(L.maxRaiseTo, me.bet + me.stack, 'maxRaiseTo = all-in');
    assert(L.minRaiseTo <= L.maxRaiseTo && (!L.canRaise || L.minRaiseTo >= Math.min(view.currentBet + view.bb, L.maxRaiseTo)), 'minRaiseTo');
    assert(L.canCheck !== L.canCall && L.canFold === L.canCall, 'check/call/fold coherentes');
    const a = randomAction(L, rnd, calm);
    assert(isLegal(L, a), 'el generador produjo una acción ilegal');
    return a;
  } });
  const total = totalChips(tour);
  const full = i < 24; // en los primeros torneos se comprueba el estado completo tras cada evento; en el resto, cada 5.º y en cada fin de mano
  let events = 0, hands = 0, lastHandNo = 0, pending = null, oracle = 0;
  const evs = [];
  const seen = { returns: 0, reveals: 0, sidePots: 0, splits: 0, doubleBust: 0, antes: 0, levelUps: 0, showdowns: 0, uncontested: 0 };
  for (; events < 400000; events++) {
    const ev = tour.advance();
    if (!ev) break;
    evs.push(ev.type);
    assert(ev.handNo >= lastHandNo, 'handNo decrece');
    lastHandNo = ev.handNo;
    // comprobaciones baratas sobre el estado interno en cada evento
    let sum = tour.pot;
    for (const p of tour.players) { assert(p.stack >= 0 && Number.isInteger(p.stack), 'stack inválido'); sum += p.stack; }
    assert.equal(sum, total, 'conservación de fichas tras ' + ev.type + ' (torneo ' + i + ')');
    if (full || events % 5 === 0 || ev.type === 'handEnd') checkInvariants(tour, total, 'torneo ' + i + ' ev ' + events + ' ' + ev.type);
    if (ev.type === 'showdown') {
      const score = tour.players.map(() => -1);
      for (const h of ev.hands) score[h.seat] = h.score;
      const nP = tour.players.length;
      pending = {
        stacks: tour.players.map((p) => p.stack), contrib: tour.players.map((p) => p.totalIn), folded: tour.players.map((p) => p.folded || !p.inHand), score,
        order: Array.from({ length: nP }, (_, k) => (tour.button + 1 + k) % nP),
      };
    }
    if (ev.type === 'handEnd') {
      hands++; assert.equal(tour.pot, 0, 'bote residual al acabar la mano'); if (ev.eliminated.length > 1) seen.doubleBust++;
      if (pending) {
        const won = expectedWinnings(pending.contrib, pending.folded, pending.score, pending.order);
        assert.deepEqual(tour.players.map((p) => p.stack), pending.stacks.map((s, k) => s + won[k]), 'reparto distinto del oráculo en la mano ' + ev.handNo + ' del torneo ' + i);
        oracle++;
        pending = null;
      }
    }
    else if (ev.type === 'return') seen.returns++;
    else if (ev.type === 'reveal') seen.reveals++;
    else if (ev.type === 'antes') seen.antes++;
    else if (ev.type === 'showdown') seen.showdowns++;
    else if (ev.type === 'handStart' && ev.levelUp) seen.levelUps++;
    else if (ev.type === 'pot') {
      if (ev.index > 0) seen.sidePots++;
      if (ev.winners.length > 1) seen.splits++;
      if (ev.uncontested) seen.uncontested++;
    }
    if (ev.type === 'heroTurn') {
      const a = randomAction(ev.legal, rnd, calm);
      assert(isLegal(ev.legal, a));
      const ae = tour.act(0, a);
      assert.equal(ae.type, 'action');
    }
  }
  assert(tour.isOver(), 'el torneo ' + i + ' no terminó (' + hands + ' manos)');
  assert.equal(tour.advance(), null);
  assert.equal(tour.botErrors.length, 0, 'errores de bots: ' + tour.botErrors);
  assert.equal(evs[evs.length - 1], 'tournamentEnd');
  const st = tour.getState();
  // puestos únicos: los eliminados ocupan exactamente remaining+1 … N
  const placed = st.players.filter((p) => p.place !== null).map((p) => p.place).sort((a, b) => a - b);
  assert.equal(new Set(placed).size, placed.length, 'puestos repetidos ' + placed);
  const remaining = st.players.filter((p) => !p.out);
  const outPlaces = st.players.filter((p) => p.out).map((p) => p.place).sort((a, b) => a - b);
  assert.deepEqual(outPlaces, Array.from({ length: n - remaining.length }, (_, k) => remaining.length + 1 + k), 'puestos de eliminados');
  if (st.players[0].out) {
    assert.equal(st.heroPlace, st.players[0].place);
    assert(st.heroPlace >= 2 && st.heroPlace <= n);
    assert(remaining.length >= 1 && remaining.every((p) => p.place === null));
  } else {
    assert.equal(st.heroPlace, 1);
    assert.equal(remaining.length, 1);
    assert.equal(st.players[0].stack, total);
    assert.deepEqual(placed, Array.from({ length: n }, (_, k) => k + 1), 'puestos 1..N');
  }
  assert.equal(st.over, true);
  assert.equal(st.heroStackHistory.length, hands + 1);
  assert(st.handHistory.length <= 50 && st.handHistory.length === Math.min(50, hands));
  for (const p of st.players) {
    const s = p.stats;
    assert(s.vpip <= s.hands && s.pfr <= s.vpip && s.sawFlop <= s.hands && s.wtsd <= s.sawFlop && s.wsd <= s.wtsd && s.handsWon <= s.hands, 'estadísticas incoherentes ' + JSON.stringify(s));
    assert(s.postBets + s.postCalls + s.postChecks + s.postFolds >= 0 && s.allIns <= s.hands);
  }
  seen.oracle = oracle;
  return { hands, allIns: st.players.reduce((s, p) => s + p.stats.allIns, 0), events, n, seen, heroWon: !st.players[0].out };
}

t('400 torneos aleatorios de 2 a 9 jugadores', () => {
  let hands = 0, allIns = 0, events = 0, heroWon = 0, maxHands = 0;
  const seen = {};
  const bySize = {};
  for (let i = 0; i < 400; i++) {
    const r = randomTournament(i);
    hands += r.hands; allIns += r.allIns; events += r.events; heroWon += r.heroWon ? 1 : 0; maxHands = Math.max(maxHands, r.hands);
    bySize[r.n] = (bySize[r.n] || 0) + 1;
    for (const k of Object.keys(r.seen)) seen[k] = (seen[k] || 0) + r.seen[k];
  }
  for (const k of Object.keys(seen)) assert(seen[k] > 0, 'los torneos aleatorios no cubren: ' + k);
  assert(heroWon > 0 && heroWon < 400);
  assert.deepEqual(Object.keys(bySize).map(Number), [2, 3, 4, 5, 6, 7, 8, 9]);
  assert(allIns > 400, 'debería haber muchos all-in: ' + allIns);
  console.log('      ' + hands + ' manos (máx. ' + maxHands + '), ' + events + ' eventos, ' + allIns + ' all-in; héroe gana ' + heroWon + '/400; ' + JSON.stringify(seen));
});

// ---------- (c) Serialización ----------
// Decisión que depende solo de la vista (sin estado propio), para reproducir las mismas decisiones tras reanudar
function hash(...nums) {
  let h = 2166136261;
  for (const n of nums) { h ^= n | 0; h = Math.imul(h, 16777619); h ^= h >>> 13; h = Math.imul(h, 0x5bd1e995); }
  h ^= h >>> 15;
  return (h >>> 0) / 4294967296;
}
function pureChoice(L, view, seat) {
  const key = [view.handNo, seat, view.actions.length, view.pot, view.board.length, ...view.players.map((p) => p.stack + p.bet)];
  return randomAction(L, E.makeRng(Math.floor(hash(...key) * 4294967296)));
}
function runPure(tour, maxEvents, onEvent) {
  const evs = [];
  for (let i = 0; i < maxEvents; i++) {
    const ev = tour.advance();
    if (!ev) break;
    evs.push(ev);
    if (onEvent) onEvent(ev, evs);
    if (ev.type === 'heroTurn') evs.push(tour.act(0, pureChoice(ev.legal, tour.getView(0), 0)));
  }
  return evs;
}

t('toJSON/fromJSON a mitad de torneo reproduce la misma secuencia', () => {
  let cuts = 0, mid = { heroTurn: 0, pots: 0, runout: 0 };
  for (const seedN of [0, 1, 2, 3, 4, 5]) {
    const cfg = { seed: 777 + seedN, numBots: [2, 3, 5, 8, 4, 1][seedN], bots: bots(8).slice(0, [2, 3, 5, 8, 4, 1][seedN]), startStack: 800, startBB: 50, blindSpeed: 'turbo', hiddenProfiles: seedN % 2 === 1 };
    const decide = (view, seat) => pureChoice(view.legal, view, seat);
    const ref = new Tournament(cfg, { decide });
    const refEvents = runPure(ref, 100000);
    assert(ref.isOver());
    const finalRef = JSON.stringify(ref.toJSON());
    // varios puntos de corte repartidos por todo el torneo
    const cutPoints = new Set([0, 1, 2, 3, 4, 5, 7, 11, 20, 33]);
    for (let k = 0; k < 12; k++) cutPoints.add(Math.floor(hash(seedN, k) * (refEvents.length - 1)));
    cutPoints.add(refEvents.length - 2); cutPoints.add(refEvents.length - 1);
    for (const cut of cutPoints) {
      if (cut >= refEvents.length) continue;
      const a = new Tournament(cfg, { decide });
      // se avanza `cut` eventos exactos (los del héroe cuentan igual que en la referencia)
      const seen = [];
      while (seen.length < cut) {
        const ev = a.advance();
        if (!ev) break;
        seen.push(ev);
        if (ev.type === 'heroTurn') { if (seen.length >= cut) break; seen.push(a.act(0, pureChoice(ev.legal, a.getView(0), 0))); }
      }
      const last = seen[seen.length - 1];
      if (last && last.type === 'heroTurn') mid.heroTurn++;
      if (a.phase === 'pots') mid.pots++;
      if (a.phase === 'runout') mid.runout++;
      const snap = JSON.parse(JSON.stringify(a.toJSON()));
      const b = Tournament.fromJSON(snap, { decide });
      assert.equal(JSON.stringify(b.toJSON()), JSON.stringify(a.toJSON()), 'el estado restaurado difiere');
      assert.deepEqual(b.getState(), a.getState());
      assert.deepEqual(b.getView(0), a.getView(0));
      const rest = runPure(b, 100000);
      // si el corte cae justo tras un heroTurn, la reanudación repite ese evento (idempotente)
      if (last && last.type === 'heroTurn') { assert.equal(rest[0].type, 'heroTurn'); assert.deepEqual(rest[0], last); rest.shift(); }
      assert.deepEqual(rest, refEvents.slice(seen.length), 'secuencia distinta tras reanudar en el evento ' + cut + ' (torneo ' + seedN + ')');
      assert.equal(JSON.stringify(b.toJSON()), finalRef, 'estado final distinto tras reanudar');
      cuts++;
    }
  }
  assert(cuts > 80 && mid.heroTurn > 0 && mid.pots > 0, 'cortes: ' + cuts + ' ' + JSON.stringify(mid));
  console.log('      ' + cuts + ' puntos de corte; ' + JSON.stringify(mid) + ' en mitad de heroTurn/bote/runout');
});

t('JSON.stringify(torneo) usa toJSON y el RNG es un entero', () => {
  const tour = new Tournament({ seed: 42, numBots: 2, bots: bots(2) }, { decide: () => CHECK });
  tour.advance();
  const obj = JSON.parse(JSON.stringify(tour));
  assert(Number.isInteger(obj.rngState) && obj.rngState >= 0 && obj.rngState < 2 ** 32);
  assert.equal(obj.v, 1);
  // misma semilla, mismas manos
  const mk = () => new Tournament({ seed: 42, numBots: 2, bots: bots(2) }, { decide: () => CHECK });
  const a = mk(), b = mk();
  for (let i = 0; i < 6; i++) { a.advance(); b.advance(); }
  assert.deepEqual(a.getState(), b.getState());
  const c = new Tournament({ seed: 43, numBots: 2, bots: bots(2) }, { decide: () => CHECK });
  for (let i = 0; i < 6; i++) c.advance();
  assert.notDeepEqual(c.getState().players.map((p) => p.hole), a.getState().players.map((p) => p.hole));
  // el estado completo vs la vista: la vista oculta cartas ajenas y perfiles
  const full = a.getState();
  const v1 = a.getView(1);
  assert.deepEqual(v1.players[1].hole, full.players[1].hole);
  assert.deepEqual(v1.players[0].hole, []);
  const hid = new Tournament({ seed: 1, numBots: 2, hiddenProfiles: true, bots: [{ name: 'A', profile: 'agresivo', skill: 0.9 }, { name: 'B', profile: 'pasivo', skill: 0.2 }] }, { decide: () => CHECK });
  hid.advance();
  assert.deepEqual(hid.getView(0).players.map((p) => p.profile), [null, null, null]);
  assert.deepEqual(hid.getView(1).players.map((p) => p.profile), [null, 'agresivo', null]);
  assert.deepEqual(hid.getState().players.map((p) => p.profile), [null, 'agresivo', 'pasivo']);
  const vis = new Tournament({ seed: 1, numBots: 2, bots: [{ name: 'A', profile: 'agresivo', skill: 0.9 }, { name: 'B', profile: 'pasivo', skill: 0.2 }] }, { decide: () => CHECK });
  assert.deepEqual(vis.getView(0).players.map((p) => p.profile), [null, 'agresivo', 'pasivo']);
});

console.log('game OK', groups, 'grupos');
