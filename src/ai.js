/* Mesa Final — ai.js
 * Bots (perfil = estilo, skill = calidad) y análisis del coach (EV aproximado en fichas).
 * Todo trabaja solo con `view` (getView): jamás se leen las cartas tapadas de otros jugadores.
 */
(function (root) {
  'use strict';
  const PK = (root.PK = root.PK || {});
  if (!PK.Engine && typeof require === 'function') require('./engine.js');
  const E = PK.Engine;

  // ---------- Utilidades ----------
  const clamp = (x, lo, hi) => (x < lo ? lo : x > hi ? hi : x);
  const lerp = (a, b, t) => a + (b - a) * t;
  let fallbackRng = null;
  const defaultRng = () => (fallbackRng || (fallbackRng = E.makeRng(0x9e3779b1)))();
  const fmtChips = (n) => { const v = Math.round(n); return (v < 0 ? '−' : '') + String(Math.abs(v)).replace(/\B(?=(\d{3})+(?!\d))/g, '.'); };
  const fmtPct = (x, d = 0) => (x * 100).toFixed(d).replace('.', ',') + ' %';
  const fmtBB = (x, d = 1) => Math.abs(x).toFixed(d).replace('.', ',') + ' BB';
  const fmtNum = (x, d = 1) => (Math.round(x * 10 ** d) / 10 ** d).toString().replace('.', ',');
  const PROFILE_KEYS = ['solido', 'agresivo', 'pasivo'];
  const MIN_HANDS_GUESS = 12; // manos observadas para adivinar el perfil de un rival

  // ---------- Perfiles y dificultades ----------
  const PROFILES = {
    solido: { key: 'solido', letter: 'S', label: 'Sólido', desc: 'Pocas manos y bien elegidas. Sube con fuerza desde posición tardía, se retira ante la agresión sin mano y casi nunca farolea sin motivo.' },
    agresivo: { key: 'agresivo', letter: 'A', label: 'Agresivo', desc: 'Sube y apuesta casi siempre, farolea mucho y te presiona con manos medias. Cuesta saber dónde estás, pero se puede atrapar.' },
    pasivo: { key: 'pasivo', letter: 'P', label: 'Pasivo', desc: 'Ve demasiados flops y paga casi todo, pero rara vez sube. Si de pronto apuesta fuerte o sube, tiene mano.' },
  };
  const DIFFICULTIES = {
    principiante: { label: 'Principiante', desc: 'Rivales que pagan de más, calculan mal y delatan su mano con el tamaño de la apuesta.', skill: [0.10, 0.30], mix: { pasivo: 0.55, agresivo: 0.30, solido: 0.15 } },
    normal: { label: 'Normal', desc: 'Una mesa de aficionados con cabeza: algún error de bulto, pero ya no regalan fichas.', skill: [0.35, 0.55], mix: { pasivo: 0.35, agresivo: 0.30, solido: 0.35 } },
    dificil: { label: 'Difícil', desc: 'Regulares que respetan las pot odds, juegan por posición y castigan tus errores.', skill: [0.50, 0.68], mix: { pasivo: 0.20, agresivo: 0.35, solido: 0.45 } },
    pro: { label: 'Pro', desc: 'Casi sin fallos: empujan o se retiran bien con pocas ciegas y explotan tus tendencias.', skill: [0.88, 1.00], mix: { pasivo: 0.00, agresivo: 0.55, solido: 0.45 } },
  };
  const NAMES = ['Nacho_AA', 'TiburonGris', 'LaDamaRoja', 'Pocket_Rockets', 'ElRiverero', 'Marga21', 'SrFolds', 'AllInAntonio', 'Lucky7_Rafa', 'Bluff_Master', 'Don Check', 'CaraDePoker', 'ZeroTilt',
    'Turbo_Lola', 'El Zurdo', 'MonoDelFlop', 'Ace_Hunter', 'Pichi_Bet', 'La Bruja', 'Mister Kicker', 'Rey_del_Bote', 'FlopDoctor', 'Vaquero_99', 'ChipChop', 'NocheBuena', 'JokerSoto',
    'CallingJoe', 'Elena_Outs', 'Tilt_Tito', 'BigBlindBea', 'PuroFarol', 'Don Ciego', 'CapitanColor', 'El Gato', 'SetMining_Sam', 'MarDeFichas', 'RiverRat77', 'FantasmaFlop',
    'TortillaBet', 'El Profe', 'Valeria_Raise', 'Manolo_Muck', 'Cuatro_Ases', 'Pepe_Pots', 'GatoNegro', 'Dani_Donk', 'Chipi_Chapa', 'ElTapado', 'Rosa_Nuts', 'Don Limpeo'];

  // Reparto de perfiles con redondeo aleatorio ponderado (así la mesa se parece a la mezcla pedida)
  function profileCounts(n, mix, rng) {
    const total = PROFILE_KEYS.reduce((a, k) => a + (mix[k] || 0), 0) || 1;
    const exact = PROFILE_KEYS.map((k) => ((mix[k] || 0) / total) * n);
    const counts = exact.map(Math.floor);
    const rest = exact.map((x, i) => ({ i, r: x - counts[i] }));
    for (let left = n - counts.reduce((a, b) => a + b, 0); left > 0; left--) {
      const tot = rest.reduce((a, o) => a + o.r, 0);
      let x = rng() * tot, pick = null;
      for (const o of rest) { if (o.r > 0 && (x -= o.r) <= 0) { pick = o; break; } }
      if (!pick) pick = rest.filter((o) => o.r > 0).pop() || rest[0];
      counts[pick.i]++; pick.r = 0;
    }
    return counts;
  }

  // mixOverride (modo personalizado): { pasivo, agresivo, solido } pesos relativos y, opcional, skill: n | [min, max]
  function makeBots(numBots, difficulty, rng, mixOverride) {
    rng = rng || defaultRng;
    const D = DIFFICULTIES[difficulty] || DIFFICULTIES.normal;
    let mix = D.mix, range = D.skill;
    if (mixOverride) {
      const m = {};
      for (const k of PROFILE_KEYS) if (typeof mixOverride[k] === 'number' && mixOverride[k] > 0) m[k] = mixOverride[k];
      if (Object.keys(m).length) mix = m;
      const sk = mixOverride.skill;
      if (typeof sk === 'number') range = [sk, sk];
      else if (Array.isArray(sk) && sk.length === 2) range = [Math.min(sk[0], sk[1]), Math.max(sk[0], sk[1])];
    }
    const counts = profileCounts(numBots, mix, rng);
    const profiles = [];
    PROFILE_KEYS.forEach((k, i) => { for (let j = 0; j < counts[i]; j++) profiles.push(k); });
    E.shuffle(profiles, rng);
    const names = E.shuffle(NAMES.slice(), rng);
    return profiles.map((profile, i) => ({
      name: names[i % names.length] + (i >= names.length ? i : ''),
      profile,
      skill: Math.round(clamp(lerp(range[0], range[1], rng()), 0, 1) * 100) / 100,
    }));
  }

  // ---------- Estadísticas observadas ----------
  // stats: contadores del torneo (vpip/pfr cuentan una vez por mano). Devuelve tasas 0..1 y un perfil estimado.
  function observedProfile(stats) {
    const st = stats || {};
    const hands = st.hands || 0;
    const vpip = hands ? (st.vpip || 0) / hands : 0;
    const pfr = hands ? (st.pfr || 0) / hands : 0;
    const bets = st.postBets || 0, calls = st.postCalls || 0;
    const af = calls > 0 ? Math.min(10, bets / calls) : bets > 0 ? 10 : 0;
    let guess = null;
    if (hands >= MIN_HANDS_GUESS) {
      // Distancia al prototipo de cada perfil (VPIP, PFR y, si hay muestra postflop, AF)
      const proto = { pasivo: [0.47, 0.085, 0.7], agresivo: [0.36, 0.27, 3.2], solido: [0.21, 0.165, 2.0] };
      let best = Infinity;
      for (const k of PROFILE_KEYS) {
        const [pv, pp, pa] = proto[k];
        let d = ((vpip - pv) / 0.10) ** 2 + ((pfr - pp) / 0.07) ** 2;
        if (bets + calls >= 4) d += ((Math.min(af, 6) - pa) / 1.4) ** 2;
        if (d < best) { best = d; guess = k; }
      }
    }
    return { vpip, pfr, af, hands, guess };
  }

  // ---------- Posición y mesa ----------
  const EXTRA_POS = [[], ['CO'], ['UTG', 'CO'], ['UTG', 'HJ', 'CO'], ['UTG', 'MP', 'HJ', 'CO'], ['UTG', 'UTG+1', 'MP', 'HJ', 'CO'], ['UTG', 'UTG+1', 'MP', 'MP', 'HJ', 'CO']];
  function seatOrder(view) { // asientos vivos empezando por el botón
    const N = view.players.length, out = [];
    for (let k = 0; k < N; k++) { const s = (view.button + k) % N; if (!view.players[s].out) out.push(s); }
    return out;
  }
  function positionName(view, seat) {
    const order = seatOrder(view), n = order.length, idx = order.indexOf(seat);
    if (idx < 0) return 'BB';
    if (n === 2) return idx === 0 ? 'BTN' : 'BB';
    if (idx === 0) return 'BTN';
    if (idx === 1) return 'SB';
    if (idx === 2) return 'BB';
    return EXTRA_POS[Math.min(n - 3, 6)][idx - 3];
  }
  const aliveCount = (view) => view.players.filter((p) => !p.out).length;
  // Con menos jugadores, los rangos de apertura se ensanchan
  const tableMult = (n) => (n <= 2 ? 1.9 : n === 3 ? 1.45 : n === 4 ? 1.2 : n === 5 ? 1.08 : n >= 8 ? 0.9 : 1);
  // Rango de apertura (percentil) de un sólido por posición en mesa de 6
  const OPEN_BASE = { UTG: 0.13, 'UTG+1': 0.15, MP: 0.17, HJ: 0.21, CO: 0.27, BTN: 0.40, SB: 0.34, BB: 0.22 };

  const liveRivals = (view, seat) => view.players.filter((p) => p.seat !== seat && !p.out && !p.folded && p.inHand !== false);

  // Orden de acción postflop: 0 = primero en hablar, N-1 = botón
  const seatOrd = (view, s) => { const N = view.players.length; return (s - view.button - 1 + N * 2) % N; };
  // ¿Actúa el jugador después de todos sus rivales vivos en las calles posteriores al flop?
  function inPosition(view, seat, rivals) {
    return rivals.every((r) => r.allIn || r.stack <= 0 || seatOrd(view, r.seat) < seatOrd(view, seat));
  }

  // ---------- Acciones de la mano ----------
  // Resume quién ha hecho qué: preflop (nº de subidas, limpers, última subida) y por calle postflop.
  function parseActions(view) {
    const bb = view.bb || 1;
    const by = {};
    const pre = { raises: 0, limpers: 0, lastRaiser: -1, cur: bb };
    const post = {};
    for (const a of view.actions || []) {
      const rec = by[a.seat] || (by[a.seat] = { pre: [], post: [] });
      const to = a.to === undefined || a.to === null ? 0 : a.to;
      if (a.street === 'preflop') {
        if (a.type === 'fold') rec.pre.push({ kind: 'fold' });
        else if (a.type === 'check') rec.pre.push({ kind: 'check' });
        else if (a.type === 'bet' || a.type === 'raise' || to > pre.cur) {
          pre.raises++; pre.lastRaiser = a.seat; pre.cur = Math.max(pre.cur, to);
          rec.pre.push({ kind: 'raise', level: pre.raises, to });
        } else {
          if (pre.raises === 0) pre.limpers++;
          rec.pre.push({ kind: pre.raises === 0 ? 'limp' : 'call', level: pre.raises });
        }
      } else {
        const ps = post[a.street] || (post[a.street] = { cur: 0, bets: 0, aggressor: -1, lastRatio: 0 });
        const pot = a.pot > 0 ? a.pot : 1;
        if (a.type === 'fold') rec.post.push({ street: a.street, kind: 'fold' });
        else if (a.type === 'check') rec.post.push({ street: a.street, kind: 'check' });
        else if (a.type === 'bet' || a.type === 'raise' || to > ps.cur) {
          const raise = ps.cur > 0;
          ps.cur = Math.max(ps.cur, to); ps.bets++; ps.aggressor = a.seat; ps.lastRatio = (a.amount || 0) / pot;
          rec.post.push({ street: a.street, kind: 'bet', raise, ratio: ps.lastRatio });
        } else rec.post.push({ street: a.street, kind: 'call', ratio: ps.lastRatio });
      }
    }
    return { by, pre, post };
  }

  // ---------- Acciones legales (recalculadas desde la vista) ----------
  // Tras un all-in corto (menos que una subida completa) quien ya había actuado solo puede pagar o retirarse.
  function reopened(view, seat) {
    let cur = view.street === 'preflop' ? view.bb : 0, size = view.bb, lastFull = -1, mine = -1;
    (view.actions || []).filter((a) => a.street === view.street).forEach((a, i) => {
      if (a.seat === seat) mine = i;
      const to = a.to === undefined || a.to === null ? 0 : a.to;
      if (to > cur) { if (to - cur >= size) { size = to - cur; lastFull = i; } cur = to; }
    });
    return mine < 0 || lastFull > mine;
  }
  function legalOf(view, seat) {
    const me = view.players[seat];
    const stack = me.stack, myBet = me.bet || 0, cur = view.currentBet || 0, bb = view.bb;
    const toCall = Math.max(0, Math.min(cur - myBet, stack));
    const maxTo = myBet + stack;
    let canRaise, minTo;
    const L = view.legal;
    if (L && L.seat === seat && typeof L.canRaise === 'boolean') { // la vista del torneo ya trae las legales exactas
      canRaise = L.canRaise; minTo = L.minRaiseTo;
    } else {
      const someoneLeft = view.players.some((p) => p.seat !== seat && !p.out && !p.folded && p.inHand !== false && !p.allIn && p.stack > 0);
      canRaise = stack > 0 && maxTo > cur && someoneLeft && reopened(view, seat);
      minTo = Number.isFinite(view.minRaiseTo) ? view.minRaiseTo : cur + Math.max(view.lastRaiseSize || 0, bb);
      if (!(minTo > cur)) minTo = cur + bb;
    }
    minTo = Math.min(Math.max(minTo, cur + 1), maxTo);
    return { seat, toCall, canCheck: toCall === 0, canCall: toCall > 0 && stack > 0, canFold: toCall > 0, canRaise, minTo, maxTo, isBet: cur === 0, pot: view.pot, currentBet: cur, myBet, stack };
  }
  // Unidad "bonita" para redondear apuestas según la ciega grande
  function niceUnit(bb) {
    const u = bb / 10;
    for (const n of [500, 250, 100, 50, 25, 10, 5, 2, 1]) if (u >= n) return n;
    return 1;
  }

  // ======================================================================================
  //  BOTS
  // ======================================================================================
  // Parámetros de estilo. Los umbrales preflop son percentiles de fuerza (0 = AA, 1 = 72o).
  const STYLE = {
    solido: { openMul: 0.93, raiseTop: 0.99, limp: 0, call: 0.11, callBB: 0.25, threeBet: 0.055, call3: 0.08, fourBet: 0.022, call4: 0.04, bluff3: 0.03,
      valueMin: 0.62, raiseMin: 0.80, cbet: 0.62, bluff: 0.13, callMargin: 0, raiseFreq: 0.65, semi: 0.30, trap: 0.10, thin: 0.15 },
    agresivo: { openMul: 1.45, raiseTop: 0.99, limp: 0, call: 0.15, callBB: 0.34, threeBet: 0.12, call3: 0.12, fourBet: 0.05, call4: 0.06, bluff3: 0.10,
      valueMin: 0.50, raiseMin: 0.64, cbet: 0.85, bluff: 0.42, callMargin: -0.01, raiseFreq: 0.75, semi: 0.65, trap: 0.02, thin: 0.55 },
    pasivo: { openMul: 0, raiseTop: 0.10, limp: 0.48, call: 0.36, callBB: 0.50, threeBet: 0.03, call3: 0.12, fourBet: 0.02, call4: 0.05, bluff3: 0,
      valueMin: 0.72, raiseMin: 0.90, cbet: 0.15, bluff: 0.03, callMargin: -0.07, raiseFreq: 0.30, semi: 0.06, trap: 0.30, thin: 0 },
  };

  // Los bots ensanchan menos que el coach al jugar con pocos jugadores
  const botTableMult = (n) => (n <= 2 ? 1.15 : n === 3 ? 1.08 : n === 4 ? 1.03 : n === 5 ? 1 : n >= 8 ? 0.92 : 1);
  // Probabilidad de "no entender la mano" (desliz grande, no solo ruido): casi nula con skill alto
  const blunderRate = (s) => 0.5 * (1 - s) * (1 - s);

  // Estadísticas observadas del rival focal (el héroe, o el único rival en un cara a cara) que un bot con skill alto explota
  function exploitOf(view, me, s, focalSeat) {
    const ex = { bluffMul: 1, valueShift: 0, callShift: 0, stealMul: 1 };
    if (s < 0.85) return ex;
    const rv = view.players[focalSeat === undefined ? (view.heroSeat === undefined ? 0 : view.heroSeat) : focalSeat];
    if (!rv || rv.seat === me.seat || rv.out || rv.folded || !rv.stats) return ex;
    const st = rv.stats;
    if ((st.hands || 0) < 10) return ex;
    const resp = (st.postFolds || 0) + (st.postCalls || 0);
    if (resp >= 6) {
      const foldRate = (st.postFolds || 0) / resp;
      if (foldRate >= 0.6) { ex.bluffMul = 1.7; ex.valueShift = 0.02; }      // se retira mucho: robar y farolear más
      else if (foldRate <= 0.35) { ex.bluffMul = 0.35; ex.valueShift = -0.05; } // paga mucho: valor fino, menos faroles
    }
    const op = observedProfile(st);
    if (op.vpip <= 0.2) ex.stealMul = 1.25;
    else if (op.vpip >= 0.45) ex.stealMul = 0.9;
    if (op.pfr >= 0.28) ex.callShift = -0.03; // resube mucho: pagarle más ligero
    return ex;
  }

  // Ancho (percentil) del all-in inicial según las BB efectivas, interpolando una tabla de push/fold
  const PUSH_TABLE = [[2, 0.95], [4, 0.75], [6, 0.55], [8, 0.42], [10, 0.34], [12, 0.27], [15, 0.2]];
  const PUSH_POS = { UTG: 0.75, 'UTG+1': 0.8, MP: 0.85, HJ: 0.95, CO: 1.1, BTN: 1.3, SB: 1.2, BB: 1 };
  function pushWidth(effBB, pos, n) {
    let w = PUSH_TABLE[PUSH_TABLE.length - 1][1];
    if (effBB <= PUSH_TABLE[0][0]) w = PUSH_TABLE[0][1];
    else for (let i = 1; i < PUSH_TABLE.length; i++) {
      if (effBB <= PUSH_TABLE[i][0]) { const [x0, y0] = PUSH_TABLE[i - 1], [x1, y1] = PUSH_TABLE[i]; w = lerp(y0, y1, (effBB - x0) / (x1 - x0)); break; }
    }
    return clamp(w * (PUSH_POS[pos] || 1) * (n <= 3 ? 1.3 : 1), 0.04, 1);
  }
  // Ancho de la mano con la que se paga un all-in/subida grande según el precio (equity necesaria)
  const callShoveWidth = (needed) => clamp(1.05 - 1.8 * needed, 0.03, 0.7);

  function botPreflop(S) {
    const { me, lg, info, view, bb, s, prof, rng, pos, nAlive, ex } = S;
    const cls = E.classOf(me.hole[0], me.hole[1]);
    const tpTrue = E.TOP_PCT[cls];
    // Con skill bajo la fuerza percibida se desvía mucho de la real
    const tp = clamp(tpTrue * Math.exp((rng() * 2 - 1) * (Math.pow(1 - s, 1.2) * 1.6 + (rng() < blunderRate(s) ? 1.6 : 0))), 0.001, 1);
    const awareness = 0.35 + 0.65 * s;
    const raises = info.pre.raises, limpers = info.pre.limpers;
    const effBB = (me.stack + me.bet) / bb;
    const toCallBB = lg.toCall / bb;
    const ip = pos === 'BTN' || pos === 'CO';
    const needed = lg.toCall > 0 ? lg.toCall / (view.pot + lg.toCall) : 0;
    const raiserPos = info.pre.lastRaiser >= 0 ? positionName(view, info.pre.lastRaiser) : null;
    const tm = botTableMult(nAlive);
    const avgOpen = 0.24 * tm;
    const open = clamp(lerp(avgOpen, (OPEN_BASE[pos] || 0.2) * tm, awareness) * prof.openMul * (0.88 + 0.12 * Math.min(1, s / 0.5)) * (raises === 0 ? ex.stealMul : 1), 0, 0.85);
    const shove = { type: 'allin' };
    const raiseTo = (to) => ({ type: 'raise', to });
    // Tamaño "legible" con skill bajo: más grande cuanto más fuerte la mano
    const legible = clamp(1 - (s - 0.25) / 0.45, 0, 1);
    const sizeFor = (std, strength) => lerp(std, std * (0.75 + 0.75 * strength), legible);

    // --- Push/fold con pocas ciegas (skill alto) ---
    if (effBB <= 12 && s >= 0.55) {
      if (raises === 0) {
        if (tp <= pushWidth(effBB, pos, nAlive) * ex.stealMul) return shove;
        return lg.canCheck ? { type: 'check' } : { type: 'fold' };
      }
      // Ante una subida: se paga el all-in solo con manos que justifican el precio
      const w = callShoveWidth(needed) * (toCallBB >= effBB * 0.9 ? 1 : 0.8);
      if (tp <= Math.min(w, 0.14 + 0.1 * (1 - needed))) return lg.canRaise && tp <= 0.04 ? shove : { type: 'call' };
      return { type: 'fold' };
    }

    // --- Nadie ha subido todavía ---
    if (raises === 0) {
      const iso = limpers > 0 ? 1.1 : 1;
      if (lg.canCheck) { // opción de la ciega grande
        return tp <= Math.min(open * 0.35, prof === STYLE.pasivo ? prof.raiseTop : 1) && lg.canRaise
          ? raiseTo(bb * (sizeFor(3, 1 - tp / Math.max(open, 0.01)) + limpers)) : { type: 'check' };
      }
      if (prof.openMul > 0) { // sólido y agresivo: abren subiendo o se retiran
        if (tp <= open * iso && lg.canRaise) {
          const std = (ip ? 2.5 : 3) + (s >= 0.7 || !ip ? 0 : 0.3);
          return raiseTo(bb * (sizeFor(std, 1 - tp / Math.max(open, 0.01)) + limpers));
        }
        // La SB completa con manos jugables y poco precio
        if (pos === 'SB' && tp <= open * 1.2 && lg.toCall <= bb * 0.5 && s < 0.7) return { type: 'call' };
        return { type: 'fold' };
      }
      // Pasivo: sube solo con manos premium; limpea con casi cualquier cosa
      if (tp <= prof.raiseTop && lg.canRaise) return raiseTo(bb * sizeFor(3, 1 - tp / prof.raiseTop) + limpers * bb);
      if (tp <= prof.limp) return { type: 'call' };
      return { type: 'fold' };
    }

    // --- Hay una subida delante ---
    const rf = raiserPos ? clamp((OPEN_BASE[raiserPos] || 0.2) / 0.22, 0.6, 1.8) ** (0.6 * awareness) : 1; // vs. quien abre ancho, más ancho
    const priceAdj = clamp((3 / Math.max(toCallBB, 0.5)) ** (0.6 * s), 0.35, 1.25);     // respeto del precio
    const commit = lg.toCall >= (me.stack + me.bet) * 0.5; // pagar comprometería la mitad del stack
    if (raises === 1) {
      const threeBet = prof.threeBet * rf * (1 + 0.15 * (ip ? 1 : 0));
      const bluff3 = tp > 0.18 && tp < 0.45 && /s$|^A/.test(cls) && rng() < prof.bluff3 * s * (ex.stealMul > 1 ? 1.3 : 1);
      if ((tp <= threeBet || bluff3) && lg.canRaise) {
        const std = (ip ? 3 : 3.7) * info.pre.cur + bb * limpers;
        let to = sizeFor(std, 1 - tp / Math.max(threeBet, 0.01));
        if (to >= (me.stack + me.bet) * 0.4) return shove;
        return raiseTo(to);
      }
      let callTh = (pos === 'BB' ? prof.callBB : prof.call) * rf * priceAdj * (ip ? 1.2 : pos === 'BB' ? 1 : lerp(1, 0.85, awareness)) * (1 + 0.08 * limpers) + (ex.callShift < 0 ? 0.02 : 0);
      if (commit) callTh = Math.min(callTh, Math.max(callShoveWidth(needed), 0.03) * (tp <= 0.06 ? 1 : 0.6));
      return tp <= callTh ? { type: 'call' } : lg.canCheck ? { type: 'check' } : { type: 'fold' };
    }
    if (raises === 2) {
      if (tp <= prof.fourBet * (1 + 0.15 * s) && lg.canRaise) return me.stack + me.bet <= info.pre.cur * 3.2 ? shove : raiseTo(info.pre.cur * (ip ? 2.3 : 2.6));
      if (tp <= prof.call3 * priceAdj * (commit ? 0.7 : 1)) return { type: 'call' };
      return { type: 'fold' };
    }
    if (tp <= prof.fourBet * 0.7 && lg.canRaise) return shove;
    return tp <= prof.call4 ? { type: 'call' } : { type: 'fold' };
  }

  // Rango aproximado que el bot supone a un rival (solo con skill suficiente)
  function botOppSpec(view, rv, info, s) {
    const spec = {};
    const rec = info.by[rv.seat];
    if (!rec) return spec;
    if (s >= 0.35) {
      const last = rec.pre.filter((x) => x.kind !== 'fold').pop();
      if (last && last.kind === 'raise') spec.max = last.level >= 2 ? 0.12 : 0.30;
      else if (last && last.kind === 'call') spec.max = last.level >= 2 ? 0.2 : 0.55;
      // Con skill de Pro el rango se ajusta a lo que ese rival ha enseñado (VPIP/PFR observados)
      const st = rv.stats;
      if (s >= 0.85 && last && st && (st.hands || 0) >= 12) {
        const op = observedProfile(st);
        if (last.kind === 'raise') spec.max = clamp(last.level >= 2 ? op.pfr * 0.45 : op.pfr * 1.1, 0.05, 0.5);
        else spec.max = clamp(op.vpip * (last.level >= 2 ? 0.5 : 1.05), 0.08, 0.8);
      }
    }
    if (s >= 0.3 && rec.post.some((x) => x.street === view.street && x.kind === 'bet')) {
      spec.weight = (h, b) => (E.evaluate(h.concat(b)) >> 20 >= 1 ? 1 : 0.35);
    }
    return spec;
  }

  function botPostflop(S) {
    const { me, lg, info, view, bb, s, prof, rng, pos } = S;
    const rivals = liveRivals(view, me.seat);
    const nOpp = Math.max(1, rivals.length);
    const hero = rivals.find((r) => r.seat === (view.heroSeat || 0));
    const ex = exploitOf(view, me, s, hero ? hero.seat : rivals.length === 1 ? rivals[0].seat : -1);
    const board = view.board;
    const river = board.length === 5;
    const P = view.pot;
    const ip = inPosition(view, me.seat, rivals);
    const awareness = 0.25 + 0.75 * s;
    // Equity estimada contra rangos aproximados, con ruido según skill
    const eqTrue = E.equity({ hero: me.hole, board, opps: rivals.map((rv) => botOppSpec(view, rv, info, s)), iters: 300 + Math.round(300 * s), rng }).equity;
    const eq = clamp(eqTrue + (rng() * 2 - 1) * (0.3 * Math.pow(1 - s, 1.5) + (rng() < blunderRate(s) ? 0.3 : 0)), 0, 1);
    const si = river ? null : E.strengthInfo(me.hole, board);
    const drawing = !!si && si.draw >= 2;
    const wasAggressor = info.pre.lastRaiser === me.seat;
    const multi = 0.04 * (nOpp - 1) * awareness;           // en multiway se exige más
    const legible = clamp(1 - (s - 0.25) / 0.45, 0, 1);
    const raiseTo = (to) => ({ type: 'raise', to });
    // Tamaño de la apuesta (fracción del bote): con skill bajo crece con la fuerza de la mano
    const fracFor = (strength, bluff) => {
      const std = bluff ? (rng() < 0.5 ? 0.33 : 0.5) : strength >= 0.85 ? (rng() < 0.5 ? 0.66 : 0.9) : strength >= 0.7 ? 0.66 : 0.5;
      const tell = lerp(0.3, 1, clamp((strength - 0.35) / 0.55, 0, 1));
      return lerp(std, tell, legible);
    };
    const betAction = (frac) => {
      const to = lg.myBet + frac * P;
      return to >= (me.stack + me.bet) * 0.55 ? { type: 'allin' } : raiseTo(to);
    };

    if (lg.toCall === 0) {
      if (!lg.canRaise) return { type: 'check' };
      const valueMin = prof.valueMin + multi + ex.valueShift;
      if (eq >= valueMin) {
        const trap = prof.trap * (1 - 0.5 * s) * (ip ? 0.5 : 1);
        return rng() < 1 - trap ? betAction(fracFor(eq, false)) : { type: 'check' };
      }
      // Valor fino y apuestas de continuación
      let p = 0;
      if (eq >= 0.45) p = prof.thin * 0.6;
      let bluffP = prof.bluff * ex.bluffMul * (ip ? 1.25 : 0.85) * (river ? 0.8 : 1) / Math.pow(nOpp, 0.5 + 0.5 * awareness);
      if (drawing) bluffP += prof.semi * 0.7;
      if (wasAggressor && board.length === 3) bluffP = Math.max(bluffP, prof.cbet * (nOpp === 1 ? 1 : 0.45) * (0.5 + 0.5 * awareness));
      if (eq > 0.62) bluffP *= 0.3; // con showdown value razonable se prefiere pasar
      p = Math.max(p, Math.min(bluffP, 0.9));
      return rng() < p ? betAction(fracFor(eq, eq < 0.45)) : { type: 'check' };
    }

    // Ante una apuesta: pagar según pot odds (con skill bajo se ignoran en parte)
    const needed = lg.toCall / (P + lg.toCall);
    const callTh = lerp(0.30, needed + 0.02, clamp((s - 0.1) / 0.7, 0, 1)) + prof.callMargin + ex.callShift + multi * 0.5;
    const canRe = lg.canRaise;
    if (canRe && eq >= prof.raiseMin + multi + ex.valueShift && rng() < prof.raiseFreq) return raiseTo(lg.currentBet * (rng() < 0.5 ? 2.8 : 3.2));
    if (canRe && drawing && eq >= needed * 0.9 && rng() < prof.semi * 0.55 * ex.bluffMul) return raiseTo(lg.currentBet * 3);
    if (canRe && rng() < prof.bluff * 0.12 * ex.bluffMul * s && eq < callTh) return raiseTo(lg.currentBet * 3);
    if (eq >= callTh) return { type: 'call' };
    return { type: 'fold' };
  }

  // Convierte la intención del bot en una acción siempre legal para esta vista
  function legalize(intent, lg, bb) {
    const passive = () => (lg.toCall === 0 ? { type: 'check' } : { type: 'call' });
    if (!intent) return passive();
    switch (intent.type) {
      case 'fold': return lg.toCall === 0 ? { type: 'check' } : { type: 'fold' };
      case 'check': return lg.toCall === 0 ? { type: 'check' } : { type: 'fold' };
      case 'call': return passive();
      case 'allin': return lg.canRaise ? { type: 'allin', to: lg.maxTo } : passive();
      default: { // bet / raise
        if (!lg.canRaise) return passive();
        const unit = niceUnit(bb);
        let to = Math.round(intent.to / unit) * unit;
        to = clamp(Math.round(to), lg.minTo, lg.maxTo);
        if (to >= lg.maxTo) return { type: 'allin', to: lg.maxTo };
        return { type: lg.currentBet === 0 ? 'bet' : 'raise', to };
      }
    }
  }
  const safeAction = (lg) => (lg.toCall === 0 ? { type: 'check' } : { type: 'fold' });

  // decide(view, seat, ctx) -> acción legal. ctx: { rng, difficulty, strict }
  function decide(view, seat, ctx) {
    ctx = ctx || {};
    const lg = legalOf(view, seat);
    const me = view.players[seat];
    if (!me || !me.hole || me.hole.length < 2 || me.stack <= 0) return { type: 'check' };
    try {
      const rng = ctx.rng || defaultRng;
      const s = clamp(typeof me.skill === 'number' ? me.skill : 0.5, 0, 1);
      const S = {
        me, lg, view, bb: view.bb, s, rng, prof: STYLE[me.profile] || STYLE.solido,
        info: parseActions(view), pos: positionName(view, seat), nAlive: aliveCount(view), ex: exploitOf(view, me, s),
      };
      const intent = view.street === 'preflop' ? botPreflop(S) : botPostflop(S);
      return legalize(intent, lg, view.bb);
    } catch (err) {
      if (ctx.strict) throw err;
      return safeAction(lg); // un fallo interno nunca debe romper la partida
    }
  }

  // ======================================================================================
  //  COACH: análisis y EV
  // ======================================================================================
  // --- Perfiles supuestos para los rivales ---
  const PF = { solido: 0.95, agresivo: 1.0, pasivo: 1.15, x: 1.0 };          // tendencia a continuar ante una apuesta
  const C0 = { UTG: 0.09, 'UTG+1': 0.095, MP: 0.10, HJ: 0.105, CO: 0.12, BTN: 0.15, SB: 0.13, BB: 0.37 }; // paga una apertura (fracción de todas las manos)
  const W3 = { solido: 0.07, agresivo: 0.14, pasivo: 0.035, x: 0.08 };
  const W4 = { solido: 0.035, agresivo: 0.06, pasivo: 0.02, x: 0.04 };
  const FLAT = { solido: 0.2, agresivo: 0.26, pasivo: 0.45, x: 0.24 };
  const LIMP = { solido: [0.12, 0.45], agresivo: [0.15, 0.55], pasivo: [0.05, 0.6], x: [0.08, 0.5] };
  function openWidth(p, pos, n) {
    const base = (OPEN_BASE[pos] || 0.2) * tableMult(n);
    if (p === 'pasivo') return Math.min(0.07, base * 0.45);
    return clamp(base * (p === 'agresivo' ? 1.5 : 1.05), 0.04, 0.85);
  }
  const pctLabel = (x) => 'Top ' + Math.max(1, Math.round(x * 100)) + ' %';
  const STREET_ES = { flop: 'el flop', turn: 'el turn', river: 'el river' };

  // Peso de una mano en el rango de un rival tras sus acciones postflop (probabilidad de llegar a esa línea con ella)
  // Apuestas de continuación y faroles: el agresor preflop apuesta el flop con casi cualquier mano; el resto, bastante menos
  const CBET_FLOOR = { solido: 0.5, agresivo: 0.72, pasivo: 0.08, x: 0.45 };
  const BLUFF_FLOOR = { solido: 0.1, agresivo: 0.28, pasivo: 0.02, x: 0.1 };
  function lineWeight(si, len, act, p, pfAgg) {
    const made = si.made, draw = len === 5 ? 0 : si.draw;
    const strong = made >= 4 || draw === 3, good = made === 3, medium = made === 2 || draw === 2, weak = made === 1 || draw === 1;
    if (act.kind === 'bet') {
      let w = strong ? 1 : good ? 0.95 : made === 2 ? 0.65 : draw === 2 ? 0.6 : weak ? 0.3 : 0.1;
      if (p === 'agresivo') w = strong || good ? w : medium ? Math.min(1, w * 1.15) : weak ? Math.min(0.75, w * 1.7) : Math.min(0.45, w * 2.5);
      else if (p === 'pasivo') w = strong || good ? w : medium ? w * 0.8 : weak ? w * 0.5 : w * 0.25;
      if (!(strong || good || medium) && !act.raise) w = Math.max(w, (pfAgg && len === 3 ? CBET_FLOOR : BLUFF_FLOOR)[p]);
      if (act.raise) w = strong || good ? w : w * 0.45;      // las subidas son más fuertes que las apuestas
      if (act.ratio >= 0.9) w = strong || good ? w : medium ? w * 0.75 : weak ? w * 0.55 : w * 0.9;
      else if (act.ratio <= 0.4 && !(strong || good)) w = Math.min(1, w * 1.2);
      return w;
    }
    if (act.kind === 'call') {
      let w = made >= 5 ? (p === 'pasivo' ? 1 : 0.7) : made >= 2 || draw >= 2 ? 1 : weak ? (act.ratio >= 0.9 ? 0.55 : 0.8) : (p === 'pasivo' ? 0.4 : p === 'agresivo' ? 0.3 : 0.22);
      if (made === 1 && p === 'pasivo') w = Math.max(w, 0.95);
      return w;
    }
    // pasó: quien tiene mano hecha casi siempre apuesta (solo el pasivo y alguna trampa se la guardan), así que el rango que pasa es débil;
    // en el river se apuesta con casi todo lo que gana y quien pasa tiene aún menos (k)
    const k = len === 5 ? 0.7 : 1;
    if (made >= 4) return (p === 'pasivo' ? 0.6 : 0.18) * k;
    if (good) return (p === 'pasivo' ? 0.85 : 0.4) * k;
    if (made === 2) return (p === 'pasivo' ? 1 : p === 'agresivo' ? 0.6 : 0.75) * (len === 5 ? 0.75 : 1);
    if (draw >= 2 && p === 'agresivo') return 0.5;
    return 1;
  }
  const LEN_OF = { flop: 3, turn: 4, river: 5 };

  // Fuerza comparable entre manos hechas y proyectos (solo para ordenar manos)
  function proxyOf(si) {
    const cat = si.cat, a = (si.score >> 16) & 15;
    let v = cat === 0 ? a / 13 : cat * 13 + a + ((si.score >> 12) & 15) / 30;
    if (si.draw === 3) v = Math.max(v, 24);
    else if (si.draw === 2) v = Math.max(v, 22);
    else if (si.draw === 1) v = Math.max(v, 17);
    return v;
  }
  // Cache de strengthInfo por pareja y longitud de tablero
  function makeStrengthCache(board) {
    const maps = {};
    return (a, b, len) => {
      const m = maps[len] || (maps[len] = new Map());
      const k = a < b ? a * 52 + b : b * 52 + a;
      let v = m.get(k);
      if (!v) { v = E.strengthInfo([a, b], board.slice(0, len)); m.set(k, v); }
      return v;
    };
  }

  // Construye el rango estimado de un rival: [min, max] preflop (percentil), peso postflop y descripción.
  function rivalSpec(cx, rv) {
    const { view, info, nAlive } = cx;
    const rec = info.by[rv.seat];
    const op = observedProfile(rv.stats);
    const profile = (cx.useProfiles && rv.profile) || op.guess || null;
    const pk = profile || 'x';
    const pos = positionName(view, rv.seat);
    const bb = view.bb;
    const preflop = view.street === 'preflop';
    const sp = {
      seat: rv.seat, name: rv.name, profile, pos, stack: rv.stack, bet: rv.bet || 0, allIn: !!rv.allIn || rv.stack <= 0,
      unacted: false, aggressor: false, c0: C0[pos] || 0.12, pf: PF[pk],
      min: 0, max: 1, payMin: 0, payMax: 1, weight: null, desc: '',
    };
    sp.aggressor = preflop ? info.pre.lastRaiser === rv.seat : (info.post[view.street] ? info.post[view.street].aggressor === rv.seat : false);
    const acts = rec ? rec.pre.filter((x) => x.kind !== 'fold') : [];
    const last = acts[acts.length - 1];
    const raised = acts.some((x) => x.kind === 'raise');
    const startBB = (rv.startStack || rv.stack + (rv.totalIn || 0)) / bb;
    let desc = '';
    if (!last) {
      if (preflop) {
        sp.unacted = true; sp.max = 0.5; sp.payMax = 1;
        desc = pos === 'BB' ? 'Ciega grande, aún por hablar' : 'Todavía por actuar';
      } else { sp.min = 0.05; desc = pos === 'BB' ? 'Ciega grande, sin subir preflop' : 'Rango amplio'; } // llega al flop sin acción preflop registrada
    } else if (last.kind === 'raise') {
      let max = last.level === 1 ? openWidth(pk, pos, nAlive) : last.level === 2 ? W3[pk] : last.level === 3 ? W4[pk] : 0.02;
      if (rv.allIn || sp.allIn) max = Math.max(max, last.level === 1 ? pushWidth(startBB, pos, nAlive) * (startBB <= 12 ? 1 : 0) : startBB <= 12 ? 0.15 : 0);
      sp.max = clamp(max, 0.01, 0.9);
      desc = pctLabel(sp.max) + (last.level === 1 ? ' · sube preflop' : last.level === 2 ? ' · resube (3-bet)' : ' · resube fuerte (4-bet o más)');
    } else if (last.kind === 'check') {
      sp.min = 0.05; desc = 'Cualquier mano salvo las mejores · ciega grande sin subir';
    } else if (raised) { // abrió y pagó una resubida
      sp.min = 0.015; sp.max = Math.min(openWidth(pk, pos, nAlive), 0.16);
      desc = pctLabel(sp.max) + ' · abrió y paga la resubida';
    } else if (last.kind === 'limp') {
      [sp.min, sp.max] = LIMP[pk];
      desc = pctLabel(sp.max) + ' · limpea';
    } else if (last.level === 1) {
      sp.min = pk === 'pasivo' ? 0 : 0.03;
      sp.max = Math.min(0.6, FLAT[pk] * (pos === 'BB' ? 1.5 : 1) * (1 + 0.5 * (tableMult(nAlive) - 1)));
      desc = pctLabel(sp.max) + ' · paga la subida';
    } else {
      sp.min = last.level === 2 ? 0.01 : 0.005; sp.max = last.level === 2 ? (pk === 'pasivo' ? 0.18 : 0.1) : 0.045;
      desc = pctLabel(sp.max) + ' · paga la resubida';
    }
    if (!sp.unacted) { sp.payMin = sp.min; sp.payMax = sp.max; }
    // Línea postflop: apuestas, pagos y pases estrechan o desplazan el rango
    if (view.board.length >= 3 && rec) {
      const pfAgg = info.pre.lastRaiser === rv.seat;
      const lines = rec.post.filter((x) => x.kind !== 'fold');
      if (lines.length) {
        sp.weight = (h, b) => {
          let w = 1;
          for (const a of lines) {
            const len = LEN_OF[a.street];
            if (len > b.length) continue;
            w *= lineWeight(cx.sc(h[0], h[1], len), len, a, pk, pfAgg);
            if (w < 0.01) return w;
          }
          return w;
        };
        const l = lines[lines.length - 1];
        desc += ' · ' + (l.kind === 'bet' ? (l.raise ? 'sube' : 'apuesta') : l.kind === 'call' ? 'paga' : 'pasa') + ' en ' + STREET_ES[l.street];
      }
    }
    sp.desc = desc;
    return sp;
  }

  // Rango "que paga" una apuesta: la parte alta de su rango (c = fracción que continúa)
  function paySpec(cx, sp, c) {
    if (c >= 0.97) return { min: sp.payMin, max: sp.payMax, weight: sp.weight || undefined };
    if (cx.board.length < 3) return { min: sp.payMin, max: sp.payMin + c * (sp.payMax - sp.payMin) };
    const thr = cx.thresholds(sp, c);
    const base = sp.weight;
    return { min: sp.payMin, max: sp.payMax, weight: (h, b) => (proxyOf(cx.sc(h[0], h[1], b.length)) >= thr ? (base ? base(h, b) : 1) : 0) };
  }

  // Muestra del rango de un rival postflop: valores de fuerza ordenados y peso medio (para estimar su anchura)
  function sampleRange(cx, sp, n) {
    const L = E.rangeCombos({ min: sp.min, max: sp.max }, cx.used) || null;
    const proxies = [];
    let sumW = 0, tried = 0, strong = 0;
    const rng = cx.rng;
    for (let t = 0; t < n * 10 && proxies.length < n; t++) {
      let a, b;
      if (L) { const k = L[Math.floor(rng() * L.length)]; a = k >> 6; b = k & 63; }
      else { do { a = Math.floor(rng() * 52); } while (cx.used[a]); do { b = Math.floor(rng() * 52); } while (cx.used[b] || b === a); }
      const w = sp.weight ? sp.weight([a, b], cx.board) : 1;
      sumW += w; tried++;
      if (rng() <= w) {
        const si = cx.sc(a, b, cx.board.length);
        proxies.push(proxyOf(si));
        if (si.made >= 2 || (cx.board.length < 5 && si.draw >= 2)) strong++;
      }
    }
    proxies.sort((x, y) => y - x);
    return { proxies, meanW: tried ? sumW / tried : 1, valueFrac: proxies.length ? strong / proxies.length : 0 };
  }

  // --- Modelo de EV ---
  // Preflop la realización crece con la posición (de UTG a botón); postflop 0,9 en posición y 0,8 fuera
  const PRE_R = { UTG: 0.74, 'UTG+1': 0.75, MP: 0.78, HJ: 0.86, CO: 0.90, BTN: 0.89, SB: 0.72, BB: 0.82 };
  function realization(M, ip, position) {
    if (M.street === 'river') return 1;
    if (M.preflop) return PRE_R[position] || (ip ? 0.85 : 0.75);
    return ip ? 0.9 : 0.8;
  }
  // Jugabilidad preflop: parejas pequeñas (sets), suited y conectores realizan mejor su equity que su cifra bruta;
  // las manos offsuit sueltas, peor (dominadas y sin proyectos)
  function playability(hole) {
    const a = hole[0] >> 2, b = hole[1] >> 2, hi = Math.max(a, b), lo = Math.min(a, b), gap = hi - lo;
    if (gap === 0) return hi <= 8 ? 1.14 : 1.06;
    if ((hole[0] & 3) === (hole[1] & 3)) return 1.06 + (gap === 1 ? 0.07 : gap === 2 ? 0.05 : gap === 3 ? 0.03 : 0) + (hi === 12 ? 0.03 : 0) - (lo <= 3 && hi < 12 ? 0.03 : 0);
    if (gap <= 1 && lo >= 3) return 1.03;
    return hi >= 10 && lo >= 8 ? 1 : 0.94;
  }

  // Continuación ante una apuesta de tamaño r = A/P: algo por debajo de la defensa mínima 1/(1+r) del equilibrio
  // (la gente paga bastante más de lo que debería, sobre todo ante las sobreapuestas)
  const baseCont = (r) => Math.pow(1 + r, -0.95);

  // Fracción del rango de un rival que continúa ante una apuesta/subida hasta `toEff`
  function payFrac(M, rv, toEff, r, shove) {
    let c;
    const x = Math.max(0, Math.min(toEff - rv.bet, rv.stack));
    if (M.preflop && rv.unacted && shove) {
      // Ante un all-in pagan las mejores manos según las BB que cuesta (calibrado con rangos de push/fold de equilibrio):
      // ~14 % con 8 BB, ~8 % con 15 BB y ~3 % con 100 BB. La ciega grande recibe mejor precio y, contra la SB, paga mucho más
      const effBB = Math.max(toEff / M.bb, 3);
      c = clamp(0.02 + 0.95 / effBB, 0.03, 0.4) * rv.pf * (rv.pos === 'BB' ? (M.pos === 'SB' ? 3.4 : 1.9) : 1);
    } else if (M.preflop && rv.unacted) {
      if (M.level === 1) c = rv.c0 * Math.pow((2.5 * M.bb) / Math.max(toEff, 1.5 * M.bb), 0.8) * rv.pf * M.hf * (M.pos === 'SB' && rv.pos === 'BB' ? 1.3 : 1);
      else c = (M.level === 2 ? 0.06 : 0.03) * rv.pf;
    } else if (M.preflop && !rv.aggressor && M.level >= 2) {
      // Quien solo pagó la apertura y ahora recibe una resubida: continúa con una fracción pequeña (≈ 20 %) de lo que pagó
      c = 0.3 * Math.pow(1 + r, -0.5) * rv.pf;
    } else if (M.preflop && rv.aggressor) {
      // Quien abrió y recibe una resubida o un all-in: continúa con un ≈ 50 % de su rango ante una 3-bet normal y con ~30 % ante un all-in grande
      // (los bots se retiran ≈ 57 % ante una 3-bet de 2,5× y ≈ 67 % ante un all-in sobre una apertura; se cuenta con algo menos por prudencia)
      c = 0.76 * Math.pow(1 + r, -0.52) * rv.pf * (M.level >= 3 ? 0.6 : 1);
    } else {
      c = baseCont(r) * rv.pf;
      if (rv.aggressor) c *= 1.3; // quien apostó continúa más ante una subida: ya ha mostrado fuerza
      if (rv.ipOver) c *= 1.05; // quien actúa después de ti en las calles siguientes defiende algo más ancho
      if (M.street === 'river') c *= 0.85; // en el river los rangos llegan debilitados (proyectos que no entraron) y se retiran más
    }
    const potAfter = M.P + (toEff - M.myBet) + x;
    if (rv.stack - x < 0.35 * potAfter) c *= 1.25; // comprometido con el bote
    // Suelo: un rango estrecho o que ya ha apostado siempre paga con sus manos de valor
    const floor = M.preflop ? (rv.unacted ? 0.012 : Math.min(0.9, 0.03 / Math.max(rv.pw, 0.03)))
      : Math.max(rv.aggressor ? (M.street === 'river' ? 0.4 : 0.3) : rv.hasLine ? 0.15 : 0.08, 0.5 * rv.vf);
    return clamp(c, floor, 0.97);
  }

  // Reacción de la mesa ante una apuesta/subida del héroe hasta `to`.
  // mExp = nº esperado de rivales que pagan (dado que alguien paga); `order` los lista de más a menos proclive.
  function responseTo(M, to) {
    let capTo = 0;
    for (const rv of M.rivals) capTo = Math.max(capTo, rv.stack + rv.bet);
    const toEff = Math.min(to, capTo);
    const A = Math.max(0, toEff - M.myBet);
    const r = A / Math.max(1, M.P);
    const shove = to >= M.maxTo;
    const cs = M.rivals.map((rv) => (rv.allIn ? 1 : payFrac(M, rv, toEff, r, shove)));
    const anyAllIn = M.rivals.some((rv) => rv.allIn);
    let fe = 1, k = 0;
    const act = [];
    M.rivals.forEach((rv, i) => { if (!rv.allIn) { fe *= 1 - cs[i]; k += cs[i]; act.push(i); } });
    if (anyAllIn) fe = 0; // quien está all-in no se retira
    const mExp = act.length ? clamp(fe < 1 ? k / (1 - fe) : 1, anyAllIn ? 0 : 1, act.length) : 0;
    const order = act.slice().sort((i, j) => cs[j] - cs[i]);
    const callOf = (i) => Math.max(0, Math.min(toEff - M.rivals[i].bet, M.rivals[i].stack));
    const lo = Math.floor(mExp);
    const sumCall = order.slice(0, lo).reduce((a, i) => a + callOf(i), 0) + (lo < order.length ? (mExp - lo) * callOf(order[lo]) : 0);
    return { A, toEff, r, cs, fe, mExp, order, callers: order.slice(0, Math.round(mExp)), sumCall };
  }

  // Equity contra el rango que paga, interpolada entre las calculadas (anchors) según A/P
  function eqCallAt(M, r) {
    const pts = M.anchors;
    if (!pts.length) return M.eq;
    if (r <= pts[0].r) return pts[0].r <= 0 ? pts[0].eqC : lerp(M.eq, pts[0].eqC, clamp(r / pts[0].r, 0, 1));
    for (let i = 1; i < pts.length; i++) {
      if (r <= pts[i].r) return lerp(pts[i - 1].eqC, pts[i].eqC, (r - pts[i - 1].r) / Math.max(1e-9, pts[i].r - pts[i - 1].r));
    }
    return pts[pts.length - 1].eqC;
  }

  // Las manos débiles realizan peor su equity (se cae el proyecto, hay que abandonar): hasta -40 % con equity nula
  // (preflop el recorte es menor: la jugabilidad de la mano ya se descuenta aparte)
  // Una mano con valor de showdown (pareja o dos cartas por encima del tablero) realiza mejor su equity: el recorte es 0,1 menor
  const weakAdj = (M, eqx) => Math.min(1, M.preflop ? 0.82 + 0.36 * eqx : 0.65 + 0.7 * eqx + (M.showdown ? 0.1 : 0));
  // Fracción de la equity que se cobra de verdad: todo en el river o cuando no quedan más apuestas (nada que realizar)
  const realized = (M, eqx, final) => (final || M.street === 'river' ? 1 : M.R * weakAdj(M, eqx));

  // Valor implícito: lo que una mano fuerte seguirá ganando en las calles siguientes (solo si quedan fichas y calles)
  const IMPL = { preflop: 0.7, flop: 0.6, turn: 0.5, river: 0 };
  // Coste esperado (en apuestas) de que quien continúa resube y toca retirarse; ante una resubida preflop (3-bet o más) es mayor
  const RERAISE = { preflop: 0.32, preflop3: 0.5, flop: 0.16, turn: 0.16 };
  // Se limita a ~4 botes: en botes pequeños no hay stack que extraer aunque queden muchas fichas
  const impliedValue = (M, eqx, remaining, potAfter) => IMPL[M.street] * Math.min(Math.max(0, remaining), 4 * potAfter) * Math.max(0, 2 * eqx - 1) * (M.ip ? 1 : 0.85);
  // Fichas que quedan detrás del rival más corto en cubrir: lo máximo que aún se puede jugar
  const remainingBehind = (M, hero, toEff, only) => {
    let rem = 0;
    M.rivals.forEach((rv, i) => { if (!only || only.includes(i)) rem = Math.max(rem, rv.stack - Math.max(0, toEff - rv.bet)); });
    return Math.min(hero, rem);
  };

  // EV (en fichas, respecto a retirarse) de cualquier acción del modelo
  function evalAction(M, type, to) {
    if (type === 'fold') return { ev: 0, fe: 0, eqC: 0 };
    const callAmt = Math.min(M.C, M.stack);
    if (type === 'check' || ((type === 'call' || !M.canRaise) && M.C <= 0)) {
      const rem = M.noMoreBets ? 0 : remainingBehind(M, M.stack, 0);
      return { ev: M.eq * realized(M, M.eq, M.noMoreBets) * M.P + 0.4 * impliedValue(M, M.eq, rem, M.P), fe: 0, eqC: M.eq };
    }
    if (type === 'call' || !M.canRaise) {
      const allIn = callAmt >= M.stack || M.noMoreBets;
      const rem = allIn ? 0 : remainingBehind(M, M.stack - callAmt, M.cur);
      return { ev: M.eq * realized(M, M.eq, allIn) * (M.P + callAmt) - callAmt + 0.6 * impliedValue(M, M.eq, rem, M.P + callAmt), fe: 0, eqC: M.eq };
    }
    to = clamp(Math.round(to === undefined ? M.minTo : to), M.minTo, M.maxTo);
    const raw = aggressiveEV(M, to);
    // Sobreapuestas enormes (más de 3 botes con stacks profundos): no se estima cómo pagan los rivales con fiabilidad
    // y arriesgar todo el stack por lo mismo no compensa en torneo, así que no se valoran por encima de la mejor apuesta normal.
    if ((to - M.myBet) / Math.max(1, M.P) > 3 && !(M.preflop && (M.stack + M.myBet) / M.bb <= 20)) {
      let ref = -Infinity;
      for (const rto of M.refTos) if (rto < to && (rto - M.myBet) / Math.max(1, M.P) <= 3) ref = Math.max(ref, aggressiveEV(M, rto).ev);
      if (ref > -Infinity && raw.ev > Math.max(ref, 0)) return Object.assign({}, raw, { ev: Math.max(ref, 0) });
    }
    return raw;
  }

  // EV de apostar/subir hasta `to` (sin el tope de sobreapuestas)
  function aggressiveEV(M, to) {
    const allIn = to >= M.maxTo;
    const rs = responseTo(M, to);
    const eqC = eqCallAt(M, rs.r);
    const R2 = allIn || M.street === 'river' ? 1 : Math.min(1, M.R * weakAdj(M, eqC) + (eqC > 0.5 ? 0.05 : 0));
    const pot = M.P + rs.A + rs.sumCall;
    const imp = allIn ? 0 : impliedValue(M, eqC, remainingBehind(M, M.stack - rs.A, rs.toEff, rs.callers), pot);
    // Quien paga a veces resube: con una mano débil eso cuesta la apuesta entera
    const rr = allIn || M.street === 'river' ? 0 : (RERAISE[M.preflop && M.level >= 2 ? 'preflop3' : M.street] || 0) * (1 - clamp((eqC - 0.4) / 0.35, 0, 1));
    const ev = rs.fe * M.P + (1 - rs.fe) * (eqC * R2 * pot - rs.A + imp - rr * rs.A);
    return { ev, fe: rs.fe, eqC, callers: rs.callers.length };
  }

  // Etiqueta en español de cualquier acción (opciones y jugadas libres)
  function describe(M, type, to) {
    const chips = fmtChips;
    if (type === 'fold') return 'Retirarse';
    if (type === 'check') return 'Pasar';
    if (type === 'call') return M.C >= M.stack ? 'Pagar ' + chips(M.stack) + ' (all-in)' : 'Pagar ' + chips(M.C);
    if (type === 'allin') return 'All-in ' + chips(M.stack);
    to = clamp(Math.round(to === undefined ? M.minTo : to), M.minTo, M.maxTo);
    if (to >= M.maxTo) return 'All-in ' + chips(M.stack);
    if (M.cur === 0) return 'Apostar ' + chips(to) + ' · ' + Math.round(((to - M.myBet) / Math.max(1, M.P)) * 100) + ' % bote';
    if (M.preflop) return 'Subir a ' + chips(to) + ' · ' + fmtNum(to / M.bb) + ' BB';
    return 'Subir a ' + chips(to) + ' · ' + fmtNum(to / M.cur) + '× la apuesta';
  }


  // Opciones que ofrece el coach (máx. 6, sin duplicados, ninguna mayor que all-in)
  function buildOptions(M) {
    const opts = [];
    const seen = new Set();
    const add = (key, type, to) => {
      const amount = type === 'fold' || type === 'check' ? 0 : type === 'call' ? Math.min(M.C, M.stack) : type === 'allin' ? M.stack : to - M.myBet;
      opts.push({ key, type, to: type === 'allin' ? M.maxTo : to, amount, label: describe(M, type, to) });
    };
    const unit = niceUnit(M.bb);
    const addRaise = (key, raw) => {
      let to = clamp(Math.round(raw / unit) * unit, M.minTo, M.maxTo);
      if (to >= M.maxTo || seen.has(to)) return false;
      seen.add(to);
      add(key, M.cur === 0 ? 'bet' : 'raise', to);
      return true;
    };
    const short = M.preflop && (M.stack + M.myBet) / M.bb <= 15;
    // Con pocas ciegas solo hay: retirarse/pasar, pagar, all-in y, como mucho, una subida pequeña (< 40 % del stack)
    if (M.C > 0) {
      add('fold', 'fold'); add('call', 'call');
      if (M.canRaise) {
        if (short) { if (M.cur * 2.5 - M.myBet < 0.4 * M.stack) addRaise('raise25', M.cur * 2.5); }
        else for (const [m, key] of M.preflop ? [[2.5, 'raise25'], [3, 'raise30']] : [[2.5, 'raise25'], [3.5, 'raise35']]) addRaise(key, M.cur * m);
        add('allin', 'allin');
      }
    } else {
      add('check', 'check');
      if (M.canRaise) {
        if (short) { if (3 * M.bb - M.myBet < 0.4 * M.stack) addRaise('raise30', 3 * M.bb); }
        else if (M.preflop) { addRaise('raise30', 3 * M.bb); addRaise('raise40', 4 * M.bb); }
        else for (const pc of [33, 66, 100]) addRaise('bet' + pc, M.myBet + (pc / 100) * M.P);
        add('allin', 'allin');
      }
    }
    return opts.slice(0, 6);
  }

  // Semilla estable a partir de la vista: la misma situación da siempre el mismo análisis
  function seedOf(view, seat) {
    let h = 2166136261 >>> 0;
    const mix = (v) => { h ^= (v | 0) + 0x9e3779b9; h = Math.imul(h, 16777619) >>> 0; };
    mix(view.handNo); mix(view.pot); mix((view.actions || []).length);
    for (const c of view.players[seat].hole || []) mix(c);
    for (const c of view.board || []) mix(c + 100);
    return h;
  }

  function analyze(view, seat, opts) {
    opts = opts || {};
    const iters = opts.iters || 3000;
    const rng = opts.rng || E.makeRng(seedOf(view, seat));
    const useProfiles = opts.useProfiles !== false;
    const me = view.players[seat];
    const hole = me.hole, board = view.board || [], bb = view.bb;
    const lg = legalOf(view, seat);
    const info = parseActions(view);
    const preflop = view.street === 'preflop';
    const rivals = liveRivals(view, seat);
    const nAlive = aliveCount(view);
    const used = new Uint8Array(52);
    for (const c of hole) used[c] = 1;
    for (const c of board) used[c] = 1;
    const cx = { view, info, nAlive, useProfiles, board, rng, used, sc: makeStrengthCache(board), thresholds: null };
    const specs = rivals.map((rv) => rivalSpec(cx, rv));

    // Fuerza ordenada de la muestra de cada rival (postflop) para fijar el umbral de "paga"
    const samples = new Map();
    if (board.length >= 3) for (const sp of specs) samples.set(sp, sampleRange(cx, sp, 140));
    cx.thresholds = (sp, c) => { const arr = samples.get(sp).proxies; return arr.length ? arr[Math.min(arr.length - 1, Math.floor(c * arr.length))] : -1; };
    for (const sp of specs) {
      const smp = samples.get(sp);
      const prefWidth = sp.unacted ? sp.max : sp.max - sp.min;
      sp.width = Math.round(prefWidth * (smp ? smp.meanW : 1) * 1000) / 1000;
      sp.valueFrac = smp ? smp.valueFrac : 0;
    }

    // Preflop, quienes aún no han actuado solo entrarán a veces: se calcula la equity contra los que ya están dentro
    // y se recorta un 25 % por cada rival que se espera que entre (ponderado por su probabilidad de entrar).
    const acted = specs.filter((sp) => !sp.unacted), behind = specs.filter((sp) => sp.unacted);
    const useActed = preflop && acted.length > 0 && behind.length > 0;
    const asOpp = (sp) => ({ min: sp.min, max: sp.max, weight: sp.weight || undefined });
    let eqRes = rivals.length
      ? E.equity({ hero: hole, board, opps: (useActed ? acted : specs).map(asOpp), iters, rng })
      : { win: 1, tie: 0, equity: 1 };
    if (useActed) {
      const enter = (sp) => (info.pre.raises > 0 ? clamp(sp.c0 * sp.pf, 0, 1) : sp.pos === 'BB' ? 1 : sp.pos === 'SB' ? 0.5 : 0.3);
      const k = behind.reduce((a, sp) => a * (1 - 0.25 * enter(sp)), 1);
      eqRes = { win: eqRes.win * k, tie: eqRes.tie * k, equity: eqRes.equity * k, iters: eqRes.iters };
    }
    const eq = eqRes.equity;

    const ip = inPosition(view, seat, rivals);
    const position = positionName(view, seat);
    const M = {
      seat, pos: position, street: view.street, preflop, bb, P: view.pot, C: lg.toCall, stack: me.stack, myBet: lg.myBet, cur: lg.currentBet,
      minTo: lg.minTo, maxTo: lg.maxTo, canRaise: lg.canRaise && rivals.some((r) => !r.allIn && r.stack > 0),
      level: info.pre.raises + 1, hf: clamp(Math.sqrt(((OPEN_BASE[position] || 0.2) * tableMult(nAlive)) / 0.22), 0.75, 1.2), eq, ip, R: 1, noMoreBets: rivals.every((r) => r.allIn || r.stack <= 0),
      rivals: specs.map((sp) => ({ seat: sp.seat, ipOver: seatOrd(view, sp.seat) > seatOrd(view, seat), stack: sp.stack, bet: sp.bet, allIn: sp.allIn, unacted: sp.unacted, aggressor: sp.aggressor, c0: sp.c0, pf: sp.pf, pos: sp.pos, pw: sp.max - sp.min, hasLine: !!sp.weight, vf: sp.valueFrac || 0 })),
      anchors: [], refTos: [],
    };
    // Valor de showdown: pareja (o mejor) con las cartas propias, o las dos cartas propias por encima de todo el tablero
    const strengthNow = E.strengthInfo(hole, board);
    const topBoard = board.length ? Math.max(...board.map((c) => c >> 2)) : 99;
    M.showdown = !preflop && (strengthNow.made >= 1 || (hole[0] >> 2 > topBoard && hole[1] >> 2 > topBoard));
    M.R = realization(M, ip, position);
    if (preflop) M.R = Math.min(0.98, M.R * playability(hole));

    const options = buildOptions(M);
    M.refTos = options.filter((o) => o.type === 'bet' || o.type === 'raise').map((o) => o.to);
    // Equity contra el rango que paga cada tamaño (una vez por opción agresiva). Si se espera un nº fraccionario de
    // rivales que pagan (p. ej. 1,6), se mezclan las equities contra uno y contra dos para no sesgar el resultado.
    const subIters = Math.max(500, Math.round(iters * 0.8));
    const anchors = [];
    for (const o of options) {
      if (o.type !== 'bet' && o.type !== 'raise' && o.type !== 'allin') continue;
      const rs = responseTo(M, o.to);
      const eqVs = (m) => {
        const set = rs.order.slice(0, m);
        const opps = [];
        specs.forEach((sp, i) => { if (sp.allIn) opps.push(asOpp(sp)); else if (set.includes(i)) opps.push(paySpec(cx, sp, rs.cs[i])); });
        return opps.length ? E.equity({ hero: hole, board, opps, iters: subIters, rng }).equity : eq;
      };
      let eqC = eq;
      if (rs.mExp > 0 || specs.some((sp) => sp.allIn)) {
        const lo = Math.floor(rs.mExp), frac = rs.mExp - lo;
        eqC = frac < 0.15 ? eqVs(lo) : frac > 0.85 ? eqVs(lo + 1) : (1 - frac) * eqVs(lo) + frac * eqVs(lo + 1);
      }
      anchors.push({ r: rs.r, eqC });
    }
    anchors.sort((a, b) => a.r - b.r);
    M.anchors = anchors.filter((a, i) => i === 0 || a.r - anchors[i - 1].r > 1e-9);

    let best = null;
    for (const o of options) {
      const res = evalAction(M, o.type, o.to);
      o.ev = res.ev; o.evBB = res.ev / bb;
      if (o.type === 'bet' || o.type === 'raise' || o.type === 'allin') { o.fe = Math.round(res.fe * 1000) / 1000; o.eqCall = Math.round(res.eqC * 1000) / 1000; }
      if (!best || o.ev > best.ev + 1e-9) best = o;
    }

    // Mano, proyectos y outs
    const strength = E.strengthInfo(hole, board);
    const cls = E.classOf(hole[0], hole[1]);
    const handName = preflop ? cls + ' · top ' + Math.max(1, Math.round(E.TOP_PCT[cls] * 100)) + ' %' : strength.name;
    let outs = null;
    if (board.length === 3 || board.length === 4) {
      const o = E.outs(hole, board);
      if (o.count > 0) outs = { count: o.count, cards: o.cards, byCategory: o.byCategory, probRiver: E.outsProbability(o.count, board.length, true), probNext: E.outsProbability(o.count, board.length, false) };
    }
    const potOdds = lg.toCall > 0 ? lg.toCall / (view.pot + lg.toCall) : 0;
    // Equity que se cobra de verdad al pagar (posición, proyectos que no llegan, calles por jugar): la que se compara con la necesaria
    const realEquity = eq * realized(M, eq, M.noMoreBets || lg.toCall >= me.stack);

    const an = {
      seat, street: view.street, hole: hole.slice(), board: board.slice(), pot: view.pot, toCall: lg.toCall, stack: me.stack, bb, position, oppCount: rivals.length,
      equity: eq, realEquity, win: eqRes.win, tie: eqRes.tie, potOdds, requiredEquity: potOdds, handName, strength,
      outs, draws: { flushDraw: strength.flushDraw, oesd: strength.oesd, gutshot: strength.gutshot },
      options, bestKey: best ? best.key : null, bestEV: best ? best.ev : 0,
      ranges: specs.map((sp) => ({ seat: sp.seat, name: sp.name, desc: sp.desc, width: sp.width })),
      notes: [], model: M,
    };
    an.notes = buildNotes(an, specs, ip);
    return an;
  }

  // EV de cualquier acción {type, to?} sobre un análisis (también tamaños libres)
  function evOfAction(an, action) {
    const M = an.model;
    let type = action.type, to = action.to;
    if (type === 'allin') to = M.maxTo;
    if ((type === 'bet' || type === 'raise') && to === undefined) to = M.minTo;
    if (type === 'bet' || type === 'raise') type = M.cur === 0 ? 'bet' : 'raise';
    const res = evalAction(M, type, to);
    return { ev: res.ev, evBB: res.ev / M.bb };
  }
  const labelOf = (an, action) => describe(an.model, action.type === 'bet' || action.type === 'raise' ? (an.model.cur === 0 ? 'bet' : 'raise') : action.type, action.type === 'allin' ? an.model.maxTo : action.to);

  // --- Notas en español (2–4 frases que coinciden con los números del análisis) ---
  const lowerFirst = (t) => t.charAt(0).toLowerCase() + t.slice(1);
  const shortLabel = (o) => o.label.split(' · ')[0];
  const evTxt = (o) => (o.evBB < 0 ? '−' : '') + fmtBB(o.evBB);
  function buildNotes(an, specs, ip) {
    const M = an.model, notes = [];
    const inHand = specs.filter((sp) => !sp.unacted).length;
    const rivalsTxt = M.preflop && inHand > 0 && inHand < an.oppCount ? (inHand === 1 ? 'el rival que ya ha actuado' : inHand + ' rivales que ya han actuado') + ' (y los que puedan entrar detrás)' : an.oppCount === 1 ? '1 rival' : an.oppCount + ' rivales';
    const eqTxt = fmtPct(an.equity, 1);
    const best = an.options.find((o) => o.key === an.bestKey);
    const pass = an.options.find((o) => o.type === 'call' || o.type === 'check');
    // 1) Equity frente al precio
    if (an.toCall > 0) {
      // La equity bruta no se cobra entera (posición, proyectos que no llegan, calles por jugar): el veredicto usa la que realizas de verdad
      const cash = an.realEquity;
      const gap = cash - an.requiredEquity, rawGap = an.equity - an.requiredEquity;
      let verdict;
      if (gap >= 0.02) verdict = ': el precio sale a tu favor.';
      else if (gap > -0.02) verdict = ': estás justo en el límite.';
      else if (rawGap >= 0.02) verdict = ': sobre el papel te alcanza, pero ' + (M.ip ? 'sin ver todas las calles' : 'fuera de posición') + ' cobras solo ≈ ' + fmtPct(cash, 1) + ' de esa equity y el precio no compensa.';
      else verdict = ': el precio no compensa.';
      notes.push('Pot odds: pagas ' + fmtChips(Math.min(an.toCall, an.stack)) + ' para ganar ' + fmtChips(an.pot) + ', así que necesitas ' + fmtPct(an.requiredEquity, 1) + ' de equity y tienes ' + eqTxt + ' contra ' + rivalsTxt + verdict);
    } else {
      notes.push('Nadie ha apostado: tu equity es ' + eqTxt + ' contra ' + rivalsTxt + ' (' + an.handName + ').');
    }
    // 2) Outs: regla del 2 y del 4
    const s = an.strength;
    if (an.outs && (s.flushDraw || s.oesd || s.gutshot || (s.made <= 1 && an.outs.count >= 3))) {
      const n = an.outs.count, flop = an.board.length === 3;
      // Desglose por mano que se liga (si es una sola, basta con nombrarla)
      const OUT_NAME = { 1: 'pareja alta', 3: 'trío', 4: 'escalera', 5: 'color', 6: 'full', 7: 'póker', 8: 'escalera de color' };
      const by = an.outs.byCategory || {};
      const kinds = Object.keys(by).filter((k) => OUT_NAME[k]);
      const parts = kinds.length === 1 ? [OUT_NAME[kinds[0]]] : kinds.map((k) => by[k] + ' de ' + OUT_NAME[k]);
      notes.push('Tienes ' + n + ' outs' + (parts.length ? ' (' + parts.join(' y ') + ')' : '') + '. ' + (flop
        ? 'Regla del 4 con dos cartas por venir: ' + n + ' × 4 = ' + n * 4 + ' % de ligar (exacto: ' + fmtPct(an.outs.probRiver, 1) + ').'
        : 'Regla del 2 con una carta por venir: ' + n + ' × 2 = ' + n * 2 + ' % de ligar (exacto: ' + fmtPct(an.outs.probNext, 1) + ').'));
    }
    // 3) Por qué gana la mejor opción
    if (best) {
      // la mejor jugada agresiva con la que comparar (la normal antes que el all-in)
      const aggs = an.options.filter((o) => o.fe !== undefined);
      const aggBest = aggs.filter((o) => o.type !== 'allin').sort((a, b) => b.ev - a.ev)[0] || aggs[0];
      if (best.type === 'fold') {
        const alt = an.options.filter((o) => o.key !== 'fold').sort((a, b) => b.ev - a.ev)[0];
        const tiny = alt && Math.abs(alt.evBB) < 0.1;
        notes.push(tiny ? 'Retirarse es lo mejor, aunque por muy poco: ' + lowerFirst(shortLabel(alt)) + ' rinde ' + (alt.evBB < 0 ? '−' : '') + fmtBB(alt.evBB, 2) + ' de media.'
          : 'Retirarse es lo mejor: ' + (alt ? 'la alternativa menos mala (' + shortLabel(alt) + ') pierde ' + fmtBB(Math.abs(alt.evBB)) : 'seguir cuesta fichas') + ' de media.');
      } else if (best.type === 'call' || best.type === 'check') {
        let why = '';
        if (aggBest) why = aggBest.eqCall < an.equity - 0.04 ? ': si te pagan, tu equity baja a ' + fmtPct(aggBest.eqCall, 0) + ' porque pagan con lo mejor de su rango'
          : aggBest.fe < 0.25 ? ': casi nadie se retira (' + fmtPct(aggBest.fe, 0) + ') y no ganas más por apostar' : ': arriesgas más fichas de las que ganas';
        notes.push((best.type === 'call' ? 'Pagar' : 'Pasar') + ' rinde ' + evTxt(best) + (aggBest ? ' y supera a ' + lowerFirst(shortLabel(aggBest)) + ' (' + evTxt(aggBest) + ')' + why : '') + '.');
      } else {
        notes.push(shortLabel(best) + ' rinde ' + evTxt(best) + (pass ? ' frente a ' + evTxt(pass) + ' de ' + (pass.type === 'call' ? 'pagar' : 'pasar') : '') + ': se retiran ' + fmtPct(best.fe, 0) + ' de las veces y, si te pagan, tu equity es ' + fmtPct(best.eqCall, 0) + '.');
      }
    }
    // 4) Contexto: quién apuesta, posición o profundidad
    const hot = specs.find((sp) => sp.aggressor);
    const behind = specs.filter((sp) => sp.unacted).length;
    if (hot) notes.push('Rango estimado de ' + hot.name + ': ' + lowerFirst(hot.desc) + '.');
    else if (M.preflop && behind) notes.push('Estás en ' + an.position + ' y quedan ' + (behind === 1 ? '1 jugador' : behind + ' jugadores') + ' por hablar después de ti.');
    else if (!M.preflop && an.oppCount) notes.push(ip ? 'Actúas en posición: ves lo que hacen los rivales antes de decidir y realizas mejor tu equity.' : 'Estás fuera de posición: realizas peor tu equity y por eso el modelo la recorta.');
    else notes.push('Con ' + fmtNum((an.stack + M.myBet) / an.bb, 0) + ' BB efectivas, cada ficha cuenta.');
    return notes.slice(0, 4);
  }

  PK.AI = { PROFILES, DIFFICULTIES, makeBots, decide, analyze, evOfAction, observedProfile, labelOf, positionName, legalOf, MIN_HANDS_GUESS };
  if (typeof module !== 'undefined' && module.exports) module.exports = PK.AI;
})(typeof window !== 'undefined' ? window : globalThis);
