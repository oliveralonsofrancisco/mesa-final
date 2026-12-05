/* Mesa Final — train.js
 * Modo entrenamiento: ejercicios sacados de manos reales (torneos simulados con los bots y analizados por el coach),
 * plan según tus fugas, reto diario con semilla por fecha, nivel con puntuación tipo Elo y repaso de tus errores.
 * Sin DOM: se puede probar en Node.
 */
(function (root) {
  'use strict';
  const PK = (root.PK = root.PK || {});
  const E = () => PK.Engine;
  const AI = () => PK.AI;
  const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
  const AGGRESSIVE = new Set(['bet', 'raise', 'allin']);

  // ---------- Niveles ----------
  const RANKS = [
    { min: 0, name: 'Novato' },
    { min: 900, name: 'Aficionado' },
    { min: 1100, name: 'Regular' },
    { min: 1300, name: 'Grinder' },
    { min: 1500, name: 'Tiburón' },
    { min: 1700, name: 'Leyenda' },
  ];
  function rankOf(rating) {
    let i = 0;
    while (i + 1 < RANKS.length && rating >= RANKS[i + 1].min) i++;
    const cur = RANKS[i], next = RANKS[i + 1] || null;
    const progress = next ? clamp((rating - cur.min) / (next.min - cur.min), 0, 1) : 1;
    return { name: cur.name, min: cur.min, next: next ? next.name : null, nextMin: next ? next.min : null, progress, index: i };
  }

  // ---------- Temas de ejercicios ----------
  // test(spot) decide si un ejercicio pertenece al tema
  const THEMES = {
    mix: { label: 'Variado', desc: 'Un poco de todo, como en una mesa real.', test: () => true },
    preflop: { label: 'Preflop', desc: 'Abrir, pagar o resubir antes del flop con stacks normales.', test: (s) => s.street === 'preflop' && s.effBB > 15 },
    short: { label: 'Push / fold', desc: 'Con 15 BB o menos: all-in o retirarse, sin término medio.', test: (s) => s.street === 'preflop' && s.effBB <= 15 },
    facing: { label: '¿Pagas o te retiras?', desc: 'Después del flop, con una apuesta delante.', test: (s) => s.street !== 'preflop' && s.toCall > 0 },
    draws: { label: 'Proyectos', desc: 'Color o escalera por ligar: cuándo pagar, cuándo semifarolear.', test: (s) => s.draw >= 2 && (s.street === 'flop' || s.street === 'turn') },
    value: { label: 'Apostar por valor', desc: 'Tienes buena mano: cuánto y cuándo cobrar.', test: (s) => s.street !== 'preflop' && s.made >= 3 },
    river: { label: 'River', desc: 'La última decisión: valor, farol o pagar.', test: (s) => s.street === 'river' },
  };
  // Qué fuga entrena cada ejercicio (las claves de PK.Coach.LEAKS)
  function leaksOf(s) {
    const out = [];
    const best = s.bestType;
    const aggBest = AGGRESSIVE.has(best);
    if (s.street === 'preflop') {
      if (best === 'fold' && s.topPct < 0.65) out.push('preflop_loose');
      if (best !== 'fold' && best !== 'check') out.push('preflop_tight');
    } else if (s.toCall > 0) {
      if (best === 'fold') out.push('call_too_loose');
      else out.push('fold_too_much');
      if (aggBest && s.made >= 4) out.push('missed_value');
    } else {
      if (aggBest && s.made >= 3) out.push('missed_value');
      if (best === 'check' && s.made <= 1 && s.draw < 2) out.push('over_bluff');
    }
    if (s.draw >= 2 && s.street !== 'river' && aggBest) out.push('passive_draw');
    if (s.sizing) out.push('bad_sizing');
    return out;
  }

  // ---------- Generador de ejercicios ----------
  // Configuraciones de mesa para variar la profundidad de stacks (en BB) y el número de rivales
  const TABLES = [
    { numBots: 5, startStack: 1500, startBB: 50, difficulty: 'normal' }, // 30 BB
    { numBots: 5, startStack: 3000, startBB: 50, difficulty: 'dificil' }, // 60 BB
    { numBots: 3, startStack: 1500, startBB: 100, difficulty: 'normal' }, // 15 BB
    { numBots: 5, startStack: 1000, startBB: 100, difficulty: 'dificil' }, // 10 BB
    { numBots: 2, startStack: 2000, startBB: 50, difficulty: 'normal' }, // 40 BB, 3 jugadores
  ];

  // Convierte un turno del héroe en un ejercicio, o null si no enseña nada (respuesta ambigua o demasiado obvia)
  function makeSpot(view, rng, iters) {
    const an = AI().analyze(view, 0, { iters: iters || 2500, rng, useProfiles: true });
    const opts = an.options || [];
    if (opts.length < 2) return null;
    const bb = an.bb || view.bb || 1;
    const sorted = opts.slice().sort((a, b) => b.ev - a.ev);
    const best = sorted[0], second = sorted[1];
    const gapBB = (best.ev - second.ev) / bb;
    if (gapBB < 0.25) return null; // varias opciones casi iguales: no hay una respuesta clara que enseñar
    const hero = view.players[0];
    const topPct = E().topPct(hero.hole[0], hero.hole[1]);
    const strength = an.strength || {};
    const effBB = Math.min(hero.stack + hero.bet, Math.max(...view.players.filter((p, i) => i !== 0 && !p.out && !p.folded && p.inHand).map((p) => p.stack + p.bet), 0)) / bb;
    // Basura preflop sin apuesta delante: obvia, se queda una de cada seis
    if (an.street === 'preflop' && best.type === 'fold' && an.toCall <= bb && topPct > 0.5 && rng() > 0.16) return null;
    if (best.type === 'check' && an.toCall === 0 && gapBB < 0.6 && rng() > 0.4) return null;
    const aggOpts = opts.filter((o) => AGGRESSIVE.has(o.type));
    const sizing = AGGRESSIVE.has(best.type) && aggOpts.length >= 2 && (best.ev - Math.min(...aggOpts.map((o) => o.ev))) / bb >= 0.4;
    const spot = {
      id: 's' + Math.floor(rng() * 1e9).toString(36) + (view.handNo || 0),
      view, analysis: an,
      street: an.street, position: an.position, toCall: an.toCall, pot: an.pot, bb,
      effBB: Math.round(effBB * 10) / 10, topPct, made: strength.made || 0, draw: strength.draw || 0,
      bestKey: best.key, bestType: best.type, gapBB: Math.round(gapBB * 100) / 100, sizing,
      difficulty: gapBB >= 3 ? 1 : gapBB >= 1 ? 2 : 3, // 1 fácil, 2 media, 3 difícil
    };
    spot.leaks = leaksOf(spot);
    spot.themes = Object.keys(THEMES).filter((k) => k !== 'mix' && THEMES[k].test(spot));
    return spot;
  }

  const tick = () => new Promise((r) => setTimeout(r, 0));

  // Juega torneos de bots (el héroe también lo lleva la IA) y recoge ejercicios de sus turnos.
  // opts: {count, seed, accept(spot) → bool, maxMs, onProgress(n), signal:{cancelled}}
  async function generate(opts) {
    const want = opts.count || 10;
    const rng = E().makeRng((opts.seed >>> 0) || 1);
    const accept = opts.accept || (() => true);
    const maxMs = opts.maxMs || 9000;
    const t0 = Date.now();
    const found = [], spare = [];
    let round = 0;
    while (found.length < want && Date.now() - t0 < maxMs) {
      if (opts.signal && opts.signal.cancelled) break;
      const cfg = Object.assign({}, (opts.tables || TABLES)[round % (opts.tables || TABLES).length]);
      round++;
      const tSeed = Math.floor(rng() * 4294967296) >>> 0;
      const bots = AI().makeBots(cfg.numBots, cfg.difficulty, rng);
      const t = new PK.Game.Tournament({ seed: tSeed, heroName: 'Tú', numBots: cfg.numBots, startStack: cfg.startStack, startBB: cfg.startBB, blindSpeed: 'rapido', bots, hiddenProfiles: false, difficulty: cfg.difficulty },
        { decide: (view, seat) => AI().decide(view, seat, { rng, difficulty: cfg.difficulty }) });
      let events = 0, hands = 0;
      for (;;) {
        const ev = t.advance();
        if (!ev || ev.type === 'tournamentEnd') break;
        if (ev.type === 'handEnd' && ++hands >= 14) break; // pocas manos por torneo: más variedad de mesas
        if (ev.type === 'heroTurn') {
          const view = t.getView(0);
          if (rng() < (opts.sampleRate || 0.6)) {
            const spot = makeSpot(JSON.parse(JSON.stringify(view)), rng, opts.iters);
            if (spot) {
              if (accept(spot)) { found.push(spot); if (opts.onProgress) opts.onProgress(found.length); }
              else spare.push(spot);
              if (found.length >= want) break;
            }
          }
          // El héroe sigue jugando con la IA (perfil sólido y skill alta) para que la partida avance de forma realista
          const hv = t.getView(0);
          hv.players[0].profile = 'solido';
          hv.players[0].skill = 0.9;
          t.act(0, AI().decide(hv, 0, { rng, difficulty: cfg.difficulty }));
        }
        if (++events % 60 === 0) await tick();
      }
      await tick();
    }
    return { spots: found, spare };
  }

  // Variado equilibrado: como mucho un 40 % de preflop y al menos algún river y alguna apuesta delante
  function mixAccept() {
    const n = { total: 0, preflop: 0 };
    return (spot) => {
      if (spot.street === 'preflop' && n.preflop >= Math.max(2, Math.ceil((n.total + 1) * 0.4))) return false;
      n.total++;
      if (spot.street === 'preflop') n.preflop++;
      return true;
    };
  }

  // ---------- Corrección ----------
  // Misma tolerancia que el coach: correcta si su EV está a menos de máx(0,1 BB, 2 % del bote) de la óptima
  function score(spot, optionKey) {
    const an = spot.analysis;
    const opt = an.options.find((o) => o.key === optionKey);
    const best = an.options.find((o) => o.key === an.bestKey) || an.options[0];
    const bb = an.bb || 1;
    let tol = Math.max(0.1 * bb, 0.02 * an.pot);
    if (AGGRESSIVE.has(opt.type) && AGGRESSIVE.has(best.type)) tol = Math.max(tol, 0.2 * Math.max(0, best.ev));
    const correct = opt.ev >= best.ev - tol;
    const evLoss = correct ? 0 : best.ev - opt.ev;
    return {
      correct, chosen: { type: opt.type, to: opt.to, label: opt.label },
      chosenEV: opt.ev, bestEV: best.ev, bestLabel: best.label, bestType: best.type,
      evLoss, evLossBB: Math.round((evLoss / bb) * 100) / 100,
    };
  }

  // ---------- Progreso ----------
  function newState() {
    return {
      v: 1, rating: 1000, best: 1000, answered: 0, correct: 0, evLostBB: 0,
      streak: { days: 0, last: null },
      daily: null, // {date, done, score, total, answers:[bool]}
      history: [], // [{t, rating}] últimas 120
      byLeak: {}, // {leak: {n, correct}}
      byTheme: {}, // {theme: {n, correct}}
      reviewed: {}, // {id: {n, mastered}}
      updatedAt: 0,
    };
  }
  function normalize(st) {
    const base = newState();
    if (!st || typeof st !== 'object') return base;
    return Object.assign(base, st, { streak: Object.assign(base.streak, st.streak || {}) });
  }
  // Puntos por respuesta: acertar da más cuanto más difícil; fallar quita según lo que cuesta el error
  function ratingDelta(spot, res) {
    if (res.correct) return Math.round(6 + 2 * ((spot.difficulty || 2) - 1));
    return -Math.round(clamp(5 + 3 * res.evLossBB, 5, 20));
  }
  function applyAnswer(st, spot, res, ctx) {
    const delta = ratingDelta(spot, res);
    st.rating = Math.max(0, st.rating + delta);
    st.best = Math.max(st.best, st.rating);
    st.answered++;
    if (res.correct) st.correct++;
    st.evLostBB = Math.round((st.evLostBB + res.evLossBB) * 100) / 100;
    for (const l of spot.leaks || []) { const b = st.byLeak[l] || (st.byLeak[l] = { n: 0, correct: 0 }); b.n++; if (res.correct) b.correct++; }
    for (const th of spot.themes || []) { const b = st.byTheme[th] || (st.byTheme[th] = { n: 0, correct: 0 }); b.n++; if (res.correct) b.correct++; }
    st.history.push({ t: (ctx && ctx.now) || Date.now(), rating: st.rating });
    if (st.history.length > 120) st.history.splice(0, st.history.length - 120);
    return delta;
  }

  // ---------- Reto diario ----------
  const DAILY_SIZE = 10;
  function dayKey(d) {
    d = d || new Date();
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  }
  const dailySeed = (key) => Number(String(key).replace(/-/g, '')) * 2654435761 >>> 0;
  function prevDay(key) {
    const [y, m, d] = key.split('-').map(Number);
    return dayKey(new Date(y, m - 1, d - 1));
  }
  // Cierra el reto del día: racha y bonus. Devuelve el bonus de puntos.
  function finishDaily(st, key, answers) {
    const scoreN = answers.filter(Boolean).length;
    st.daily = { date: key, done: true, score: scoreN, total: answers.length, answers };
    st.streak.days = st.streak.last === prevDay(key) ? st.streak.days + 1 : st.streak.last === key ? st.streak.days : 1;
    st.streak.last = key;
    const bonus = scoreN >= 9 ? 25 : scoreN >= 7 ? 15 : scoreN >= 5 ? 5 : 0;
    st.rating += bonus;
    st.best = Math.max(st.best, st.rating);
    return bonus;
  }
  // Racha viva: el último reto fue hoy o ayer
  function streakAlive(st, key) {
    key = key || dayKey();
    return st.streak.last === key || st.streak.last === prevDay(key) ? st.streak.days : 0;
  }

  // ---------- Plan personalizado ----------
  // Las fugas que más BB te cuestan en tus torneos (aggregate de PK.Coach) y, si aún no hay torneos, tus fallos en ejercicios
  function planFocus(reports, st) {
    const out = [];
    const LEAKS = (PK.Coach && PK.Coach.LEAKS) || {};
    if (reports && reports.length && PK.Coach) {
      const g = PK.Coach.aggregate(reports);
      for (const l of g.leaks || []) if (LEAKS[l.key] && out.length < 3) out.push({ key: l.key, label: LEAKS[l.key].label, tip: LEAKS[l.key].tip, count: l.count, evLossBB: l.evLossBB, source: 'torneos' });
    }
    if (out.length < 2 && st) {
      const weak = Object.entries(st.byLeak).filter(([k, b]) => LEAKS[k] && b.n >= 3 && b.correct / b.n < 0.7).sort((a, b) => a[1].correct / a[1].n - b[1].correct / b[1].n);
      for (const [k, b] of weak) if (!out.some((o) => o.key === k) && out.length < 3) out.push({ key: k, label: LEAKS[k].label, tip: LEAKS[k].tip, count: b.n - b.correct, source: 'ejercicios' });
    }
    return out;
  }
  // Filtro del plan: la mitad de la fuga principal, el resto de las otras o variado
  function planAccept(focus) {
    const keys = focus.map((f) => f.key);
    let n = 0;
    return (spot) => {
      n++;
      if (!keys.length) return true;
      const want = n % 2 === 1 ? [keys[0]] : keys;
      return spot.leaks.some((l) => want.includes(l)) || (n % 5 === 0);
    };
  }

  // ---------- Repaso de errores ----------
  // Los errores más caros de tus torneos (Report.topMistakes), los no dominados primero
  function reviewItems(reports, st) {
    const items = [];
    for (const r of reports || []) {
      (r.topMistakes || []).forEach((d, i) => {
        if (!d || !d.options || d.options.length < 2 || !d.hole || d.hole.length < 2) return;
        const id = (r.id || 'r') + ':' + i;
        const rv = (st && st.reviewed[id]) || { n: 0, mastered: false };
        items.push({ id, decision: d, report: { id: r.id, endedAt: r.endedAt, difficulty: r.difficulty, numPlayers: r.numPlayers }, mastered: !!rv.mastered, tries: rv.n });
      });
    }
    items.sort((a, b) => (a.mastered - b.mastered) || (b.decision.evLossBB || 0) - (a.decision.evLossBB || 0));
    return items;
  }
  // Un error de torneo convertido en ejercicio: las opciones y EV que guardó el coach
  function reviewSpot(item) {
    const d = item.decision;
    const bb = d.bb || 1;
    const options = d.options.map((o, i) => ({ key: 'o' + i + (o.key ? '-' + o.key : ''), type: o.type, to: o.to, label: o.label, ev: o.ev !== undefined ? o.ev : (o.evBB || 0) * bb, evBB: o.evBB !== undefined ? o.evBB : (o.ev || 0) / bb }));
    const best = options.slice().sort((a, b) => b.ev - a.ev)[0];
    return {
      id: item.id, review: true, decision: d, numPlayers: item.report && item.report.numPlayers,
      analysis: { options, bestKey: best.key, bestEV: best.ev, bb, pot: d.pot || 0, toCall: d.toCall || 0, hole: d.hole, board: d.board || [], equity: d.equity, potOdds: d.potOdds, requiredEquity: d.potOdds, street: d.street, position: d.position, notes: d.why ? [d.why] : [] },
      street: d.street, position: d.position, toCall: d.toCall || 0, pot: d.pot || 0, bb, effBB: d.stackBB,
      bestKey: best.key, bestType: best.type, leaks: d.leak ? [d.leak] : [], themes: [], difficulty: 2,
    };
  }
  function markReviewed(st, id, correct) {
    const rv = st.reviewed[id] || (st.reviewed[id] = { n: 0, mastered: false });
    rv.n++;
    if (correct) rv.mastered = true;
  }

  PK.Train = {
    RANKS, rankOf, THEMES, TABLES, DAILY_SIZE,
    makeSpot, generate, mixAccept, score, leaksOf,
    newState, normalize, ratingDelta, applyAnswer,
    dayKey, dailySeed, prevDay, finishDaily, streakAlive,
    planFocus, planAccept, reviewItems, reviewSpot, markReviewed,
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = PK.Train;
})(typeof window !== 'undefined' ? window : globalThis);
