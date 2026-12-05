/* Mesa Final — coach.js
 * Registro de decisiones del héroe (comparadas con la jugada de mayor EV de ai.js), informe final y estadísticas globales.
 * No toca el DOM. Depende de PK.AI (evOfAction, labelOf) solo al ejecutar.
 */
(function (root) {
  'use strict';
  const PK = (root.PK = root.PK || {});
  if (!PK.Engine && typeof require === 'function') require('./engine.js');
  if (!PK.AI && typeof require === 'function') require('./ai.js');

  // ---------- Utilidades ----------
  const clamp = (x, lo, hi) => (x < lo ? lo : x > hi ? hi : x);
  const round = (x, d = 0) => { const k = 10 ** d; return Math.round(x * k) / k; };
  const sum = (arr, f) => arr.reduce((a, x) => a + (f ? f(x) : x), 0);
  const fmtChips = (n) => { const v = Math.round(n); return (v < 0 ? '−' : '') + String(Math.abs(v)).replace(/\B(?=(\d{3})+(?!\d))/g, '.'); };
  const fmtPct = (x, d = 0) => (x * 100).toFixed(d).replace('.', ',') + ' %';
  const fmtBB = (x, d = 1) => (x < 0 ? '−' : '') + Math.abs(x).toFixed(d).replace('.', ',') + ' BB';
  const toMs = (t) => (typeof t === 'number' ? t : t instanceof Date ? t.getTime() : Date.parse(t));
  const dropUndef = (o) => { for (const k of Object.keys(o)) if (o[k] === undefined) delete o[k]; return o; };
  const AGGRESSIVE = new Set(['bet', 'raise', 'allin']);
  const STREETS = ['preflop', 'flop', 'turn', 'river'];
  const ACTIONS = ['fold', 'check', 'call', 'bet', 'raise', 'allin'];

  // Fracción del premio por puesto (la de game.js si está cargado)
  function prizeTable(n) {
    if (PK.Game && PK.Game.prizeTable) return PK.Game.prizeTable(n);
    return n <= 3 ? [1] : n <= 6 ? [0.65, 0.35] : [0.5, 0.3, 0.2];
  }

  // ---------- Fugas ----------
  const LEAKS = {
    fold_too_much: { label: 'Te retiras demasiado', tip: 'Antes de retirarte compara tu equity con la que necesitas (pot odds). Si te sobra, paga o sube: tirar manos con EV positivo te cuesta fichas cada vez.' },
    call_too_loose: { label: 'Pagas sin equity suficiente', tip: 'Cuenta tus outs y calcula el precio antes de pagar. Si no llegas a la equity necesaria y no hay implícitas claras, retirarse es gratis.' },
    missed_value: { label: 'Pierdes valor con manos fuertes', tip: 'Con una mano fuerte apuesta o sube: pasar o pagar deja que los rivales vean cartas gratis y se llevan el valor que te corresponde.' },
    over_bluff: { label: 'Faroleas con EV negativo', tip: 'Un farol necesita que se retiren con la frecuencia suficiente. Contra rivales que pagan mucho o ya han mostrado fuerza, guárdalo.' },
    passive_draw: { label: 'Juegas los proyectos demasiado pasivos', tip: 'Con proyectos fuertes la agresión gana por dos vías: se retiran a veces y, si pagan, aún tienes outs. Pagar sin más desaprovecha la primera.' },
    bad_sizing: { label: 'Tamaños de apuesta mejorables', tip: 'La jugada era correcta pero el tamaño no. Apuesta lo bastante para cobrar a las manos que pagan y no tanto como para que solo paguen las mejores.' },
    preflop_loose: { label: 'Entras con demasiadas manos', tip: 'Preflop cada mano marginal fuera de posición pierde fichas a la larga. Ajusta tu rango a la posición y al tamaño de la subida.' },
    preflop_tight: { label: 'Preflop demasiado cerrado', tip: 'Estás tirando manos que tenían EV positivo. Abre más desde posición tardía y defiende tus ciegas contra aperturas pequeñas.' },
  };

  // Una nota con pocas decisiones no significa nada: por debajo de este mínimo el informe es provisional y no cuenta en las medias.
  const MIN_DECISIONS = 20;
  // Retirarse siempre no es jugar: con VPIP por debajo del 8 % (tras 12 manos como mínimo) la nota no pasa de E
  const PASSIVE_VPIP = 0.08, PASSIVE_MIN_HANDS = 12, PASSIVE_CAP = 49;

  // ---------- Nota ----------
  const GRADES = [
    [90, 'A+', 'Juego de mesa final: casi todas tus decisiones fueron las de mayor EV.'],
    [80, 'A', 'Torneo muy sólido: pocos errores y de poco coste.'],
    [70, 'B', 'Buen nivel: juegas con criterio y tienes algunas fugas que pulir.'],
    [60, 'C', 'Torneo correcto pero irregular: hay errores repetidos que te cuestan fichas.'],
    [50, 'D', 'Queda trabajo: revisa tus errores más caros y las fugas de abajo.'],
    [-Infinity, 'E', 'Muchas decisiones costosas: empieza por las pot odds y por no regalar fichas preflop.'],
  ];
  function grade(score) {
    const s = Number.isFinite(score) ? score : 0;
    const g = GRADES.find((x) => s >= x[0]);
    return { letter: g[1], verdict: g[2] };
  }

  // ---------- Clasificación de errores ----------
  // Tolerancia del contrato: máx(0,1 BB, 2 % del bote). Entre tamaños de apuesta se admite además un 20 % del EV óptimo.
  function classify(an, chosenType, bestOpt, chosenEV, bestEV) {
    const pre = an.street === 'preflop';
    const drawing = !!an.strength && an.strength.made <= 1 && (an.strength.draw >= 2 || an.strength.flushDraw || an.strength.oesd);
    const bestType = bestOpt.type;
    if (chosenType === 'fold') return pre ? 'preflop_tight' : 'fold_too_much';
    if (AGGRESSIVE.has(chosenType)) {
      if (AGGRESSIVE.has(bestType)) return 'bad_sizing';
      // Preflop, subir cuando lo mejor era retirarse es entrar con demasiadas manos, no un farol. Un farol postflop solo es fuga si de verdad pierde fichas
      if (pre) return chosenEV < 0 ? 'preflop_loose' : null;
      return chosenEV < 0 ? 'over_bluff' : null;
    }
    // pasivo (pasar o pagar) cuando había algo mejor
    if (bestType === 'fold') return pre ? 'preflop_loose' : 'call_too_loose';
    if (AGGRESSIVE.has(bestType)) {
      if (drawing) return 'passive_draw';
      // Con una mano fuerte es valor perdido; con una débil la jugada agresiva era un robo o un farol y no hay fuga que nombrar
      return an.equity >= 0.55 || (an.strength && an.strength.made >= 3) ? 'missed_value' : null;
    }
    return chosenEV < 0 ? (pre ? 'preflop_loose' : 'call_too_loose') : null;
  }
  // Explicación corta, con los números del análisis
  function explain(leak, d, an) {
    const eq = fmtPct(d.equity, 0), need = fmtPct(d.potOdds, 0);
    const loss = fmtBB(d.evLossBB), chosen = d.chosen.label, best = d.bestLabel;
    const bestEV = fmtBB(d.bestEV / d.bb), chosenEV = fmtBB(d.chosenEV / d.bb);
    switch (leak) {
      case 'fold_too_much': return (d.equity >= d.potOdds ? 'Te retiraste con ' + eq + ' de equity frente a ' + need + ' necesario: ' : 'Aunque tu equity (' + eq + ') no llegaba a la necesaria (' + need + '), con tus implícitas y el valor de la agresión ') + best + ' rendía ' + bestEV + ' frente a 0 de retirarse.';
      case 'preflop_tight': return an.handName + ' desde ' + an.position + ' tenía EV positivo: ' + best + ' rendía ' + bestEV + '. Retirarte lo dejó en 0.';
      case 'preflop_loose': return an.handName + ' desde ' + an.position + ' no compensaba: ' + chosen + ' rinde ' + chosenEV + ' de media y retirarse era lo mejor.';
      case 'call_too_loose': return d.equity >= d.potOdds
        ? 'Tu equity (' + eq + ') superaba la necesaria (' + need + '), pero sin posición ni implícitas no la cobras entera: ese pago rinde ' + chosenEV + ' de media.'
        : 'Pagaste con ' + eq + ' de equity cuando necesitabas ' + need + ': ese pago rinde ' + chosenEV + ' de media.';
      case 'missed_value': return 'Con ' + eq + ' de equity, ' + best + ' rendía ' + bestEV + ' frente a ' + chosenEV + ' de ' + chosen.split(' ')[0].toLowerCase() + '.';
      case 'passive_draw': return 'Con un proyecto fuerte, ' + best + ' rendía ' + bestEV + ': gana cuando se retiran y mantiene tus outs cuando pagan. Ir pasivo rinde ' + chosenEV + '.';
      case 'over_bluff': return chosen + ' rinde ' + chosenEV + ' de media; lo mejor era ' + best + ' (' + bestEV + ').';
      case 'bad_sizing': return 'La idea era buena pero el tamaño no: ' + best + ' rendía ' + bestEV + ' y tu jugada ' + chosenEV + '.';
      default: return best + ' rendía ' + bestEV + ' frente a ' + chosenEV + ' de ' + chosen + '.';
    }
  }

  // ---------- Sesión ----------
  class Session {
    constructor(opts) {
      opts = opts || {};
      this.difficulty = opts.difficulty === undefined ? null : opts.difficulty;
      this.coachMode = opts.coachMode || 'siempre';
      this.hiddenProfiles = !!opts.hiddenProfiles;
      this.numPlayers = opts.numPlayers || 0;
      this.startStack = opts.startStack || 0;
      this.startBB = opts.startBB || 0;
      this.blindSpeed = opts.blindSpeed || null;
      this.startedAt = opts.startedAt === undefined ? new Date().toISOString() : opts.startedAt;
      this.decisions = [];
      this.hintsUsed = 0;
      this.hintPending = false;
    }
    // El jugador ha pedido consejo en la decisión actual
    markHint() { this.hintPending = true; }

    // Compara la jugada real con la óptima del análisis y la registra. action = {type, to?}
    recordDecision(analysis, action, state) {
      const AI = PK.AI;
      const an = analysis, M = an.model, bb = an.bb;
      // Normaliza la acción a una de las del modelo (bet/raise equivalentes, pagar sin apuesta = pasar)
      let type = action.type, to = action.to;
      if (type === 'call' && M.C <= 0) type = 'check';
      if (type === 'bet' || type === 'raise') {
        if (to === undefined || to === null) to = M.minTo;
        to = clamp(Math.round(to), M.minTo, M.maxTo);
        type = to >= M.maxTo ? 'allin' : M.cur === 0 ? 'bet' : 'raise';
      }
      if (type === 'allin') to = M.maxTo;
      const norm = { type, to };
      const matched = an.options.find((o) => o.type === type && (to === undefined || o.to === undefined || o.to === to));
      const chosenEV = matched ? matched.ev : AI.evOfAction(an, norm).ev;
      const chosenLabel = matched ? matched.label : AI.labelOf(an, norm);
      const bestOpt = an.options.find((o) => o.key === an.bestKey) || an.options[0];
      const bestEV = Math.max(an.bestEV, chosenEV);
      let tol = Math.max(0.1 * bb, 0.02 * an.pot);
      if (AGGRESSIVE.has(type) && AGGRESSIVE.has(bestOpt.type)) tol = Math.max(tol, 0.2 * Math.max(0, bestEV)); // el tamaño exacto es opinable
      const correct = chosenEV >= bestEV - tol;
      const evLoss = correct ? 0 : bestEV - chosenEV;
      const leak = correct ? null : classify(an, type, bestOpt, chosenEV, bestEV);
      const d = {
        handNo: state && state.handNo !== undefined ? state.handNo : 0,
        level: state && state.level !== undefined ? state.level : 0,
        bb, street: an.street, position: an.position, hole: an.hole.slice(), board: an.board.slice(), pot: an.pot, toCall: an.toCall,
        stackBB: round(an.stack / bb, 1), equity: round(an.equity, 4), potOdds: round(an.potOdds, 4),
        chosen: dropUndef({ type, to, label: chosenLabel }),
        chosenEV: round(chosenEV, 2), bestEV: round(bestEV, 2), bestLabel: bestOpt.label, bestType: bestOpt.type,
        evLoss: round(evLoss, 2), evLossBB: round(evLoss / bb, 3), correct, leak, hintUsed: this.hintPending,
        options: an.options.map((o) => dropUndef({ key: o.key, type: o.type, to: o.to, label: o.label, ev: round(o.ev, 2), evBB: round(o.evBB, 3) })),
        table: tableSnapshot(state),
      };
      d.chosenEVBB = round(chosenEV / bb, 3);
      d.bestEVBB = round(bestEV / bb, 3);
      d.why = correct ? '' : explain(leak, d, an);
      if (this.hintPending) this.hintsUsed++;
      this.hintPending = false;
      this.decisions.push(d);
      return d;
    }

    toJSON() { return JSON.parse(JSON.stringify(Object.assign({}, this))); }
    static fromJSON(obj) {
      const s = new Session(obj || {});
      Object.assign(s, JSON.parse(JSON.stringify(obj || {})));
      if (!Array.isArray(s.decisions)) s.decisions = [];
      return s;
    }
  }

  // ---------- Informe ----------
  const rate = (a, b) => (b > 0 ? a / b : 0);
  const afOf = (bets, calls) => (calls > 0 ? Math.min(10, bets / calls) : bets > 0 ? 10 : 0);
  function styleOf(st) {
    st = st || {};
    const hands = st.hands || 0;
    return { vpip: rate(st.vpip || 0, hands), pfr: rate(st.pfr || 0, hands), af: afOf(st.postBets || 0, st.postCalls || 0), wtsd: rate(st.wtsd || 0, st.sawFlop || 0), wsd: rate(st.wsd || 0, st.wtsd || 0), hands };
  }
  const bucket = () => ({ n: 0, correct: 0, evLossBB: 0 });
  function downsample(points, max) {
    if (points.length <= max) return points;
    const out = [];
    for (let i = 0; i < max; i++) out.push(points[Math.round((i * (points.length - 1)) / (max - 1))]);
    return out;
  }
  // Margen de la jugada elegida sobre la mejor alternativa (para "mejores jugadas")
  function margin(d) {
    const others = d.options.filter((o) => !(o.type === d.chosen.type && (o.to === undefined || o.to === d.chosen.to)));
    if (!others.length) return 0;
    return (d.chosenEV - Math.max(...others.map((o) => o.ev))) / d.bb;
  }
  // Instantánea compacta de la mesa en el momento de decidir (para repasar el error viendo quién había y qué hizo).
  // seats: n nombre, pos posición, st stack, b apuesta en la calle, f retirado, ai all-in, o eliminado, ih en la mano, pr perfil visible.
  // acts: [asiento, calle (p/f/t/r), tipo, fichas añadidas, apuesta total, all-in]
  function tableSnapshot(v) {
    if (!v || !Array.isArray(v.players)) return null;
    const pos = (i) => { try { return (PK.Game && PK.Game.positionName && PK.Game.positionName(v, i)) || ''; } catch (e) { return ''; } };
    return {
      v: 1, button: v.button, bb: v.bb, street: v.street,
      seats: v.players.map((p, i) => dropUndef({ n: p.name, pos: pos(i), st: p.stack, b: p.bet || 0, f: p.folded ? 1 : 0, ai: p.allIn ? 1 : 0, o: p.out ? 1 : 0, ih: p.inHand ? 1 : 0, pr: p.profile || undefined })),
      acts: (v.actions || []).map((a) => [a.seat, (a.street || 'p')[0], a.type, a.amount || 0, a.to || 0, a.allIn ? 1 : 0]),
    };
  }
  const slim = (d, margins) => Object.assign({}, d, margins ? { marginBB: round(margin(d), 2) } : {});

  function buildReport(finalState, session, meta) {
    meta = meta || {};
    const decs = session.decisions || [];
    const players = finalState.players || [];
    const hero = players[finalState.heroSeat || 0] || players[0] || {};
    const numPlayers = session.numPlayers || finalState.numPlayers || players.length;
    const abandoned = !!meta.abandoned;
    const place = abandoned ? finalState.remaining || numPlayers : finalState.heroPlace || finalState.remaining || numPlayers;
    const won = !abandoned && place === 1;
    const table = prizeTable(numPlayers);
    const prizeShare = abandoned ? 0 : table[place - 1] || 0;
    const startedMs = toMs(session.startedAt), endedMs = meta.endedAt !== undefined ? toMs(meta.endedAt) : Date.now();

    const n = decs.length, correct = decs.filter((d) => d.correct).length;
    const accuracy = rate(correct, n);
    const evLossTotal = sum(decs, (d) => d.evLoss), evLossBB = sum(decs, (d) => d.evLossBB);
    const evLossPer100 = n ? (evLossBB / n) * 100 : 0;
    const style = styleOf(hero.stats);
    const provisional = n < MIN_DECISIONS;
    const passive = !provisional && style.hands >= PASSIVE_MIN_HANDS && style.vpip < PASSIVE_VPIP;
    let score = n ? clamp(Math.round(100 * (0.5 * accuracy + 0.5 * Math.exp(-evLossPer100 / 90))), 0, 100) : 0;
    if (passive) score = Math.min(score, PASSIVE_CAP);
    let g;
    if (!n) g = { letter: 'E', verdict: 'Sin decisiones registradas: juega unas cuantas manos para que el coach pueda valorarte.' };
    else if (provisional) g = { letter: '—', verdict: 'Muestra corta: con solo ' + n + (n === 1 ? ' decisión' : ' decisiones') + ' la nota no es fiable. Con ' + MIN_DECISIONS + ' o más cuenta en tus medias.' };
    else if (passive) g = { letter: grade(score).letter, verdict: 'Has jugado muy pocas manos (VPIP ' + fmtPct(style.vpip, 0) + '): retirarte siempre solo funciona si los demás se eliminan solos. La nota queda limitada.' };
    else g = grade(score);

    const byStreet = {}, byAction = {};
    STREETS.forEach((k) => { byStreet[k] = bucket(); });
    ACTIONS.forEach((k) => { byAction[k] = bucket(); });
    const leakMap = {};
    for (const d of decs) {
      for (const b of [byStreet[d.street], byAction[d.chosen.type]]) if (b) { b.n++; if (d.correct) b.correct++; b.evLossBB += d.evLossBB; }
      if (d.leak) { const l = leakMap[d.leak] || (leakMap[d.leak] = { count: 0, evLossBB: 0 }); l.count++; l.evLossBB += d.evLossBB; }
    }
    [byStreet, byAction].forEach((m) => Object.values(m).forEach((b) => { b.evLossBB = round(b.evLossBB, 2); }));
    const leaks = Object.keys(leakMap).map((key) => ({ key, label: LEAKS[key].label, tip: LEAKS[key].tip, count: leakMap[key].count, evLossBB: round(leakMap[key].evLossBB, 2) }))
      .sort((a, b) => b.evLossBB - a.evLossBB);

    const topMistakes = decs.filter((d) => !d.correct).sort((a, b) => b.evLossBB - a.evLossBB).slice(0, 5).map((d) => slim(d));
    // Mejores jugadas: aciertos con mucho EV en juego (retiradas y pagos difíciles, o apuestas con ventaja clara)
    const bestPlays = decs.filter((d) => d.correct && d.options.length > 1 && (d.toCall > 0 || AGGRESSIVE.has(d.chosen.type)))
      .map((d) => ({ d, m: margin(d) * (d.toCall > 0 && !AGGRESSIVE.has(d.chosen.type) ? 1.25 : 1) }))
      .filter((x) => x.m >= 1).sort((a, b) => b.m - a.m).slice(0, 3).map((x) => slim(x.d, true));

    const opponents = buildOpponents(finalState, hero, place);
    let reading = null;
    if (session.hiddenProfiles) {
      const guesses = meta.guesses || {};
      const real = {};
      opponents.forEach((o) => { real[o.seat] = o.profile; });
      const total = opponents.length;
      const guessed = opponents.filter((o) => guesses[o.seat]).length;
      reading = { guesses: Object.assign({}, guesses), correct: opponents.filter((o) => guesses[o.seat] && guesses[o.seat] === real[o.seat]).length, total, guessed };
    }

    const hist = (finalState.heroStackHistory || []).map((p) => ({ handNo: p.handNo, stack: p.stack }));
    const report = {
      id: meta.id || 'mf' + startedMs.toString(36) + '-' + (Math.abs((n * 7919 + (hero.stats ? hero.stats.hands : 0) * 104729 + (finalState.handNo || 0) * 1299709) | 0)).toString(36),
      version: 1,
      startedAt: new Date(startedMs).toISOString(), endedAt: new Date(endedMs).toISOString(),
      durationSec: Math.max(0, Math.round((endedMs - startedMs) / 1000)),
      difficulty: session.difficulty, coachMode: session.coachMode, hiddenProfiles: !!session.hiddenProfiles,
      numPlayers, startStack: session.startStack, startBB: session.startBB, blindSpeed: session.blindSpeed,
      place, won, itm: prizeShare > 0, prizeShare, abandoned,
      handsPlayed: hero.stats && hero.stats.hands ? hero.stats.hands : finalState.handNo || 0,
      decisions: n, correct, accuracy: round(accuracy, 4), evLossTotal: round(evLossTotal, 2), evLossBB: round(evLossBB, 2), evLossPer100: round(evLossPer100, 2),
      score, grade: g, verdict: g.verdict, provisional, passive,
      byStreet, byAction, leaks, topMistakes, bestPlays, style,
      chipHistory: downsample(hist, 120),
      opponents, reading, hintsUsed: session.hintsUsed || 0,
    };
    // Documento acotado: si el informe se pasara de tamaño, se recorta lo más pesado
    if (JSON.stringify(report).length > 58000) { report.topMistakes = report.topMistakes.slice(0, 3); report.chipHistory = downsample(report.chipHistory, 40); }
    return report;
  }

  function buildOpponents(state, hero, heroPlace) {
    const others = (state.players || []).filter((p) => p.seat !== hero.seat);
    const taken = new Set(others.filter((p) => p.place).map((p) => p.place));
    if (heroPlace) taken.add(heroPlace);
    // los que no tienen puesto siguen vivos: se ordenan por stack ocupando los puestos libres
    const alive = others.filter((p) => !p.place).sort((a, b) => b.stack - a.stack);
    const free = [];
    for (let k = 1; free.length < alive.length && k <= (state.numPlayers || others.length + 1); k++) if (!taken.has(k)) free.push(k);
    const fallback = new Map(alive.map((p, i) => [p.seat, free[i] || i + 1]));
    return others.map((p) => {
      const st = styleOf(p.stats);
      return { seat: p.seat, name: p.name, profile: p.profile || null, skill: p.skill === undefined || p.skill === null ? null : p.skill, place: p.place || fallback.get(p.seat) || null, vpip: st.vpip, pfr: st.pfr, af: st.af, hands: st.hands };
    });
  }

  // ---------- Estadísticas globales ----------
  const stamp = (r) => toMs(r.endedAt || r.startedAt) || 0;
  // ¿Entra la nota de este informe en las medias? (los guardados antes de existir `provisional` se juzgan por su nº de decisiones)
  const counts = (r) => !r.abandoned && !(r.provisional === undefined ? (r.decisions || 0) < MIN_DECISIONS : r.provisional);
  function aggregate(reports) {
    const list = (reports || []).filter(Boolean).slice().sort((a, b) => stamp(a) - stamp(b)); // cronológico
    const n = list.length;
    const g = {
      tournaments: n, wins: 0, itm: 0, itmRate: 0, avgPlace: 0, avgPlacePct: 0, roi: 0, avgScore: 0, bestScore: 0, recentScore: 0, scored: 0,
      totalDecisions: 0, accuracy: 0, evLossPer100: 0, handsPlayed: 0, byDifficulty: {}, trend: [], leaks: [], style: null,
      streaks: { currentWin: 0, bestWin: 0, currentItm: 0, bestItm: 0 },
    };
    if (!n) return g;
    g.wins = list.filter((r) => r.won).length;
    g.itm = list.filter((r) => r.itm).length;
    g.itmRate = g.itm / n;
    g.avgPlace = sum(list, (r) => r.place) / n;
    // 0 = ganar, 1 = acabar último: posición relativa dentro de la mesa
    g.avgPlacePct = sum(list, (r) => (r.numPlayers > 1 ? (r.place - 1) / (r.numPlayers - 1) : 0)) / n;
    // Buy-in ficticio de 100 por torneo; el bote es 100 × jugadores y se reparte según prizeShare
    g.roi = sum(list, (r) => (r.prizeShare || 0) * (r.numPlayers || 0) * 100) / (n * 100) - 1;
    // La nota solo cuenta con informes completos y con muestra suficiente (ni abandonados ni provisionales)
    const scored = list.filter(counts);
    g.scored = scored.length;
    g.avgScore = scored.length ? sum(scored, (r) => r.score) / scored.length : 0;
    g.bestScore = scored.length ? Math.max(...scored.map((r) => r.score)) : 0;
    g.recentScore = scored.length ? sum(scored.slice(-5), (r) => r.score) / Math.min(5, scored.length) : 0;
    g.totalDecisions = sum(list, (r) => r.decisions);
    g.accuracy = rate(sum(list, (r) => r.correct), g.totalDecisions);
    g.evLossPer100 = g.totalDecisions ? (sum(list, (r) => r.evLossBB) / g.totalDecisions) * 100 : 0;
    g.handsPlayed = sum(list, (r) => r.handsPlayed);

    for (const r of list) {
      const key = r.difficulty || 'personalizado';
      const b = g.byDifficulty[key] || (g.byDifficulty[key] = { n: 0, wins: 0, scored: 0, scoreSum: 0, placeSum: 0 });
      b.n++; if (r.won) b.wins++; b.placeSum += r.place;
      if (counts(r)) { b.scored++; b.scoreSum += r.score; }
    }
    for (const k of Object.keys(g.byDifficulty)) {
      const b = g.byDifficulty[k];
      g.byDifficulty[k] = { n: b.n, wins: b.wins, avgScore: b.scored ? b.scoreSum / b.scored : 0, avgPlace: b.placeSum / b.n };
    }
    g.trend = scored.map((r, i) => ({ i: i + 1, date: r.endedAt || r.startedAt || null, score: r.score, evLossPer100: r.evLossPer100, place: r.place, numPlayers: r.numPlayers }));

    const lm = {};
    for (const r of list) for (const l of r.leaks || []) {
      const x = lm[l.key] || (lm[l.key] = { count: 0, evLossBB: 0 });
      x.count += l.count; x.evLossBB += l.evLossBB;
    }
    g.leaks = Object.keys(lm).filter((k) => LEAKS[k]).map((key) => ({ key, label: LEAKS[key].label, tip: LEAKS[key].tip, count: lm[key].count, evLossBB: round(lm[key].evLossBB, 2) }))
      .sort((a, b) => b.evLossBB - a.evLossBB);

    // Estilo: media ponderada por manos
    const withStyle = list.filter((r) => r.style && r.style.hands > 0);
    const hands = sum(withStyle, (r) => r.style.hands);
    if (hands > 0) {
      const w = (k) => sum(withStyle, (r) => (r.style[k] || 0) * r.style.hands) / hands;
      g.style = { vpip: w('vpip'), pfr: w('pfr'), af: w('af'), wtsd: w('wtsd'), hands };
    }

    // Rachas (de más antiguo a más reciente)
    let cw = 0, ci = 0;
    for (const r of list) {
      cw = r.won ? cw + 1 : 0; ci = r.itm ? ci + 1 : 0;
      g.streaks.bestWin = Math.max(g.streaks.bestWin, cw); g.streaks.bestItm = Math.max(g.streaks.bestItm, ci);
    }
    g.streaks.currentWin = cw; g.streaks.currentItm = ci;
    return g;
  }

  PK.Coach = { Session, buildReport, aggregate, LEAKS, grade, MIN_DECISIONS, tableSnapshot };
  if (typeof module !== 'undefined' && module.exports) module.exports = PK.Coach;
})(typeof window !== 'undefined' ? window : globalThis);
