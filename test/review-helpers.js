// Utilidades de la revisión adversarial de estrategia (review-strategy.test.js, review-bots.js).
// buildSpot construye una vista (getView del héroe en el asiento 0) a partir de una descripción por posiciones:
//   { n:6, bb:20, hero:'CO', hole:'Ah Kd', stackBB:100, stacksBB:{BTN:30}, profiles:{UTG:'solido'}, hidden:false,
//     pre:[['UTG','raise',2.5],['HJ','fold'],…], flop:{board:'Ks 7d 2c', acts:[['BB','bet',0.5]]}, turn:{…}, river:{…} }
// Acciones: fold | check | call | allin | raise (preflop: a N BB; postflop: a N veces la apuesta actual) | bet (postflop: fracción del bote).
// Quien no figura en la lista y le tocaría antes se retira (o pasa si no hay nada que pagar). La lista termina justo antes de que
// actúe el héroe, y las calles anteriores a la última deben quedar cerradas explícitamente.
require('../src/engine.js');
require('../src/ai.js');
require('../src/coach.js');
const PK = globalThis.PK;
const E = PK.Engine, AI = PK.AI;

const ZERO_STATS = () => ({ hands: 0, vpip: 0, pfr: 0, sawFlop: 0, wtsd: 0, wsd: 0, postBets: 0, postCalls: 0, postChecks: 0, postFolds: 0, handsWon: 0, allIns: 0 });

// Nombre de posición de cada índice (0 = botón) según el nº de jugadores vivos, tal como los nombra el juego
const EXTRA = [[], ['CO'], ['UTG', 'CO'], ['UTG', 'HJ', 'CO'], ['UTG', 'MP', 'HJ', 'CO'], ['UTG', 'UTG+1', 'MP', 'HJ', 'CO']];
const namesFor = (n) => (n === 2 ? ['BTN', 'BB'] : ['BTN', 'SB', 'BB'].concat(EXTRA[n - 3]));

function buildSpot(o) {
  const n = o.n || 6, bb = o.bb || 20, ante = o.ante || 0;
  const names = namesFor(n);
  const heroIdx = names.indexOf(o.hero);
  if (heroIdx < 0) throw new Error('posición del héroe no válida: ' + o.hero);
  const button = (n - heroIdx) % n;
  const seatOf = (pos) => { const i = names.indexOf(pos); if (i < 0) throw new Error('posición desconocida ' + pos); return (button + i) % n; };
  const idxOf = (seat) => (seat - button + n) % n;
  const preOrder = n === 2 ? [0, 1] : [].concat(names.map((_, i) => i).slice(3), [0, 1, 2]);
  const postOrder = n === 2 ? [1, 0] : names.map((_, i) => i).slice(1).concat([0]);
  const P = [];
  for (let s = 0; s < n; s++) {
    const pos = names[idxOf(s)];
    const sb = ((o.stacksBB && o.stacksBB[pos]) || o.stackBB || 100) * bb;
    P.push({ seat: s, pos, stack: sb, start: sb, bet: 0, totalIn: 0, folded: false, allIn: false, acted: false });
  }
  const actions = [];
  let street = 'preflop', board = [], pot = 0, currentBet = 0, lastRaise = bb;
  const put = (p, amt) => { const a = Math.min(amt, p.stack); p.stack -= a; p.bet += a; p.totalIn += a; pot += a; if (p.stack === 0) p.allIn = true; return a; };
  if (ante) for (const p of P) { const a = Math.min(ante, p.stack); p.stack -= a; p.totalIn += a; pot += a; if (p.stack === 0) p.allIn = true; }
  const sbP = P[seatOf(n === 2 ? 'BTN' : 'SB')], bbP = P[seatOf('BB')];
  put(sbP, bb / 2); put(bbP, bb); currentBet = bb;

  const record = (p, type, amount, potBefore, toCallBefore) => actions.push({ seat: p.seat, street, type, amount, to: p.bet, pot: potBefore, toCall: toCallBefore, allIn: p.allIn });
  function apply(p, code, arg) {
    const potBefore = pot, toCallBefore = Math.max(0, Math.min(currentBet - p.bet, p.stack));
    if (code === 'fold') { p.folded = true; record(p, 'fold', 0, potBefore, toCallBefore); return; }
    if (code === 'check') { record(p, 'check', 0, potBefore, toCallBefore); return; }
    if (code === 'call') { const a = put(p, currentBet - p.bet); record(p, 'call', a, potBefore, toCallBefore); return; }
    let to;
    if (code === 'allin') to = p.bet + p.stack;
    else if (code === 'raise') to = Math.round(street === 'preflop' ? arg * bb : arg * currentBet);
    else if (code === 'bet') to = Math.round(arg * pot);
    else throw new Error('acción desconocida ' + code);
    to = Math.min(to, p.bet + p.stack);
    const wasZero = currentBet === 0;
    const a = put(p, to - p.bet);
    const inc = p.bet - currentBet;
    if (inc >= lastRaise) lastRaise = inc;
    currentBet = Math.max(currentBet, p.bet);
    record(p, wasZero ? 'bet' : 'raise', a, potBefore, toCallBefore);
  }
  // Recorre la lista de acciones auto-retirando (o pasando) a quien se salta
  function runStreet(order, acts, stopAtHero) {
    let cur = 0;
    const advanceTo = (seat) => {
      for (let guard = 0; guard < 400; guard++) {
        const p = P[seatOf(names[order[cur % order.length]])];
        if (seat !== undefined && p.seat === seat) return p;
        if (seat === undefined && p.seat === 0 && !p.folded && !p.allIn) return p;
        if (!p.folded && !p.allIn) apply(p, currentBet - p.bet > 0 ? 'fold' : 'check');
        cur++;
      }
      throw new Error('el héroe no llega a actuar: revisa la lista de acciones');
    };
    for (const [pos, code, arg] of acts) {
      const p = advanceTo(seatOf(pos));
      if (p.folded || p.allIn) throw new Error(pos + ' ya no puede actuar');
      apply(p, code, arg); cur++;
    }
    if (stopAtHero) advanceTo(undefined);
  }
  // Calles
  const streets = ['flop', 'turn', 'river'].filter((s) => o[s]);
  runStreet(preOrder, o.pre || [], streets.length === 0);
  streets.forEach((s, i) => {
    // cierra la calle anterior: apuestas al bote
    for (const p of P) p.bet = 0;
    currentBet = 0; lastRaise = bb; street = s;
    board = board.concat(E.parseCards(o[s].board));
    runStreet(postOrder, o[s].acts || [], i === streets.length - 1);
  });
  // Vista del héroe
  const hole = E.parseCards(o.hole);
  const players = P.map((p) => ({
    seat: p.seat, name: p.seat === 0 ? 'Tú' : 'Rival ' + p.pos, isHero: p.seat === 0, profile: o.hidden ? null : (o.profiles && o.profiles[p.pos]) || null,
    skill: p.seat === 0 ? null : (o.skill === undefined ? 0.5 : o.skill), stack: p.stack, bet: p.bet, totalIn: p.totalIn, hole: p.seat === 0 ? hole : [], revealed: false,
    folded: p.folded, allIn: p.allIn, out: false, inHand: true, startStack: p.start, lastAction: null, place: null,
    stats: Object.assign(ZERO_STATS(), (o.stats && o.stats[p.pos]) || {}),
  }));
  const view = {
    handNo: 1, level: o.level || 1, sb: bb / 2, bb, ante, handsPerLevel: 10, nextLevelIn: 5, street, board, button, sbSeat: seatOf(n === 2 ? 'BTN' : 'SB'), bbSeat: seatOf('BB'), toAct: 0,
    currentBet, minRaiseTo: currentBet + Math.max(lastRaise, bb), lastRaiseSize: lastRaise, pot, players, actions, heroSeat: 0, numPlayers: n, remaining: n,
    heroStackHistory: [], handHistory: [], over: false, heroPlace: null, config: {},
  };
  const all = hole.concat(board);
  if (new Set(all).size !== all.length) throw new Error('carta repetida en ' + o.hole + ' / ' + board.map(E.cardStr).join(' '));
  return view;
}

// Analiza la vista (mismo uso que app.js: 3000 iteraciones, perfiles según hidden)
function analyzeSpot(o, extra) {
  const view = buildSpot(o);
  const an = AI.analyze(view, 0, Object.assign({ iters: 3000, useProfiles: !o.hidden }, extra));
  return { view, an, best: an.options.find((x) => x.key === an.bestKey), opt: (k) => an.options.find((x) => x.key === k), byType: (t) => an.options.filter((x) => x.type === t) };
}

const fmt = (x, d = 2) => (Math.round(x * 10 ** d) / 10 ** d).toFixed(d);
const optLine = (an) => an.options.map((x) => (x.key === an.bestKey ? '*' : '') + x.label.split(' · ')[0] + ' ' + fmt(x.evBB) + (x.fe !== undefined ? ' (fe ' + fmt(x.fe, 2) + ')' : '')).join(' | ');

// ---------- Validación contrafactual contra los bots reales ----------
// Recorre torneos jugados por un héroe de referencia (bot sólido skill 0,9) y, en cada turno suyo, analiza con el coach y juega
// CADA opción en una copia del torneo hasta el final de la mano (el héroe sigue después con la política de referencia).
// Devuelve filas { street, toCall, bb, stackBB, eq, need, opp, bestKey, hole, board, position, options:[{key,type,evBB,fe,eqCall,foldAll,realBB}] }
// donde realBB es la ganancia real de la mano relativa a retirarse (BB) y foldAll indica si todos los rivales se retiraron ante esa acción.
const jsonClone = (o) => JSON.parse(JSON.stringify(o));
function refPolicy(view, rng) { const hv = jsonClone(view); hv.players[0].skill = 0.9; hv.players[0].profile = 'solido'; return AI.decide(hv, 0, { rng, strict: true }); }

function branchHand(G, snapshot, option, seed) {
  const rng = E.makeRng(seed);
  const hooks = { decide: (view, seat) => AI.decide(view, seat, { rng, strict: true }) };
  const t = G.Tournament.fromJSON(jsonClone(snapshot), hooks);
  t.act(0, { type: option.type, to: option.to });
  let continued = 0, decided = false, foldAll = false;
  for (let guard = 0; guard < 400; guard++) {
    const ev = t.advance();
    if (!ev) return null;
    if (ev.type === 'action' && ev.seat !== 0 && !decided && ev.action.type !== 'fold') continued++;
    if (ev.type === 'street' || ev.type === 'showdown' || ev.type === 'reveal' || ev.type === 'heroTurn') decided = true;
    if (ev.type === 'pot' && ev.uncontested && !decided && continued === 0) foldAll = true;
    if (ev.type === 'handEnd') return { net: ev.net[0], foldAll };
    if (ev.type === 'heroTurn') t.act(0, refPolicy(t.getView(0), rng));
  }
  return null;
}

function collectRollouts(o) {
  const G = require('../src/game.js');
  const n = o.n, seed = o.seed || 1, diff = o.diff || 'normal', iters = o.iters || 1500;
  const rows = [];
  for (let i = 0; i < n; i++) {
    const aiRng = E.makeRng(seed * 977 + i * 31 + 7);
    const bots = AI.makeBots(5, diff, E.makeRng(seed * 4001 + i));
    const hooks = { decide: (v, s) => AI.decide(v, s, { rng: aiRng, strict: true }) };
    const t = new G.Tournament({ seed: seed * 3000 + i, numBots: 5, startStack: 1500, startBB: 50, blindSpeed: 'rapido', bots, hiddenProfiles: false, difficulty: diff }, hooks);
    let k = 0;
    for (let guard = 0; !t.isOver() && guard < 100000; guard++) {
      const ev = t.advance();
      if (!ev) break;
      if (ev.type !== 'heroTurn') continue;
      const view = t.getView(0);
      const an = AI.analyze(view, 0, { iters, rng: aiRng, useProfiles: true });
      const snap = t.toJSON();
      const me = view.players[0];
      const raises = view.actions.filter((a) => a.street === 'preflop' && (a.type === 'raise' || a.type === 'bet')).length; // subidas previas en la mano (1 = ante una apertura)
      const row = { i, k: k++, street: view.street, bb: view.bb, pot: view.pot, toCall: an.toCall, raises, stackBB: me.stack / view.bb, eq: an.equity, need: an.potOdds, opp: an.oppCount, bestKey: an.bestKey, hole: an.hole, board: an.board, position: an.position, options: [] };
      let ok = true;
      for (const op of an.options) {
        const out = branchHand(G, snap, op, seed * 100003 + i * 1009 + row.k * 17);
        if (!out) { ok = false; break; }
        row.options.push({ key: op.key, type: op.type, label: op.label, evBB: op.evBB, fe: op.fe, eqCall: op.eqCall, foldAll: out.foldAll, realBB: (out.net + me.totalIn) / view.bb });
      }
      if (ok) rows.push(row);
      t.act(0, refPolicy(view, aiRng));
    }
  }
  return rows;
}

module.exports = { PK, E, AI, buildSpot, analyzeSpot, ZERO_STATS, fmt, optLine, namesFor, collectRollouts, refPolicy, jsonClone };
