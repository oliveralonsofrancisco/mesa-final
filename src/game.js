/* Mesa Final — game.js
 * Torneo Sit & Go de Texas Hold'em No-Limit contra bots: ciegas y antes, orden de acción, subidas mínimas,
 * all-in cortos, botes laterales, eliminaciones y estadísticas. Sin DOM, sin Math.random.
 *
 * Cada llamada a advance() ejecuta UN paso y devuelve UN evento; el estado interno ya refleja ese evento,
 * así que la UI puede animar paso a paso leyendo getState()/getView() después de cada uno.
 * Toda la máquina de estados son datos planos (fase + contadores): toJSON()/fromJSON() reanudan a mitad de mano.
 */
(function (root) {
  'use strict';
  const PK = (root.PK = root.PK || {});
  if (!PK.Engine && typeof require === 'function') require('./engine.js'); // solo Node (tests)
  const E = () => PK.Engine;

  const BLIND_SPEEDS = {
    turbo: { label: 'Turbo', hands: 6 },
    rapido: { label: 'Rápido', hands: 10 },
    normal: { label: 'Normal', hands: 15 },
    sin: { label: 'Sin subida', hands: 0 },
  };

  const clone = (o) => JSON.parse(JSON.stringify(o));
  const clampInt = (v, lo, hi, def) => {
    const n = Math.floor(Number(v));
    return Number.isFinite(n) ? Math.max(lo, Math.min(hi, n)) : def;
  };

  // ---------- Estructura de ciegas ----------
  // Cifras "bonitas" (1, 2, 3, 4, 5, 6, 8, 10, 12, 15, 20, 25, 30, 40, 50, 60, 80, 100, 120…).
  const NICE = [];
  for (let e = 0; e <= 15; e++) {
    for (const m of [10, 12, 15, 20, 25, 30, 40, 50, 60, 80]) {
      const v = (m * 10 ** e) / 10;
      if (Number.isInteger(v)) NICE.push(v);
    }
  }
  function nearestNice(x) {
    let best = NICE[0], bd = Infinity;
    for (const v of NICE) {
      const d = Math.abs(Math.log(v / x));
      if (d < bd) { bd = d; best = v; }
    }
    return best;
  }
  // Siguiente cifra bonita cuyo salto respecto a la anterior se acerque más a ×1,45
  function nextNice(prev) {
    let best = null, bd = Infinity;
    for (const v of NICE) {
      if (v <= prev) continue;
      if (best !== null && v / prev > 2) break;
      const d = Math.abs(Math.log(v / prev / 1.45));
      if (d < bd) { bd = d; best = v; }
    }
    return best === null ? prev * 2 : best; // salvaguarda si se agotan las cifras bonitas
  }

  // 30 niveles. La ciega pequeña sube ×1,33–1,67 (media ≈ 1,45) por cifras bonitas y bb = 2·sb;
  // antes por jugador desde el nivel 4: ≈ bb/8 (mínimo 1).
  function buildLevels(startBB) {
    const bb1 = Math.max(2, Math.round(startBB) || 20);
    let sb = Math.floor(bb1 / 2);
    const levels = [];
    for (let i = 0; i < 30; i++) {
      let bb = bb1;
      if (i > 0) { sb = nextNice(sb); bb = sb * 2; }
      levels.push({ level: i + 1, sb, bb, ante: i >= 3 ? Math.max(1, nearestNice(bb / 8)) : 0 });
    }
    return levels;
  }

  // ---------- Posiciones ----------
  // Asientos sin ciega, de la izquierda de la BB hasta el cutoff, según cuántos haya.
  const NON_BLIND = [
    [],
    ['CO'],
    ['UTG', 'CO'],
    ['UTG', 'HJ', 'CO'],
    ['UTG', 'MP', 'HJ', 'CO'],
    ['UTG', 'UTG+1', 'MP', 'HJ', 'CO'],
    ['UTG', 'UTG+1', 'MP', 'MP', 'HJ', 'CO'],
  ];
  // Funciona con State o View. Cuenta los jugadores que siguen en el torneo (no eliminados).
  function positionName(state, seat) {
    const ps = state.players, n = ps.length;
    if (!ps[seat] || ps[seat].out) return null;
    let count = 0;
    for (const p of ps) if (!p.out) count++;
    // d = lugares que hay del botón al asiento (0 = botón, 1 = ciega pequeña…)
    let d = 0;
    if (seat !== state.button) {
      for (let i = 1; i <= n; i++) {
        const s = (state.button + i) % n;
        if (!ps[s].out) d++;
        if (s === seat) break;
      }
    }
    if (count <= 1) return 'BTN';
    if (count === 2) return d === 0 ? 'BTN' : 'BB';
    if (d === 0) return 'BTN';
    if (d === 1) return 'SB';
    if (d === 2) return 'BB';
    const names = NON_BLIND[Math.min(count - 3, NON_BLIND.length - 1)];
    return names[d - 3] || 'MP';
  }

  // Fracción del premio por puesto. Como en los Sit & Go reales: ganador único hasta 3 jugadores, 65/35 hasta 6 (mesa de 6) y 50/30/20 a partir de 7.
  // Pagar solo a los dos primeros de seis hace que retirarse siempre no dé premios por sí solo.
  function prizeTable(numPlayers) {
    if (numPlayers <= 3) return [1];
    if (numPlayers <= 6) return [0.65, 0.35];
    return [0.5, 0.3, 0.2];
  }

  const NO_LEGAL = (seat, t) => ({
    seat, toCall: 0, canFold: false, canCheck: false, canCall: false, canRaise: false,
    minRaiseTo: 0, maxRaiseTo: 0, isBet: false, pot: t.pot, currentBet: t.currentBet, myBet: t.players[seat].bet, stack: t.players[seat].stack,
  });

  // Configuración que puede ver un jugador: sin la semilla (reconstruiría las cartas tapadas) ni la lista de bots (perfiles reales).
  const publicConfig = (cfg) => {
    const { seed, bots, ...pub } = cfg;
    return clone(pub);
  };

  const newStats = () => ({ hands: 0, vpip: 0, pfr: 0, sawFlop: 0, wtsd: 0, wsd: 0, postBets: 0, postCalls: 0, postChecks: 0, postFolds: 0, handsWon: 0, allIns: 0 });

  // Campos que se serializan (todo lo demás se recalcula).
  const FIELDS = [
    'cfg', 'dbg', 'rngState', 'handNo', 'levelIdx', 'sb', 'bb', 'ante', 'nextLevelIn', 'street', 'board', 'button', 'sbSeat', 'bbSeat',
    'toAct', 'currentBet', 'lastRaiseSize', 'pot', 'players', 'px', 'actions', 'deck', 'deckPos', 'phase', 'potPlan', 'potIdx',
    'handWin', 'contested', 'showdownInfo', 'runoutRevealed', 'heroStackHistory', 'handHistory', 'over', 'heroPlace', 'endReason',
  ];

  class Tournament {
    constructor(config, hooks) {
      config = config || {};
      const numBots = clampInt(config.numBots, 1, 8, 5);
      const speed = BLIND_SPEEDS[config.blindSpeed] ? config.blindSpeed : 'normal';
      const startStack = Math.max(1, clampInt(config.startStack, 1, 1e9, 1500));
      const startBB = Math.max(2, clampInt(config.startBB, 2, 1e9, 20));
      const seed = config.seed === undefined || config.seed === null ? Date.now() >>> 0 : Number(config.seed) >>> 0;
      const bots = [];
      for (let i = 0; i < numBots; i++) {
        const b = (config.bots && config.bots[i]) || {};
        bots.push({ name: b.name || 'Jugador ' + (i + 1), profile: b.profile || 'solido', skill: typeof b.skill === 'number' ? b.skill : 0.5 });
      }
      const cfg = Object.assign({}, config);
      for (const k of ['debugDecks', 'debugStacks', 'debugButton']) delete cfg[k];
      this.cfg = clone(Object.assign(cfg, { seed, heroName: config.heroName || 'Tú', numBots, startStack, startBB, blindSpeed: speed, bots, hiddenProfiles: !!config.hiddenProfiles, difficulty: config.difficulty || null }));

      // Ganchos solo para tests: barajas guionizadas, stacks y botón iniciales.
      const decks = Array.isArray(config.debugDecks) ? config.debugDecks.map((d) => d.slice()) : [];
      decks.forEach((d, i) => {
        if (d.length !== 52 || new Set(d).size !== 52 || d.some((c) => !Number.isInteger(c) || c < 0 || c > 51)) throw new Error('debugDecks[' + i + '] no es una baraja válida');
      });
      this.dbg = { decks, deckIdx: 0 };

      this.hooks = hooks || {};
      this.botErrors = [];
      this.rngState = seed;
      this.levels = buildLevels(startBB);
      this.players = [];
      for (let seat = 0; seat <= numBots; seat++) {
        const stack = Array.isArray(config.debugStacks) && config.debugStacks[seat] > 0 ? Math.floor(config.debugStacks[seat]) : startStack;
        const b = seat > 0 ? bots[seat - 1] : null;
        this.players.push({
          seat, name: seat === 0 ? this.cfg.heroName : b.name, isHero: seat === 0, profile: b ? b.profile : null, skill: b ? b.skill : null,
          stack, bet: 0, totalIn: 0, hole: [], revealed: false, folded: false, allIn: false, out: false, inHand: false, startStack: stack,
          lastAction: null, place: null, stats: newStats(),
        });
      }
      this.px = this.players.map(() => ({ acted: false, actedTo: null, vpip: false, pfr: false }));
      this.handNo = 0;
      this.levelIdx = 0;
      this.sb = this.levels[0].sb; this.bb = this.levels[0].bb; this.ante = this.levels[0].ante;
      this.nextLevelIn = BLIND_SPEEDS[speed].hands;
      this.street = 'idle';
      this.board = [];
      // Botón de la primera mano (luego rota al siguiente jugador vivo)
      this.button = Number.isInteger(config.debugButton) ? config.debugButton % this.players.length : Math.floor(this._rand() * this.players.length);
      this.sbSeat = -1; this.bbSeat = -1;
      this.toAct = -1;
      this.currentBet = 0;
      this.lastRaiseSize = this.bb;
      this.pot = 0;
      this.actions = [];
      this.deck = [];
      this.deckPos = 0;
      this.phase = 'next';
      this.potPlan = [];
      this.potIdx = 0;
      this.handWin = {};
      this.contested = [];
      this.showdownInfo = [];
      this.runoutRevealed = false;
      this.heroStackHistory = [{ handNo: 0, stack: this.players[0].stack }];
      this.handHistory = [];
      this.over = false;
      this.heroPlace = null;
      this.endReason = null;
    }

    // ---------- Utilidades internas ----------
    // mulberry32 sobre un entero de 32 bits serializable
    _rand() {
      this.rngState = (this.rngState + 0x6d2b79f5) >>> 0;
      let t = this.rngState;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    }
    _newDeck() {
      if (this.dbg.deckIdx < this.dbg.decks.length) return this.dbg.decks[this.dbg.deckIdx++].slice();
      return E().shuffle(E().newDeck(), () => this._rand());
    }
    _nextSeat(from, pred) {
      const n = this.players.length;
      for (let i = 1; i <= n; i++) {
        const s = (from + i) % n;
        if (pred(this.players[s])) return s;
      }
      return -1;
    }
    _live() { return this.players.filter((p) => p.inHand && !p.folded); }
    _activeCount() { return this.players.filter((p) => p.inHand && !p.folded && !p.allIn).length; }
    _othersActive(seat) { return this.players.filter((p) => p.seat !== seat && p.inHand && !p.folded && !p.allIn).length; }
    // Asientos con carta, en sentido horario a partir de la izquierda del botón
    _dealOrder() {
      const out = [], n = this.players.length;
      for (let i = 1; i <= n; i++) {
        const s = (this.button + i) % n;
        if (this.players[s].inHand) out.push(s);
      }
      return out;
    }
    _put(p, amount) {
      const a = Math.max(0, Math.min(amount, p.stack));
      p.stack -= a; p.bet += a; p.totalIn += a; this.pot += a;
      if (p.stack === 0 && !p.allIn) { p.allIn = true; p.stats.allIns++; }
      return a;
    }
    _sweepBets() {
      for (const p of this.players) p.bet = 0;
      this.currentBet = 0;
    }
    _needsAction(seat) {
      const p = this.players[seat];
      if (!p.inHand || p.folded || p.allIn) return false;
      if (p.bet < this.currentBet) return true;
      if (this.px[seat].acted) return false;
      return this._othersActive(seat) > 0;
    }
    // Siguiente jugador que debe actuar tras `from`, o -1 si la ronda terminó.
    _nextToAct(from) {
      if (this._live().length <= 1) return -1;
      const n = this.players.length;
      for (let i = 1; i <= n; i++) {
        const s = (from + i) % n;
        if (this._needsAction(s)) return s;
      }
      return -1;
    }
    _resetRound() {
      for (const x of this.px) { x.acted = false; x.actedTo = null; }
      this.lastRaiseSize = this.bb;
    }

    // ---------- API pública ----------
    isOver() { return this.over; }

    advance() {
      for (let guard = 0; guard < 32; guard++) {
        let ev;
        switch (this.phase) {
          case 'over': return null;
          case 'next': ev = this._pNext(); break;
          case 'antes': ev = this._pAntes(); break;
          case 'sb': ev = this._pBlind('sb'); break;
          case 'bb': ev = this._pBlind('bb'); break;
          case 'deal': ev = this._pDeal(); break;
          case 'bet': ev = this._pBet(); break;
          case 'roundEnd': ev = this._pRoundEnd(); break;
          case 'street': ev = this._dealStreet(); break;
          case 'runout': ev = this._pRunout(); break;
          case 'showdown': ev = this._pShowdown(); break;
          case 'pots': ev = this._pPots(); break;
          case 'handEnd': ev = this._pHandEnd(); break;
          case 'end': ev = this._pEnd(); break;
          default: throw new Error('Fase desconocida: ' + this.phase);
        }
        if (ev) { ev.handNo = this.handNo; return ev; }
      }
      throw new Error('El torneo no avanza (fase ' + this.phase + ')');
    }

    act(seat, action) {
      if (this.phase !== 'bet' || this.toAct !== seat) throw new Error('No es el turno del asiento ' + seat);
      const ev = this._apply(seat, this._resolve(seat, action, false));
      ev.handNo = this.handNo;
      return ev;
    }

    legalActions(seat) {
      const p = this.players[seat];
      if (!p || this.phase !== 'bet' || this.toAct !== seat) return NO_LEGAL(seat, this);
      const owe = this.currentBet - p.bet;
      const toCall = Math.max(0, Math.min(owe, p.stack));
      const allInTo = p.bet + p.stack;
      const acted = this.px[seat].actedTo;
      // Tras un all-in corto no se reabre la acción a quien ya había actuado (salvo que lo acumulado sea una subida completa)
      const reopened = acted === null || this.currentBet - acted >= this.lastRaiseSize;
      const canRaise = p.stack > owe && reopened && this._othersActive(seat) > 0;
      let minRaiseTo = this.currentBet + this.lastRaiseSize, maxRaiseTo = allInTo;
      if (!canRaise || minRaiseTo > allInTo) minRaiseTo = allInTo;
      return {
        seat, toCall, canFold: toCall > 0, canCheck: toCall === 0, canCall: toCall > 0, canRaise, minRaiseTo, maxRaiseTo,
        isBet: this.currentBet === 0, pot: this.pot, currentBet: this.currentBet, myBet: p.bet, stack: p.stack,
      };
    }

    getState() { return this._snapshot(null); }
    // Lo que ve un asiento: sus cartas, las reveladas, y los perfiles de los rivales solo si no están ocultos.
    getView(seat) { return this._snapshot(seat); }

    _snapshot(viewSeat) {
      const full = viewSeat === null;
      const players = this.players.map((p) => {
        const q = Object.assign({}, p, { hole: p.hole.slice(), lastAction: p.lastAction ? Object.assign({}, p.lastAction) : null, stats: Object.assign({}, p.stats) });
        if (!full && p.seat !== viewSeat) {
          if (!p.revealed) q.hole = [];
          if (this.cfg.hiddenProfiles) q.profile = null;
        }
        return q;
      });
      const st = {
        handNo: this.handNo, level: this.levelIdx + 1, sb: this.sb, bb: this.bb, ante: this.ante,
        handsPerLevel: BLIND_SPEEDS[this.cfg.blindSpeed].hands, nextLevelIn: this.nextLevelIn,
        street: this.street, board: this.board.slice(), button: this.button, sbSeat: this.sbSeat, bbSeat: this.bbSeat,
        toAct: this.toAct, currentBet: this.currentBet, minRaiseTo: this.currentBet + this.lastRaiseSize, lastRaiseSize: this.lastRaiseSize,
        pot: this.pot, players, actions: this.actions.map((a) => Object.assign({}, a)),
        heroSeat: 0, numPlayers: this.players.length, remaining: this.players.filter((p) => !p.out).length,
        heroStackHistory: this.heroStackHistory.map((h) => Object.assign({}, h)),
        handHistory: full || viewSeat === 0 ? clone(this.handHistory) : [],
        over: this.over, heroPlace: this.heroPlace, config: full ? clone(this.cfg) : publicConfig(this.cfg),
      };
      if (!full) st.legal = viewSeat === this.toAct && this.phase === 'bet' ? this.legalActions(viewSeat) : null;
      return st;
    }

    toJSON() {
      const out = { v: 1 };
      for (const f of FIELDS) out[f] = clone(this[f]);
      return out;
    }
    static fromJSON(obj, hooks) {
      const t = Object.create(Tournament.prototype);
      for (const f of FIELDS) t[f] = clone(obj[f]);
      t.levels = buildLevels(t.cfg.startBB);
      t.hooks = hooks || {};
      t.botErrors = [];
      return t;
    }

    // ---------- Acciones ----------
    // Traduce una acción pedida a {kind:'fold'|'check'|'call'|'raise', to}. Con lenient (bots) corrige lo ilegal
    // en vez de lanzar: la acción se degrada a pasar/pagar y las subidas se ajustan al mínimo.
    _resolve(seat, action, lenient) {
      const L = this.legalActions(seat);
      const bad = (msg) => { throw new Error(msg); };
      const fallback = () => ({ kind: L.canCheck ? 'check' : 'call' });
      const t = action && action.type;
      switch (t) {
        case 'fold':
          if (L.canFold) return { kind: 'fold' };
          return lenient ? { kind: 'check' } : bad('No puedes retirarte si no hay apuesta que igualar');
        case 'check':
          if (L.canCheck) return { kind: 'check' };
          return lenient ? fallback() : bad('No puedes pasar: hay una apuesta que igualar');
        case 'call':
          if (L.canCall) return { kind: 'call' };
          return lenient ? { kind: 'check' } : bad('No hay nada que pagar');
        case 'bet': case 'raise': case 'allin': {
          if (!L.canRaise) {
            // all-in que solo alcanza para pagar
            if (t === 'allin' && L.stack <= L.currentBet - L.myBet && L.canCall) return { kind: 'call' };
            return lenient ? fallback() : bad('No puedes subir ahora');
          }
          let to = t === 'allin' ? L.maxRaiseTo : Math.round(Number(action.to));
          if (!Number.isFinite(to)) return lenient ? fallback() : bad('Importe de subida no válido');
          if (to >= L.maxRaiseTo) to = L.maxRaiseTo;
          else if (to < L.minRaiseTo) {
            if (lenient) to = L.minRaiseTo;
            else bad('La subida mínima es a ' + L.minRaiseTo);
          }
          return { kind: 'raise', to };
        }
        default:
          return lenient ? fallback() : bad('Acción desconocida: ' + t);
      }
    }

    _apply(seat, r) {
      const p = this.players[seat], px = this.px[seat];
      const potBefore = this.pot, toCallBefore = Math.max(0, Math.min(this.currentBet - p.bet, p.stack));
      let type, amount = 0;
      if (r.kind === 'fold') {
        p.folded = true; type = 'fold';
      } else if (r.kind === 'check') {
        type = 'check';
      } else if (r.kind === 'call') {
        amount = this._put(p, this.currentBet - p.bet); type = 'call';
      } else {
        type = this.currentBet === 0 ? 'bet' : 'raise';
        const inc = r.to - this.currentBet;
        amount = this._put(p, r.to - p.bet);
        this.currentBet = p.bet;
        // Solo una subida completa reabre la acción; un all-in corto sube la apuesta pero no el incremento mínimo
        if (inc >= this.lastRaiseSize) {
          this.lastRaiseSize = inc;
          this.px.forEach((x, i) => { if (i !== seat) x.acted = false; });
        }
      }
      px.acted = true;
      px.actedTo = this.currentBet;
      p.lastAction = { type, amount, to: p.bet };
      this._tally(p, px, type);
      this.actions.push({ seat, street: this.street, type, amount, to: p.bet, pot: potBefore, toCall: toCallBefore, allIn: p.allIn });
      this.toAct = this._nextToAct(seat);
      this.phase = this.toAct < 0 ? 'roundEnd' : 'bet';
      return { type: 'action', seat, action: { type, amount, to: p.bet, allIn: p.allIn }, pot: this.pot };
    }
    _tally(p, px, type) {
      const s = p.stats;
      if (this.street === 'preflop') {
        if ((type === 'call' || type === 'bet' || type === 'raise') && !px.vpip) { px.vpip = true; s.vpip++; }
        if ((type === 'bet' || type === 'raise') && !px.pfr) { px.pfr = true; s.pfr++; }
      } else if (type === 'bet' || type === 'raise') s.postBets++;
      else if (type === 'call') s.postCalls++;
      else if (type === 'check') s.postChecks++;
      else if (type === 'fold') s.postFolds++;
    }

    // ---------- Fases (cada una devuelve un evento o null para seguir) ----------
    _pNext() {
      const ps = this.players;
      const alive = ps.filter((p) => !p.out);
      this.handNo++;
      const hands = BLIND_SPEEDS[this.cfg.blindSpeed].hands;
      const idx = hands > 0 ? Math.min(this.levels.length - 1, Math.floor((this.handNo - 1) / hands)) : 0;
      const levelUp = this.handNo > 1 && idx !== this.levelIdx;
      const lv = this.levels[idx];
      this.levelIdx = idx; this.sb = lv.sb; this.bb = lv.bb; this.ante = lv.ante;
      this.nextLevelIn = hands > 0 && idx < this.levels.length - 1 ? hands - ((this.handNo - 1) % hands) : 0;
      if (this.handNo > 1) {
        const prevBB = this.bbSeat, prevBtn = this.button, prevPlayers = ps.filter((p) => p.inHand).length;
        this.button = this._nextSeat(this.button, (p) => !p.out);
        // Al pasar a heads-up nadie repite ciega: la BB anterior pasa a SB (botón); si ya no está, sigue el botón anterior
        if (prevPlayers >= 3 && alive.length === 2) {
          if (!ps[prevBB].out) this.button = prevBB;
          else if (!ps[prevBtn].out) this.button = prevBtn;
        }
      }
      if (alive.length === 2) {
        this.sbSeat = this.button;
        this.bbSeat = this._nextSeat(this.button, (p) => !p.out);
      } else {
        this.sbSeat = this._nextSeat(this.button, (p) => !p.out);
        this.bbSeat = this._nextSeat(this.sbSeat, (p) => !p.out);
      }
      for (const p of ps) {
        p.bet = 0; p.totalIn = 0; p.hole = []; p.revealed = false; p.folded = false; p.allIn = false;
        p.inHand = !p.out; p.startStack = p.stack; p.lastAction = null;
        if (p.inHand) p.stats.hands++;
      }
      this.px.forEach((x) => { x.acted = false; x.actedTo = null; x.vpip = false; x.pfr = false; });
      this.deck = this._newDeck(); this.deckPos = 0;
      this.board = []; this.pot = 0; this.currentBet = 0; this.lastRaiseSize = this.bb; this.actions = [];
      this.street = 'preflop'; this.toAct = -1;
      this.potPlan = []; this.potIdx = 0; this.handWin = {}; this.contested = []; this.showdownInfo = []; this.runoutRevealed = false;
      this.phase = this.ante > 0 ? 'antes' : 'sb';
      return { type: 'handStart', level: idx + 1, sb: this.sb, bb: this.bb, ante: this.ante, button: this.button, sbSeat: this.sbSeat, bbSeat: this.bbSeat, levelUp, nextLevelIn: this.nextLevelIn };
    }

    _pAntes() {
      let total = 0;
      for (const p of this.players) {
        if (!p.inHand) continue;
        const a = Math.min(this.ante, p.stack);
        p.stack -= a; p.totalIn += a; this.pot += a; total += a;
        if (p.stack === 0) { p.allIn = true; p.stats.allIns++; }
      }
      this.phase = 'sb';
      return { type: 'antes', perPlayer: this.ante, total };
    }

    _pBlind(kind) {
      const seat = kind === 'sb' ? this.sbSeat : this.bbSeat;
      const p = this.players[seat];
      this.phase = kind === 'sb' ? 'bb' : 'deal';
      const amount = this._put(p, kind === 'sb' ? this.sb : this.bb);
      this.currentBet = Math.max(this.currentBet, p.bet);
      if (amount === 0) return null; // ya estaba all-in por el ante
      return { type: 'post', seat, kind, amount, allIn: p.allIn };
    }

    _pDeal() {
      const order = this._dealOrder();
      for (let r = 0; r < 2; r++) for (const s of order) this.players[s].hole.push(this.deck[this.deckPos++]);
      // Quien no cubre la ciega grande deja la apuesta a pagar en la ciega completa
      this.currentBet = Math.max(this.bb, ...this.players.map((p) => p.bet));
      this._resetRound();
      this.toAct = this._nextToAct(this.bbSeat);
      this.phase = this.toAct < 0 ? 'roundEnd' : 'bet';
      return { type: 'deal' };
    }

    _pBet() {
      const seat = this.toAct;
      if (this.players[seat].isHero) return { type: 'heroTurn', seat, legal: this.legalActions(seat) };
      let raw = null;
      try {
        raw = this.hooks.decide ? this.hooks.decide(this.getView(seat), seat) : null;
      } catch (e) {
        this.botErrors.push(String((e && e.message) || e));
      }
      return this._apply(seat, this._resolve(seat, raw, true));
    }

    // Devuelve a quien puso más que nadie igualó (evento return); null si no hay.
    _uncalled() {
      let top = null, topV = -1, second = 0;
      for (const p of this.players) {
        if (!p.inHand) continue;
        if (p.totalIn > topV) { second = Math.max(second, topV); topV = p.totalIn; top = p; }
        else second = Math.max(second, p.totalIn);
      }
      const delta = topV - second;
      if (!top || delta <= 0 || top.folded) return null;
      top.stack += delta; top.totalIn -= delta; top.bet = Math.max(0, top.bet - delta); this.pot -= delta;
      if (top.stack > 0) top.allIn = false;
      return { type: 'return', seat: top.seat, amount: delta };
    }

    _pRoundEnd() {
      const ret = this._uncalled();
      if (ret) return ret;
      if (this._live().length <= 1) {
        this._sweepBets();
        this._planPots(false);
        return null;
      }
      if (this.street === 'river') this.phase = 'showdown';
      else this.phase = this._activeCount() >= 2 ? 'street' : 'runout';
      return null;
    }

    // Nadie más puede apostar: se giran las cartas y se reparte el resto del tablero calle a calle.
    _pRunout() {
      if (!this.runoutRevealed) {
        this.runoutRevealed = true;
        const seats = this._live().map((p) => { p.revealed = true; return p.seat; });
        return { type: 'reveal', seats };
      }
      return this._dealStreet();
    }

    _dealStreet() {
      const next = { preflop: 'flop', flop: 'turn', turn: 'river' }[this.street];
      const n = next === 'flop' ? 3 : 1;
      this._sweepBets();
      const newCards = this.deck.slice(this.deckPos, this.deckPos + n);
      this.deckPos += n;
      this.board = this.board.concat(newCards);
      this.street = next;
      if (next === 'flop') for (const p of this._live()) p.stats.sawFlop++;
      for (const p of this.players) if (p.lastAction && p.lastAction.type !== 'fold') p.lastAction = null;
      this._resetRound();
      if (this._activeCount() >= 2) {
        this.toAct = this._nextToAct(this.button);
        this.phase = this.toAct < 0 ? 'roundEnd' : 'bet';
      } else {
        this.toAct = -1;
        this.phase = next === 'river' ? 'showdown' : 'runout';
      }
      return { type: 'street', street: next, board: this.board.slice(), newCards };
    }

    _pShowdown() {
      const E_ = E();
      this._sweepBets();
      this.street = 'showdown';
      this.toAct = -1;
      const hands = this._live().map((p) => {
        p.revealed = true; p.stats.wtsd++;
        const cards = p.hole.concat(this.board);
        const score = E_.evaluate(cards);
        return { seat: p.seat, hole: p.hole.slice(), score, handName: E_.handName(score), best5: E_.bestFive(cards) };
      });
      this.showdownInfo = hands.map((h) => ({ seat: h.seat, hole: h.hole.slice(), handName: h.handName }));
      this._planPots(true, hands);
      return { type: 'showdown', hands };
    }

    // Calcula de antemano todos los botes con sus ganadores y reparto; los eventos `pot` los aplican uno a uno.
    _planPots(showdown, hands) {
      const E_ = E();
      const folded = this.players.map((p) => p.folded || !p.inHand);
      const pots = E_.computePots(this.players.map((p) => p.totalIn), folded);
      const scores = this.players.map(() => -1);
      if (showdown) for (const h of hands) scores[h.seat] = h.score;
      else for (const p of this._live()) scores[p.seat] = 0;
      // Fichas impares: primer ganador a la izquierda del botón
      const n = this.players.length, oddOrder = [];
      for (let i = 1; i <= n; i++) oddOrder.push((this.button + i) % n);
      const { results } = E_.awardPots(pots, scores, oddOrder);
      this.potPlan = results.map((r, i) => {
        const base = Math.floor(r.amount / r.winners.length), rem = r.amount - base * r.winners.length;
        const shares = {};
        r.winners.forEach((w, k) => { shares[w] = base + (k < rem ? 1 : 0); });
        const uncontested = pots[i].eligible.length < 2;
        return { amount: r.amount, winners: r.winners.slice(), shares, handName: uncontested ? null : E_.handName(r.score), uncontested };
      });
      this.potIdx = 0;
      this.phase = 'pots';
    }

    _pPots() {
      const k = this.potIdx;
      const plan = this.potPlan[k];
      if (!plan) { this.phase = 'handEnd'; return null; }
      for (const w of plan.winners) {
        this.players[w].stack += plan.shares[w];
        const prev = this.handWin[w];
        this.handWin[w] = { amount: (prev ? prev.amount : 0) + plan.shares[w], handName: (prev && prev.handName) || plan.handName };
        if (!plan.uncontested && !this.contested.includes(w)) this.contested.push(w);
      }
      this.pot -= plan.amount;
      this.potIdx++;
      if (this.potIdx >= this.potPlan.length) this.phase = 'handEnd';
      return { type: 'pot', index: k, amount: plan.amount, winners: plan.winners.slice(), handName: plan.handName, uncontested: plan.uncontested, shares: Object.assign({}, plan.shares) };
    }

    _pHandEnd() {
      const ps = this.players, hero = ps[0];
      const before = ps.filter((p) => !p.out).length;
      const net = {};
      for (const p of ps) if (p.inHand) net[p.seat] = p.stack - p.startStack;
      for (const s of Object.keys(this.handWin)) ps[+s].stats.handsWon++;
      for (const s of this.contested) ps[s].stats.wsd++;
      // Eliminaciones simultáneas: mejor puesto para quien empezó la mano con más fichas
      const bust = ps.filter((p) => p.inHand && p.stack === 0).sort((a, b) => b.startStack - a.startStack || a.seat - b.seat);
      const eliminated = bust.map((p, i) => {
        p.out = true; p.place = before - bust.length + 1 + i;
        return { seat: p.seat, place: p.place };
      });
      const remaining = before - bust.length;
      this.heroStackHistory.push({ handNo: this.handNo, stack: hero.stack });
      this.handHistory.push({
        handNo: this.handNo, level: this.levelIdx + 1, bb: this.bb, heroHole: hero.hole.slice(), board: this.board.slice(),
        heroStart: hero.startStack, heroEnd: hero.stack,
        winners: Object.keys(this.handWin).map((s) => ({ seat: +s, amount: this.handWin[s].amount, handName: this.handWin[s].handName })),
        showdown: clone(this.showdownInfo), actions: this.actions.map((a) => Object.assign({}, a)),
      });
      if (this.handHistory.length > 50) this.handHistory.shift();
      this.street = 'idle'; this.toAct = -1; this.currentBet = 0;
      if (hero.out) this.endReason = 'heroOut';
      else if (remaining === 1) { this.endReason = 'heroWon'; hero.place = 1; }
      this.phase = this.endReason ? 'end' : 'next';
      return { type: 'handEnd', eliminated, net, heroStack: hero.stack };
    }

    _pEnd() {
      this.over = true;
      this.heroPlace = this.players[0].place;
      this.phase = 'over';
      return { type: 'tournamentEnd', heroPlace: this.heroPlace, reason: this.endReason };
    }
  }

  PK.Game = { BLIND_SPEEDS, buildLevels, positionName, prizeTable, Tournament };
  if (typeof module !== 'undefined' && module.exports) module.exports = PK.Game;
})(typeof window !== 'undefined' ? window : globalThis);
