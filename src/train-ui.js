/* Mesa Final — train-ui.js: la sección «Entrenar» (DOM).
 * Portada con tu nivel, el reto diario, tu plan y los temas; y el entrenador de ejercicios, que reutiliza la mesa y
 * la cabina del coach de app.js (PK.App.parts) y la lógica de train.js (PK.Train).
 */
(function (root) {
  'use strict';
  const PK = (root.PK = root.PK || {});
  const doc = root.document;
  const UI = PK.UI;
  const { h, clear, fmtChips, fmtBB, pct, signed } = UI;
  const T = () => PK.Train;
  const P = () => (PK.App && PK.App.parts) || {};
  const app = () => (PK.App && PK.App.state) || {};
  const SESSION = 10;

  const S = { box: null, st: null, loaded: false, run: null, gen: null };

  // ---------- Progreso (nube + local) ----------
  function loadState() {
    if (S.loaded) return Promise.resolve(S.st);
    return Promise.resolve(PK.Store.getTraining()).catch(() => null).then((raw) => {
      S.st = T().normalize(raw);
      S.loaded = true;
      return S.st;
    });
  }
  let saving = Promise.resolve();
  const save = () => { saving = saving.then(() => PK.Store.saveTraining(S.st)).catch(() => {}); return saving; };

  // ---------- Entrada desde el enrutado ----------
  function show(box) {
    S.box = box;
    if (S.run && !S.run.done) { doc.body.classList.add('trn-drill'); return; } // una tanda en curso se queda como estaba
    renderLoading('Cargando tu progreso…');
    loadState().then(() => {
      if (!(app().reports || []).length && PK.App.refreshReports) return PK.App.refreshReports();
    }).then(() => { if (!S.run || S.run.done) { S.run = null; renderHome(); } });
  }
  function hide() { doc.body.classList.remove('trn-drill'); /* la tanda sigue en memoria: al volver se continúa */ }

  function renderLoading(msg, progress) {
    clear(S.box).append(h('div', { class: 'trn trn--loading' },
      h('div', { class: 'trn__shuffle', 'aria-hidden': 'true' }, [0, 1, 2].map((i) => UI.cardEl(null, { back: true, size: 'md' }))),
      h('p', { class: 'eyebrow' }, msg),
      progress !== undefined ? h('p', { class: 'trn__prog num' }, progress) : null));
  }

  // ======================================================================
  //  Portada
  // ======================================================================
  function renderHome() {
    doc.body.classList.remove('trn-drill');
    const st = S.st;
    const Tr = T();
    const rank = Tr.rankOf(st.rating);
    const today = Tr.dayKey();
    const daily = st.daily && st.daily.date === today ? st.daily : null;
    const reports = app().reports || [];
    const focus = Tr.planFocus(reports, st);
    const review = Tr.reviewItems(reports, st);
    const pending = review.filter((r) => !r.mastered);
    const acc = st.answered ? st.correct / st.answered : null;
    const streak = Tr.streakAlive(st, today);

    // Nivel
    const pts = rank.nextMin ? rank.nextMin - st.rating : 0;
    const level = h('section', { class: 'trn__level panel' },
      h('p', { class: 'eyebrow' }, 'Tu nivel'),
      h('div', { class: 'trn__rank' },
        h('h2', { class: 'trn__rankname' }, rank.name),
        h('b', { class: 'big-num trn__rating' }, String(st.rating))),
      h('div', { class: 'trn__bar', role: 'progressbar', 'aria-valuemin': '0', 'aria-valuemax': '100', 'aria-valuenow': String(Math.round(rank.progress * 100)) }, h('i', { style: { width: rank.progress * 100 + '%' } })),
      h('p', { class: 'trn__next muted' }, rank.next ? 'Te faltan ' + pts + ' puntos para ' + rank.next + '.' : 'Has llegado a lo más alto. Defiéndelo.'),
      st.history.length >= 3 ? h('div', { class: 'trn__spark' }, UI.lineChart(st.history.map((p, i) => ({ x: i + 1, y: p.rating })), { height: 120, yFmt: (v) => String(Math.round(v)), xFmt: () => '', label: 'Evolución de tu nivel', endLabel: String(st.rating) })) : null,
      h('dl', { class: 'trn__kpis' },
        kpi('Ejercicios', String(st.answered)),
        kpi('Aciertos', acc === null ? '—' : pct(acc)),
        kpi('Racha', streak ? streak + (streak === 1 ? ' día' : ' días') : '—'),
        kpi('Récord', String(st.best))));

    // Reto diario
    const dateTxt = new Date().toLocaleDateString('es-ES', { weekday: 'long', day: 'numeric', month: 'long' });
    const started = daily && !daily.done && daily.answers && daily.answers.length;
    const dailyCard = h('section', { class: 'trn__daily' + (daily && daily.done ? ' is-done' : '') },
      h('span', { class: 'trn__corner c1' }), h('span', { class: 'trn__corner c2' }), h('span', { class: 'trn__corner c3' }), h('span', { class: 'trn__corner c4' }),
      h('p', { class: 'eyebrow brass' }, 'Reto de hoy · ' + dateTxt),
      h('h2', {}, daily && daily.done ? daily.score + ' de ' + daily.total : '10 manos'),
      daily && daily.done
        ? h('div', { class: 'trn__dots' }, daily.answers.map((ok) => h('i', { class: ok ? 'is-ok' : 'is-ko' })))
        : h('p', { class: 'trn__dailytxt' }, 'Las mismas diez decisiones para todos, sacadas de manos reales. Acierta 7 o más y ganas puntos extra.'),
      daily && daily.done
        ? h('p', { class: 'muted' }, 'Vuelve mañana para el siguiente.' + (streak > 1 ? ' Llevas ' + streak + ' días seguidos.' : ''))
        : h('button', { class: 'btn btn--primary btn--lg', type: 'button', onclick: startDaily }, started ? 'Seguir el reto (' + daily.answers.length + '/10)' : 'Empezar el reto'));

    // Plan
    const plan = h('section', { class: 'trn__sec' },
      secHead('Tu plan', focus.length ? 'Ejercicios elegidos para lo que más fichas te cuesta.' : 'Cuando juegues torneos, aquí aparecerán tus fugas y ejercicios para corregirlas.'),
      focus.length
        ? h('div', { class: 'trn__plan panel' },
          h('ol', { class: 'trn__leaks' }, focus.map((f, i) => h('li', {},
            h('span', { class: 'trn__leakn big-num' }, String(i + 1)),
            h('div', {}, h('b', {}, f.label), h('p', { class: 'muted' }, f.tip)),
            f.evLossBB ? h('span', { class: 'pill pill--bad' }, signed(-f.evLossBB, 1) + ' BB') : h('span', { class: 'pill' }, f.count + ' fallos')))),
          h('button', { class: 'btn btn--primary', type: 'button', onclick: () => startPlan(focus) }, 'Entrenar mis fugas · 10 manos'))
        : h('div', { class: 'trn__plan panel trn__empty' },
          h('p', {}, 'Aún no hay datos de tus fugas. Juega un torneo o haz unos ejercicios y el plan se ajustará solo.'),
          h('div', { class: 'trn__row' },
            h('button', { class: 'btn', type: 'button', onclick: () => PK.App.go('jugar') }, 'Jugar un torneo'),
            h('button', { class: 'btn btn--primary', type: 'button', onclick: () => startTheme('mix') }, 'Ejercicios variados'))));

    // Temas
    const themes = h('section', { class: 'trn__sec' },
      secHead('Por temas', 'Elige qué quieres trabajar. Cada tanda son 10 manos con su corrección.'),
      h('div', { class: 'trn__themes' }, Object.entries(Tr.THEMES).map(([key, th]) => {
        const b = st.byTheme[key];
        return h('button', { class: 'trn__theme', type: 'button', onclick: () => startTheme(key) },
          h('b', {}, th.label), h('span', { class: 'muted' }, th.desc),
          h('em', { class: 'num' }, b && b.n ? pct(b.correct / b.n) + ' de aciertos · ' + b.n : 'Sin empezar'));
      })));

    // Repaso de errores
    const rev = h('section', { class: 'trn__sec' },
      secHead('Repasa tus errores', 'Las decisiones que más EV te costaron en tus torneos. Vuelve a decidir y fíjalas.'),
      review.length
        ? h('div', { class: 'trn__review panel' },
          h('ul', { class: 'trn__revlist' }, review.slice(0, 4).map((it) => {
            const d = it.decision;
            return h('li', { class: it.mastered ? 'is-done' : '' },
              h('span', { class: 'trn__revcards' }, d.hole.map((c) => UI.cardInline(c))),
              h('span', { class: 'muted' }, streetName(d.street) + (d.position ? ' · ' + d.position : '')),
              it.mastered ? h('span', { class: 'pill pill--good' }, 'Dominado') : h('span', { class: 'pill pill--bad' }, signed(-(d.evLossBB || 0), 1) + ' BB'));
          })),
          h('button', { class: 'btn btn--primary', type: 'button', onclick: () => startReview(review), disabled: !review.length }, pending.length ? 'Repasar ' + Math.min(SESSION, pending.length) + ' errores' : 'Repasar otra vez'))
        : h('div', { class: 'trn__review panel trn__empty' }, h('p', {}, 'Todavía no hay errores guardados. Al terminar un torneo, sus errores más caros aparecerán aquí para repasarlos.')));

    clear(S.box).append(h('div', { class: 'trn' },
      h('header', { class: 'view-head' }, h('div', {},
        h('p', { class: 'eyebrow brass' }, 'Gimnasio de póker'),
        h('h1', {}, 'Entrenar'),
        h('p', { class: 'sub' }, 'Decisiones de manos reales, corregidas por el coach con el EV de cada opción. Cada acierto sube tu nivel; cada error te enseña cuánto cuesta.'))),
      h('div', { class: 'trn__top' }, dailyCard, level),
      plan, themes, rev));
  }
  const kpi = (label, val) => h('div', {}, h('dt', { class: 'eyebrow' }, label), h('dd', { class: 'num' }, val));
  const secHead = (title, sub) => h('div', { class: 'trn__sechead' }, h('h2', {}, title), h('p', { class: 'muted' }, sub));
  const STREET = { preflop: 'Preflop', flop: 'Flop', turn: 'Turn', river: 'River' };
  const streetName = (s) => STREET[s] || s || '';

  // ======================================================================
  //  Tandas de ejercicios
  // ======================================================================
  function newSeed() { return (Date.now() ^ Math.floor(Math.random() * 4294967296)) >>> 0; }

  async function prepare(kind, title, genOpts) {
    const run = { kind, title, spots: [], i: 0, results: [], delta: 0, done: false };
    S.run = run;
    renderLoading('Barajando 10 manos…', '0 / ' + SESSION);
    const sig = { cancelled: false };
    S.gen = sig;
    const out = await T().generate(Object.assign({ count: SESSION, signal: sig, onProgress: (n) => { if (S.run === run) { const p = S.box.querySelector('.trn__prog'); if (p) p.textContent = n + ' / ' + SESSION; } } }, genOpts));
    if (S.run !== run) return null;
    run.spots = out.spots.length ? out.spots : out.spare.slice(0, SESSION);
    if (!run.spots.length) { UI.toast('No se pudieron preparar los ejercicios. Prueba otra vez.', 'bad'); S.run = null; renderHome(); return null; }
    return run;
  }

  async function startDaily() {
    const key = T().dayKey();
    const st = S.st;
    if (!st.daily || st.daily.date !== key) st.daily = { date: key, done: false, answers: [] };
    const run = await prepare('daily', 'Reto de hoy', { seed: T().dailySeed(key), accept: T().mixAccept(), count: T().DAILY_SIZE });
    if (!run) return;
    run.dailyKey = key;
    run.i = Math.min(st.daily.answers.length, run.spots.length - 1);
    run.results = st.daily.answers.map((ok) => ({ correct: ok, resumed: true }));
    renderSpot();
  }
  async function startTheme(key) {
    const th = T().THEMES[key];
    const run = await prepare('theme', th.label, { seed: newSeed(), accept: key === 'mix' ? T().mixAccept() : (s) => th.test(s) });
    if (run) renderSpot();
  }
  async function startPlan(focus) {
    const run = await prepare('plan', 'Tu plan · ' + focus[0].label, { seed: newSeed(), accept: T().planAccept(focus) });
    if (run) renderSpot();
  }
  function startReview(items) {
    const pend = items.filter((i) => !i.mastered);
    const pick = (pend.length ? pend : items).slice(0, SESSION);
    S.run = { kind: 'review', title: 'Repaso de errores', spots: pick.map((it) => T().reviewSpot(it)), i: 0, results: [], delta: 0, done: false };
    renderSpot();
  }
  function quit() {
    if (S.gen) S.gen.cancelled = true;
    S.run = null;
    renderHome();
  }

  // ---------- Un ejercicio ----------
  function flagOf(a) {
    if (a.type === 'fold') return { text: 'Retirado', kind: 'fold' };
    if (a.type === 'check') return { text: 'Pasa', kind: 'check' };
    if (a.allIn || a.type === 'allin') return { text: 'All-in ' + fmtChips(a.to || a.amount), kind: 'allin' };
    if (a.type === 'call') return { text: 'Paga ' + fmtChips(a.amount), kind: 'call' };
    if (a.type === 'bet') return { text: 'Apuesta ' + fmtChips(a.to), kind: 'bet' };
    return { text: 'Sube a ' + fmtChips(a.to), kind: 'raise' };
  }
  function renderSpot() {
    const run = S.run;
    const spot = run.spots[run.i];
    const an = spot.analysis;
    const bb = an.bb || 1;
    const top = h('div', { class: 'tbar trn-run__bar' },
      h('button', { class: 'btn btn--ghost btn--sm', type: 'button', onclick: quit }, '← Salir'),
      h('div', { class: 'tbar__cell' }, h('span', { class: 'eyebrow' }, run.title), h('b', { class: 'num' }, 'Mano ' + (run.i + 1) + ' de ' + run.spots.length)),
      h('div', { class: 'trn__dots trn__dots--run' }, run.spots.map((_, i) => {
        const r = run.results[i];
        return h('i', { class: r ? (r.correct ? 'is-ok' : 'is-ko') : i === run.i ? 'is-now' : '' });
      })),
      h('span', { class: 'tbar__spacer' }),
      h('div', { class: 'tbar__cell trn-run__lvl' }, h('span', { class: 'eyebrow' }, 'Nivel'), h('b', { class: 'num' }, String(S.st.rating))));

    // Escena. Ordenador: la mesa grande en los ejercicios generados; en el repaso, la ficha de tu mano con una mesa pequeña al lado.
    // Móvil: la ficha de tu mano, la línea de acción siempre visible y la mesa completa en «Ver mesa».
    // Móvil en vertical o en horizontal (pantalla baja): ficha + línea de acción + «Ver mesa»
    const phone = !!(root.matchMedia && root.matchMedia('(max-width: 760px), (orientation: landscape) and (max-height: 560px)').matches);
    doc.body.classList.add('trn-drill');
    const view = spot.review ? UI.viewFromTable(spot.decision) : spot.view;
    const legacy = spot.review && !view;
    const stripEl = view ? UI.actionStrip(view) : UI.legacyStrip(spot.position, spot.numPlayers);
    let scene;
    if (!spot.review && !phone) scene = miniTable(view, 'trn-scene--big');
    else {
      const card = spotCard(spot, view);
      if (phone) scene = h('div', { class: 'trn-scene' }, card, stripEl, view ? h('details', { class: 'trn-mesa' }, h('summary', {}, 'Ver mesa'), miniTable(view)) : null);
      else scene = h('div', { class: 'trn-scene trn-scene--review' + (legacy ? ' is-legacy' : '') }, card, view ? h('div', { class: 'trn-scene__side' }, h('p', { class: 'eyebrow' }, 'La mesa en ese momento'), miniTable(view, 'trn-mini')) : stripEl);
    }
    const effTxt = spot.effBB ? String(spot.effBB).replace('.', ',') + ' BB' : '';
    const situation = h('div', { class: 'trn-run__sit' },
      h('p', { class: 'trn-run__q' }, '¿Qué haces?'),
      h('p', { class: 'muted' },
        'Estás en ' + (spot.position || '—') + (effTxt ? ' con ' + effTxt + ' efectivas' : '') + '. ' + (view ? UI.storyLine(view) + ' ' : '') +
        'Bote ' + fmtChips(an.pot) + (an.toCall > 0 ? ' · para pagar ' + fmtChips(an.toCall) + '.' : ' · nadie te obliga a pagar.')));
    if (!phone && !spot.review) situation.append(stripEl);
    const hero = spot.review ? null : spot.view.players[0];
    const optsBox = h('div', { class: 'trn-run__opts' }, an.options.map((o, idx) =>
      h('button', { class: 'btn btn--lg trn-opt' + (o.type === 'fold' ? ' btn--fold' : ''), type: 'button', dataset: { key: o.key }, onclick: () => answer(o.key) },
        h('span', { class: 'kbd' }, String(idx + 1)), o.label)));
    const side = h('aside', { class: 'coach panel trn-run__coach' },
      h('div', { class: 'coach__head' }, h('div', {}, h('p', { class: 'eyebrow' }, 'Cabina del coach'), h('h3', {}, 'Piensa tu jugada')), UI.icon('coach')),
      h('p', { class: 'coach__empty' }, 'Elige una opción. Después verás tu equity, lo que necesitabas y el EV de cada opción en ciegas grandes.'),
      hero && hero.hole ? h('p', { class: 'coach__small muted' }, 'Pista: piensa en tu posición, el precio y qué manos te paga o te sube cada rival.') : null);
    run.dom = { optsBox, side, situation };
    clear(S.box).append(h('div', { class: 'trn-run' },
      h('div', { class: 'tview trn-run__view' },
        h('div', { class: 'tview__main' }, top, scene, situation, optsBox),
        side)));
    root.scrollTo(0, 0);
  }

  // La mesa de verdad (TableUI de app.js) pintada con una vista; en pequeño se reescala sola
  function miniTable(view, cls) {
    const ui = P().TableUI(view.players.length);
    ui.speed = 0.6;
    const flags = {};
    for (const a of view.actions || []) if (a.street === view.street || a.type === 'fold') flags[a.seat] = flagOf(a);
    root.requestAnimationFrame(() => ui.paint(view, { flags, acting: 0, dealt: true, hint: false, hidden: false, winners: new Set(), guesses: {} }));
    return h('div', { class: 'trn-tablewrap' + (cls ? ' ' + cls : '') }, ui.el);
  }
  // Ficha de la mano: tus cartas, el tablero y los datos clave
  function spotCard(spot, view) {
    const d = spot.review ? spot.decision : null;
    const hole = d ? d.hole : spot.view.players[0].hole;
    const board = d ? d.board || [] : spot.view.board || [];
    const an = spot.analysis;
    return h('section', { class: 'trn-card' },
      h('p', { class: 'eyebrow brass' }, d ? 'Error de tu torneo' + (d.handNo ? ' · mano ' + d.handNo : '') : 'Tu mano'),
      h('div', { class: 'trn-card__cards' },
        h('div', {}, h('span', { class: 'eyebrow' }, 'Tu mano'), UI.cardsEl(hole, { size: 'lg' })),
        h('div', {}, h('span', { class: 'eyebrow' }, 'Tablero'), board.length ? UI.cardsEl(board, { size: 'md' }) : h('p', { class: 'trn-card__pre' }, 'Antes del flop'))),
      h('dl', { class: 'trn-card__stats' },
        kpi('Calle', streetName(spot.street)), kpi('Posición', spot.position || '—'), kpi('Stack', spot.effBB !== undefined && spot.effBB !== null ? String(spot.effBB).replace('.', ',') + ' BB' : '—'),
        kpi('Bote', fmtChips(an.pot || 0)), kpi('A pagar', an.toCall ? fmtChips(an.toCall) : '—')));
  }

  function answer(key) {
    const run = S.run;
    if (!run || run.answered) return;
    run.answered = true;
    const spot = run.spots[run.i];
    const res = T().score(spot, key);
    const delta = T().applyAnswer(S.st, spot, res);
    run.delta += delta;
    run.results[run.i] = Object.assign({ delta, spot }, res);
    if (spot.review) T().markReviewed(S.st, spot.id, res.correct);
    if (run.kind === 'daily' && S.st.daily && S.st.daily.date === run.dailyKey) S.st.daily.answers[run.i] = res.correct;
    save();
    // Botones: la tuya y la óptima marcadas
    run.dom.optsBox.querySelectorAll('.trn-opt').forEach((b) => {
      b.disabled = true;
      if (b.dataset.key === key) b.classList.add('is-mine');
      if (b.dataset.key === spot.analysis.bestKey) b.classList.add('is-best');
    });
    // Veredicto y cabina del coach con el análisis completo
    const an = spot.analysis;
    const dec = { chosen: res.chosen, chosenEV: res.chosenEV, evLossBB: res.evLossBB, bestLabel: res.bestLabel, correct: res.correct };
    const v = P().verdictText(dec);
    const last = run.i >= run.spots.length - 1;
    const next = h('button', { class: 'btn btn--primary btn--lg trn-next', type: 'button', onclick: nextSpot }, last ? 'Ver resultado' : 'Siguiente mano', h('span', { class: 'kbd' }, '↵'));
    run.dom.situation.after(h('div', { class: 'trn-verdict is-' + v.kind },
      h('div', {}, h('b', {}, res.correct ? (res.evLossBB < 0.05 ? 'Óptima' : 'Correcta') : 'Mejorable'), h('span', {}, res.correct ? 'Elegiste ' + res.chosen.label + '.' : v.text + '.')),
      h('span', { class: 'trn-verdict__pts num ' + (delta >= 0 ? 'good' : 'bad') }, (delta >= 0 ? '+' : '−') + Math.abs(delta) + ' pts')));
    run.dom.optsBox.after(next);
    const side = clear(run.dom.side);
    side.append(h('div', { class: 'coach__head' }, h('div', {}, h('p', { class: 'eyebrow' }, 'Cabina del coach'), h('h3', {}, 'La jugada')), UI.icon('coach')));
    if (!spot.review && an.win !== undefined) side.append(P().coachCam(an));
    if (an.toCall > 0 || an.equity !== undefined) side.append(P().coachOdds(Object.assign({ requiredEquity: an.potOdds || 0, equity: an.equity || 0 }, an)));
    side.append(P().coachEv(an, dec));
    if (an.notes && an.notes.length) side.append(h('section', { class: 'coach__sec' }, h('h4', {}, 'Por qué'), h('ul', { class: 'coach__notes' }, an.notes.map((x) => h('li', {}, x)))));
    if (spot.leaks && spot.leaks.length && PK.Coach && PK.Coach.LEAKS[spot.leaks[0]]) {
      const L = PK.Coach.LEAKS[spot.leaks[0]];
      side.append(h('p', { class: 'coach__small muted' }, h('b', {}, 'Entrena: '), L.label.toLowerCase() + '.'));
    }
    next.focus({ preventScroll: true });
    if (root.matchMedia && root.matchMedia('(max-width: 1179px)').matches) run.dom.situation.nextSibling.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }

  function nextSpot() {
    const run = S.run;
    if (!run) return;
    run.answered = false;
    if (run.i < run.spots.length - 1) { run.i++; renderSpot(); return; }
    finish();
  }

  function finish() {
    const run = S.run;
    run.done = true;
    doc.body.classList.remove('trn-drill');
    let bonus = 0;
    if (run.kind === 'daily') {
      bonus = T().finishDaily(S.st, run.dailyKey, run.results.map((r) => !!(r && r.correct)));
      save();
    }
    const ok = run.results.filter((r) => r && r.correct).length;
    const lost = run.results.reduce((a, r) => a + ((r && r.evLossBB) || 0), 0);
    const rank = T().rankOf(S.st.rating);
    const total = run.delta + bonus;
    clear(S.box).append(h('div', { class: 'trn trn-end' },
      h('section', { class: 'trn-end__card panel' },
        h('p', { class: 'eyebrow brass' }, run.title),
        h('h1', { class: 'trn-end__score' }, h('b', {}, String(ok)), h('span', {}, ' de ' + run.spots.length)),
        h('p', { class: 'muted' }, ok >= 9 ? 'Mesa final de verdad.' : ok >= 7 ? 'Muy bien: decisiones sólidas.' : ok >= 5 ? 'Vas por buen camino: repasa los fallos.' : 'Mano a mano se aprende: mira el porqué de cada fallo.'),
        h('dl', { class: 'trn__kpis' },
          kpi('Puntos', (total >= 0 ? '+' : '−') + Math.abs(total)),
          bonus ? kpi('Bonus del reto', '+' + bonus) : null,
          kpi('EV perdido', fmtNum(lost) + ' BB'),
          kpi('Nivel', rank.name + ' · ' + S.st.rating)),
        h('ol', { class: 'trn-end__list' }, run.results.map((r, i) => {
          if (!r || r.resumed) return h('li', { class: 'muted' }, 'Mano ' + (i + 1) + (r ? (r.correct ? ' · acertada' : ' · fallada') + ' (sesión anterior)' : ''));
          const s = r.spot, hole = s.review ? s.decision.hole : s.view.players[0].hole;
          return h('li', { class: r.correct ? 'is-ok' : 'is-ko' },
            h('span', { class: 'trn__revcards' }, hole.map((c) => UI.cardInline(c))),
            h('span', {}, streetName(s.street) + ' · ' + (s.position || '')),
            h('span', { class: 'muted' }, r.correct ? r.chosen.label : r.chosen.label + ' → ' + r.bestLabel),
            h('b', { class: 'num ' + (r.correct ? 'good' : 'bad') }, r.correct ? '✓' : signed(-r.evLossBB, 1) + ' BB'));
        })),
        h('div', { class: 'trn__row' },
          h('button', { class: 'btn', type: 'button', onclick: () => { S.run = null; renderHome(); } }, 'Volver a Entrenar'),
          run.kind !== 'daily' ? h('button', { class: 'btn btn--primary', type: 'button', onclick: () => again(run) }, 'Otra tanda') : null))));
    root.scrollTo(0, 0);
  }
  const fmtNum = (x) => (Math.round(x * 10) / 10).toFixed(1).replace('.', ',');
  function again(run) {
    S.run = null;
    if (run.kind === 'review') startReview(T().reviewItems(app().reports || [], S.st));
    else if (run.kind === 'plan') startPlan(T().planFocus(app().reports || [], S.st).length ? T().planFocus(app().reports || [], S.st) : [{ key: 'fold_too_much', label: 'Variado' }]);
    else {
      const key = Object.keys(T().THEMES).find((k) => T().THEMES[k].label === run.title) || 'mix';
      startTheme(key);
    }
  }

  // Teclado: 1–6 eligen opción, Intro o Espacio pasan a la siguiente mano
  doc.addEventListener('keydown', (e) => {
    const run = S.run;
    if (!run || run.done || !S.box || S.box.hidden || !run.dom || e.ctrlKey || e.metaKey || e.altKey) return;
    if (/^(INPUT|TEXTAREA|SELECT)$/.test((e.target && e.target.tagName) || '')) return;
    if (!run.answered && /^[1-6]$/.test(e.key)) {
      const opt = run.spots[run.i].analysis.options[Number(e.key) - 1];
      if (opt) { e.preventDefault(); answer(opt.key); }
    } else if (run.answered && (e.key === 'Enter' || e.key === ' ')) {
      if (e.target && e.target.classList && e.target.classList.contains('trn-next')) return; // el propio botón ya lo hace
      e.preventDefault();
      nextSpot();
    }
  });

  PK.TrainUI = { show, hide };
})(typeof window !== 'undefined' ? window : globalThis);
