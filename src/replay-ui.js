/* Mesa Final — replay-ui.js: el modo repetición (DOM).
 * Vuelve atrás en el tiempo por las manos de un torneo ya terminado: paso a paso o en reproducción automática,
 * con las cartas de los rivales (oscurecidas si en la partida no se veían), la equity real de cada uno estilo
 * retransmisión de TV y el coach desglosando cada decisión tuya. No se puede cambiar nada: solo mirar.
 */
(function (root) {
  'use strict';
  const PK = (root.PK = root.PK || {});
  const doc = root.document;
  const UI = PK.UI;
  const { h, clear, fmtChips, pct, signed } = UI;
  const P = () => (PK.App && PK.App.parts) || {};
  const RP = () => PK.Replay;

  const S = {
    box: null, report: null, data: null, sums: null, hi: 0, fi: 0, frames: [], playing: false, timer: null,
    xray: true, edge: true, filter: 'all', ui: null, eq: new Map(), dom: null, active: false,
  };
  const STREET = { preflop: 'Preflop', flop: 'Flop', turn: 'Turn', river: 'River', showdown: 'Showdown' };
  const lsGet = (k, d) => UI.lsGet(k, d);

  // ---------- Entrada desde el enrutado ----------
  function show(box, report) {
    S.box = box;
    S.active = true;
    doc.body.classList.add('rp-mode');
    if (!report) { renderEmpty('Abre un informe y pulsa «Ver la partida».'); return; }
    if (S.report && S.report.id === report.id && S.data) { render(); return; }
    S.report = report; S.data = null; S.sums = null; S.eq.clear(); S.hi = 0; S.fi = 0;
    S.xray = lsGet('mf.rp.xray', true); S.edge = lsGet('mf.rp.edge', true);
    clear(box).append(h('div', { class: 'rp rp--loading' }, h('p', { class: 'eyebrow' }, 'Cargando la partida…')));
    Promise.resolve(PK.Store.getReplay(report.id)).catch(() => null).then((data) => {
      if (S.report !== report) return;
      if (!data || !data.hands || !data.hands.length) { renderEmpty('Este torneo no tiene repetición: solo se graban los torneos jugados desde que existe esta función.'); return; }
      S.data = data;
      S.sums = RP().summaries(data);
      // Empieza en la primera mano con un error tuyo o un momento clave; si no hay, en la primera que jugaste
      const first = S.sums.find((s) => s.tags.some((t) => t.key === 'error' || t.key === 'badbeat' || t.key === 'suckout')) || S.sums.find((s) => s.played) || S.sums[0];
      openHand(first.hi, 0);
    });
  }
  function hide() {
    S.active = false;
    stop();
    doc.body.classList.remove('rp-mode');
  }
  function renderEmpty(msg) {
    clear(S.box).append(h('div', { class: 'rp rp--empty panel' },
      h('p', { class: 'eyebrow brass' }, 'Repetición'), h('h2', {}, 'Nada que repetir'), h('p', { class: 'muted' }, msg),
      h('button', { class: 'btn btn--primary', type: 'button', onclick: back }, 'Volver al informe')));
  }
  function back() {
    stop();
    if (PK.App && PK.App.state && S.report) PK.App.state.report = S.report;
    PK.App.go('informe');
  }

  // ---------- Navegación ----------
  function openHand(hi, fi) {
    S.hi = Math.max(0, Math.min(S.data.hands.length - 1, hi));
    S.frames = RP().buildHand(S.data, S.hi);
    S.fi = fi === 'end' ? S.frames.length - 1 : Math.max(0, Math.min(S.frames.length - 1, fi || 0));
    render();
  }
  function step(d) {
    const nf = S.fi + d;
    if (nf < 0) { if (S.hi > 0) openHand(S.hi - 1, 'end'); return; }
    if (nf >= S.frames.length) { if (S.hi < S.data.hands.length - 1) openHand(S.hi + 1, 0); else stop(); return; }
    S.fi = nf;
    paintFrame();
  }
  // Reproducción automática: más pausa en lo importante (calles, decisiones, botes)
  const DELAY = { start: 900, antes: 500, post: 500, deal: 900, action: 950, decision: 2200, street: 1300, reveal: 1200, showdown: 1700, pot: 1800, return: 800, end: 1600 };
  function play() {
    if (S.playing) { stop(); return; }
    S.playing = true;
    syncControls();
    tick();
  }
  function tick() {
    if (!S.playing || !S.active) return;
    const f = S.frames[S.fi];
    S.timer = setTimeout(() => {
      if (!S.playing) return;
      if (S.fi >= S.frames.length - 1 && S.hi >= S.data.hands.length - 1) { stop(); return; }
      step(1);
      tick();
    }, root.matchMedia && root.matchMedia('(prefers-reduced-motion: reduce)').matches ? 1400 : DELAY[(f && f.kind) || 'action'] || 900);
  }
  function stop() {
    S.playing = false;
    if (S.timer) clearTimeout(S.timer);
    S.timer = null;
    syncControls();
  }

  // ---------- Pantalla ----------
  function render() {
    stop();
    const data = S.data;
    const H = data.hands[S.hi];
    const date = S.report && S.report.endedAt ? UI.fmtDate(S.report.endedAt) : '';
    const tog = (label, on, fn, title) => h('button', { class: 'rp__tog', type: 'button', 'aria-pressed': on ? 'true' : 'false', title, onclick: fn }, label);
    const bar = h('div', { class: 'tbar rp__bar' },
      h('button', { class: 'btn btn--ghost btn--sm', type: 'button', onclick: back }, '← Informe'),
      h('div', { class: 'tbar__cell' }, h('span', { class: 'eyebrow' }, 'Repetición' + (date ? ' · ' + date : '')), h('b', { class: 'num rp__handno' })),
      h('span', { class: 'tbar__spacer' }),
      h('div', { class: 'seg rp__toggles', role: 'group', 'aria-label': 'Qué enseñar' },
        tog('Cartas de los rivales', S.xray, () => { S.xray = !S.xray; UI.lsSet('mf.rp.xray', S.xray); render(); }, 'Ver las cartas que en la partida estaban ocultas (salen oscurecidas)'),
        tog('Equity real', S.edge, () => { S.edge = !S.edge; UI.lsSet('mf.rp.edge', S.edge); render(); }, 'Probabilidad de ganar de cada jugador con todas las cartas a la vista')));
    const ui = P().TableUI(H.st.length);
    ui.speed = 0.55;
    S.ui = ui;
    // Placa: añade el rótulo de equity real a cada asiento
    ui.seats.forEach((Seat) => { Seat.eq = h('span', { class: 'seat__eq num', hidden: true }); Seat.plate.append(Seat.eq); });
    const caption = h('p', { class: 'rp__caption', 'aria-live': 'polite' });
    const stepTxt = h('span', { class: 'rp__step num' });
    const scrub = h('input', { type: 'range', class: 'rp__scrub', min: '0', max: String(S.frames.length - 1), value: String(S.fi), 'aria-label': 'Paso de la mano', oninput: (e) => { stop(); S.fi = +e.target.value; paintFrame(); } });
    const btn = (label, title, fn, cls) => h('button', { class: 'btn ' + (cls || '') + ' rp__ctl', type: 'button', title, 'aria-label': title, onclick: fn }, label);
    const playBtn = btn('Reproducir', 'Reproducir o pausar (Espacio)', play, 'btn--primary rp__play');
    const controls = h('div', { class: 'rp__controls' },
      btn('⏮', 'Mano anterior (Mayús + ←)', () => { stop(); openHand(S.hi - 1, 0); }),
      btn('◀', 'Paso anterior (←)', () => { stop(); step(-1); }),
      playBtn,
      btn('▶', 'Paso siguiente (→)', () => { stop(); step(1); }),
      btn('⏭', 'Mano siguiente (Mayús + →)', () => { stop(); openHand(S.hi + 1, 0); }));
    const side = h('aside', { class: 'coach panel rp__coach', 'aria-label': 'El coach' });
    const hands = handsList();
    S.dom = { bar, caption, stepTxt, scrub, playBtn, side, hands };
    clear(S.box).append(h('div', { class: 'rp' },
      h('div', { class: 'tview rp__view' },
        h('div', { class: 'tview__main' }, bar, ui.el,
          h('div', { class: 'rp__now' }, caption, stepTxt), scrub, controls, hands),
        side)));
    root.requestAnimationFrame(paintFrame);
  }

  function handsList() {
    const filters = [['all', 'Todas'], ['played', 'Jugadas por ti'], ['error', 'Con error'], ['key', 'Momentos clave']];
    const list = S.sums.filter((s) => S.filter === 'all' || (S.filter === 'played' && s.played) || (S.filter === 'error' && s.tags.some((t) => t.key === 'error')) || (S.filter === 'key' && s.tags.some((t) => t.key !== 'error')));
    return h('section', { class: 'rp__hands' },
      h('div', { class: 'rp__handshead' }, h('span', { class: 'eyebrow' }, 'Manos de la partida'),
        h('div', { class: 'seg', role: 'group', 'aria-label': 'Filtrar manos' }, filters.map(([k, label]) =>
          h('button', { type: 'button', 'aria-pressed': S.filter === k ? 'true' : 'false', onclick: () => { S.filter = k; const n = handsList(); S.dom.hands.replaceWith(n); S.dom.hands = n; } }, label)))),
      list.length ? h('ol', { class: 'rp__handlist' }, list.map((s) => h('li', {},
        h('button', { type: 'button', class: 'rp__hand' + (s.hi === S.hi ? ' is-now' : '') + (s.heroIn ? '' : ' is-out'), onclick: () => openHand(s.hi, 0) },
          h('b', { class: 'num' }, '#' + s.n),
          h('span', { class: 'num ' + (s.net > 0 ? 'good' : s.net < 0 ? 'bad' : 'dim') }, s.net ? (s.net > 0 ? '+' : '−') + fmtChips(Math.abs(s.net)) : '±0'),
          s.tags.map((t) => h('em', { class: 'rp__tag is-' + t.key }, t.label)))))) : h('p', { class: 'muted rp__nohands' }, 'Ninguna mano con este filtro.'));
  }

  function flagOf(a) {
    if (a.type === 'fold') return { text: 'Retirado', kind: 'fold' };
    if (a.type === 'check') return { text: 'Pasa', kind: 'check' };
    if (a.allIn || a.type === 'allin') return { text: 'All-in ' + fmtChips(a.to || a.amount), kind: 'allin' };
    if (a.type === 'call') return { text: 'Paga ' + fmtChips(a.amount), kind: 'call' };
    if (a.type === 'bet') return { text: 'Apuesta ' + fmtChips(a.to), kind: 'bet' };
    return { text: 'Sube a ' + fmtChips(a.to), kind: 'raise' };
  }
  function equityAt(fi) {
    const key = S.hi + ':' + fi;
    if (!S.eq.has(key)) S.eq.set(key, RP().frameEquity(S.frames[fi], { iters: 4000 }));
    return S.eq.get(key);
  }

  function paintFrame() {
    const f = S.frames[S.fi];
    if (!f || !S.ui) return;
    const H = S.data.hands[S.hi];
    // Cartas: con «Cartas de los rivales» se ven todas (las ocultas en la partida, oscurecidas); sin ello, solo las que se vieron
    const view = Object.assign({}, f, { players: f.players.map((p, i) => Object.assign({}, p, { hole: S.xray || f.visible[i] ? p.hole : [] })) });
    const flags = {};
    for (const a of f.actions || []) if (a.street === f.street || a.type === 'fold') flags[a.seat] = flagOf(a);
    const acting = f.kind === 'decision' ? 0 : f.kind === 'action' ? f.seat : -1;
    S.ui.paint(view, { flags, acting, dealt: f.dealt, hint: false, hidden: false, winners: f.winners || new Set(), guesses: {} });
    // Oscurecer las cartas que en la partida no se veían
    S.ui.seats.forEach((Seat, i) => Seat.el.classList.toggle('is-xray', S.xray && i > 0 && f.dealt && !f.visible[i] && f.players[i].hole.length === 2 && !f.players[i].folded));
    // Equity real en cada placa
    const eqs = S.edge && f.dealt ? equityAt(S.fi) : null;
    const live = eqs ? eqs.filter((x) => x !== null).length : 0;
    const best = eqs ? Math.max(...eqs.map((x) => (x === null ? -1 : x))) : -1;
    S.ui.seats.forEach((Seat, i) => {
      const x = eqs ? eqs[i] : null;
      const showIt = x !== null && x !== undefined && live >= 2 && f.kind !== 'end';
      Seat.eq.hidden = !showIt;
      if (showIt) {
        Seat.eq.textContent = pct(x);
        Seat.eq.className = 'seat__eq num' + (x === best ? ' is-lead' : '');
      }
    });
    // Rótulo del ganador
    if (f.kind === 'pot') { const w = [...f.winners]; S.ui.banner && S.ui.banner(w.map((s) => (s === 0 ? 'Tú' : S.data.seats[s].n)).join(' y '), f.caption, w.includes(0) ? 'hero' : ''); }
    else if (S.ui.clearBanner) S.ui.clearBanner();
    // Textos y controles
    const d = S.dom;
    d.caption.textContent = f.caption;
    d.stepTxt.textContent = (STREET[f.street] || '') + ' · paso ' + (S.fi + 1) + ' de ' + S.frames.length;
    d.scrub.max = String(S.frames.length - 1);
    d.scrub.value = String(S.fi);
    d.bar.querySelector('.rp__handno').textContent = 'Mano ' + H.n + ' · ' + (S.hi + 1) + ' de ' + S.data.hands.length;
    d.hands.querySelectorAll('.rp__hand').forEach((b) => b.classList.toggle('is-now', b.querySelector('b').textContent === '#' + H.n));
    // La mano actual a la vista dentro de su lista, sin mover la página
    const cur = d.hands.querySelector('.rp__hand.is-now');
    const list = d.hands.querySelector('.rp__handlist');
    if (cur && list) {
      const li = cur.parentElement;
      if (li.offsetLeft < list.scrollLeft || li.offsetLeft + li.offsetWidth > list.scrollLeft + list.clientWidth) list.scrollLeft = li.offsetLeft - (list.clientWidth - li.offsetWidth) / 2;
    }
    renderSide(f);
    syncControls();
  }

  // El coach: tu decisión desglosada (la de este paso o la última de la mano hasta aquí) o el resumen de la mano
  function renderSide(f) {
    const side = clear(S.dom.side);
    const head = (title) => h('div', { class: 'coach__head' }, h('div', {}, h('p', { class: 'eyebrow' }, 'El coach'), h('h3', {}, title)), UI.icon('coach'));
    let decIdx = null, decFi = -1;
    for (let i = S.fi; i >= 0; i--) { const x = S.frames[i]; if (x.dec !== null && x.dec !== undefined) { decIdx = x.dec; decFi = i; break; } }
    const sum = S.sums[S.hi];
    if (decIdx === null) {
      side.append(head(sum.heroIn ? (sum.played ? 'Mano ' + sum.n : 'Sin decisiones tuyas aún') : 'No jugabas esta mano'));
      side.append(h('p', { class: 'coach__empty' }, sum.played ? 'Avanza hasta tu turno para ver la decisión desglosada.' : sum.heroIn ? 'Te retiraste sin decidir nada relevante o la mano acabó antes de tu turno.' : 'Estabas eliminado o fuera de esta mano.'));
      legend(side);
      return;
    }
    const d = S.data.decs[decIdx];
    const bb = d.bb || 1;
    side.append(head('Tu decisión · ' + (STREET[d.street] || '')));
    const loss = d.loss || 0;
    const kind = d.ok ? 'good' : loss < 1 ? 'warn' : 'bad';
    side.append(h('div', { class: 'coach__verdict is-' + kind },
      h('span', { class: 'eyebrow' }, 'Elegiste: ' + ((d.ch && d.ch.label) || '—')),
      h('b', {}, d.ok ? (loss < 0.05 ? 'Óptima' : 'Correcta') : signed(-loss, 1) + ' BB respecto a la óptima · ' + (d.best || ''))));
    // Equity del coach (lo que podías saber) frente a la real (con todas las cartas)
    const real = equityAt(decFi > 0 ? decFi : S.fi)[0];
    side.append(h('section', { class: 'rp__eqs' },
      h('div', {}, h('span', { class: 'eyebrow' }, 'Tu equity estimada'), h('b', { class: 'big-num' }, pct(d.eq || 0)), h('small', { class: 'muted' }, 'contra los rangos: lo que podías saber')),
      h('div', {}, h('span', { class: 'eyebrow' }, 'Tu equity real'), h('b', { class: 'big-num brass' }, real === null || real === undefined ? '—' : pct(real)), h('small', { class: 'muted' }, 'con todas las cartas a la vista'))));
    const an = {
      options: d.opts.map((o, i) => ({ key: 'o' + i, label: o[0], evBB: o[1], type: o[2] })), bb,
      pot: d.pot, toCall: d.toCall, equity: d.eq, requiredEquity: d.po, potOdds: d.po,
    };
    const bestI = an.options.reduce((bi, o, i, arr) => (o.evBB > arr[bi].evBB ? i : bi), 0);
    an.bestKey = 'o' + bestI;
    if (d.toCall > 0) side.append(P().coachOdds(an));
    side.append(P().coachEv(an, { chosen: d.ch, chosenEV: ((an.options.find((o) => o.label === (d.ch && d.ch.label)) || {}).evBB || 0) * bb }));
    if (d.why) side.append(h('section', { class: 'coach__sec' }, h('h4', {}, 'Por qué'), h('p', { class: 'coach__small' }, d.why)));
    side.append(h('p', { class: 'coach__small muted' }, 'La decisión se juzga con lo que podías saber. Que luego ganaras o perdieras la mano es la suerte de las cartas.'));
  }
  function legend(side) {
    side.append(h('section', { class: 'coach__sec rp__legend' },
      h('h4', {}, 'Cómo leer la repetición'),
      h('ul', { class: 'coach__notes' },
        h('li', {}, 'Las cartas oscurecidas no se veían durante la partida. Las normales se enseñaron en el showdown o eran tuyas.'),
        h('li', {}, 'El porcentaje de cada placa es la equity real: la probabilidad de ganar de cada jugador con todas las cartas a la vista. Quien va por delante sale en latón.'),
        h('li', {}, 'Bad beat: ibas al 70 % o más y perdiste. Remontada: ibas al 30 % o menos y ganaste.'))));
  }
  function syncControls() {
    if (!S.dom) return;
    S.dom.playBtn.textContent = S.playing ? 'Pausa' : 'Reproducir';
    S.dom.playBtn.setAttribute('aria-pressed', S.playing ? 'true' : 'false');
  }

  // Teclado: ← → pasos, Mayús + ← → manos, Espacio reproduce o pausa
  doc.addEventListener('keydown', (e) => {
    if (!S.active || !S.data || !S.box || S.box.hidden || e.ctrlKey || e.metaKey || e.altKey) return;
    if (/^(INPUT|TEXTAREA|SELECT)$/.test((e.target && e.target.tagName) || '') && e.target.type !== 'range') return;
    if (e.key === 'ArrowRight') { e.preventDefault(); stop(); if (e.shiftKey) openHand(S.hi + 1, 0); else step(1); }
    else if (e.key === 'ArrowLeft') { e.preventDefault(); stop(); if (e.shiftKey) openHand(S.hi - 1, 0); else step(-1); }
    else if (e.key === ' ') { e.preventDefault(); play(); }
  });

  PK.ReplayUI = { show, hide };
})(typeof window !== 'undefined' ? window : globalThis);
