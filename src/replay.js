/* Mesa Final — replay.js
 * Modo repetición: graba cada mano del torneo con TODAS las cartas (Recorder), la reconstruye paso a paso (buildHand),
 * calcula la equity real de cada jugador con las cartas a la vista (knownEquity) y marca los momentos clave de la
 * partida (summaries: bad beats, remontadas, errores). Sin DOM: se puede probar en Node.
 *
 * Datos grabados (compactos, para la nube y localStorage):
 *   { v:1, seats:[{n, pr}], decs:[decisión resumida], hands:[{ n, lv, sb, bb, an, btn, st:[stacks], o:[eliminados], h:[[c,c]|0], e:[eventos] }] }
 * Eventos: ['A',[ante por asiento]] ['P',asiento,fichas,allIn,'s'|'b'] ['H'] reparto ['X',asiento,tipo,fichas,apuestaTotal,allIn]
 *          ['R',asiento,fichas] devolución ['V',[asientos]] cartas arriba ['S',calle,[cartas]] ['W',[[asiento,mano]]] showdown
 *          ['T',fichas,[ganadores],mano|null,sinShowdown,{asiento:fichas}] bote ['E',[[asiento,puesto]],{asiento:neto}] fin
 *          ['D',índice] decisión del héroe (justo antes de su acción)
 */
(function (root) {
  'use strict';
  const PK = (root.PK = root.PK || {});
  const E = () => PK.Engine;
  const round = (x, d = 3) => Math.round(x * 10 ** d) / 10 ** d;

  // ---------- Grabación ----------
  // Resumen de una decisión del coach (sin la mesa: la repetición ya la tiene)
  function slimDecision(d) {
    if (!d) return null;
    return {
      street: d.street, eq: d.equity, po: d.potOdds, toCall: d.toCall, pot: d.pot, bb: d.bb, stackBB: d.stackBB, pos: d.position,
      ch: d.chosen ? { type: d.chosen.type, label: d.chosen.label } : null, best: d.bestLabel, bestType: d.bestType,
      loss: d.evLossBB || 0, ok: !!d.correct, leak: d.leak || null, why: d.why || '',
      opts: (d.options || []).map((o) => [o.label, round(o.evBB !== undefined ? o.evBB : (o.ev || 0) / (d.bb || 1), 2), o.type]),
    };
  }

  class Recorder {
    constructor(data) {
      this.data = data && data.v === 1 ? data : { v: 1, seats: null, decs: [], hands: [] };
    }
    static fromJSON(obj) { return new Recorder(obj ? JSON.parse(JSON.stringify(obj)) : null); }
    toJSON() { return this.data; }
    get cur() { return this.data.hands[this.data.hands.length - 1]; }
    push(e) { const c = this.cur; if (c) c.e.push(e); }
    // ev: el evento que acaba de devolver Tournament.advance()/act(); t: el torneo (su estado ya refleja el evento)
    event(ev, t) {
      if (!ev) return;
      const D = this.data;
      switch (ev.type) {
        case 'handStart': {
          const st = t.getState();
          if (!D.seats) D.seats = st.players.map((p) => ({ n: p.name, pr: p.profile || null }));
          D.hands.push({ n: ev.handNo, lv: ev.level, sb: ev.sb, bb: ev.bb, an: ev.ante || 0, btn: ev.button, st: st.players.map((p) => p.stack), o: st.players.map((p) => (p.out ? 1 : 0)), h: null, e: [] });
          break;
        }
        case 'antes': this.push(['A', t.getState().players.map((p) => p.totalIn)]); break;
        case 'post': this.push(['P', ev.seat, ev.amount, ev.allIn ? 1 : 0, ev.kind === 'sb' ? 's' : 'b']); break;
        case 'deal': {
          const c = this.cur;
          if (c) c.h = t.getState().players.map((p) => (p.hole && p.hole.length === 2 ? p.hole.slice() : 0));
          this.push(['H']);
          break;
        }
        case 'action': { const a = ev.action; this.push(['X', ev.seat, a.type, a.amount || 0, a.to || 0, a.allIn ? 1 : 0]); break; }
        case 'return': this.push(['R', ev.seat, ev.amount]); break;
        case 'reveal': this.push(['V', ev.seats.slice()]); break;
        case 'street': this.push(['S', ev.street, ev.newCards.slice()]); break;
        case 'showdown': this.push(['W', ev.hands.map((x) => [x.seat, x.handName])]); break;
        case 'pot': this.push(['T', ev.amount, ev.winners.slice(), ev.handName || null, ev.uncontested ? 1 : 0, Object.assign({}, ev.shares || {})]); break;
        case 'handEnd': this.push(['E', ev.eliminated.map((x) => [x.seat, x.place]), Object.assign({}, ev.net)]); break;
        default: break;
      }
    }
    // Una decisión del héroe registrada por el coach: se enlaza con la acción que viene a continuación
    decision(d) {
      const s = slimDecision(d);
      if (!s) return;
      this.data.decs.push(s);
      this.push(['D', this.data.decs.length - 1]);
    }
  }

  // ---------- Reconstrucción paso a paso ----------
  const STREET_ES = { flop: 'Flop', turn: 'Turn', river: 'River' };
  const cardTxt = (c) => (E().RANKS[c >> 2] === 'T' ? '10' : E().RANKS[c >> 2]) + E().SUIT_SYMBOLS[c & 3];
  function fmt(n) { return (PK.UI && PK.UI.fmtChips) ? PK.UI.fmtChips(n) : String(n); }

  // Devuelve los fotogramas de una mano: cada uno es una vista de mesa (forma de Game.getView, con TODAS las cartas)
  // más caption, kind, seat, dec (índice de decisión), winners y visible (asientos cuyas cartas se veían en la partida).
  function buildHand(data, hi) {
    const H = data.hands[hi];
    if (!H) return [];
    const ps = data.seats.map((s, i) => ({
      seat: i, name: i === 0 ? 'Tú' : s.n, profile: s.pr, isHero: i === 0, stack: H.st[i], bet: 0, totalIn: 0,
      folded: false, allIn: false, out: !!H.o[i], inHand: !H.o[i], hole: [], revealed: false, lastAction: null,
    }));
    const name = (i) => (i === 0 ? 'Tú' : data.seats[i].n);
    const v2 = (i, tercera, segunda) => (i === 0 ? segunda : tercera);
    let board = [], pot = 0, street = 'preflop', dealt = false, swept = false;
    const actions = [], frames = [];
    let winners = new Set(), pendingDec = null;
    const snap = (extra) => frames.push(Object.assign({
      handNo: H.n, level: H.lv, button: H.btn, bb: H.bb, sb: H.sb, ante: H.an, street, board: board.slice(), pot, dealt,
      players: ps.map((p) => Object.assign({}, p, { hole: p.hole.slice() })), actions: actions.map((a) => Object.assign({}, a)),
      winners: new Set(winners), visible: ps.map((p) => p.isHero || p.revealed),
    }, extra));
    const sweep = () => { for (const p of ps) p.bet = 0; };
    snap({ kind: 'start', caption: 'Mano ' + H.n + ' · ciegas ' + fmt(H.sb) + ' / ' + fmt(H.bb) + (H.an ? ' · ante ' + fmt(H.an) : '') + ' · botón: ' + name(H.btn) });
    for (const e of H.e) {
      switch (e[0]) {
        case 'A':
          e[1].forEach((a, i) => { if (a > 0) { ps[i].stack -= a; ps[i].totalIn += a; pot += a; if (ps[i].stack === 0) ps[i].allIn = true; } });
          snap({ kind: 'antes', caption: 'Todos ponen el ante (' + fmt(H.an) + ').' });
          break;
        case 'P': {
          const p = ps[e[1]];
          p.stack -= e[2]; p.bet += e[2]; p.totalIn += e[2]; pot += e[2]; if (e[3]) p.allIn = true;
          snap({ kind: 'post', seat: e[1], caption: name(e[1]) + ' ' + v2(e[1], 'pone', 'pones') + ' la ciega ' + (e[4] === 's' ? 'pequeña' : 'grande') + ' (' + fmt(e[2]) + ')' + (e[3] ? ', all-in.' : '.') });
          break;
        }
        case 'H':
          dealt = true;
          (H.h || []).forEach((h, i) => { if (h) ps[i].hole = h.slice(); });
          snap({ kind: 'deal', caption: 'Se reparten las cartas.' });
          break;
        case 'D':
          pendingDec = e[1];
          snap({ kind: 'decision', seat: 0, dec: e[1], acting: 0, caption: 'Te toca decidir.' });
          break;
        case 'X': {
          const [, s, type, amount, to, allIn] = e;
          const p = ps[s];
          if (type === 'fold') p.folded = true;
          else { p.stack -= amount; p.bet = to; p.totalIn += amount; pot += amount; if (allIn) p.allIn = true; }
          p.lastAction = { type, amount, to };
          actions.push({ seat: s, street, type, amount, to, allIn: !!allIn });
          let txt;
          if (type === 'fold') txt = v2(s, 'se retira', 'te retiras');
          else if (type === 'check') txt = v2(s, 'pasa', 'pasas');
          else if (allIn) txt = v2(s, 'va all-in', 'vas all-in') + ' (' + fmt(to) + ')';
          else if (type === 'call') txt = v2(s, 'paga', 'pagas') + ' ' + fmt(amount);
          else if (type === 'bet') txt = v2(s, 'apuesta', 'apuestas') + ' ' + fmt(to);
          else txt = v2(s, 'sube', 'subes') + ' a ' + fmt(to);
          const dec = s === 0 ? pendingDec : null;
          if (s === 0) pendingDec = null;
          snap({ kind: 'action', seat: s, dec, caption: name(s) + ' ' + txt + '.' });
          break;
        }
        case 'R': {
          const p = ps[e[1]];
          p.stack += e[2]; p.bet = Math.max(0, p.bet - e[2]); p.totalIn -= e[2]; pot -= e[2];
          snap({ kind: 'return', seat: e[1], caption: 'Se ' + v2(e[1], 'le devuelven', 'te devuelven') + ' ' + fmt(e[2]) + (e[1] === 0 ? '' : ' a ' + name(e[1])) + ' que nadie igualó.' });
          break;
        }
        case 'V':
          for (const s of e[1]) ps[s].revealed = true;
          snap({ kind: 'reveal', caption: 'All-in: se enseñan las cartas.' });
          break;
        case 'S':
          sweep(); board = board.concat(e[2]); street = e[1];
          for (const p of ps) if (p.lastAction && p.lastAction.type !== 'fold') p.lastAction = null;
          snap({ kind: 'street', caption: STREET_ES[e[1]] + ': ' + e[2].map(cardTxt).join(' ') });
          break;
        case 'W':
          sweep(); street = 'showdown';
          for (const [s] of e[1]) ps[s].revealed = true;
          snap({ kind: 'showdown', caption: 'Showdown: ' + e[1].map(([s, hn]) => name(s) + ' ' + hn.charAt(0).toLowerCase() + hn.slice(1)).join(' · '), hands: e[1] });
          break;
        case 'T': {
          if (!swept) { sweep(); swept = true; }
          const [, amount, ws, hn, unc, shares] = e;
          for (const w of ws) ps[w].stack += shares[w] !== undefined ? shares[w] : Math.floor(amount / ws.length);
          pot -= amount;
          winners = new Set(ws);
          const who = ws.map(name).join(' y ');
          const verb = ws.length > 1 ? 'se reparten' : v2(ws[0], 'gana', 'ganas');
          snap({ kind: 'pot', winners: new Set(ws), caption: who + ' ' + verb + ' ' + fmt(amount) + (unc ? ' sin enseñar.' : hn ? ' con ' + hn.charAt(0).toLowerCase() + hn.slice(1) + '.' : '.') });
          break;
        }
        case 'E': {
          for (const [s, place] of e[1]) { ps[s].out = true; ps[s].place = place; }
          const elim = e[1].map(([s, place]) => name(s) + (s === 0 ? ' quedas' : ' queda') + ' eliminado (' + place + 'º)');
          const net = e[2] && e[2][0] !== undefined ? e[2][0] : 0;
          snap({ kind: 'end', net, caption: (elim.length ? elim.join(' · ') + '. ' : '') + 'Fin de la mano' + (net ? ': ' + (net > 0 ? '+' : '−') + fmt(Math.abs(net)) + ' para ti.' : '.') });
          break;
        }
        default: break;
      }
    }
    return frames;
  }

  // ---------- Equity real (todas las cartas a la vista) ----------
  // holes: [[c,c], ...] de los que siguen en la mano; devuelve la parte del bote que se lleva cada uno de media (0..1)
  function knownEquity(holes, board, opts) {
    opts = opts || {};
    const n = holes.length;
    if (n === 0) return [];
    if (n === 1) return [1];
    const Eng = E();
    const used = new Uint8Array(52);
    for (const h of holes) { used[h[0]] = 1; used[h[1]] = 1; }
    for (const c of board) used[c] = 1;
    const deck = [];
    for (let c = 0; c < 52; c++) if (!used[c]) deck.push(c);
    const need = 5 - board.length;
    const eq = new Array(n).fill(0);
    const cards = new Int32Array(7);
    const full = board.slice();
    const scores = new Array(n);
    let runs = 0;
    const evalRun = () => {
      let best = -1, cnt = 0;
      for (let i = 0; i < n; i++) {
        cards[0] = holes[i][0]; cards[1] = holes[i][1];
        for (let k = 0; k < 5; k++) cards[2 + k] = full[k];
        const s = Eng.evaluate(cards, 7);
        scores[i] = s;
        if (s > best) { best = s; cnt = 1; } else if (s === best) cnt++;
      }
      for (let i = 0; i < n; i++) if (scores[i] === best) eq[i] += 1 / cnt;
      runs++;
    };
    if (need === 0) evalRun();
    else if (need === 1) { for (const c of deck) { full[board.length] = c; evalRun(); } }
    else if (need === 2) {
      for (let a = 0; a < deck.length; a++) for (let b = a + 1; b < deck.length; b++) { full[board.length] = deck[a]; full[board.length + 1] = deck[b]; evalRun(); }
    } else {
      const rng = opts.rng || Eng.makeRng(opts.seed || 12345);
      const iters = opts.iters || 4000;
      const work = deck.slice();
      for (let it = 0; it < iters; it++) {
        for (let k = 0; k < need; k++) {
          const j = k + Math.floor(rng() * (work.length - k));
          const t = work[k]; work[k] = work[j]; work[j] = t;
          full[board.length + k] = work[k];
        }
        evalRun();
      }
    }
    return eq.map((x) => x / runs);
  }
  // Equity real de cada asiento en un fotograma (null para quien no está en la mano o ya se retiró)
  function frameEquity(frame, opts) {
    const live = frame.players.map((p, i) => i).filter((i) => {
      const p = frame.players[i];
      return p.inHand && !p.folded && !p.out && p.hole && p.hole.length === 2;
    });
    const out = frame.players.map(() => null);
    if (!frame.dealt || live.length === 0) return out;
    const eq = knownEquity(live.map((i) => frame.players[i].hole), frame.board, Object.assign({ seed: 7919 * (frame.handNo || 1) + frame.board.length }, opts));
    live.forEach((i, k) => { out[i] = eq[k]; });
    return out;
  }

  // ---------- Momentos clave de la partida ----------
  // Por mano: neto del héroe, si se jugó, errores del coach y suerte (bad beat / remontada) según su equity real
  // en el momento en que dejó de haber decisiones (última acción antes de repartir el resto del tablero).
  function summaries(data) {
    return data.hands.map((H, hi) => {
      const frames = buildHand(data, hi);
      const last = frames[frames.length - 1] || {};
      const net = last.net || 0;
      const decIdx = H.e.filter((e) => e[0] === 'D').map((e) => e[1]);
      const decs = decIdx.map((i) => data.decs[i]).filter(Boolean);
      const loss = decs.reduce((a, d) => a + (d.ok ? 0 : d.loss || 0), 0);
      const tags = [];
      const heroIn = !!(H.h && H.h[0]);
      const elim = H.e.some((e) => e[0] === 'E' && e[1].some(([s]) => s === 0));
      // Fotograma de la última acción: a partir de ahí solo se reparten cartas
      let luck = null;
      let lastAct = -1;
      frames.forEach((f, i) => { if (f.kind === 'action') lastAct = i; });
      const f = lastAct >= 0 ? frames[lastAct] : null;
      const heroLive = f && f.players[0].inHand && !f.players[0].folded;
      const contenders = f ? f.players.filter((p) => p.inHand && !p.folded && !p.out).length : 0;
      const wentToShowdown = frames.some((x) => x.kind === 'showdown');
      if (f && heroLive && contenders >= 2 && f.board.length < 5 && wentToShowdown) {
        const eq = frameEquity(f, { iters: 2500 })[0];
        const wonMain = frames.some((x) => x.kind === 'pot' && x.winners.has(0));
        if (eq !== null) {
          luck = { eq, won: wonMain };
          if (eq >= 0.7 && !wonMain) tags.push({ key: 'badbeat', label: 'Bad beat' });
          if (eq <= 0.3 && wonMain) tags.push({ key: 'suckout', label: 'Remontada' });
        }
      }
      if (decs.some((d) => !d.ok)) tags.push({ key: 'error', label: 'Error ' + (loss >= 0.05 ? '−' + (Math.round(loss * 10) / 10).toString().replace('.', ',') + ' BB' : '') });
      if (elim) tags.push({ key: 'elim', label: 'Eliminado' });
      return { hi, n: H.n, net, heroIn, played: decs.length > 0, decisions: decs.length, loss: round(loss, 2), tags, luck, bb: H.bb };
    });
  }

  PK.Replay = { Recorder, slimDecision, buildHand, knownEquity, frameEquity, summaries };
  if (typeof module !== 'undefined' && module.exports) module.exports = PK.Replay;
})(typeof window !== 'undefined' ? window : globalThis);
