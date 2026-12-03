// Utilidades de test compartidas por ai.test.js, coach.test.js y profiles.sim.js: vistas a mano que cumplen el contrato.
require('../src/engine.js');
const E = globalThis.PK.Engine;

const ZERO_STATS = () => ({ hands: 0, vpip: 0, pfr: 0, sawFlop: 0, wtsd: 0, wsd: 0, postBets: 0, postCalls: 0, postChecks: 0, postFolds: 0, handsWon: 0, allIns: 0 });

// makeView({ n, seat, button, bb, street, board:'Ks 7d 2c', hole:'Ah Kd', pot, players:[{stack, bet, folded, allIn, out, profile, skill, stats, totalIn}], actions:[…], lastRaise })
function makeView(o) {
  const bb = o.bb || 20;
  const n = o.n || (o.players ? o.players.length : 6);
  const seat = o.seat === undefined ? 0 : o.seat;
  const players = [];
  for (let i = 0; i < n; i++) {
    const d = (o.players && o.players[i]) || {};
    const stack = d.stack === undefined ? 2000 : d.stack;
    const bet = d.bet || 0;
    players.push({
      seat: i, name: d.name || 'Jugador ' + i, isHero: i === 0, profile: d.profile === undefined ? null : d.profile, skill: d.skill === undefined ? 0.5 : d.skill,
      stack, bet, totalIn: d.totalIn === undefined ? bet : d.totalIn, hole: i === seat ? E.parseCards(o.hole || 'As Ks') : [], revealed: false,
      folded: !!d.folded, allIn: !!d.allIn || (stack === 0 && !d.out), out: !!d.out, inHand: !d.out, startStack: d.startStack === undefined ? stack + (d.totalIn === undefined ? bet : d.totalIn) : d.startStack,
      lastAction: null, place: null, stats: d.stats || ZERO_STATS(),
    });
  }
  const button = o.button === undefined ? n - 1 : o.button;
  const currentBet = o.currentBet !== undefined ? o.currentBet : Math.max(0, ...players.map((p) => p.bet));
  const lastRaiseSize = o.lastRaise === undefined ? bb : o.lastRaise;
  const pot = o.pot !== undefined ? o.pot : players.reduce((a, p) => a + p.totalIn, 0);
  return {
    handNo: o.handNo || 1, level: 1, sb: bb / 2, bb, ante: 0, handsPerLevel: 10, nextLevelIn: 5,
    street: o.street || 'preflop', board: E.parseCards(o.board || ''), button, sbSeat: (button + 1) % n, bbSeat: (button + 2) % n, toAct: seat,
    currentBet, minRaiseTo: o.minRaiseTo !== undefined ? o.minRaiseTo : currentBet + Math.max(lastRaiseSize, bb), lastRaiseSize, pot,
    players, actions: o.actions || [], heroSeat: 0, numPlayers: n, remaining: players.filter((p) => !p.out).length,
    heroStackHistory: [], handHistory: [], over: false, heroPlace: null, config: {},
  };
}

// Acciones legales del contrato calculadas aparte (la implementación del test es independiente de ai.js)
function legalRef(view, seat) {
  const me = view.players[seat];
  const toCall = Math.max(0, Math.min(view.currentBet - me.bet, me.stack));
  const maxTo = me.bet + me.stack;
  const canRaise = me.stack > 0 && maxTo > view.currentBet;
  const minTo = Math.min(Math.max(view.minRaiseTo, view.currentBet + 1), maxTo);
  return { toCall, maxTo, minTo, canRaise, canCheck: toCall === 0 };
}
// Devuelve null si la acción es legal; si no, el motivo
function illegalReason(view, seat, a) {
  const L = legalRef(view, seat);
  if (!a || typeof a.type !== 'string') return 'sin tipo';
  switch (a.type) {
    case 'fold': return L.toCall > 0 ? null : 'fold con check gratis';
    case 'check': return L.toCall === 0 ? null : 'check con apuesta delante';
    case 'call': return L.toCall > 0 ? null : 'call sin apuesta';
    case 'bet': case 'raise': case 'allin': {
      if (!L.canRaise) return a.type + ' sin poder subir';
      const to = a.type === 'allin' ? (a.to === undefined ? L.maxTo : a.to) : a.to;
      if (!Number.isFinite(to) || Math.round(to) !== to) return 'to no entero: ' + to;
      if (to > L.maxTo) return 'to > all-in: ' + to + ' > ' + L.maxTo;
      if (to < L.minTo && to < L.maxTo) return 'to < mínimo: ' + to + ' < ' + L.minTo;
      if (a.type === 'allin' && to !== L.maxTo) return 'allin con to distinto del máximo';
      return null;
    }
    default: return 'tipo desconocido ' + a.type;
  }
}

module.exports = { E, makeView, ZERO_STATS, legalRef, illegalReason };
