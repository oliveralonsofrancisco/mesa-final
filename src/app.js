/* Mesa Final — app.js: arranque, enrutado, lobby, mesa, acciones del héroe, cabina del coach y bucle de juego.
 * Se programa contra el contrato de SPEC.md: PK.Game / PK.AI / PK.Coach / PK.Store / PK.Views se resuelven
 * al llamar (nunca en tiempo de carga) y la UI solo lee t.getView(0). */
(function (root) {
  'use strict';
  const PK = (root.PK = root.PK || {});
  const UI = PK.UI;
  const { h, clear, fmtChips, fmtBB, pct, signed, ordinal, icon, cardEl, cardsEl, cardInline, chipStackEl, toast, modal } = UI;
  const doc = root.document;
  const $ = (sel, el) => (el || doc).querySelector(sel);
  const ABORT = Symbol('abort');
  const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
  const cls = (el, name, on) => el.classList.toggle(name, !!on);
  const setVars = (el, vars) => { for (const k in vars) el.style.setProperty(k, vars[k]); return el; };
  const reducedMotion = () => !!(root.matchMedia && root.matchMedia('(prefers-reduced-motion: reduce)').matches);
  const profileKeys = ['pasivo', 'agresivo', 'solido'];

  // ---------- Datos de respaldo (si ai.js / game.js aún no están) ----------
  const BLIND_FALLBACK = { turbo: { label: 'Turbo', hands: 6 }, rapido: { label: 'Rápido', hands: 10 }, normal: { label: 'Normal', hands: 15 }, sin: { label: 'Sin subida', hands: 0 } };
  const PROFILE_FALLBACK = {
    solido: { key: 'solido', letter: 'S', label: 'Sólido', desc: 'Pocas manos y bien elegidas; juega por posición.' },
    agresivo: { key: 'agresivo', letter: 'A', label: 'Agresivo', desc: 'Sube mucho y farolea.' },
    pasivo: { key: 'pasivo', letter: 'P', label: 'Pasivo', desc: 'Paga demasiado y casi nunca sube.' },
  };
  const DIFF_FALLBACK = {
    principiante: { label: 'Principiante', desc: 'Pagan casi todo y apuestan con claridad: una gran apuesta suele ser una mano fuerte.', skill: [0.1, 0.3], mix: { pasivo: 0.55, agresivo: 0.3, solido: 0.15 } },
    normal: { label: 'Normal', desc: 'Estilos variados que cometen errores, pero castigan los tuyos si juegas sin criterio.', skill: [0.4, 0.6], mix: { pasivo: 0.35, agresivo: 0.3, solido: 0.35 } },
    dificil: { label: 'Difícil', desc: 'Agresivos y sólidos que respetan la posición y el tamaño de las apuestas.', skill: [0.65, 0.8], mix: { pasivo: 0.15, agresivo: 0.4, solido: 0.45 } },
    pro: { label: 'Pro', desc: 'Casi sin fugas: hacen push o fold con pocas ciegas y explotan tus tendencias.', skill: [0.85, 1], mix: { pasivo: 0.05, agresivo: 0.45, solido: 0.5 } },
  };
  const profiles = () => Object.assign({}, PROFILE_FALLBACK, (PK.AI && PK.AI.PROFILES) || {});
  const blindSpeeds = () => (PK.Game && PK.Game.BLIND_SPEEDS) || BLIND_FALLBACK;
  const diffInfo = (key) => Object.assign({}, DIFF_FALLBACK[key], (PK.AI && PK.AI.DIFFICULTIES && PK.AI.DIFFICULTIES[key]) || {});
  const profileLetter = (key) => (profiles()[key] || {}).letter || '?';

  const store = () => PK.Store;

  // ---------- Estado de la aplicación ----------
  const ROUTES = [
    { id: 'jugar', label: 'Jugar', icon: 'play', view: 'view-lobby' },
    { id: 'entrenar', label: 'Entrenar', icon: 'train', view: 'view-train' },
    { id: 'informe', label: 'Informe', icon: 'report', view: 'view-report' },
    { id: 'estadisticas', label: 'Estadísticas', icon: 'stats', view: 'view-stats' },
    { id: 'herramientas', label: 'Herramientas', icon: 'tools', view: 'view-tools' },
  ];
  const DEFAULTS = {
    difficulty: 'normal', numBots: 5, startStack: 1500, startBB: 50, blindSpeed: 'rapido',
    coachMode: 'siempre', hiddenProfiles: false, animSpeed: 'normal', fourColor: true,
    custom: { pasivo: 35, agresivo: 30, solido: 35, skill: 0.5 },
  };
  const SPEEDS = { normal: 1, rapida: 0.45, minima: 0.06 };
  const App = { settings: null, run: null, route: 'jugar', reports: [], global: null, report: null, lobby: null, toolsDone: false };

  function loadSettings() {
    let saved = {};
    try { saved = store().getSettings() || {}; } catch (e) { saved = {}; }
    const s = Object.assign({}, DEFAULTS, saved);
    s.custom = Object.assign({}, DEFAULTS.custom, saved.custom || {});
    return s;
  }
  function setSetting(key, value) {
    App.settings[key] = value;
    try { store().saveSettings(App.settings); } catch (e) { /* sin persistencia */ }
    if (key === 'fourColor') applyDeck();
    syncLobby();
  }
  const applyDeck = () => doc.body.classList.toggle('two-color', !App.settings.fourColor);

  // Mezcla de perfiles por número de rivales (método del mayor resto)
  function composition(mix, n) {
    const total = profileKeys.reduce((a, k) => a + (mix[k] || 0), 0) || 1;
    const raw = profileKeys.map((k) => ((mix[k] || 0) / total) * n);
    const out = raw.map(Math.floor);
    const rest = n - out.reduce((a, b) => a + b, 0);
    raw.map((r, i) => ({ i, f: r - Math.floor(r) })).sort((a, b) => b.f - a.f).slice(0, rest).forEach((o) => out[o.i]++);
    return Object.fromEntries(profileKeys.map((k, i) => [k, out[i]]));
  }
  const customMix = () => { const c = App.settings.custom; return { pasivo: c.pasivo, agresivo: c.agresivo, solido: c.solido }; };
  const diffMix = (key) => (key === 'custom' ? customMix() : diffInfo(key).mix || DIFF_FALLBACK.normal.mix);
  const nearestDifficulty = (skill) => (skill < 0.35 ? 'principiante' : skill < 0.6 ? 'normal' : skill < 0.8 ? 'dificil' : 'pro');
  const skillOf = (key) => (key === 'custom' ? App.settings.custom.skill : ((diffInfo(key).skill || [0.4, 0.6]).reduce((a, b) => a + b, 0) / 2));

  // ---------- Enrutado y barra lateral ----------
  function buildRail() {
    const rail = $('#rail');
    clear(rail);
    rail.append(
      h('a', { class: 'rail__brand', href: '#jugar', 'aria-label': 'Mesa Final' }, h('span', { html: UI.ICONS.mark }), h('span', { class: 'name' }, 'Mesa Final')),
      ...ROUTES.map((r) => h('button', { class: 'rail__item', type: 'button', dataset: { route: r.id }, onclick: () => go(r.id) }, icon(r.icon), h('span', {}, r.label))),
      h('div', { class: 'rail__spacer' }),
      h('div', { class: 'rail__store', id: 'rail-store' }, h('span', { class: 'dot' }), h('span', { class: 'rail__store-text' }, 'Este navegador')));
  }
  function updateStoreIndicator() {
    const el = $('#rail-store');
    if (!el) return;
    const cloud = store().mode === 'cloud';
    cls(el, 'is-cloud', cloud);
    $('.rail__store-text', el).textContent = cloud ? 'Guardado en tu cuenta' : 'Guardado en este navegador';
  }
  function go(id) {
    if (location.hash === '#' + id) route(); else location.hash = '#' + id;
  }
  function route() {
    const id = (location.hash || '#jugar').slice(1);
    const replay = id === 'repeticion' && !!PK.ReplayUI;
    const r = replay ? { id: 'repeticion', view: 'view-replay' } : ROUTES.find((x) => x.id === id) || ROUTES[0];
    App.route = r.id;
    const target = r.id === 'jugar' ? (App.run ? 'view-table' : 'view-lobby') : r.view;
    ['view-lobby', 'view-table', 'view-train', 'view-replay', 'view-report', 'view-stats', 'view-tools'].forEach((v) => { const el = doc.getElementById(v); if (el) el.hidden = v !== target; });
    doc.body.dataset.view = target.replace('view-', '');
    lockLandscape(target === 'view-table');
    setDrawer(null); // al cambiar de sección se cierran el menú y el coach desplegables
    doc.querySelectorAll('.rail__item').forEach((b) => {
      if (b.dataset.route === (replay ? 'informe' : r.id)) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current');
      const badge = $('.badge', b);
      const live = b.dataset.route === 'jugar' && App.run && r.id !== 'jugar';
      if (live && !badge) b.append(h('span', { class: 'badge', title: 'Torneo en curso' }));
      if (!live && badge) badge.remove();
    });
    if (r.id === 'jugar' && !App.run) refreshLobby();
    if (r.id === 'informe') renderReportView();
    if (r.id === 'estadisticas') renderStatsView();
    if (r.id === 'herramientas') renderToolsView();
    if (replay) PK.ReplayUI.show($('#view-replay'), App.replayReport || App.report);
    else if (PK.ReplayUI && PK.ReplayUI.hide) PK.ReplayUI.hide();
    if (r.id === 'entrenar' && PK.TrainUI) PK.TrainUI.show($('#view-train'));
    else if (PK.TrainUI && PK.TrainUI.hide) PK.TrainUI.hide();
    root.scrollTo(0, 0);
  }

  // Muestra una vista de PK.Views o un estado provisional si todavía no existe
  function viewInto(container, name, ...args) {
    clear(container);
    const V = PK.Views;
    if (!V || typeof V[name] !== 'function') {
      container.append(h('div', { class: 'panel stub' }, h('p', { class: 'eyebrow' }, 'Un momento'), h('h2', {}, 'Preparando esta sección'), h('p', { class: 'muted' }, 'Esta pantalla aún se está cargando. Vuelve a entrar en unos segundos.')));
      return;
    }
    try { V[name](container, ...args); } catch (err) {
      console.error(err);
      clear(container).append(h('div', { class: 'panel stub' }, h('h2', {}, 'No se pudo mostrar'), h('p', { class: 'muted' }, 'Algo ha fallado al pintar esta sección. Inténtalo de nuevo.')));
    }
  }
  function renderReportView() {
    const box = $('#view-report');
    if (!App.report && App.reports.length) App.report = App.reports[0];
    if (!App.report) {
      clear(box).append(h('div', { class: 'panel empty' }, h('p', { class: 'eyebrow' }, 'Informe'), h('h2', {}, 'Aún no has terminado ningún torneo'),
        h('p', { class: 'muted' }, 'Cuando acabes o abandones una partida, aquí verás tu nota, tus errores más caros y tus fugas.'),
        h('button', { class: 'btn btn--primary', type: 'button', onclick: () => go('jugar') }, 'Jugar un torneo')));
      return;
    }
    viewInto(box, 'renderReport', App.report, { onPlayAgain: () => { App.run = null; go('jugar'); }, onStats: () => go('estadisticas'), global: App.global,
      onReplay: PK.ReplayUI ? () => { App.replayReport = App.report; go('repeticion'); } : null });
  }
  function renderStatsView() {
    const box = $('#view-stats');
    viewInto(box, 'renderStats', App.reports, {
      onOpenReport: (rep) => { App.report = rep; go('informe'); },
      onNewTournament: () => go('jugar'),
      onClear: () => {
        // views.js ya ha pedido confirmación: aquí se borra también lo guardado (nube y navegador)
        App.reports = []; App.global = null; App.report = null;
        Promise.resolve(store().clearAll()).catch(() => {});
        renderStatsView(); updateLobbyStats();
      },
      storeMode: store().mode,
    });
  }
  function renderToolsView() {
    if (App.toolsDone) return;
    App.toolsDone = true;
    viewInto($('#view-tools'), 'renderTools');
  }
  function refreshReports() {
    return Promise.resolve(store().listReports()).then((list) => {
      App.reports = Array.isArray(list) ? list : [];
      App.global = null;
      if (App.reports.length && PK.Coach && PK.Coach.aggregate) { try { App.global = PK.Coach.aggregate(App.reports); } catch (e) { App.global = null; } }
      updateLobbyStats();
      if (App.route === 'estadisticas') renderStatsView();
      if (App.route === 'informe') renderReportView(); // al recargar en #informe, los informes llegan después del primer pintado
    }).catch(() => {});
  }

  // ======================================================================
  //  Mesa: tapete, asientos y animaciones (TableUI)
  // ======================================================================
  const holeToken = (c) => ({ k: String(c), c });
  const BACK = { k: 'b', c: null };
  const GHOST = { k: 'g', c: null };

  // Sincroniza un contenedor de cartas con una lista de fichas {k, c}; anima solo las nuevas
  function syncCards(box, tokens, o) {
    const old = Array.from(box.children);
    let seq = 0;
    tokens.forEach((tk, i) => {
      let el = old[i];
      if (!el || el.dataset.k !== tk.k) {
        const prevBack = el && el.dataset.k === 'b';
        const anim = tk.k === 'g' ? null : prevBack ? 'flip' : (o.anim || 'deal');
        const delay = anim ? (o.base || 0) + (o.stagger || 0) * seq++ : 0;
        if (tk.k === 'b') el = cardEl(0, { size: o.size, back: true, anim, delay });
        else if (tk.k === 'g') el = cardEl(null, { size: o.size, ghost: true });
        else el = cardEl(tk.c, { size: o.size, anim, delay });
        el.dataset.k = tk.k;
        if (old[i]) old[i].replaceWith(el); else box.append(el);
      }
      const face = tk.k !== 'b' && tk.k !== 'g';
      cls(el, 'is-hl', face && o.hl && o.hl.has(tk.c));
      cls(el, 'is-dim', face && o.hl && !o.hl.has(tk.c));
    });
    while (box.children.length > tokens.length) box.lastElementChild.remove();
  }

  const posLabel = (view, i) => { try { return (PK.Game && PK.Game.positionName ? PK.Game.positionName(view, i) : '') || ''; } catch (e) { return ''; } };
  const obsProfile = (stats) => {
    if (PK.AI && PK.AI.observedProfile) { try { return PK.AI.observedProfile(stats); } catch (e) { /* cae al cálculo local */ } }
    const n = stats.hands || 0;
    return { hands: n, vpip: n ? stats.vpip / n : 0, pfr: n ? stats.pfr / n : 0, af: stats.postCalls ? stats.postBets / stats.postCalls : stats.postBets ? 9 : 0 };
  };
  const pctLike = (x) => Math.round(x <= 1 ? x * 100 : x) + '\u00a0%';

  function TableUI(n, opts = {}) {
    const ui = { n, speed: 1, view: null };
    const seats = [];
    const potVal = h('b', { class: 'num' }, '0');
    const potBB = h('span', { class: 'pot__bb num' });
    const potEl = h('div', { class: 'pot is-empty' }, h('span', { class: 'eyebrow' }, 'Bote'), potVal, potBB);
    const boardEl = h('div', { class: 'tbl__board' });
    const bannerEl = h('div', { class: 'banner', hidden: true });
    const centerEl = h('div', { class: 'tbl__center' }, potEl, boardEl);
    const betsEl = h('div', { class: 'tbl__bets' });
    const dealerEl = h('div', { class: 'dealer', title: 'Botón del dealer' }, 'D');
    const fxEl = h('div', { class: 'tbl__fx' }, bannerEl);
    const endEl = h('div', { class: 'tbl__end', hidden: true });
    const brand = UI.s('svg', { viewBox: '0 0 400 200', 'aria-hidden': 'true' }, UI.s('defs', null, UI.s('path', { id: 'mf-arc', d: 'M 62 66 Q 200 -4 338 66' })),
      UI.s('text', null, UI.s('textPath', { href: '#mf-arc', startOffset: '50%', 'text-anchor': 'middle', text: 'MESA FINAL' })));
    const felt = h('div', { class: 'tbl__felt' }, h('div', { class: 'tbl__line' }), h('div', { class: 'tbl__brand' }, brand));
    const el = h('div', { class: 'tbl' + (opts.mini ? ' tbl--mini' : ''), dataset: { n } }, h('div', { class: 'tbl__rail' }, felt), centerEl, betsEl);
    ui.el = el;
    ui.endEl = endEl;

    function buildSeat(i) {
      const ang = Math.PI / 2 + (i * 2 * Math.PI) / n;
      const cos = Math.cos(ang), sin = Math.sin(ang);
      const place = sin > 0.62 ? 'bottom' : sin < -0.62 ? 'top' : 'side';
      const lateral = i === 0;
      const S = { i, cos, sin, place, betAmt: -1 };
      S.cards = h('div', { class: 'seat__cards' });
      S.name = h('span', { class: 'seat__name' });
      S.prof = h('button', { class: 'seat__prof', type: 'button', hidden: true });
      S.stack = h('b', { class: 'seat__stack num' });
      S.bb = h('span', { class: 'seat__bb num' });
      S.pos = h('span', { class: 'seat__pos' });
      S.out = h('span', { class: 'seat__out' });
      S.hand = h('div', { class: 'seat__hand' });
      S.plate = h('div', { class: 'seat__plate', tabindex: opts.mini || lateral ? null : '0', role: opts.mini || lateral ? null : 'button', 'aria-label': opts.mini || lateral ? null : 'Estadísticas del rival' },
        h('div', { class: 'seat__row' }, S.name, S.prof),
        h('div', { class: 'seat__row seat__row--stack' }, S.stack, S.bb, S.pos), lateral ? S.hand : null, S.out);
      S.flag = h('div', { class: 'seat__flag' });
      S.hud = h('div', { class: 'seat__hud', role: 'tooltip' });
      S.el = h('div', { class: 'seat seat--' + place + (lateral ? ' is-hero' : ''), dataset: { seat: i, hs: cos > 0.3 ? 'r' : 'l' } }, S.cards, S.plate, S.flag, S.hud);
      setVars(S.el, { '--cos': cos.toFixed(4), '--sin': sin.toFixed(4) });
      S.betEl = h('div', { class: 'bet', dataset: { h: lateral ? '1' : '' } });
      setVars(S.betEl, { '--cos': cos.toFixed(4), '--sin': sin.toFixed(4), '--rad': place === 'top' ? 0.5 : place === 'bottom' ? 0.55 : 0.58 });
      betsEl.append(S.betEl);
      if (!opts.mini) {
        const show = () => { fillHud(S); S.el.classList.add('show-hud'); };
        S.el.addEventListener('mouseenter', show);
        S.el.addEventListener('mouseleave', () => { if (!S.pinned) S.el.classList.remove('show-hud'); });
        const toggle = () => { S.pinned = !S.pinned; if (S.pinned) show(); else S.el.classList.remove('show-hud'); };
        S.plate.addEventListener('click', toggle);
        // Con teclado: Tab llega a la placa, Intro o Espacio fijan el HUD y al salir del foco se cierra
        S.plate.addEventListener('keydown', (e) => { if ((e.key === 'Enter' || e.key === ' ') && e.target === S.plate) { e.preventDefault(); e.stopPropagation(); toggle(); } });
        S.plate.addEventListener('focus', show);
        S.plate.addEventListener('blur', () => { if (!S.pinned) S.el.classList.remove('show-hud'); });
        S.prof.addEventListener('click', (e) => { e.stopPropagation(); if (ui.onGuess) ui.onGuess(i); });
      }
      return S;
    }
    for (let i = 0; i < n; i++) seats.push(buildSeat(i));
    betsEl.append(dealerEl);
    el.append(...seats.map((S) => S.el), fxEl, endEl);
    ui.seats = seats;

    function fillHud(S) {
      const p = ui.view && ui.view.players[S.i];
      if (!p) return;
      const o = obsProfile(p.stats || {});
      const row = (k, v) => h('div', { class: 'hud__row' }, h('span', {}, k), h('b', { class: 'num' }, v));
      const rows = (o.hands || 0) < 3 ? [h('p', { class: 'hud__none' }, 'Aún hay pocas manos para leer su estilo.')] : [row('VPIP', pctLike(o.vpip)), row('PFR', pctLike(o.pfr)), row('AF', o.af >= 9 ? '∞' : (o.af || 0).toFixed(1).replace('.', ','))];
      clear(S.hud).append(h('div', { class: 'hud__title' }, p.name, p.isHero ? ' (tú)' : ''), ...rows, row('Manos', String(o.hands || 0)));
    }

    // Pinta el estado completo; ctx = {flags, acting, winners:Set, hl:Set|null, dealt, guesses, hidden}
    ui.paint = (view, ctx) => {
      ui.view = view;
      const bb = view.bb || 1;
      const hero = view.players[0];
      view.players.forEach((p, i) => {
        const S = seats[i];
        const live = !p.out && !p.folded && p.inHand;
        cls(S.el, 'is-out', p.out);
        cls(S.el, 'is-folded', p.folded && !p.out);
        cls(S.el, 'is-allin', p.allIn && live);
        cls(S.el, 'is-acting', ctx.acting === i);
        cls(S.el, 'is-winner', ctx.winners && ctx.winners.has(i));
        cls(S.el, 'is-button', view.button === i);
        S.name.textContent = p.name;
        S.stack.textContent = fmtChips(p.stack);
        S.bb.textContent = p.out ? '' : fmtBB(p.stack, bb);
        S.out.textContent = p.out ? 'Eliminado' + (p.place ? ' · ' + p.place + 'º' : '') : '';
        S.pos.textContent = p.out || !ctx.dealt ? '' : posLabel(view, i);
        // Perfil: letra visible, o selector de lectura si los perfiles están ocultos
        if (!p.isHero && !p.out && (ctx.hidden || p.profile)) {
          const g = ctx.hidden ? (ctx.guesses || {})[i] : p.profile;
          S.prof.hidden = false;
          S.prof.textContent = g ? profileLetter(g) : '?';
          S.prof.disabled = !ctx.hidden;
          S.prof.dataset.p = g || '';
          const label = g && profiles()[g] ? profiles()[g].label : '';
          S.prof.title = ctx.hidden ? 'Tu lectura: ' + (label || 'sin decidir') + '. Pulsa para cambiarla.' : label;
          cls(S.prof, 'is-guess', ctx.hidden);
        } else S.prof.hidden = true;
        const f = ctx.flags && ctx.flags[i];
        S.flag.textContent = f && !p.out ? f.text : '';
        S.flag.className = 'seat__flag' + (f && !p.out ? ' is-on is-' + f.kind : '');
        // Cartas del asiento
        let tokens = [];
        if (ctx.dealt && live) tokens = p.hole && p.hole.length ? p.hole.map(holeToken) : [BACK, BACK];
        const order = (i - view.button + n) % n;
        syncCards(S.cards, tokens, { size: p.isHero ? 'lg' : 'sm', hl: ctx.hl, base: order * 70 * ui.speed, stagger: 160 * ui.speed });
        // Apuesta delante del asiento
        const bet = p.bet > 0 && !p.out ? p.bet : 0;
        S.betEl.getAnimations().forEach((a) => a.cancel());
        if (bet !== S.betAmt) { S.betAmt = bet; clear(S.betEl); if (bet) S.betEl.append(chipStackEl(bet, bb)); }
        cls(S.betEl, 'is-on', bet > 0);
      });
      // Tablero, bote y botón
      const board = (view.board || []).map(holeToken);
      while (board.length < 5) board.push(GHOST);
      syncCards(boardEl, board, { size: 'md', anim: 'flip', hl: ctx.hl, stagger: 170 * ui.speed });
      potVal.textContent = fmtChips(view.pot || 0);
      potBB.textContent = view.pot ? fmtBB(view.pot, bb) : '';
      cls(potEl, 'is-empty', !view.pot);
      const showBtn = view.button >= 0 && view.street !== 'idle';
      cls(dealerEl, 'is-on', showBtn);
      if (showBtn) {
        const B = seats[view.button];
        setVars(dealerEl, { '--cos': B.cos.toFixed(4), '--sin': B.sin.toFixed(4) });
        dealerEl.dataset.h = view.button === 0 ? '1' : '';
      }
      seats[0].hand.textContent = ctx.dealt && hero && !hero.out && !hero.folded && hero.hole && hero.hole.length === 2 ? heroHandLabel(hero.hole, view.board || [], ctx.hint) : '';
    };

    // --- Efectos (Web Animations): cada uno es opcional y se omite si la mesa no se ve ---
    const visible = () => !!el.offsetParent && !reducedMotion();
    const dur = (ms) => Math.max(1, ms * ui.speed);
    const centerOf = (node) => {
      const r = node.getBoundingClientRect(), o = fxEl.getBoundingClientRect();
      return { x: r.left + r.width / 2 - o.left, y: r.top + r.height / 2 - o.top };
    };
    ui.markActing = (i) => seats.forEach((S) => cls(S.el, 'is-acting', S.i === i));
    ui.popBet = (i) => {
      if (!visible() || !seats[i].betAmt) return;
      const a = centerOf(seats[i].plate), b = centerOf(seats[i].betEl);
      seats[i].betEl.animate([{ transform: `translate(${a.x - b.x}px, ${a.y - b.y}px) scale(0.6)`, opacity: 0 }, { transform: 'none', opacity: 1 }], { duration: dur(340), easing: 'cubic-bezier(0.2,0.7,0.2,1)' });
    };
    ui.sweepBets = () => {
      if (!visible()) return Promise.resolve();
      const p = centerOf(potEl);
      const jobs = [];
      seats.forEach((S) => {
        if (!S.betAmt) return;
        const b = centerOf(S.betEl);
        const a = S.betEl.animate([{ transform: 'none', opacity: 1 }, { transform: `translate(${p.x - b.x}px, ${p.y - b.y}px) scale(0.55)`, opacity: 0 }], { duration: dur(400), easing: 'ease-in', fill: 'forwards' });
        jobs.push(a.finished.catch(() => {}));
      });
      return Promise.all(jobs);
    };
    ui.flyPot = (toSeat, amount) => {
      if (!visible()) return Promise.resolve();
      const a = centerOf(potEl), b = centerOf(seats[toSeat].plate);
      const node = h('div', { class: 'fly' }, chipStackEl(amount, (ui.view && ui.view.bb) || 1, false));
      node.style.left = a.x + 'px'; node.style.top = a.y + 'px';
      fxEl.append(node);
      const an = node.animate([{ transform: 'scale(1)', opacity: 1 }, { transform: `translate(${b.x - a.x}px, ${b.y - a.y}px) scale(0.8)`, opacity: 0.1 }], { duration: dur(700), easing: 'cubic-bezier(0.5,0,0.2,1)' });
      return an.finished.catch(() => {}).then(() => node.remove());
    };
    ui.banner = (title, sub, kind) => {
      clear(bannerEl).append(h('b', {}, title), sub ? h('span', {}, sub) : null);
      bannerEl.className = 'banner' + (kind ? ' is-' + kind : '');
      bannerEl.hidden = false;
    };
    ui.clearBanner = () => { bannerEl.hidden = true; };
    return ui;
  }

  // Preflop: la clase de la mano ('A8o'); el percentil de fuerza es ayuda y solo sale si el coach está a la vista (hint)
  function heroHandLabel(hole, board, hint) {
    const E = PK.Engine;
    try {
      if (board.length >= 3) return E.strengthInfo(hole, board).name || '';
      const cls = E.classOf(hole[0], hole[1]);
      if (!hint) return cls;
      return cls + ' · top ' + Math.max(1, Math.round(E.topPct(hole[0], hole[1]) * 100)) + ' %';
    } catch (e) { return ''; }
  }

  // ======================================================================
  //  Lobby
  // ======================================================================
  const lobbySyncs = [];
  function syncLobby() { lobbySyncs.forEach((fn) => fn()); }

  function seg(key, options, label) {
    const btns = options.map((o) => h('button', { type: 'button', 'aria-pressed': 'false', onclick: () => setSetting(key, o.v) }, o.label));
    lobbySyncs.push(() => options.forEach((o, i) => btns[i].setAttribute('aria-pressed', String(App.settings[key] === o.v))));
    return h('div', { class: 'seg', role: 'group', 'aria-label': label }, btns);
  }
  function field(label, control, hintFn) {
    const hint = hintFn ? h('p', { class: 'field__hint' }) : null;
    if (hintFn) lobbySyncs.push(() => { hint.textContent = hintFn(); });
    return h('div', { class: 'field' }, h('span', { class: 'label' }, label), control, hint);
  }
  function compositionEl(getMix) {
    const box = h('div', { class: 'comp' });
    lobbySyncs.push(() => {
      const c = composition(getMix(), App.settings.numBots);
      clear(box);
      profileKeys.forEach((k) => {
        const p = profiles()[k];
        box.append(h('div', { class: 'comp__row' + (c[k] ? '' : ' is-zero'), 'data-p': k },
          h('span', { class: 'comp__tag' }, p.letter), h('span', { class: 'comp__name' }, p.label),
          h('span', { class: 'comp__bar' }, h('i', { style: { width: (c[k] / Math.max(1, App.settings.numBots)) * 100 + '%' } })),
          h('b', { class: 'comp__n num' }, '×' + c[k])));
      });
    });
    return box;
  }
  function meter(getSkill) {
    const pips = [0, 1, 2, 3, 4].map(() => h('i'));
    const box = h('span', { class: 'meter', role: 'img' }, pips);
    const draw = () => { const k = Math.max(1, Math.round(getSkill() * 5)); pips.forEach((p, i) => cls(p, 'on', i < k)); box.setAttribute('aria-label', 'Nivel de los rivales: ' + k + ' de 5'); };
    lobbySyncs.push(draw);
    return box;
  }
  function diffCard(key, idx) {
    const info = key === 'custom' ? { label: 'Personalizado', desc: 'Tú decides la mezcla de estilos y el nivel de los rivales.' } : diffInfo(key);
    const card = h('button', { type: 'button', class: 'diff', 'aria-pressed': 'false', 'data-d': key, onclick: () => setSetting('difficulty', key) },
      h('span', { class: 'diff__top' }, h('span', { class: 'diff__num num' }, '0' + (idx + 1)), meter(() => skillOf(key))),
      h('span', { class: 'diff__name' }, info.label),
      h('span', { class: 'diff__desc' }, info.desc),
      compositionEl(() => diffMix(key)),
      h('span', { class: 'diff__tick', 'aria-hidden': 'true' }, 'Elegida'));
    lobbySyncs.push(() => card.setAttribute('aria-pressed', String(App.settings.difficulty === key)));
    return card;
  }
  function customEditor() {
    const C = () => App.settings.custom;
    const saveCustom = () => { try { store().saveSettings(App.settings); } catch (e) { /* sin persistencia */ } syncLobby(); };
    const slider = (key, label, min, max, step, fmt) => {
      const out = h('b', { class: 'num' });
      const input = h('input', { type: 'range', min, max, step, value: C()[key], 'aria-label': label, oninput: (e) => { C()[key] = +e.target.value; saveCustom(); } });
      lobbySyncs.push(() => { out.textContent = fmt(C()[key]); input.value = C()[key]; });
      return h('label', { class: 'custom__row' }, h('span', {}, label), input, out);
    };
    const box = h('div', { class: 'custom panel', hidden: true },
      h('div', { class: 'eyebrow' }, 'Mesa personalizada'),
      slider('pasivo', 'Pasivos', 0, 100, 5, (v) => v + ' %'),
      slider('agresivo', 'Agresivos', 0, 100, 5, (v) => v + ' %'),
      slider('solido', 'Sólidos', 0, 100, 5, (v) => v + ' %'),
      slider('skill', 'Nivel de los rivales', 0.1, 1, 0.05, (v) => Math.round(v * 100) + ' %'),
      h('p', { class: 'field__hint' }, 'En tus estadísticas esta mesa cuenta como ', h('b', { class: 'custom__as' }), '.'));
    lobbySyncs.push(() => { box.hidden = App.settings.difficulty !== 'custom'; $('.custom__as', box).textContent = diffInfo(nearestDifficulty(C().skill)).label; });
    return box;
  }

  function buildScene() {
    const E = PK.Engine;
    const ui = TableUI(6, { mini: true });
    const names = ['Tú', 'Marlín', 'Rey_Lobo', 'Nuria V', 'Kraken', 'Ibérico'];
    const stacks = [2410, 1180, 3050, 760, 1620, 980];
    const profs = [null, 'solido', 'pasivo', 'agresivo', 'solido', 'pasivo'];
    const hole = E.parseCards('As Ks');
    const players = names.map((name, i) => ({
      seat: i, name, isHero: i === 0, profile: profs[i], stack: stacks[i], bet: i === 2 ? 150 : i === 4 ? 150 : 0, totalIn: 0,
      hole: i === 0 ? hole : [], revealed: false, folded: i === 3 || i === 5, allIn: false, out: false, inHand: true, startStack: stacks[i], stats: {}, place: null,
    }));
    const view = { handNo: 12, street: 'turn', board: E.parseCards('Kh 7s 2d Qs'), button: 4, sb: 25, bb: 50, pot: 1340, toAct: 0, players };
    ui.paint(view, { flags: { 2: { text: 'Sube a 150', kind: 'raise' }, 4: { text: 'Paga 150', kind: 'call' }, 3: { text: 'Retirado', kind: 'fold' }, 5: { text: 'Retirado', kind: 'fold' } }, acting: 0, winners: new Set(), hl: null, dealt: true, guesses: {}, hidden: false });
    return ui.el;
  }

  function buildLobby() {
    lobbySyncs.length = 0;
    const box = $('#view-lobby');
    const prize = () => {
      const t = PK.Game && PK.Game.prizeTable ? PK.Game.prizeTable(App.settings.numBots + 1) : [1];
      return 'Se reparten premios ficticios: ' + t.map((f, i) => ordinal(i + 1) + ' ' + Math.round(f * 100) + ' %').join(' · ') + '.';
    };
    const cta = h('button', { class: 'btn btn--primary btn--lg lobby__go', type: 'button', onclick: startFromLobby }, 'Empezar torneo');
    const summary = h('p', { class: 'lobby__summary num' });
    lobbySyncs.push(() => {
      const s = App.settings;
      const d = s.difficulty === 'custom' ? 'Personalizado' : diffInfo(s.difficulty).label;
      summary.textContent = [d, (s.numBots + 1) + ' jugadores', fmtChips(s.startStack) + ' fichas', 'ciegas desde ' + s.startBB, (blindSpeeds()[s.blindSpeed] || {}).label].join(' · ');
    });
    const coachHint = { siempre: 'El coach calcula en directo y ves el EV de cada opción.', peticion: 'El panel solo aparece si pulsas Consejo (H) y cada consejo queda anotado.', examen: 'Sin ayuda mientras juegas: todo se evalúa al final.' };
    const setup = h('aside', { class: 'lobby__setup panel' },
      h('div', { class: 'lobby__setup-body' },
        h('h2', {}, 'Ajusta la partida'),
        field('Rivales', seg('numBots', [1, 2, 3, 4, 5, 6, 7, 8].map((v) => ({ v, label: String(v) })), 'Número de rivales'), () => (App.settings.numBots + 1) + ' jugadores en la mesa. ' + prize()),
        field('Stack inicial', seg('startStack', [1000, 1500, 3000, 5000].map((v) => ({ v, label: fmtChips(v) })), 'Stack inicial'), () => 'Empiezas con ' + Math.round(App.settings.startStack / App.settings.startBB) + ' ciegas grandes.'),
        field('Ciega grande inicial', seg('startBB', [20, 50, 100].map((v) => ({ v, label: String(v) })), 'Ciega grande inicial')),
        field('Velocidad de ciegas', seg('blindSpeed', Object.keys(blindSpeeds()).map((v) => ({ v, label: blindSpeeds()[v].label })), 'Velocidad de ciegas'), () => { const n = (blindSpeeds()[App.settings.blindSpeed] || {}).hands; return n ? 'Las ciegas suben cada ' + n + ' manos.' : 'Las ciegas no suben: stack profundo todo el torneo.'; }),
        field('Ayuda del coach', seg('coachMode', [{ v: 'siempre', label: 'Siempre' }, { v: 'peticion', label: 'A petición' }, { v: 'examen', label: 'Examen' }], 'Ayuda del coach'), () => coachHint[App.settings.coachMode]),
        field('Perfiles de los rivales', seg('hiddenProfiles', [{ v: false, label: 'Visibles' }, { v: true, label: 'Ocultos' }], 'Perfiles de los rivales'), () => (App.settings.hiddenProfiles ? 'Modo lectura: deduce su estilo con VPIP, PFR y AF, márcalo en cada placa y lo evaluamos al final.' : 'Ves la etiqueta de estilo de cada rival (Sólido, Agresivo o Pasivo).')),
        field('Animación', seg('animSpeed', [{ v: 'normal', label: 'Normal' }, { v: 'rapida', label: 'Rápida' }, { v: 'minima', label: 'Mínima' }], 'Velocidad de animación')),
        field('Baraja', seg('fourColor', [{ v: true, label: '4 colores' }, { v: false, label: '2 colores' }], 'Baraja'))));
    const dock = h('div', { class: 'lobby__cta' }, summary, cta);

    const resume = h('div', { class: 'lobby__resume panel', hidden: true });
    const install = installCard();
    App.lobby = { resume, stats: h('section', { class: 'lobby__stats', hidden: true }) };

    clear(box).append(h('div', { class: 'lobby' },
      resume, // «Reanudar» arriba del todo: con un torneo guardado es lo primero que se ve
      install,
      h('header', { class: 'lobby__hero' },
        h('div', { class: 'lobby__copy' },
          h('p', { class: 'eyebrow' }, 'Sit & Go · una mesa · contra bots'),
          h('h1', {}, 'Mesa', h('br'), h('span', {}, 'Final')),
          h('p', { class: 'lobby__lede' }, 'Juega torneos de Texas Hold\'em con un coach que calcula el EV de cada jugada. Al terminar, el informe te enseña dónde se te escapan las fichas.'),
          h('ul', { class: 'lobby__pitch' }, h('li', {}, 'Coach matemático'), h('li', {}, 'Informe de cada torneo'), h('li', {}, 'Estadísticas que se guardan'))),
        h('div', { class: 'lobby__scene', 'aria-hidden': 'true' }, buildScene())),
      h('div', { class: 'lobby__grid' },
        h('section', { class: 'lobby__mesa' },
          h('h2', {}, 'Elige tu mesa'),
          h('div', { class: 'diffs', role: 'group', 'aria-label': 'Dificultad' }, [...['principiante', 'normal', 'dificil', 'pro'], 'custom'].map(diffCard)),
          customEditor()),
        setup),
      App.lobby.stats, dock));
    syncLobby();
    updateLobbyStats();
  }

  // Invita a instalar la app en el móvil: pantalla completa, icono propio y sin conexión
  function installCard() {
    if (!installable() || installed() || !mq('(pointer: coarse)') || !UI.lsGet('mf.installHint', true)) return null;
    const ios = /iP(hone|ad|od)/.test(root.navigator.userAgent) || (root.navigator.platform === 'MacIntel' && root.navigator.maxTouchPoints > 1);
    const close = (card) => { UI.lsSet('mf.installHint', false); card.remove(); };
    const how = h('p', { class: 'install__how' });
    const go = h('button', { class: 'btn btn--primary btn--sm', type: 'button', hidden: true }, 'Instalar');
    const card = h('aside', { class: 'install panel' },
      h('img', { class: 'install__icon', src: 'pwa/icon-192-v2.png', alt: '', width: 48, height: 48 }),
      h('div', { class: 'install__text' }, h('b', {}, 'Instálala como app'), how),
      h('div', { class: 'install__actions' }, go, h('button', { class: 'btn btn--ghost btn--sm', type: 'button', onclick: () => close(card) }, 'Ahora no')));
    if (ios) {
      how.append('En Safari pulsa ', h('b', {}, 'Compartir'), ' y luego ', h('b', {}, 'Añadir a pantalla de inicio'), '. Se abrirá a pantalla completa, sin pestañas ni barra de direcciones.');
    } else {
      how.textContent = 'A pantalla completa, sin pestañas ni barra de direcciones, con su icono y también sin conexión.';
      const offer = (ev) => {
        ev.preventDefault();
        go.hidden = false;
        go.onclick = () => { ev.prompt(); ev.userChoice.then((r) => { if (r.outcome === 'accepted') close(card); }).catch(() => {}); };
      };
      if (App.installEvent) offer(App.installEvent);
      else root.addEventListener('beforeinstallprompt', (ev) => { App.installEvent = ev; offer(ev); }, { once: true });
      if (!App.installEvent) how.textContent += ' En Chrome: menú ⋮ y «Instalar aplicación» o «Añadir a pantalla de inicio».';
    }
    return card;
  }

  function refreshLobby() {
    if (!App.lobby) buildLobby();
    const box = App.lobby.resume;
    const p = store().loadProgress();
    if (!p || !p.config || !p.tournament) { box.hidden = true; return; }
    box.hidden = false;
    clear(box).append(
      h('div', { class: 'resume__copy' }, h('p', { class: 'eyebrow' }, 'Torneo en curso'),
        h('h3', {}, 'Mano ' + p.handNo + ' · quedan ' + p.remaining + ' de ' + p.numPlayers),
        h('p', { class: 'muted' }, 'Tu stack: ' + fmtChips(p.heroStack) + ' fichas · nivel ' + p.level + ' · ' + (diffInfo(p.difficulty).label || ''))),
      h('div', { class: 'resume__actions' },
        h('button', { class: 'btn btn--primary', type: 'button', onclick: () => resumeTournament(p) }, 'Reanudar'),
        h('button', { class: 'btn btn--ghost', type: 'button', onclick: () => modal({ title: 'Descartar torneo', body: 'Se perderá la partida guardada. No se generará informe de ella.', actions: [{ label: 'Cancelar', kind: 'ghost' }, { label: 'Descartar', kind: 'fold', onClick: () => { store().clearProgress(); refreshLobby(); } }] }) }, 'Descartar')));
  }

  function updateLobbyStats() {
    if (!App.lobby) return;
    const box = App.lobby.stats, g = App.global;
    if (!g || !g.tournaments) { box.hidden = true; return; }
    const acc = g.accuracy > 1 ? g.accuracy / 100 : g.accuracy;
    const cell = (label, value) => h('div', { class: 'stat' }, h('span', { class: 'eyebrow' }, label), h('b', { class: 'big-num' }, value));
    box.hidden = false;
    clear(box).append(h('div', { class: 'stats__head' }, h('h2', {}, 'Tus números'), h('button', { class: 'btn btn--ghost btn--sm', type: 'button', onclick: () => go('estadisticas') }, 'Ver estadísticas')),
      h('div', { class: 'stats__grid' }, cell('Torneos', String(g.tournaments)), cell('Victorias', String(g.wins || 0)), cell('Nota media', Math.round(g.avgScore || 0) + ''), cell('Precisión', pct(acc))));
  }

  // ======================================================================
  //  Torneo: configuración, arranque y reanudación
  // ======================================================================
  const randomSeed = () => ((Date.now() ^ Math.floor(Math.random() * 4294967296)) >>> 0);

  function buildConfig() {
    const s = App.settings, E = PK.Engine;
    const seed = randomSeed();
    const custom = s.difficulty === 'custom';
    const difficulty = custom ? nearestDifficulty(s.custom.skill) : s.difficulty;
    const rng = E.makeRng(seed ^ 0xa5a5a5a5);
    let bots = PK.AI.makeBots(s.numBots, difficulty, rng, custom ? customMix() : undefined);
    if (custom) bots = bots.map((b) => Object.assign({}, b, { skill: clamp(s.custom.skill + (rng() - 0.5) * 0.12, 0.05, 1) }));
    return { seed, heroName: 'Tú', numBots: s.numBots, startStack: s.startStack, startBB: s.startBB, blindSpeed: s.blindSpeed, bots, hiddenProfiles: s.hiddenProfiles, difficulty };
  }

  function startFromLobby() {
    const saved = store().loadProgress();
    if (saved && saved.config && saved.tournament) {
      modal({ title: 'Ya tienes un torneo guardado', body: 'Si empiezas uno nuevo, se descartará el que dejaste a medias.', actions: [{ label: 'Cancelar', kind: 'ghost' }, { label: 'Empezar uno nuevo', kind: 'primary', onClick: beginTournament }] });
      return;
    }
    beginTournament();
  }
  function beginTournament() {
    if (!PK.Game || !PK.AI || !PK.Coach) { toast('El motor de juego aún se está cargando. Inténtalo de nuevo en un momento.', 'bad'); return; }
    try {
      const config = buildConfig();
      const sessionOpts = { difficulty: config.difficulty, coachMode: App.settings.coachMode, hiddenProfiles: config.hiddenProfiles, numPlayers: config.numBots + 1, startStack: config.startStack, startBB: config.startBB, blindSpeed: config.blindSpeed, startedAt: new Date().toISOString() };
      store().clearProgress();
      launch({ config, sessionOpts, session: new PK.Coach.Session(sessionOpts), tournamentJSON: null, coachMode: App.settings.coachMode, guesses: {}, startedAt: sessionOpts.startedAt });
    } catch (err) { console.error(err); toast('No se pudo empezar el torneo: ' + err.message, 'bad'); }
  }

  function resumeTournament(p) {
    try {
      const S = PK.Coach.Session;
      const session = typeof S.fromJSON === 'function' ? S.fromJSON(p.session) : Object.assign(new S(p.sessionOpts), p.session || {});
      launch({ config: p.config, sessionOpts: p.sessionOpts, session, tournamentJSON: p.tournament, coachMode: p.coachMode || 'siempre', guesses: p.guesses || {}, startedAt: p.startedAt, nDecisions: p.nDecisions, replay: p.replay || null });
    } catch (err) {
      console.error(err);
      store().clearProgress();
      toast('No se pudo reanudar el torneo guardado.', 'bad');
      refreshLobby();
    }
  }

  function launch(o) {
    if (App.run) killRun(App.run);
    const run = {
      config: o.config, sessionOpts: o.sessionOpts, session: o.session, coachMode: o.coachMode, guesses: o.guesses, startedAt: o.startedAt,
      dead: false, over: false, boost: 1, speed: SPEEDS[App.settings.animSpeed] || 1, sleepers: new Set(),
      flags: {}, dealt: false, winners: new Set(), hl: null, showdown: null,
      legal: null, turnView: null, analysis: null, lastDec: null, hintShown: false, turnSeq: 0, heroResolve: null, raise: null, quick: [],
      hist: null, names: [], raiseOpen: false, nDecisions: o.nDecisions || 0,
    };
    const aiRng = PK.Engine.makeRng((o.config.seed ^ 0x51ed270b) + (o.tournamentJSON ? 7919 * (o.tournamentJSON.handNo || 1) : 0));
    const hooks = { decide: (view, seat) => PK.AI.decide(view, seat, { rng: aiRng, difficulty: o.config.difficulty }) };
    run.t = o.tournamentJSON ? PK.Game.Tournament.fromJSON(o.tournamentJSON, hooks) : new PK.Game.Tournament(o.config, hooks);
    // Grabación de la partida para el modo repetición (con todas las cartas; solo se enseñan al terminar)
    run.rec = PK.Replay ? PK.Replay.Recorder.fromJSON(o.replay || null) : null;
    App.run = run;
    const v = run.t.getView(0);
    run.names = v.players.map((p) => p.name);
    buildTableView(run, v);
    go('jugar');
    route();
    paintRun(run);
    pump(run);
  }

  function killRun(run) {
    run.dead = true;
    run.sleepers.forEach((r) => { clearTimeout(r.t); r.res(); });
    run.sleepers.clear();
    if (run.heroResolve) { const r = run.heroResolve; run.heroResolve = null; r(null); }
    if (run.endTimer) clearTimeout(run.endTimer);
    if (App.run === run) App.run = null;
  }

  // ======================================================================
  //  Vista de mesa: barra superior, tapete, acciones, historial y coach
  // ======================================================================
  function buildTableView(run, view) {
    const box = $('#view-table');
    const n = view.players.length;
    const ui = TableUI(n);
    ui.speed = run.speed;
    ui.onGuess = (seat) => cycleGuess(run, seat);
    run.ui = ui;
    const exam = run.coachMode === 'examen'; // sin coach: la mesa se queda con todo el ancho
    const cell = (key, label, opt) => [h('div', { class: 'tbar__cell' + (opt ? ' tbar__cell--opt' : '') }, h('span', { class: 'eyebrow' }, label), h('b', { class: 'num', 'data-k': key }))];
    const tbar = h('div', { class: 'tbar' },
      h('button', { class: 'tbar__land tbar__menu', type: 'button', 'aria-label': 'Menú', onclick: () => setDrawer('menu') }, h('span'), h('span'), h('span')),
      cell('hand', 'Mano', true), cell('level', 'Nivel'), cell('blinds', 'Ciegas'), cell('next', 'Sube en'), cell('left', 'Quedan'), cell('rank', 'En fichas', true),
      h('span', { class: 'tbar__spacer' }),
      exam ? h('span', { class: 'pill pill--brass tbar__exam', title: 'Sin ayuda durante la partida: cada decisión se evalúa y la verás en el informe final.' }, 'Modo examen') : null,
      exam ? null : h('button', { class: 'btn btn--sm tbar__land tbar__coach', type: 'button', 'aria-label': 'Abrir la cabina del coach', onclick: () => setDrawer('coach') }, icon('coach'), h('span', {}, 'Coach')),
      h('button', { class: 'btn btn--ghost btn--sm tbar__quit', type: 'button', onclick: () => confirmAbandon(run) }, 'Abandonar'));
    const rotate = UI.lsGet('mf.rotateHint', true) ? h('div', { class: 'rotate-hint', role: 'note' },
      h('span', { class: 'rotate-hint__icon', 'aria-hidden': 'true' }),
      h('p', {}, h('b', {}, 'Gira el móvil'), ' para jugar en horizontal: la mesa se ve entera y los botones quedan a mano.'),
      h('button', { class: 'btn btn--ghost btn--sm', type: 'button', onclick: (e) => { UI.lsSet('mf.rotateHint', false); e.target.closest('.rotate-hint').remove(); } }, 'Entendido')) : null;
    const bar = buildActionBar(run);
    const hist = h('details', { class: 'hist panel' }, h('summary', {}, 'Historial de la mano'), h('div', { class: 'hist__body' }));
    const coach = h('aside', { class: 'coach panel', 'aria-label': 'Cabina del coach', tabindex: '0' });
    const tview = h('div', { class: 'tview' + (exam ? ' tview--exam' : '') });
    run.dom = { tbar, bar, hist: $('.hist__body', hist), coach, histBox: hist, tview };
    const coachClose = h('button', { class: 'coach__close', type: 'button', 'aria-label': 'Cerrar el coach', onclick: () => setDrawer(null) }, '×');
    tview.append(h('div', { class: 'tview__main' }, rotate, tbar, ui.el, bar.el, hist), h('div', { class: 'coach-wrap' }, coachClose, coach));
    clear(box).append(tview, h('div', { class: 'drawer-scrim', onclick: () => setDrawer(null) }));
    root.requestAnimationFrame(() => fitTable(run));
    if (root.ResizeObserver) new ResizeObserver(() => fitTable(run)).observe(bar.el);
    if (doc.fonts && doc.fonts.ready) doc.fonts.ready.then(() => fitTable(run));
    renderCoach(run);
  }

  function paintTbar(run, v) {
    const set = (k, val) => { const el = $('[data-k="' + k + '"]', run.dom.tbar); if (el) el.textContent = val; };
    set('hand', v.handNo || '—');
    set('level', v.level || 1);
    const blinds = $('[data-k="blinds"]', run.dom.tbar);
    blinds.textContent = fmtChips(v.sb) + ' / ' + fmtChips(v.bb);
    if (v.ante) blinds.append(h('span', { class: 'tbar__ante' }, ' · ante ' + fmtChips(v.ante)));
    set('next', v.handsPerLevel > 0 ? (v.nextLevelIn === 1 ? '1 mano' : v.nextLevelIn + ' manos') : '—');
    set('left', v.remaining + ' / ' + v.numPlayers);
    const alive = v.players.filter((p) => !p.out).sort((a, b) => b.stack - a.stack);
    const r = alive.findIndex((p) => p.isHero);
    set('rank', r >= 0 ? ordinal(r + 1) : '—');
  }

  function paintRun(run) {
    if (run.dead) return;
    const v = run.t.getView(0);
    const hint = run.coachMode === 'siempre' || (run.coachMode === 'peticion' && run.hintShown);
    run.ui.paint(v, { flags: run.flags, acting: v.toAct, winners: run.winners, hl: run.hl, dealt: run.dealt, guesses: run.guesses, hidden: run.config.hiddenProfiles, hint });
    paintTbar(run, v);
    syncBar(run, v);
    return v;
  }

  function cycleGuess(run, seat) {
    const order = [null, 'agresivo', 'pasivo', 'solido'];
    run.guesses[seat] = order[(order.indexOf(run.guesses[seat] || null) + 1) % order.length];
    paintRun(run);
  }

  // Paneles desplegables del modo horizontal: 'menu' (secciones) o 'coach'; null cierra
  function setDrawer(which) {
    const b = doc.body;
    cls(b, 'drawer-menu', which === 'menu');
    cls(b, 'drawer-coach', which === 'coach');
  }
  // Ordenador: la mesa crece hasta ocupar el alto que dejan libre la barra superior y la de acciones
  // (en pantallas grandes manda el ancho, así que allí no cambia nada). Móvil: lo resuelve el CSS.
  function fitTable(run) {
    const tv = run && !run.dead && run.dom && run.dom.tview;
    if (!tv || !tv.isConnected) return;
    if (landscape() || mq('(max-width: 760px)')) { tv.style.removeProperty('--fit-h'); return; }
    const st = getComputedStyle($('#stage'));
    // La barra de acciones mide más en tu turno: se usa la mayor altura vista, para que la mesa no cambie de tamaño entre manos
    run.abarMax = Math.max(run.abarMax || 0, run.dom.bar.el.offsetHeight);
    const used = run.dom.tbar.offsetHeight + run.abarMax + 12 * 2 + 16;
    const avail = root.innerHeight - parseFloat(st.paddingTop) - used;
    tv.style.setProperty('--fit-h', Math.max(300, Math.round(avail)) + 'px');
  }
  function onOrientation() {
    if (!landscape()) setDrawer(null);
    const run = App.run;
    if (run && !run.dead && run.dom) { if (!compact()) run.raiseOpen = false; syncBar(run); }
  }

  // ---------- Barra de acciones del héroe ----------
  function buildActionBar(run) {
    const R = {};
    R.info = h('p', { class: 'abar__info', 'aria-live': 'polite' });
    R.eq = h('p', { class: 'abar__eq num is-idle' }, '\u00a0');
    R.quick = h('div', { class: 'abar__quick' });
    R.slider = h('input', { type: 'range', 'aria-label': 'Importe de la subida', oninput: (e) => setRaise(run, +e.target.value) });
    // El importe tecleado se aplica en vivo (solo cifras) y, si se sale de [mínimo, máximo], el aviso lo dice; al terminar se normaliza
    R.input = h('input', {
      class: 'input num', type: 'text', inputmode: 'numeric', 'aria-label': 'Importe de la subida',
      oninput: (e) => {
        const digits = String(e.target.value).replace(/\D/g, '');
        if (digits !== e.target.value) e.target.value = digits;
        if (digits) setRaise(run, parseInt(digits, 10), true);
      },
      onchange: (e) => setRaise(run, parseInt(String(e.target.value).replace(/\D/g, ''), 10)),
      onfocus: (e) => e.target.select(),
    });
    R.raiseNote = h('span', { class: 'abar__note num' });
    R.fold = h('button', { class: 'btn btn--fold btn--lg abar__act', type: 'button', onclick: () => heroAct(run, { type: 'fold' }) });
    R.call = h('button', { class: 'btn btn--lg abar__act abar__call', type: 'button', onclick: () => heroAct(run, run.legal && run.legal.canCheck ? { type: 'check' } : { type: 'call' }) });
    R.raise = h('button', { class: 'btn btn--primary btn--lg abar__act abar__raise', type: 'button', onclick: () => onRaiseClick(run) });
    R.advance = h('button', { class: 'btn btn--lg abar__advance', type: 'button', hidden: true, onclick: () => { run.boost = 5; syncBar(run); } });
    R.hint = h('button', { class: 'btn btn--ghost abar__hint', type: 'button', hidden: true, onclick: () => askHint(run) });
    R.raiseBox = h('div', { class: 'abar__raise-box' }, R.quick, h('div', { class: 'abar__slide' }, R.slider, R.input), R.raiseNote);
    R.el = h('div', { class: 'abar is-wait' + (run.coachMode === 'peticion' ? ' abar--hint' : '') }, h('div', { class: 'abar__top' }, R.info, R.hint), R.eq, R.raiseBox,
      h('div', { class: 'abar__row' }, R.fold, R.call, R.raise, R.advance));
    return R;
  }
  const kbd = (k) => h('span', { class: 'kbd' }, k);

  // Tamaños rápidos según la calle (siempre dentro de [min, max])
  function quickSizes(run) {
    const l = run.legal, v = run.turnView;
    const out = [];
    const add = (label, to) => { to = Math.round(to); if (to >= l.minRaiseTo && to < l.maxRaiseTo && !out.some((q) => q.to === to)) out.push({ label, to }); };
    if (v.street === 'preflop') {
      const base = l.currentBet <= v.bb ? v.bb : l.currentBet;
      [2.5, 3, 4].forEach((m) => add(String(m).replace('.', ',') + '×', base * m));
    } else {
      [[0.5, '½ bote'], [2 / 3, '⅔ bote'], [1, 'Bote']].forEach(([f, lab]) => add(lab, l.currentBet + f * (l.pot + l.toCall)));
    }
    out.push({ label: 'All-in', to: l.maxRaiseTo, allin: true });
    return out;
  }
  function initRaise(run) {
    const l = run.legal;
    run.raise = null; run.quick = []; run.armed = false; run.clamped = null;
    if (!l || !l.canRaise) return;
    run.quick = quickSizes(run);
    const pick = run.quick.length > 2 ? run.quick[1] : run.quick[0];
    run.raise = clamp(pick.to, l.minRaiseTo, l.maxRaiseTo);
    const b = run.dom.bar;
    b.slider.min = l.minRaiseTo; b.slider.max = l.maxRaiseTo; b.slider.step = 1;
    clear(b.quick).append(...run.quick.map((q) => h('button', { class: 'btn btn--sm abar__q' + (q.allin ? ' is-allin' : ''), type: 'button', dataset: { to: q.to }, onclick: () => setRaise(run, q.to) }, q.label)));
  }
  // Cambia el importe de la subida (siempre una acción explícita del jugador: eso «arma» la tecla Intro)
  function setRaise(run, value, fromInput) {
    const l = run.legal;
    if (!l || !l.canRaise) return;
    if (!Number.isFinite(value)) value = run.raise;
    const raw = Math.round(value);
    run.raise = clamp(raw, l.minRaiseTo, l.maxRaiseTo);
    run.clamped = raw < l.minRaiseTo ? 'min' : raw > l.maxRaiseTo ? 'max' : null;
    run.armed = true;
    syncBar(run, null, fromInput);
  }
  // En pantallas pequeñas el primer toque en Subir abre el deslizador y el segundo confirma
  const mq = (q) => !!(root.matchMedia && root.matchMedia(q).matches);
  // Móvil en horizontal: pantalla baja y apaisada. Tiene su propio diseño de mesa (ver table.css)
  const LANDSCAPE_Q = '(orientation: landscape) and (max-height: 560px)';
  const landscape = () => mq(LANDSCAPE_Q);
  const compact = () => mq('(max-width: 760px)') && !landscape();
  // App instalada (PWA): abierta desde la pantalla de inicio, sin barras del navegador
  const installed = () => mq('(display-mode: standalone)') || mq('(display-mode: fullscreen)') || root.navigator.standalone === true;
  const installable = () => !!doc.querySelector('link[rel="manifest"]'); // solo la web de GitHub Pages, no el artifact
  // En Android, con la app instalada, la mesa se juega siempre en horizontal (iOS no permite fijar la orientación)
  function lockLandscape(on) {
    const o = root.screen && root.screen.orientation;
    if (!o || !installed() || !mq('(pointer: coarse)')) return;
    try {
      if (on && o.lock) o.lock('landscape').catch(() => {});
      else if (!on && o.unlock) o.unlock();
    } catch (e) { /* el navegador no lo permite */ }
  }
  function openRaise(run) { run.armed = true; if (!run.raiseOpen) { run.raiseOpen = true; syncBar(run); } }
  function onRaiseClick(run) {
    if (compact() && !run.raiseOpen) openRaise(run); else confirmRaise(run);
  }
  function confirmRaise(run) {
    const l = run.legal;
    if (!l || !l.canRaise) return;
    if (run.raise >= l.maxRaiseTo) heroAct(run, { type: 'allin' });
    else heroAct(run, { type: l.isBet ? 'bet' : 'raise', to: run.raise });
  }

  // Refleja en la barra el estado actual (turno del héroe o espera)
  function syncBar(run, view, keepInput) {
    const b = run.dom && run.dom.bar;
    if (!b) return;
    const l = run.legal;
    const turn = !!l;
    cls(b.el, 'is-wait', !turn);
    const v = view || run.t.getView(0);
    const me = v.players[0];
    b.fold.disabled = !turn || !l.canFold;
    b.call.disabled = !turn || (!l.canCheck && !l.canCall);
    b.raise.disabled = !turn || !l.canRaise;
    b.slider.disabled = b.input.disabled = !turn || !l.canRaise;
    clear(b.fold).append('Retirarse', kbd('F'));
    if (turn && l.canCheck) clear(b.call).append('Pasar', kbd('C'));
    else if (turn && l.canCall) clear(b.call).append(l.toCall >= l.stack ? 'Pagar all-in ' : 'Pagar ', h('span', { class: 'num' }, fmtChips(l.toCall)), kbd('C'));
    else clear(b.call).append('Pasar', kbd('C'));
    if (turn && l.canRaise) {
      const allin = run.raise >= l.maxRaiseTo;
      if (compact() && !run.raiseOpen) clear(b.raise).append('Subir…');
      else clear(b.raise).append(allin ? 'All-in ' : l.isBet ? 'Apostar ' : 'Subir a ', h('span', { class: 'num' }, fmtChips(run.raise)), kbd('R'));
      b.slider.value = run.raise;
      b.slider.style.setProperty('--fill', ((run.raise - l.minRaiseTo) / Math.max(1, l.maxRaiseTo - l.minRaiseTo)) * 100 + '%');
      if (!keepInput) b.input.value = run.raise;
      // Mismo cálculo que los botones ½, ⅔ y bote: (subida − apuesta actual) / (bote + lo que pagas)
      const frac = l.pot ? Math.round(((run.raise - l.currentBet) / (l.pot + l.toCall || 1)) * 100) : null;
      b.raiseNote.textContent = run.clamped === 'min' ? 'Mínimo ' + fmtChips(l.minRaiseTo) + ' (' + fmtBB(l.minRaiseTo, v.bb) + ')'
        : run.clamped === 'max' ? 'Máximo ' + fmtChips(l.maxRaiseTo) + ': all-in'
          : fmtBB(run.raise, v.bb) + (frac !== null ? ' · ' + frac + '\u00a0% del bote' : '');
      cls(b.input, 'is-clamped', !!run.clamped);
      b.quick.querySelectorAll('.abar__q').forEach((q) => cls(q, 'is-on', +q.dataset.to === run.raise));
    } else {
      clear(b.raise).append(turn ? 'No puedes subir' : 'Subir', kbd('R'));
      b.raiseNote.textContent = turn ? 'No te alcanza para subir: solo puedes pagar o retirarte.' : '';
      if (!turn) { clear(b.quick); b.input.value = ''; }
    }
    cls(b.raiseBox, 'is-off', !turn || !l.canRaise);
    cls(b.el, 'is-raising', turn && run.raiseOpen);
    // Línea de información
    if (turn) b.info.textContent = 'Tu turno · bote ' + fmtChips(l.pot) + (l.toCall ? ' · a pagar ' + fmtChips(l.toCall) : ' · nadie ha apostado');
    else if (run.verdictMsg && Date.now() < run.verdictMsg.until) b.info.textContent = 'Tu jugada: ' + run.verdictMsg.text;
    else if (run.over || me.out || v.street === 'idle') b.info.textContent = waitMessage(v);
    else clear(b.info).append(waitMessage(v) + ' ', kbd('Espacio'), ' acelera');
    b.info.className = 'abar__info' + (!turn && run.verdictMsg && Date.now() < run.verdictMsg.until ? ' is-' + run.verdictMsg.kind : '');
    // Avanzar cuando ya no juegas la mano
    const watching = !turn && (me.folded || me.allIn) && !run.over && v.street !== 'idle';
    b.advance.hidden = !(watching && me.folded);
    clear(b.advance);
    if (run.boost > 1.7) b.advance.append('Avanzando…'); else b.advance.append('Avanzar', kbd('Espacio'));
    b.advance.disabled = run.boost > 1.7;
    cls(b.el, 'is-watch', !b.advance.hidden);
    b.hint.hidden = !(turn && run.coachMode === 'peticion' && !run.hintShown);
    clear(b.hint).append('Consejo', kbd('H'));
    const a = run.analysis;
    const showEq = turn && a && (run.coachMode === 'siempre' || run.hintShown);
    // El hueco de la línea de equity se reserva siempre: así los botones no bajan cuando llega el análisis
    cls(b.eq, 'is-idle', !showEq);
    b.eq.textContent = showEq ? 'Equity ' + pct(a.equity) + (a.requiredEquity ? ' · necesitas ' + pct(a.requiredEquity) : '') : '\u00a0';
  }
  function waitMessage(v) {
    const me = v.players[0];
    if (me.out) return 'Has sido eliminado.';
    if (me.folded) return 'Te has retirado. Puedes avanzar mientras terminan los demás.';
    if (me.allIn && v.street !== 'idle') return 'Estás all-in. Que ruede el tablero.';
    if (v.toAct > 0 && v.players[v.toAct]) return v.players[v.toAct].name + ' está pensando…';
    return 'Repartiendo…';
  }

  function askHint(run) {
    if (!run.legal || run.hintShown) return;
    run.hintShown = true;
    try { run.session.markHint(); } catch (e) { /* sin sesión */ }
    renderCoach(run);
    if (landscape()) setDrawer('coach');
    paintRun(run); // la placa del héroe pasa a enseñar también el percentil de su mano
    syncBar(run);
  }

  function onKey(e) {
    if (e.key === 'Escape' && (doc.body.classList.contains('drawer-menu') || doc.body.classList.contains('drawer-coach'))) { setDrawer(null); return; }
    const run = App.run;
    if (!run || run.dead || App.route !== 'jugar' || e.ctrlKey || e.metaKey || e.altKey) return;
    if ($('#modal-root').childElementCount) return;
    const t = e.target, typing = t && /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName) && t.type !== 'range';
    if (e.key === 'Enter') {
      if (!run.legal || (t && t.closest && t.closest('.abar__act'))) return;
      // Intro solo confirma una subida que el jugador ha preparado (R, A, deslizador, atajos o importe tecleado): nunca una subida por defecto
      if (!typing && !run.armed) return;
      e.preventDefault();
      if (typing) setRaise(run, parseInt(String(t.value).replace(/\D/g, ''), 10) || run.raise);
      confirmRaise(run);
      return;
    }
    if (typing) {
      // En el campo de importe las letras F, C, A y H siguen siendo atajos (no se escriben): se suelta el foco y se atiende la tecla
      if (/^[fcah]$/i.test(e.key)) { e.preventDefault(); t.blur(); } else { if (e.key === 'Escape') t.blur(); return; }
    }
    const k = e.key.toLowerCase();
    if (k === ' ' && !run.legal && !run.over) { e.preventDefault(); run.boost = 5; syncBar(run); return; }
    if (!run.legal) return;
    const l = run.legal;
    if (k === 'f' && l.canFold) heroAct(run, { type: 'fold' });
    else if (k === 'c' && (l.canCheck || l.canCall)) heroAct(run, l.canCheck ? { type: 'check' } : { type: 'call' });
    else if (k === 'r' && l.canRaise) { e.preventDefault(); openRaise(run); run.dom.bar.input.focus(); }
    else if (k === 'a' && l.canRaise) { openRaise(run); setRaise(run, l.maxRaiseTo); toast('All-in preparado: pulsa Intro para confirmar.', 'brass', 1800); }
    else if (k === 'h' && run.coachMode === 'peticion') askHint(run);
  }

  // Entrega la acción del héroe al bucle (que la valida con t.act)
  function heroAct(run, action) {
    if (!run.legal || !run.heroResolve) return;
    const r = run.heroResolve;
    run.heroResolve = null;
    r(action);
  }

  // ---------- Historial de la mano ----------
  function newHistHand(run, ev) {
    run.hist = h('section', { class: 'hist__hand' }, h('h4', {}, 'Mano ' + ev.handNo + ' · nivel ' + ev.level + ' · ' + fmtChips(ev.sb) + '/' + fmtChips(ev.bb)));
    run.dom.hist.prepend(run.hist);
    while (run.dom.hist.children.length > 8) run.dom.hist.lastElementChild.remove();
  }
  function hlog(run, ...parts) { if (run.hist) run.hist.append(h('div', { class: 'hist__line' }, ...parts)); }
  const who = (run, seat) => (seat === 0 ? 'Tú' : run.names[seat] || 'Rival');
  const verb = (seat, third, second) => (seat === 0 ? second : third);

  // ---------- Panel "Cabina del coach" ----------
  function renderCoach(run) {
    const box = run.dom && run.dom.coach;
    if (!box) return;
    clear(box);
    const head = (tag) => h('div', { class: 'coach__head' }, h('div', {}, h('p', { class: 'eyebrow' }, 'Cabina del coach'), h('h3', {}, tag)), icon('coach'));
    if (run.coachMode === 'examen') {
      box.append(head('Modo examen'), h('p', { class: 'coach__empty' }, 'No hay ayuda durante la partida. Cada decisión se evalúa y la verás en el informe final.'),
        h('p', { class: 'coach__small muted' }, 'Te quedan la mesa y las estadísticas de los rivales: pasa el ratón por su placa.'));
      return;
    }
    const a = run.analysis, dec = run.lastDec;
    const live = !!run.legal;
    if (live && run.coachMode === 'peticion' && !run.hintShown) {
      box.append(head('A petición'), h('p', { class: 'coach__empty' }, 'Piensa tu jugada. Si dudas, pide consejo: el coach calcula equity, pot odds y el EV de cada opción.'),
        h('button', { class: 'btn btn--primary', type: 'button', onclick: () => askHint(run) }, 'Consejo ', kbd('H')),
        h('p', { class: 'coach__small muted' }, 'Cada consejo queda anotado en tu informe.'));
      return;
    }
    if (live && !a) { box.append(head('Calculando…'), h('div', { class: 'coach__skeleton' }, h('i'), h('i'), h('i'))); return; }
    if (!live && !dec) { box.append(head('Esperando tu turno'), h('p', { class: 'coach__empty' }, 'Cuando te toque, aquí verás tu equity, lo que necesitas para pagar y el EV de cada opción.')); return; }
    if (!a) { box.append(head('Sin datos'), h('p', { class: 'coach__empty' }, 'No se pudo calcular el análisis de esta decisión.')); return; }
    box.append(head(live ? 'En directo' : 'Tu última jugada'));
    if (!live && dec) box.append(verdictBox(dec));
    box.append(coachCam(a), coachOdds(a), coachEv(a, dec));
    if (a.notes && a.notes.length) box.append(h('section', { class: 'coach__sec' }, h('h4', {}, 'Por qué'), h('ul', { class: 'coach__notes' }, a.notes.map((x) => h('li', {}, x)))));
    if (a.ranges && a.ranges.length) box.append(coachRanges(a));
    cls(box, 'is-past', !live);
  }

  function verdictText(dec) {
    const loss = dec.evLossBB || 0;
    if (loss < 0.05) return { text: 'Óptima', kind: 'good' };
    const t = signed(-loss, 1) + ' BB respecto a la óptima' + (dec.bestLabel ? ' · ' + dec.bestLabel : '');
    return { text: dec.correct ? 'Correcta · ' + t : t, kind: dec.correct ? 'good' : loss < 1 ? 'warn' : 'bad' };
  }
  function verdictBox(dec) {
    const v = verdictText(dec);
    return h('div', { class: 'coach__verdict is-' + v.kind }, h('span', { class: 'eyebrow' }, 'Tu jugada: ' + ((dec.chosen && dec.chosen.label) || '')), h('b', {}, v.text));
  }

  function coachCam(a) {
    const eq = clamp(a.equity || 0, 0, 1), win = clamp(a.win || 0, 0, 1), tie = clamp(a.tie || 0, 0, 1);
    const need = a.requiredEquity || 0;
    const bar = h('div', { class: 'cam__bar' }, h('i', { class: 'is-win', style: { width: win * 100 + '%' } }), h('i', { class: 'is-tie', style: { width: tie * 100 + '%' } }));
    if (need > 0) bar.append(h('span', { class: 'cam__need', style: { left: clamp(need, 0, 1) * 100 + '%' }, title: 'Equity necesaria para pagar' }));
    return h('section', { class: 'cam' },
      h('div', { class: 'cam__top' }, h('span', { class: 'eyebrow' }, 'Equity · hole cam'), cardsEl(a.hole || [], { size: 'xs' })),
      h('div', { class: 'cam__eq' }, h('b', { class: 'big-num' }, String(Math.round(eq * 100))), h('span', { class: 'cam__pct' }, '%')),
      bar,
      h('p', { class: 'cam__sub num' }, 'Ganas ' + pct(win) + ' · empatas ' + pct(tie) + ' · pierdes ' + pct(Math.max(0, 1 - win - tie))),
      a.oppCount ? h('p', { class: 'cam__vs' }, 'contra ' + a.oppCount + (a.oppCount === 1 ? ' rival' : ' rivales')) : null,
      coachHand(a));
  }
  function coachOdds(a) {
    const cell = (label, value, tone) => h('div', { class: 'odds__cell' }, h('span', { class: 'eyebrow' }, label), h('b', { class: 'num ' + (tone || '') }, value));
    const has = a.toCall > 0;
    const ok = has && a.equity >= a.requiredEquity;
    return h('section', { class: 'odds' },
      cell('Para pagar', has ? fmtChips(a.toCall) : 'Gratis'),
      cell('Pot odds', has ? (a.pot / a.toCall).toFixed(1).replace('.', ',') + ' : 1' : '—'),
      cell('Equity necesaria', has ? pct(a.requiredEquity) : '—', has ? (ok ? 'good' : 'bad') : ''));
  }
  function coachHand(a) {
    const rows = [h('p', { class: 'hand__name' }, a.handName || '')];  // nombre de la mano, proyectos y outs bajo la equity
    const d = a.draws || {};
    const tags = [d.flushDraw ? 'Proyecto de color' : null, d.oesd ? 'Escalera abierta' : null, d.gutshot ? 'Gutshot' : null].filter(Boolean);
    if (tags.length) rows.push(h('div', { class: 'hand__tags' }, tags.map((t) => h('span', { class: 'pill pill--brass' }, t))));
    if (a.outs && a.outs.count) rows.push(h('p', { class: 'hand__outs num' }, h('b', {}, a.outs.count + ' outs'), a.outs.probNext != null ? ' · ' + pct(a.outs.probNext) + ' a la siguiente' : '', a.outs.probRiver != null ? ' · ' + pct(a.outs.probRiver) + ' al river' : ''));
    return h('div', { class: 'cam__hand hand' }, rows);
  }
  function coachRanges(a) {
    return h('section', { class: 'coach__sec' }, h('h4', {}, 'Rangos estimados'),
      h('div', { class: 'ranges' }, a.ranges.map((r) => h('div', { class: 'ranges__row' }, h('div', { class: 'ranges__txt' }, h('b', {}, r.name), h('span', {}, r.desc || '')),
        h('span', { class: 'ranges__bar' }, h('i', { style: { width: clamp(r.width <= 1 ? r.width * 100 : r.width, 2, 100) + '%' } }))))));
  }
  // Barras divergentes: EV negativo a la izquierda (rojo), positivo a la derecha (verde)
  function coachEv(a, dec) {
    const rows = (a.options || []).map((o) => ({ label: o.label, bb: o.evBB, best: o.key === a.bestKey, mine: false }));
    if (dec && dec.chosen) {
      const bb = (dec.chosenEV || 0) / (a.bb || 1);
      const mine = rows.find((r) => r.label === dec.chosen.label);
      if (mine) mine.mine = true; else rows.push({ label: dec.chosen.label, bb, best: false, mine: true });
    }
    const max = Math.max(0.1, ...rows.map((r) => Math.abs(r.bb)));
    return h('section', { class: 'coach__sec ev' }, h('h4', {}, 'EV de cada opción'),
      rows.map((r) => h('div', { class: 'ev__row' + (r.best ? ' is-best' : '') + (r.mine ? ' is-mine' : '') },
        h('div', { class: 'ev__lab' }, h('span', {}, r.label), r.best ? h('em', {}, 'Óptima') : null, r.mine ? h('em', { class: 'is-mine' }, 'Tu jugada') : null, h('b', { class: 'num ' + (r.bb >= 0.05 ? 'good' : r.bb <= -0.05 ? 'bad' : 'dim') }, signed(r.bb, 1) + ' BB')),
        h('div', { class: 'ev__track' }, h('i', { class: r.bb >= 0 ? 'is-pos' : 'is-neg', style: { width: (Math.abs(r.bb) / max) * 50 + '%' } })))));
  }

  // ======================================================================
  //  Bucle de juego
  // ======================================================================
  const PAUSE = { handStart: 600, antes: 220, post: 320, deal: 900, think: [350, 750], action: 520, ret: 260, street: 800, reveal: 900, showdown: 1300, pot: 1200, handEnd: 600 };

  function sleep(run, ms) {
    return new Promise((res) => {
      if (run.dead) return res();
      const rec = { res };
      rec.t = setTimeout(() => { run.sleepers.delete(rec); res(); }, Math.max(0, ms));
      run.sleepers.add(rec);
    });
  }
  async function pause(run, ms) {
    await sleep(run, (ms * run.speed) / run.boost);
    if (run.dead) throw ABORT;
  }

  async function pump(run) {
    try {
      while (!run.dead) {
        const ev = run.t.advance();
        if (!ev) break;
        if (run.rec) { try { run.rec.event(ev, run.t); } catch (e) { console.error(e); } }
        await onEvent(run, ev);
        if (ev.type === 'tournamentEnd') break;
      }
    } catch (err) {
      if (err === ABORT || run.dead) return;
      console.error(err);
      toast('Se ha producido un error en la partida: ' + (err && err.message), 'bad', 6000);
    }
  }

  function setFlag(run, ev) {
    const a = ev.action;
    let text, kind = a.type;
    if (a.type === 'fold') text = 'Retirado';
    else if (a.type === 'check') text = 'Pasa';
    else if (a.allIn || a.type === 'allin') { text = 'All-in ' + fmtChips(a.to || a.amount); kind = 'allin'; }
    else if (a.type === 'call') text = 'Paga ' + fmtChips(a.amount);
    else if (a.type === 'bet') text = 'Apuesta ' + fmtChips(a.to);
    else text = 'Sube a ' + fmtChips(a.to);
    run.flags[ev.seat] = { text, kind };
  }
  function logAction(run, ev) {
    const a = ev.action, s = ev.seat;
    const name = who(run, s);
    const t = a.type;
    if (t === 'fold') hlog(run, name + ' ' + verb(s, 'se retira', 'te retiras') + '.');
    else if (t === 'check') hlog(run, name + ' ' + verb(s, 'pasa', 'pasas') + '.');
    else if (t === 'call') hlog(run, name + ' ' + verb(s, 'paga', 'pagas') + ' ' + fmtChips(a.amount) + (a.allIn ? ' (all-in)' : '') + '.');
    else hlog(run, name + ' ' + (a.allIn ? verb(s, 'va all-in', 'vas all-in') + ' con ' : t === 'bet' ? verb(s, 'apuesta', 'apuestas') + ' ' : verb(s, 'sube', 'subes') + ' a ') + fmtChips(a.to || a.amount) + '.');
  }

  // Aplica un evento 'action' ya producido: bandera, pintado, fichas y registro
  async function showAction(run, ev) {
    setFlag(run, ev);
    paintRun(run);
    if (ev.action.type !== 'fold' && ev.action.type !== 'check') run.ui.popBet(ev.seat);
    logAction(run, ev);
    await pause(run, PAUSE.action);
  }

  async function onEvent(run, ev) {
    const ui = run.ui, t = run.t;
    switch (ev.type) {
      case 'handStart': {
        run.flags = {}; run.dealt = false; run.winners = new Set(); run.hl = null; run.showdown = null; run.boost = 1;
        ui.clearBanner();
        newHistHand(run, ev);
        paintRun(run);
        if (ev.levelUp) { toast('Suben las ciegas: ' + fmtChips(ev.sb) + ' / ' + fmtChips(ev.bb), 'brass', 3200); }
        await pause(run, PAUSE.handStart);
        break;
      }
      case 'antes':
        hlog(run, 'Todos ponen el ante (' + fmtChips(ev.perPlayer) + ').');
        paintRun(run);
        await pause(run, PAUSE.antes);
        break;
      case 'post':
        run.flags[ev.seat] = { text: (ev.kind === 'sb' ? 'SB ' : 'BB ') + fmtChips(ev.amount), kind: 'post' };
        hlog(run, who(run, ev.seat) + ' ' + verb(ev.seat, 'pone', 'pones') + ' la ciega ' + (ev.kind === 'sb' ? 'pequeña' : 'grande') + ' (' + fmtChips(ev.amount) + ').');
        paintRun(run);
        ui.popBet(ev.seat);
        await pause(run, PAUSE.post);
        break;
      case 'deal': {
        run.dealt = true;
        const v = paintRun(run);
        const hole = v.players[0].hole || [];
        if (hole.length) hlog(run, 'Recibes ', cardInline(hole[0]), ' ', cardInline(hole[1]), '.');
        await pause(run, PAUSE.deal);
        break;
      }
      case 'heroTurn':
        if (run.flags[0] && run.flags[0].kind !== 'post') delete run.flags[0];
        paintRun(run);
        await heroTurn(run, ev);
        break;
      case 'action': {
        // Pensando: iluminamos al jugador antes de enseñar su decisión
        ui.markActing(ev.seat);
        const [a, b] = PAUSE.think;
        await pause(run, a + Math.random() * (b - a));
        await showAction(run, ev);
        break;
      }
      case 'return':
        hlog(run, 'Se devuelven ' + fmtChips(ev.amount) + ' a ' + who(run, ev.seat) + ' (apuesta no igualada).');
        paintRun(run);
        await pause(run, PAUSE.ret);
        break;
      case 'street': {
        await ui.sweepBets();
        for (const k of Object.keys(run.flags)) { const f = run.flags[k]; if (f.kind !== 'fold' && f.kind !== 'allin') delete run.flags[k]; }
        const names = { flop: 'Flop', turn: 'Turn', river: 'River' };
        hlog(run, names[ev.street] + ': ', ev.newCards.map((c) => [cardInline(c), ' ']), '· bote ' + fmtChips(t.getView(0).pot));
        paintRun(run);
        await pause(run, PAUSE.street);
        break;
      }
      case 'reveal':
        run.dealt = true;
        paintRun(run);
        hlog(run, 'Se destapan las cartas: no hay más apuestas posibles.');
        await pause(run, PAUSE.reveal);
        break;
      case 'showdown': {
        run.showdown = ev.hands;
        paintRun(run);
        ev.hands.forEach((x) => hlog(run, who(run, x.seat) + ' ' + verb(x.seat, 'muestra', 'muestras') + ' ', cardInline(x.hole[0]), ' ', cardInline(x.hole[1]), ' — ' + x.handName + '.'));
        await pause(run, PAUSE.showdown);
        break;
      }
      case 'pot': {
        await ui.sweepBets();
        run.winners = new Set(ev.winners);
        if (!ev.uncontested && run.showdown) {
          const set = new Set();
          run.showdown.filter((x) => ev.winners.includes(x.seat)).forEach((x) => (x.best5 || []).forEach((c) => set.add(c)));
          run.hl = set.size ? set : null;
        }
        const hero = ev.winners.includes(0);
        const share = Math.floor(ev.amount / ev.winners.length);
        const title = ev.winners.length > 1 ? 'Bote dividido' : hero ? 'Ganas el bote' : who(run, ev.winners[0]) + ' gana el bote';
        ui.banner(title, (ev.handName ? ev.handName + ' · ' : '') + fmtChips(ev.amount) + (ev.index > 0 ? ' · bote lateral' : ''), hero ? 'hero' : '');
        hlog(run, ev.winners.map((s) => who(run, s)).join(' y ') + ' ' + (ev.winners.length > 1 || ev.winners[0] !== 0 ? 'ganan' : 'ganas') + ' ' + fmtChips(share) + (ev.handName ? ' con ' + ev.handName : '') + (ev.uncontested ? ' (todos se retiran)' : '') + '.');
        paintRun(run);
        ev.winners.forEach((s) => ui.flyPot(s, share));
        await pause(run, PAUSE.pot);
        break;
      }
      case 'handEnd': {
        ui.clearBanner();
        (ev.eliminated || []).forEach((x) => { hlog(run, who(run, x.seat) + ' ' + verb(x.seat, 'queda eliminado', 'quedas eliminado') + ' en ' + ordinal(x.place) + ' lugar.'); if (x.seat !== 0) toast(run.names[x.seat] + ' eliminado · ' + ordinal(x.place), '', 2200); });
        run.winners = new Set(); run.hl = null;
        paintRun(run);
        if (!t.isOver()) saveProgress(run);
        await pause(run, PAUSE.handEnd);
        break;
      }
      case 'tournamentEnd':
        finishTournament(run);
        break;
      default:
        paintRun(run);
    }
  }

  // Turno del héroe: espera una acción legal, la juega y registra la decisión
  async function heroTurn(run, ev) {
    const t = run.t;
    const view = t.getView(0);
    run.turnView = view; run.legal = ev.legal; run.analysis = null; run.lastDec = null; run.raiseOpen = false;
    run.verdictMsg = null; // el aviso de la jugada anterior no debe pisar la decisión nueva
    run.hintShown = run.coachMode === 'siempre';
    initRaise(run);
    syncBar(run, view);
    renderCoach(run);
    const token = ++run.turnSeq;
    setTimeout(() => {
      if (run.dead || run.turnSeq !== token || !run.legal) return;
      run.analysis = analyze(run, view);
      renderCoach(run);
      syncBar(run, view, true);
    }, 0);
    for (;;) {
      const action = await new Promise((res) => { run.heroResolve = res; });
      if (run.dead || !action) throw ABORT;
      let result;
      try { result = t.act(0, action); } catch (err) {
        toast('Jugada no válida: ' + err.message, 'bad');
        run.legal = ev.legal;
        continue;
      }
      run.legal = null;
      if (!run.analysis) run.analysis = analyze(run, view);
      let dec = null;
      if (run.analysis) { try { dec = run.session.recordDecision(run.analysis, action, view); run.nDecisions++; } catch (err) { console.error(err); } }
      if (run.rec) { try { if (dec) run.rec.decision(dec); run.rec.event(result, t); } catch (err) { console.error(err); } }
      run.lastDec = dec;
      if (action.type === 'fold') run.boost = 3; // tras retirarte la mano pasa deprisa; Espacio o «Avanzar» la aceleran aún más
      // El aviso de la jugada va en la línea de información de la barra de acciones (no sobre la mesa, donde tapaba al rótulo del ganador y a las fichas)
      if (dec && run.coachMode !== 'examen') {
        const v = verdictText(dec);
        run.verdictMsg = { text: v.text, kind: v.kind, until: Date.now() + 3600 };
        setTimeout(() => { if (!run.dead) syncBar(run); }, 3700);
      }
      renderCoach(run);
      await showAction(run, result);
      return;
    }
  }
  function analyze(run, view) {
    try { return PK.AI.analyze(view, 0, { iters: 3000, rng: PK.Engine.makeRng((Date.now() ^ (view.handNo * 2654435761)) >>> 0), useProfiles: !run.config.hiddenProfiles }); } catch (err) { console.error(err); return null; }
  }

  // ---------- Progreso, fin de torneo y abandono ----------
  function saveProgress(run) {
    const v = run.t.getView(0);
    let session = null;
    try { session = JSON.parse(JSON.stringify(run.session)); } catch (e) { return; }
    const data = {
      v: 1, savedAt: Date.now(), config: run.config, tournament: run.t.toJSON(), session, sessionOpts: run.sessionOpts,
      startedAt: run.startedAt, guesses: run.guesses, coachMode: run.coachMode, nDecisions: run.nDecisions,
      handNo: v.handNo, level: v.level, remaining: v.remaining, numPlayers: v.numPlayers, heroStack: v.players[0].stack, difficulty: run.config.difficulty,
      replay: run.rec ? run.rec.toJSON() : null,
    };
    try { store().saveProgress(data); } catch (e) { /* sin persistencia */ }
  }

  // Cierra el torneo: construye el informe, lo guarda y limpia el progreso
  function closeTournament(run, abandoned) {
    run.over = true;
    run.legal = null;
    const state = run.t.getState();
    if (abandoned) { state.over = true; if (state.heroPlace == null) state.heroPlace = state.remaining; }
    const place = state.heroPlace || state.remaining;
    let report = null;
    try {
      report = PK.Coach.buildReport(state, run.session, { endedAt: new Date().toISOString(), abandoned: !!abandoned, guesses: run.guesses });
      const rec = run.rec && run.rec.toJSON();
      if (rec && rec.hands && rec.hands.length) {
        report.hasReplay = true;
        Promise.resolve(store().saveReplay(report.id, rec)).catch(() => {});
      }
      Promise.resolve(store().saveReport(report)).catch(() => {});
      App.report = report;
      App.reports = [report].concat(App.reports.filter((r) => r.id !== report.id));
      if (PK.Coach.aggregate) { try { App.global = PK.Coach.aggregate(App.reports); } catch (e) { /* sin agregado */ } }
      updateLobbyStats();
    } catch (err) { console.error(err); }
    store().clearProgress();
    return { state, place, report };
  }
  function finishTournament(run) {
    const { state, place, report } = closeTournament(run, false);
    syncBar(run);
    showEnd(run, place, state, report, false);
  }

  const END_AUTO_MS = 9000;
  function showEnd(run, place, state, report, abandoned) {
    const won = place === 1 && !abandoned;
    const prize = report && report.prizeShare ? report.prizeShare : (PK.Game && PK.Game.prizeTable ? (PK.Game.prizeTable(state.numPlayers)[place - 1] || 0) : 0);
    const open = () => { if (run.endTimer) clearTimeout(run.endTimer); App.run = null; go(report ? 'informe' : 'jugar'); };
    const again = () => { if (run.endTimer) clearTimeout(run.endTimer); App.run = null; go('jugar'); };
    const card = h('div', { class: 'endcard' + (won ? ' is-win' : '') },
      h('p', { class: 'eyebrow' }, abandoned ? 'Torneo abandonado' : 'Fin del torneo · mano ' + state.handNo),
      h('h2', {}, won ? 'Ganas el torneo' : abandoned ? 'Terminas ' + ordinal(place) : 'Eliminado en ' + ordinal(place) + ' lugar'),
      h('p', { class: 'endcard__sub muted' }, prize ? 'Premio: ' + Math.round(prize * 100) + ' % del bote.' : 'Esta vez no entras en premios.'),
      report ? h('p', { class: 'endcard__sub' }, 'Nota de tus decisiones: ', h('b', { class: 'brass' }, report.provisional ? 'muestra corta' : (report.grade && report.grade.letter || report.grade || '') + ' · ' + report.score)) : h('p', { class: 'endcard__sub muted' }, 'No se pudo generar el informe de esta partida.'),
      h('div', { class: 'endcard__actions' }, report ? h('button', { class: 'btn btn--primary btn--lg', type: 'button', onclick: open }, 'Ver informe') : null, h('button', { class: 'btn btn--ghost btn--lg', type: 'button', onclick: again }, 'Jugar otro')));
    run.ui.endEl.hidden = false;
    clear(run.ui.endEl).append(card);
    const first = $('.btn', card);
    if (first) first.focus();
    if (report) {
      // Pasa sola al informe a los 9 s con una barra de cuenta atrás; el ratón, el foco o el teclado sobre la tarjeta la cancelan
      const bar = h('i', {});
      const count = h('span', { class: 'endcard__count', 'aria-hidden': 'true' }, bar);
      card.append(count);
      bar.style.animationDuration = END_AUTO_MS + 'ms';
      const cancel = () => { if (run.endTimer) clearTimeout(run.endTimer); run.endTimer = null; count.remove(); };
      ['mouseenter', 'focusin', 'keydown', 'touchstart'].forEach((ev) => card.addEventListener(ev, cancel, { once: true }));
      run.endTimer = setTimeout(() => { if (App.route === 'jugar') open(); }, END_AUTO_MS);
    }
  }

  function confirmAbandon(run) {
    if (run.over) return;
    modal({
      title: '¿Abandonar el torneo?',
      body: 'Terminarás en ' + ordinal(run.t.getView(0).remaining) + ' lugar y se guardará un informe con lo que has jugado hasta ahora.',
      actions: [{ label: 'Seguir jugando', kind: 'ghost' }, { label: 'Abandonar', kind: 'fold', onClick: () => abandon(run) }],
    });
  }
  function abandon(run) {
    if (!run.nDecisions) {
      killRun(run);
      store().clearProgress();
      toast('Has abandonado antes de tomar ninguna decisión: no hay informe.', '', 3600);
      go('jugar');
      return;
    }
    const { report } = closeTournament(run, true);
    killRun(run);
    go(report ? 'informe' : 'jugar');
  }

  // ---------- Arranque ----------
  function boot() {
    App.settings = loadSettings();
    applyDeck();
    buildRail();
    buildLobby();
    root.addEventListener('hashchange', route);
    root.addEventListener('resize', () => { if (App.run) { App.run.abarMax = 0; fitTable(App.run); } });
    if (root.matchMedia) {
      const m = root.matchMedia(LANDSCAPE_Q);
      if (m.addEventListener) m.addEventListener('change', onOrientation); else if (m.addListener) m.addListener(onOrientation);
    }
    doc.addEventListener('keydown', onKey);
    route();
    updateStoreIndicator();
    // El almacenamiento en la nube puede tardar: se resuelve en segundo plano y se vuelve a pintar
    // Si se pierde el permiso de la nube, el raíl debe dejar de decir «Guardado en tu cuenta»
    store().onModeChange = updateStoreIndicator;
    Promise.resolve(store().init()).catch(() => {}).then(() => {
      updateStoreIndicator();
      App.settings = loadSettings();
      syncLobby();
      applyDeck();
      if (!App.run) refreshLobby();
      return refreshReports();
    });
  }

  // Piezas que reutiliza el modo entrenamiento (train-ui.js): la mesa y la cabina del coach
  PK.App = { boot, go, state: App, refreshReports, parts: { TableUI, coachCam, coachOdds, coachEv, verdictText } };
  if (doc.readyState === 'loading') doc.addEventListener('DOMContentLoaded', boot); else boot();
})(typeof window !== 'undefined' ? window : globalThis);
