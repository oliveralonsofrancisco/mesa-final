/* Mesa Final — views.js
 * Informe de torneo, estadísticas globales y herramientas de cálculo (equity, outs, mano contra mano, rangos, sizing).
 * Solo DOM: las cuentas salen de PK.Engine y los informes los genera PK.Coach (se toleran campos ausentes).
 * Clases con prefijo vw- (estilos en views.css).
 */
(function (root) {
  'use strict';
  const PK = (root.PK = root.PK || {});
  const { h, s, clear, fmtChips, fmtNum1, pct, signed, ordinal, fmtDate } = PK.UI;
  const E = () => PK.Engine;

  // ---------- Utilidades ----------
  const has = (x) => typeof x === 'number' && isFinite(x);
  const num = (x, d = 0) => (has(x) ? x : d);
  const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x));
  // Los informes guardan fracciones (0,22), pero se admiten porcentajes (22) por si llegan de otra versión.
  const frac = (x) => (has(x) ? (x > 1.5 ? x / 100 : x) : null);
  const fmtPct = (x, d = 0) => pct(frac(x), d);
  const NB = '\u00a0'; // espacio duro: el % y las cifras no se separan de su unidad
  const pl = (n, one, many) => n + ' ' + (n === 1 ? one : many);
  const bbTxt = (x) => fmtNum1(num(x)) + ' BB';
  const evTxt = (x) => signed(num(x), 1) + ' BB';
  const toneOf = (x) => (x > 0.0499 ? 'good' : x < -0.0499 ? 'bad' : '');
  const time = (r) => Date.parse((r && (r.endedAt || r.startedAt)) || '') || 0;
  // append que ignora null/false (el append nativo los escribiría como texto)
  const put = (el, ...kids) => { for (const k of kids.flat(Infinity)) if (k !== null && k !== undefined && k !== false) el.append(k); return el; };
  let uidSeq = 0;
  const uid = (p) => p + '-' + ++uidSeq;

  const DIFF = { principiante: 'Principiante', normal: 'Normal', dificil: 'Difícil', pro: 'Pro' };
  const DIFF_ORDER = Object.keys(DIFF);
  const SPEED = { turbo: 'Turbo', rapido: 'Rápido', normal: 'Normal', sin: 'Sin subida' };
  const COACH_MODE = { siempre: 'Coach siempre visible', peticion: 'Coach a petición', examen: 'Modo examen' };
  const PROFILE = { solido: 'Sólido', agresivo: 'Agresivo', pasivo: 'Pasivo' };
  const STREET = { preflop: 'Preflop', flop: 'Flop', turn: 'Turn', river: 'River' };
  const ACTION = { fold: 'Retirarse', check: 'Pasar', call: 'Pagar', bet: 'Apostar', raise: 'Subir', allin: 'All-in' };

  const letterFor = (sc) => (sc >= 90 ? 'A+' : sc >= 80 ? 'A' : sc >= 70 ? 'B' : sc >= 60 ? 'C' : sc >= 50 ? 'D' : 'E');
  const gradeLetter = (r) => {
    const g = r && r.grade;
    return (g && typeof g === 'object' ? g.letter : g) || letterFor(num(r && r.score));
  };
  // mm:ss (o h:mm:ss) para cifras grandes
  function fmtClock(sec) {
    sec = Math.max(0, Math.round(num(sec)));
    const hh = Math.floor(sec / 3600), mm = Math.floor((sec % 3600) / 60), ss = sec % 60;
    return (hh ? hh + ':' + String(mm).padStart(2, '0') : String(mm)) + ':' + String(ss).padStart(2, '0');
  }
  const dateOf = (r) => { const iso = r && (r.endedAt || r.startedAt); return iso && !isNaN(Date.parse(iso)) ? fmtDate(iso) : ''; };

  // ---------- Piezas comunes ----------
  function secHead(n, title, hint) {
    return h('header', { class: 'vw-sec__head' },
      n ? h('span', { class: 'vw-sec__n num', text: String(n).padStart(2, '0') }) : null,
      h('h2', { class: 'vw-sec__title', text: title }),
      hint ? h('p', { class: 'vw-sec__hint', text: hint }) : null);
  }
  const sec = (n, title, hint, ...kids) => h('section', { class: 'vw-sec' }, secHead(n, title, hint), ...kids);
  const counter = () => { let n = 0; return () => ++n; };

  // Franja de cifras tipo ticker de retransmisión. items: [{label, value, unit, sub, tone}]
  function ticker(items, cls) {
    return h('div', { class: 'vw-ticker' + (cls ? ' ' + cls : '') }, items.map((it) =>
      h('div', { class: 'vw-tick' + (it.tone ? ' is-' + it.tone : '') },
        h('span', { class: 'eyebrow', text: it.label }),
        h('span', { class: 'vw-tick__v big-num' }, String(it.value), it.unit ? h('small', { text: it.unit }) : null),
        it.sub ? h('span', { class: 'vw-tick__sub', text: it.sub }) : null)));
  }

  // Barras horizontales. rows: [{label, frac 0..1, value, side, sideTone, dim, title}]
  function barList(rows) {
    return h('ul', { class: 'vw-bars' }, rows.map((r) =>
      h('li', { class: 'vw-bar' + (r.dim ? ' is-dim' : ''), title: r.title || null },
        h('span', { class: 'vw-bar__label', text: r.label }),
        h('span', { class: 'vw-bar__track' }, h('span', { class: 'vw-bar__fill', style: { width: (clamp(num(r.frac), 0, 1) * 100).toFixed(1) + '%' } })),
        h('span', { class: 'vw-bar__val num' }, r.value, r.side ? h('em', { class: r.sideTone || '', text: r.side }) : null))));
  }

  // Placa de nota (A+, B...). Rellena de latón de A+ a B; con solo borde de C a E.
  function gradePlate(letter, size) {
    const low = !/^(A\+|A|B)$/.test(letter);
    return h('span', { class: 'vw-grade' + (low ? ' is-low' : '') + (size ? ' vw-grade--' + size : ''), text: letter, 'aria-label': 'Nota ' + letter });
  }

  // Medidor con zona de referencia (estilo). value, lo, hi y max en las mismas unidades.
  const GAUGE_TXT = { low: 'Por debajo', ok: 'En rango', high: 'Por encima', na: 'Sin datos' };
  function gauge({ label, value, lo, hi, max, fmt, hint }) {
    const state = !has(value) ? 'na' : value < lo ? 'low' : value > hi ? 'high' : 'ok';
    return h('div', { class: 'vw-gauge is-' + state },
      h('div', { class: 'vw-gauge__top' },
        h('span', { class: 'vw-gauge__label', text: label }),
        h('span', { class: 'vw-gauge__val big-num', text: has(value) ? fmt(value) : '—' })),
      h('div', { class: 'vw-gauge__track' },
        h('span', { class: 'vw-gauge__band', style: { left: (lo / max * 100) + '%', width: ((hi - lo) / max * 100) + '%' } }),
        has(value) ? h('span', { class: 'vw-gauge__mark', style: { left: (clamp(value / max, 0, 1) * 100) + '%' } }) : null),
      h('div', { class: 'vw-gauge__foot' },
        h('span', { text: 'Regular sólido ' + fmt(lo) + '–' + fmt(hi) }),
        h('span', { class: 'vw-gauge__state', text: GAUGE_TXT[state] })),
      hint ? h('p', { class: 'vw-gauge__hint', text: hint }) : null);
  }
  const GAUGES = [
    { key: 'vpip', label: 'VPIP', lo: 0.18, hi: 0.25, max: 0.7, fmt: (v) => Math.round(v * 100) + NB + '%', hint: 'Manos que juegas de forma voluntaria' },
    { key: 'pfr', label: 'PFR', lo: 0.14, hi: 0.2, max: 0.5, fmt: (v) => Math.round(v * 100) + NB + '%', hint: 'Manos con las que subes antes del flop' },
    { key: 'af', label: 'AF', lo: 2, hi: 3.5, max: 6, fmt: (v) => fmtNum1(v), hint: 'Apuestas y subidas por cada pago, tras el flop' },
    { key: 'wtsd', label: 'WTSD', lo: 0.24, hi: 0.3, max: 0.5, fmt: (v) => Math.round(v * 100) + NB + '%', hint: 'Veces que llegas al showdown tras ver el flop' },
  ];
  function styleGauges(st) {
    st = st || {};
    return h('div', { class: 'vw-gauges' }, GAUGES.map((g) => {
      const raw = st[g.key];
      return gauge(Object.assign({}, g, { value: g.key === 'af' ? (has(raw) ? raw : null) : frac(raw) }));
    }));
  }
  // Etiqueta de estilo a partir de VPIP, PFR y AF
  function styleName(st) {
    const v = frac(st && st.vpip), p = frac(st && st.pfr), af = st && st.af;
    if (v === null || p === null) return null;
    const ratio = v ? p / v : 0, aggr = ratio >= 0.55 && num(af, 2.5) >= 2.2, passive = ratio < 0.4 || num(af, 2) < 1.5;
    if (v > 0.28) return aggr ? 'Agresivo suelto (LAG)' : passive ? 'Pasivo suelto, de los que pagan todo' : 'Suelto';
    if (v < 0.17) return aggr ? 'Sólido y agresivo (TAG)' : passive ? 'Ajustado y pasivo' : 'Ajustado';
    return aggr ? 'Sólido y agresivo (TAG)' : passive ? 'Equilibrado, pero demasiado pasivo' : 'Equilibrado';
  }

  // Gráfico que se redibuja con el ancho real del contenedor (así el texto SVG no se encoge en móvil).
  function chartBox(points, opts) {
    const box = h('div', { class: 'vw-chart' });
    let lastW = 0;
    const draw = (w) => { clear(box).appendChild(PK.UI.lineChart(points, Object.assign({}, opts, { width: w }))); };
    draw(640);
    if (typeof ResizeObserver !== 'undefined') {
      new ResizeObserver((entries) => {
        const w = Math.round(entries[0].contentRect.width);
        if (w > 0 && Math.abs(w - lastW) > 8) { lastW = w; draw(w); }
      }).observe(box);
    }
    return box;
  }

  const stat = (label, value, tone) => h('div', { class: 'vw-stat' }, h('dt', { class: 'eyebrow', text: label }), h('dd', { class: 'num' + (tone ? ' ' + tone : ''), text: value }));

  // =====================================================================
  //  INFORME
  // =====================================================================

  function renderReport(container, report, opts = {}) {
    clear(container);
    if (!report) { container.appendChild(emptyReport(opts)); return; }
    const r = report, g = opts.global || null, idx = counter();
    container.appendChild(h('div', { class: 'vw vw-report' },
      reportHero(r, g),
      ticker(reportKpis(r, g), 'vw-ticker--report'),
      chipsSection(r, idx),
      breakdownSection(r, idx),
      leaksSection(r, idx),
      mistakesSection(r, idx),
      bestSection(r, idx),
      styleSection(r, idx),
      rivalsSection(r, idx),
      h('footer', { class: 'vw-actions' },
        report.hasReplay && opts.onReplay ? h('button', { type: 'button', class: 'btn btn--primary btn--lg', onclick: () => opts.onReplay() }, 'Ver la partida') : null,
        h('button', { type: 'button', class: 'btn btn--' + (report.hasReplay && opts.onReplay ? 'ghost' : 'primary') + ' btn--lg', onclick: () => opts.onPlayAgain && opts.onPlayAgain() }, 'Jugar otro torneo'),
        h('button', { type: 'button', class: 'btn btn--ghost btn--lg', onclick: () => opts.onStats && opts.onStats() }, 'Ver estadísticas'))));
  }

  function emptyReport(opts) {
    return h('div', { class: 'vw vw-empty' },
      h('p', { class: 'eyebrow', text: 'Informe del torneo' }),
      h('h1', { text: 'Todavía no hay informe' }),
      h('p', { class: 'muted', text: 'Cuando termines un torneo, o lo abandones, aquí verás tu nota, los errores que más fichas te costaron y lo que hiciste bien.' }),
      h('button', { type: 'button', class: 'btn btn--primary btn--lg', onclick: () => opts.onPlayAgain && opts.onPlayAgain() }, 'Empezar un torneo'));
  }

  function reportHero(r, g) {
    const score = Math.round(clamp(num(r.score), 0, 100)), letter = gradeLetter(r);
    const place = num(r.place, 0), n = num(r.numPlayers, 0);
    const status = r.abandoned ? 'Abandonaste la mesa' : r.won ? 'Campeón de la mesa' : 'Eliminado';
    const chips = [
      DIFF[r.difficulty] ? 'Dificultad ' + DIFF[r.difficulty] : null,
      n ? n + ' jugadores' : null,
      has(r.startStack) ? fmtChips(r.startStack) + ' fichas' : null,
      SPEED[r.blindSpeed] ? 'Ciegas ' + SPEED[r.blindSpeed].toLowerCase() : null,
      COACH_MODE[r.coachMode] || null,
      r.hiddenProfiles ? 'Perfiles ocultos' : null,
      num(r.hintsUsed) > 0 ? num(r.hintsUsed) + (r.hintsUsed === 1 ? ' consejo pedido' : ' consejos pedidos') : null,
    ].filter(Boolean);
    const avg = g && has(g.avgScore) && num(g.tournaments) > 1 ? Math.round(g.avgScore) : null;
    const scale = [[50, 'D'], [60, 'C'], [70, 'B'], [80, 'A'], [90, 'A+']];
    return h('header', { class: 'vw-hero' + (r.won ? ' vw-hero--won' : '') },
      h('div', { class: 'vw-hero__bar' },
        h('span', { class: 'vw-hero__flag', text: 'Informe final' }),
        dateOf(r) ? h('span', { class: 'vw-hero__date num', text: dateOf(r) }) : null,
        h('ul', { class: 'vw-hero__chips' }, chips.map((c) => h('li', { text: c })))),
      h('div', { class: 'vw-hero__body' },
        h('div', { class: 'vw-hero__place' },
          h('span', { class: 'eyebrow', text: 'Puesto final' }),
          h('div', { class: 'vw-place' },
            h('span', { class: 'vw-place__n big-num', text: place ? String(place) : '—' }),
            h('span', { class: 'vw-place__o', text: 'º' }),
            n ? h('span', { class: 'vw-place__of', text: 'de ' + n }) : null),
          h('p', { class: 'vw-hero__status' }, status, ' · ', h('span', { class: 'num', text: pl(num(r.handsPlayed), 'mano', 'manos') })),
          h('span', { class: 'pill ' + (r.won ? 'pill--brass' : r.itm ? 'pill--good' : ''), text: r.won ? 'Primer premio' : r.itm ? 'En premios' : 'Fuera de premios' })),
        h('div', { class: 'vw-hero__grade' },
          h('span', { class: 'eyebrow', text: 'Nota de decisiones' }),
          h('div', { class: 'vw-hero__score' },
            gradePlate(letter, 'xl'),
            h('div', { class: 'vw-score' },
              h('span', { class: 'big-num', text: String(score) }),
              h('span', { class: 'vw-score__max num', text: '/100' }))),
          h('div', { class: 'vw-meter', role: 'img', 'aria-label': 'Nota ' + score + ' de 100' },
            h('span', { class: 'vw-meter__fill', style: { width: score + '%' } })),
          h('div', { class: 'vw-meter__scale', 'aria-hidden': 'true' }, scale.map(([p, l]) => h('span', { style: { left: p + '%' }, text: l }))),
          r.provisional ? h('p', { class: 'vw-hero__vs dim', text: 'Muestra corta: esta nota no cuenta en tu media' })
            : avg === null ? null : score === avg
              ? h('p', { class: 'vw-hero__vs', text: 'Justo en tu media de ' + avg })
              : h('p', { class: 'vw-hero__vs' }, h('span', { class: score > avg ? 'good' : 'bad', text: signed(score - avg, 0) }), ' frente a tu media de ' + avg)),
        h('div', { class: 'vw-hero__verdict' },
          h('span', { class: 'eyebrow', text: 'Veredicto del coach' }),
          h('p', { class: 'vw-verdict', text: (r.verdict || (r.grade && r.grade.verdict) || 'Sin veredicto para este torneo.') }),
          h('p', { class: 'vw-hero__note', text: 'La nota mide tus decisiones, no la suerte de las cartas: el puesto no cuenta.' }))));
  }

  function reportKpis(r, g) {
    const acc = frac(r.accuracy), avgAcc = g ? frac(g.accuracy) : null;
    const prize = num(r.prizeShare);
    const sec = num(r.durationSec);
    const withAvg = (txt, avgTxt) => (avgTxt ? txt + ' · media ' + avgTxt : txt);
    return [
      { label: 'Precisión', value: acc === null ? '—' : Math.round(acc * 100), unit: acc === null ? '' : '%', sub: withAvg(num(r.correct) + ' de ' + pl(num(r.decisions), 'decisión', 'decisiones'), avgAcc !== null && num(g.tournaments) > 1 ? Math.round(avgAcc * 100) + NB + '%' : '') },
      { label: 'EV perdido', value: fmtNum1(num(r.evLossBB)), unit: 'BB', sub: fmtNum1(num(r.evLossPer100)) + ' BB por 100 decisiones' },
      { label: 'Manos jugadas', value: num(r.handsPlayed), sub: pl(num(r.decisions), 'decisión tuya', 'decisiones tuyas') },
      { label: 'Duración', value: fmtClock(sec), unit: sec >= 3600 ? 'h' : 'min', sub: 'de principio a fin' },
      { label: 'Premio', value: prize > 0 ? Math.round(prize * 100) : 0, unit: '%', sub: prize > 0 ? 'del bote de premios' : 'sin premio esta vez', tone: prize > 0 ? 'brass' : '' },
    ];
  }

  function chipsSection(r, idx) {
    const hist = (r.chipHistory || []).filter((p) => p && has(p.stack)).map((p, i) => ({ handNo: has(p.handNo) ? p.handNo : i, stack: p.stack }));
    if (hist.length < 2) return null;
    const peak = hist.reduce((a, b) => (b.stack > a.stack ? b : a), hist[0]);
    const last = hist[hist.length - 1];
    return sec(idx(), 'Tus fichas, mano a mano', 'Cómo subió y bajó tu stack a lo largo del torneo.',
      h('div', { class: 'vw-panel' },
        chartBox(hist.map((p) => ({ x: p.handNo, y: p.stack })), { height: 250, ref: num(r.startStack, hist[0].stack), refLabel: 'Inicio', label: 'Evolución de tus fichas por mano', xFmt: (v) => String(v) }),
        h('dl', { class: 'vw-stats vw-stats--inline' },
          stat('Stack inicial', fmtChips(num(r.startStack, hist[0].stack))),
          stat('Pico', fmtChips(peak.stack) + ' · mano ' + num(peak.handNo)),
          stat('Al terminar', fmtChips(last.stack) + ' · mano ' + num(last.handNo)))));
  }

  function breakdownSection(r, idx) {
    const mk = (map, labels, order) => order.filter((k) => map && map[k]).map((k) => {
      const d = map[k], n = num(d.n);
      return {
        label: labels[k], frac: n ? num(d.correct) / n : 0, dim: !n,
        value: n ? Math.round(num(d.correct) / n * 100) + NB + '%' : 'sin datos',
        side: n ? num(d.correct) + '/' + n + ' · ' + evTxt(-num(d.evLossBB)) : '',
        sideTone: num(d.evLossBB) > 0.05 ? 'bad' : '',
      };
    });
    const streets = mk(r.byStreet, STREET, ['preflop', 'flop', 'turn', 'river']);
    const actions = mk(r.byAction, ACTION, ['fold', 'check', 'call', 'bet', 'raise', 'allin']);
    if (!streets.length && !actions.length) return null;
    return sec(idx(), 'Dónde acertaste y dónde no', 'Porcentaje de decisiones correctas, con las fichas de EV que dejaste por el camino.',
      h('div', { class: 'vw-duo' },
        streets.length ? h('div', { class: 'vw-panel' }, h('h3', { class: 'vw-sub', text: 'Por calle' }), barList(streets)) : null,
        actions.length ? h('div', { class: 'vw-panel' }, h('h3', { class: 'vw-sub', text: 'Por tipo de jugada' }), barList(actions)) : null));
  }

  function leakInfo(key, r) {
    const fromReport = (r && r.leaks || []).find((l) => l.key === key);
    const fromCoach = PK.Coach && PK.Coach.LEAKS && PK.Coach.LEAKS[key];
    return Object.assign({ label: key, tip: '' }, fromCoach, fromReport);
  }

  // Lista de fugas con barra proporcional al EV perdido. Sirve para informe y estadísticas globales.
  function leakList(leaks, limit) {
    const list = (leaks || []).filter((l) => l && num(l.evLossBB) > 0).slice(0, limit || 6);
    const max = Math.max(0.1, ...list.map((l) => num(l.evLossBB)));
    return h('ol', { class: 'vw-leaks' }, list.map((l, i) =>
      h('li', { class: 'vw-leak' },
        h('span', { class: 'vw-leak__n num', text: String(i + 1) }),
        h('div', { class: 'vw-leak__main' },
          h('div', { class: 'vw-leak__top' },
            h('h3', { class: 'vw-leak__label', text: l.label || l.key }),
            h('span', { class: 'vw-leak__count num', text: '×' + num(l.count) }),
            h('span', { class: 'vw-leak__loss num bad', text: evTxt(-num(l.evLossBB)) })),
          h('div', { class: 'vw-leak__track' }, h('span', { style: { width: (num(l.evLossBB) / max * 100).toFixed(1) + '%' } })),
          l.tip ? h('p', { class: 'vw-leak__tip', text: l.tip }) : null))));
  }

  function leaksSection(r, idx) {
    const leaks = (r.leaks || []).filter((l) => num(l.evLossBB) > 0);
    return sec(idx(), 'Fugas de tu juego', 'Patrones que se repiten y cuánto EV te costaron, de mayor a menor.',
      leaks.length
        ? h('div', { class: 'vw-panel' }, leakList(leaks, 6))
        : h('div', { class: 'vw-panel vw-note vw-note--good' }, h('p', { text: 'No se ha detectado ninguna fuga relevante en este torneo. Mantén el ritmo.' })));
  }

  // ----- Decisiones (errores caros y mejores jugadas) -----
  // Empareja la jugada elegida con una de las opciones del coach (por etiqueta, o por tipo y tamaño)
  const sameChoice = (o, c) => !!c && (o.label === c.label || (!!c.label && !!o.label && o.label.startsWith(c.label))
    || (!!o.type && o.type === c.type && (c.type === 'fold' || c.type === 'check' || c.type === 'call' || num(o.to) === num(c.to))));
  function optionRows(d) {
    const bb = num(d.bb, 1) || 1;
    const rows = (d.options || []).map((o) => ({ label: o.label, type: o.type, to: o.to, ev: has(o.evBB) ? o.evBB : num(o.ev) / bb }));
    let ci = rows.findIndex((o) => sameChoice(o, d.chosen));
    if (ci < 0 && d.chosen) { rows.push({ label: d.chosen.label || ACTION[d.chosen.type] || 'Tu jugada', ev: num(d.chosenEV) / bb }); ci = rows.length - 1; }
    let bi = d.bestLabel ? rows.findIndex((o) => o.label === d.bestLabel) : -1;
    if (bi < 0 && d.bestLabel) { rows.push({ label: d.bestLabel, ev: num(d.bestEV) / bb }); bi = rows.length - 1; }
    if (bi < 0 && rows.length) bi = rows.reduce((b, o, i) => (o.ev > rows[b].ev ? i : b), 0);
    rows.forEach((o, i) => { o.chosen = i === ci; o.best = i === bi; });
    return rows.sort((a, b) => b.ev - a.ev);
  }

  // Barras de EV divergentes: rojo a la izquierda (pierde), verde a la derecha (gana), cero en el centro.
  function evBars(rows) {
    const max = Math.max(1, ...rows.map((o) => Math.abs(o.ev)));
    return h('ul', { class: 'vw-ev' }, rows.map((o) => {
      const neg = o.ev < 0, w = Math.abs(o.ev) / max * 50;
      return h('li', { class: 'vw-ev__row' + (o.chosen ? ' is-chosen' : '') + (o.best ? ' is-best' : '') },
        h('span', { class: 'vw-ev__label' },
          h('span', { class: 'vw-ev__name', text: o.label }),
          o.best ? h('span', { class: 'vw-tag vw-tag--best', text: 'Óptima' }) : null,
          o.chosen ? h('span', { class: 'vw-tag', text: 'Tu jugada' }) : null),
        h('span', { class: 'vw-ev__track', 'aria-hidden': 'true' },
          h('span', { class: 'vw-ev__bar ' + (neg ? 'is-neg' : 'is-pos'), style: neg ? { right: '50%', width: w + '%' } : { left: '50%', width: w + '%' } })),
        h('span', { class: 'vw-ev__val num ' + toneOf(o.ev), text: evTxt(o.ev) }));
    }));
  }

  // Frase final de cada tarjeta: qué hiciste y, en los errores, qué era lo óptimo
  function verdictLine(d, miss, chosenTxt, best, lead) {
    const b = (txt) => h('b', { text: txt });
    const gap = Math.max(0, lead || 0);
    if (miss) return h('p', { class: 'vw-dec__verdict' }, 'Elegiste ', b(chosenTxt), best && !best.chosen ? [' y lo óptimo era ', b(best.label), '.'] : '.');
    if (d.chosen && d.chosen.type === 'fold') return h('p', { class: 'vw-dec__verdict' }, 'Retirarte aquí ahorró ', b(bbTxt(gap)), ' frente a la siguiente mejor opción.');
    return h('p', { class: 'vw-dec__verdict' }, 'Elegir ', b(chosenTxt), lead !== null ? ' te dio ' + evTxt(gap) + ' de EV sobre la siguiente mejor opción.' : ' fue lo mejor.');
  }

  function decisionCard(d, i, kind, r) {
    const rows = optionRows(d), bb = num(d.bb, 1) || 1;
    const miss = kind === 'miss';
    const best = rows.find((o) => o.best), chosen = rows.find((o) => o.chosen);
    const others = rows.filter((o) => !o.chosen).sort((a, b) => b.ev - a.ev);
    const lead = chosen && others.length ? chosen.ev - others[0].ev : null;
    const loss = has(d.evLossBB) ? d.evLossBB : num(d.evLoss) / bb;
    const leak = d.leak ? leakInfo(d.leak, r) : null;
    const hole = (d.hole || []).filter(has), board = (d.board || []).filter(has);
    const chosenTxt = (d.chosen && d.chosen.label) || (chosen && chosen.label) || '—';
    return h('article', { class: 'vw-dec vw-dec--' + kind },
      h('header', { class: 'vw-dec__head' },
        h('span', { class: 'vw-dec__rank big-num', text: String(i + 1) }),
        h('div', { class: 'vw-dec__ctx' },
          h('span', { class: 'vw-dec__where' },
            h('span', { class: 'pill', text: STREET[d.street] || d.street || '—' }),
            d.position ? h('span', { class: 'pill', text: d.position }) : null,
            d.hintUsed ? h('span', { class: 'pill pill--brass', text: 'Con consejo' }) : null),
          leak && miss ? h('span', { class: 'vw-dec__leak', text: leak.label }) : null),
        h('div', { class: 'vw-dec__loss' },
          h('span', { class: 'vw-dec__lossv big-num ' + (miss ? 'bad' : 'good'), text: miss ? signed(-loss, 1) : (lead !== null ? signed(Math.max(0, lead), 1) : '✓') }),
          h('span', { class: 'eyebrow', text: miss ? 'BB perdidos' : 'BB de ventaja' }))),
      h('div', { class: 'vw-dec__body' },
        h('div', { class: 'vw-dec__cards' },
          h('div', null, h('span', { class: 'eyebrow', text: 'Tu mano' }), PK.UI.cardsEl(hole, { size: 'md' })),
          h('div', null, h('span', { class: 'eyebrow', text: 'Tablero' }), board.length ? PK.UI.cardsEl(board, { size: 'sm' }) : h('span', { class: 'vw-dec__pre', text: 'Antes del flop' }))),
        h('dl', { class: 'vw-stats' },
          stat('Bote', fmtChips(num(d.pot))),
          stat('A pagar', num(d.toCall) > 0 ? fmtChips(d.toCall) : '—'),
          stat('Stack', fmtNum1(num(d.stackBB)) + ' BB'),
          stat('Tu equity', fmtPct(d.equity)),
          stat('Necesitabas', num(d.potOdds) > 0 ? fmtPct(d.potOdds) : '—'))),
      decisionTable(d),
      rows.length ? h('div', { class: 'vw-dec__ev' }, h('span', { class: 'eyebrow', text: 'EV de cada opción, en ciegas grandes' }), evBars(rows)) : null,
      verdictLine(d, miss, chosenTxt, best, lead),
      miss && d.why ? h('p', { class: 'vw-dec__why' }, h('span', { class: 'eyebrow', text: 'Por qué' }), ' ', d.why) : null);
  }

  // Quién había en la mesa y qué hizo cada uno antes de tu decisión (si el informe guardó la mesa)
  function decisionTable(d) {
    const view = PK.UI.viewFromTable && PK.UI.viewFromTable(d);
    if (!view) return null;
    return h('div', { class: 'vw-dec__table' }, h('span', { class: 'eyebrow', text: 'La mesa · ' + PK.UI.storyLine(view) }), PK.UI.actionStrip(view));
  }

  function mistakesSection(r, idx) {
    const list = (r.topMistakes || []).slice(0, 5);
    if (!list.length) {
      return sec(idx(), 'Errores más caros', 'Las decisiones que más EV te costaron.',
        h('div', { class: 'vw-panel vw-note vw-note--good' }, h('p', { text: 'No hubo errores de importancia. Ninguna decisión se alejó de forma clara de la óptima.' })));
    }
    return sec(idx(), 'Errores más caros', 'Las decisiones que más EV te costaron, con las cartas reales y lo que valía cada opción.',
      h('div', { class: 'vw-decs' }, list.map((d, i) => decisionCard(d, i, 'miss', r))));
  }

  function bestSection(r, idx) {
    const list = (r.bestPlays || []).slice(0, 3);
    if (!list.length) return null;
    return sec(idx(), 'Mejores jugadas', 'Aciertos que no eran obvios: aquí el EV se jugaba de verdad.',
      h('div', { class: 'vw-decs vw-decs--best' }, list.map((d, i) => decisionCard(d, i, 'best', r))));
  }

  function styleSection(r, idx) {
    const st = r.style;
    if (!st) return null;
    const name = styleName(st);
    return sec(idx(), 'Tu estilo de juego', 'Tus números frente al rango de referencia de un regular sólido.',
      h('div', { class: 'vw-panel' },
        name ? h('p', { class: 'vw-stylename' }, h('span', { class: 'eyebrow', text: 'Perfil que has mostrado' }), h('strong', { text: name }), num(st.hands) && num(st.hands) < 20 ? h('span', { class: 'dim', text: ' · muestra corta (' + pl(st.hands, 'mano', 'manos') + ')' }) : null) : null,
        styleGauges(st)));
  }

  function rivalsSection(r, idx) {
    const opps = (r.opponents || []).slice().sort((a, b) => num(a.place, 99) - num(b.place, 99));
    if (!opps.length) return null;
    const rd = r.reading || null;
    const hero = { isHero: true, name: 'Tú', place: r.place, vpip: r.style && r.style.vpip, pfr: r.style && r.style.pfr, af: r.style && r.style.af, hands: r.style && r.style.hands };
    const rows = opps.concat([hero]).sort((a, b) => num(a.place, 99) - num(b.place, 99));
    const skillBars = (sk) => {
      const lvl = Math.round(clamp(num(sk), 0, 1) * 5);
      return h('span', { class: 'vw-skill', title: 'Nivel de juego ' + Math.round(num(sk) * 100) + ' / 100', 'aria-label': 'Nivel ' + lvl + ' de 5' }, [1, 2, 3, 4, 5].map((k) => h('i', { class: k <= lvl ? 'is-on' : '' })));
    };
    return sec(idx(), 'Clasificación y rivales', rd ? 'Así jugaban de verdad y qué lectura hiciste de cada uno.' : 'Cómo acabó la mesa y el perfil real de cada rival.',
      h('div', { class: 'vw-panel' },
        rd && num(rd.total) > 0 ? h('p', { class: 'vw-reading' }, h('span', { class: 'eyebrow', text: 'Lectura de rivales' }), h('strong', { class: 'num', text: num(rd.correct) + ' de ' + num(rd.total) }), ' perfiles acertados') : null,
        h('ul', { class: 'vw-opps' }, rows.map((o) => {
          const guess = rd && rd.guesses ? rd.guesses[o.seat] : undefined;
          const read = o.isHero || !rd || o.seat === undefined ? null
            : !guess ? h('span', { class: 'vw-opp__read dim', text: 'Sin lectura' })
              : guess === o.profile ? h('span', { class: 'vw-opp__read good', text: 'Acertaste: ' + PROFILE[guess] })
                : h('span', { class: 'vw-opp__read bad', text: 'Dijiste ' + (PROFILE[guess] || guess).toLowerCase() });
          return h('li', { class: 'vw-opp' + (o.isHero ? ' is-hero' : '') },
            h('span', { class: 'vw-opp__place big-num', text: has(o.place) ? ordinal(o.place) : '—' }),
            h('div', { class: 'vw-opp__id' },
              h('span', { class: 'vw-opp__name', text: o.name || 'Rival' }),
              o.isHero ? null : h('span', { class: 'pill', text: PROFILE[o.profile] || 'Perfil oculto' }),
              o.isHero ? null : skillBars(o.skill)),
            h('span', { class: 'vw-opp__stats num' }, h('span', { text: 'VPIP ' + fmtPct(o.vpip) }), h('span', { text: 'PFR ' + fmtPct(o.pfr) }), h('span', { text: 'AF ' + (has(o.af) ? fmtNum1(o.af) : '—') })),
            read);
        }))));
  }

  // =====================================================================
  //  ESTADÍSTICAS GLOBALES
  // =====================================================================

  function renderStats(container, reports, opts = {}) {
    clear(container);
    const list = (reports || []).filter(Boolean).slice().sort((a, b) => time(b) - time(a));
    const storeLine = storeBadge(opts.storeMode);
    const head = h('div', { class: 'view-head vw-head' },
      h('div', null,
        h('p', { class: 'eyebrow', text: 'Tu carrera en la mesa' }),
        h('h1', { text: 'Estadísticas' }),
        h('p', { class: 'sub', text: 'Todo lo que has jugado, resumido: resultados, nota media, tendencias y las fugas que más repites.' })),
      h('div', { class: 'vw-head__side' }, storeLine,
        h('button', { type: 'button', class: 'btn btn--primary', onclick: () => opts.onNewTournament && opts.onNewTournament() }, 'Nuevo torneo')));
    const page = h('div', { class: 'vw vw-statsview' }, head);
    container.appendChild(page);
    if (!list.length) { page.appendChild(emptyStats(opts)); return; }

    let g = null;
    try { g = PK.Coach && PK.Coach.aggregate ? PK.Coach.aggregate(list) : null; } catch (e) { g = null; }
    if (!g) {
      page.appendChild(h('div', { class: 'vw-panel vw-note' }, h('p', { text: 'No se han podido calcular las estadísticas globales. Tus informes siguen guardados: ábrelos desde el historial.' })));
      page.appendChild(historySection(list, opts, counter()));
      return;
    }
    const idx = counter();
    put(page,
      ticker(statsKpis(g), 'vw-ticker--stats'),
      h('p', { class: 'vw-fine num', text: pl(num(g.totalDecisions), 'decisión analizada', 'decisiones analizadas') + ' · ' + pl(num(g.handsPlayed), 'mano jugada', 'manos jugadas') + (g.scored === 0 ? '' : ' · mejor nota ' + Math.round(num(g.bestScore))) }),
      trendSection(list, g, idx),
      difficultySection(g, idx),
      statsLeaksSection(g, idx),
      statsStyleSection(g, idx),
      historySection(list, opts, idx),
      h('footer', { class: 'vw-actions vw-actions--end' },
        h('button', { type: 'button', class: 'btn btn--fold btn--sm', onclick: () => confirmClear(opts) }, 'Borrar historial')));
  }

  function storeBadge(mode) {
    const cloud = mode === 'cloud';
    return h('p', { class: 'vw-store' + (cloud ? ' is-cloud' : ''), title: cloud ? 'Tus informes se guardan en tu cuenta de Claude y te acompañan en cualquier dispositivo.' : 'Tus informes se guardan solo en este navegador. Si borras los datos del sitio, se pierden.' },
      h('span', { class: 'dot' }), cloud ? 'Guardado en tu cuenta' : 'Guardado en este navegador');
  }

  function confirmClear(opts) {
    PK.UI.modal({
      title: 'Borrar el historial',
      body: 'Se eliminarán todos tus informes y las estadísticas globales. No se puede deshacer.',
      actions: [
        { label: 'Cancelar', kind: 'ghost' },
        { label: 'Borrar todo', kind: 'fold', onClick: () => opts.onClear && opts.onClear() },
      ],
    });
  }

  function emptyStats(opts) {
    const seats = [[50, 6], [88, 26], [88, 74], [50, 94], [12, 74], [12, 26]];
    const svg = s('svg', { class: 'vw-empty__table', viewBox: '0 0 240 130', 'aria-hidden': 'true' },
      s('ellipse', { cx: 120, cy: 65, rx: 98, ry: 44, fill: 'none', stroke: 'var(--brass)', 'stroke-width': 1.5, 'stroke-dasharray': '3 6', opacity: 0.55 }),
      s('ellipse', { cx: 120, cy: 65, rx: 80, ry: 32, fill: 'none', stroke: 'var(--line-strong)', 'stroke-width': 1 }),
      ...seats.map(([x, y]) => s('circle', { cx: 24 + x * 1.92, cy: 5 + y * 1.2, r: 6, fill: 'var(--booth)', stroke: 'var(--ink-3)', 'stroke-width': 1.2 })),
      s('text', { x: 120, y: 70, 'text-anchor': 'middle', class: 'vw-empty__zero', text: '0' }));
    const preview = ['Torneos', 'Victorias', 'En premios', 'ROI', 'Puesto medio', 'Nota media', 'Precisión', 'EV / 100'];
    return h('div', { class: 'vw-emptystats' },
      h('div', { class: 'vw-emptystats__hero' },
        svg,
        h('div', { class: 'vw-emptystats__copy' },
          h('p', { class: 'eyebrow', text: 'Mesa vacía' }),
          h('h2', { text: 'Aquí aparecerá tu carrera' }),
          h('p', { class: 'muted', text: 'Cuando termines tu primer torneo, o lo abandones, el coach lo evalúa y sus números se suman a esta pantalla. Cuantos más juegues, más fiable será el diagnóstico.' }),
          h('button', { type: 'button', class: 'btn btn--primary btn--lg', onclick: () => opts.onNewTournament && opts.onNewTournament() }, 'Empezar el primer torneo'))),
      h('div', { class: 'vw-ticker vw-ticker--ghost', 'aria-hidden': 'true' }, preview.map((l) => h('div', { class: 'vw-tick' }, h('span', { class: 'eyebrow', text: l }), h('span', { class: 'vw-tick__v big-num', text: '—' })))),
      h('ul', { class: 'vw-teasers' },
        ['Nota de 0 a 100 por cada torneo, con su letra', 'Tendencia de tu nota y de tu EV perdido', 'Fugas acumuladas: lo que más repites', 'Historial: abre cualquier informe pasado'].map((t, i) =>
          h('li', null, h('span', { class: 'num', text: String(i + 1).padStart(2, '0') }), t))));
  }

  function statsKpis(g) {
    const n = num(g.tournaments);
    const roi = has(g.roi) ? g.roi * 100 : null;
    // Sin ningún informe con muestra suficiente no hay nota media (g.scored lo cuenta; los datos antiguos no lo traen)
    const avg = has(g.avgScore) && g.scored !== 0 ? Math.round(g.avgScore) : null;
    return [
      { label: 'Torneos', value: n, sub: pl(num(g.handsPlayed), 'mano', 'manos') },
      { label: 'Victorias', value: num(g.wins), sub: n ? Math.round(num(g.wins) / n * 100) + NB + '% de los torneos' : '' },
      { label: 'En premios', value: fmtPct(g.itmRate), sub: num(g.itm) + ' de ' + n },
      { label: 'ROI', value: roi === null ? '—' : signed(roi, 0), unit: roi === null ? '' : '%', tone: roi === null ? '' : roi > 0 ? 'good' : roi < 0 ? 'bad' : '', sub: 'buy-in ficticio de 100' },
      { label: 'Puesto medio', value: has(g.avgPlace) ? fmtNum1(g.avgPlace) : '—', sub: 'puesto; cuanto menor, mejor' },
      { label: 'Nota media', value: avg === null ? '—' : avg, sub: avg === null ? 'hacen falta 20 decisiones' : 'Nota ' + letterFor(avg) },
      { label: 'Precisión', value: has(g.accuracy) ? Math.round(frac(g.accuracy) * 100) : '—', unit: has(g.accuracy) ? '%' : '', sub: 'decisiones correctas' },
      { label: 'EV perdido', value: has(g.evLossPer100) ? fmtNum1(g.evLossPer100) : '—', unit: 'BB', sub: 'por 100 decisiones' },
    ];
  }

  function trendSection(list, g, idx) {
    const trend = (g.trend && g.trend.length ? g.trend : list.slice().reverse().map((r, i) => ({ i: i + 1, score: r.score, evLossPer100: r.evLossPer100 })))
      .map((p, i) => ({ i: has(p.i) ? p.i : i + 1, score: p.score, ev: p.evLossPer100 }));
    const card = (title, sub, pts, o) => h('div', { class: 'vw-panel' }, h('h3', { class: 'vw-sub', text: title }), h('p', { class: 'vw-sub__note', text: sub }),
      pts.length >= 2 ? chartBox(pts, Object.assign({ height: 210, xFmt: (v) => '#' + v }, o)) : h('p', { class: 'vw-wait dim', text: 'La tendencia aparece con dos torneos con nota: terminados y con ' + ((PK.Coach && PK.Coach.MIN_DECISIONS) || 20) + ' decisiones o más.' }));
    return sec(idx(), 'Tendencias', 'Torneo a torneo: ¿juegas mejor que al principio?',
      h('div', { class: 'vw-duo' },
        card('Nota por torneo', 'De 0 a 100. Cuanto más alta, mejores decisiones.', trend.filter((p) => has(p.score)).map((p) => ({ x: p.i, y: p.score })), { yMin: 0, yMax: 100, ref: 70, refLabel: 'B', label: 'Nota por torneo', yFmt: (v) => String(Math.round(v)) }),
        card('EV perdido por 100 decisiones', 'En ciegas grandes. Cuanto más bajo, mejor.', trend.filter((p) => has(p.ev)).map((p) => ({ x: p.i, y: p.ev })), { yMin: 0, label: 'EV perdido por 100 decisiones', yFmt: (v) => fmtNum1(v) })));
  }

  function difficultySection(g, idx) {
    const by = g.byDifficulty || {};
    const keys = DIFF_ORDER.filter((k) => by[k] && num(by[k].n) > 0);
    if (!keys.length) return null;
    return sec(idx(), 'Resultados por dificultad', 'Cómo te va contra cada nivel de rivales.',
      h('div', { class: 'vw-panel vw-panel--flush' },
        h('div', { class: 'vw-tablewrap' },
          h('table', { class: 'vw-table' },
            h('thead', null, h('tr', null, ['Dificultad', 'Torneos', 'Victorias', 'Puesto medio', 'Nota media'].map((t, i) => h('th', { scope: 'col', class: i ? 'is-num' : '', text: t })))),
            h('tbody', null, DIFF_ORDER.map((k) => {
              const d = by[k];
              if (!d || !num(d.n)) return h('tr', { class: 'is-dim' }, h('th', { scope: 'row', text: DIFF[k] }), ...[1, 2, 3, 4].map(() => h('td', { class: 'is-num', text: '—' })));
              const sc = Math.round(num(d.avgScore)), noScore = !sc;
              return h('tr', null,
                h('th', { scope: 'row', text: DIFF[k] }),
                h('td', { class: 'is-num num', text: String(d.n) }),
                h('td', { class: 'is-num num', text: String(num(d.wins)) }),
                h('td', { class: 'is-num num', text: has(d.avgPlace) ? fmtNum1(d.avgPlace) : '—' }),
                noScore ? h('td', { class: 'is-num dim', text: '—' })
                  : h('td', { class: 'is-num' }, h('span', { class: 'vw-mini' }, h('span', { class: 'num', text: String(sc) }), h('span', { class: 'vw-mini__bar' }, h('span', { style: { width: clamp(sc, 0, 100) + '%' } })))));
            }))))));
  }

  function statsLeaksSection(g, idx) {
    const leaks = (g.leaks || []).filter((l) => num(l.evLossBB) > 0);
    if (!leaks.length) return null;
    return sec(idx(), 'Fugas acumuladas', 'Lo que más EV te ha costado en todos tus torneos. Es lo primero que conviene corregir.',
      h('div', { class: 'vw-panel' }, leakList(leaks, 6)));
  }

  function statsStyleSection(g, idx) {
    if (!g.style) return null;
    const name = styleName(g.style);
    return sec(idx(), 'Estilo acumulado', 'La media de todos tus torneos frente al rango de un regular sólido.',
      h('div', { class: 'vw-panel' },
        name ? h('p', { class: 'vw-stylename' }, h('span', { class: 'eyebrow', text: 'Perfil que muestras' }), h('strong', { text: name })) : null,
        styleGauges(g.style)));
  }

  function historySection(list, opts, idx) {
    let shown = 8;
    const ul = h('ul', { class: 'vw-hist' });
    const more = h('button', { type: 'button', class: 'btn btn--ghost btn--sm vw-hist__more', onclick: () => { shown += 8; draw(); } }, 'Mostrar más');
    function draw() {
      clear(ul);
      list.slice(0, shown).forEach((r) => ul.appendChild(historyRow(r, opts)));
      more.hidden = shown >= list.length;
    }
    draw();
    return sec(idx(), 'Historial', list.length + (list.length === 1 ? ' torneo guardado' : ' torneos guardados') + '. Pulsa uno para abrir su informe.', h('div', { class: 'vw-panel vw-panel--flush' }, ul, more));
  }

  function historyRow(r, opts) {
    const letter = gradeLetter(r);
    return h('li', null,
      h('button', { type: 'button', class: 'vw-hrow', onclick: () => opts.onOpenReport && opts.onOpenReport(r), 'aria-label': 'Abrir informe' + (dateOf(r) ? ' del ' + dateOf(r) : '') },
        h('span', { class: 'vw-hrow__when' },
          h('span', { class: 'vw-hrow__date num', text: dateOf(r) || 'Sin fecha' }),
          h('span', { class: 'vw-hrow__meta', text: (DIFF[r.difficulty] || '—') + ' · ' + num(r.numPlayers) + ' jugadores' + (r.abandoned ? ' · abandonado' : '') })),
        h('span', { class: 'vw-hrow__place' },
          h('span', { class: 'big-num', text: has(r.place) ? r.place + 'º' : '—' }),
          h('span', { class: 'vw-hrow__of num', text: 'de ' + num(r.numPlayers) }),
          r.won ? h('span', { class: 'pill pill--brass', text: 'Victoria' }) : r.itm ? h('span', { class: 'pill pill--good', text: 'Premio' }) : null),
        h('span', { class: 'vw-hrow__grade' }, gradePlate(letter, 'sm'), h('span', { class: 'vw-hrow__score big-num', text: String(Math.round(num(r.score))) })),
        h('span', { class: 'vw-hrow__ev num' }, h('span', { text: fmtNum1(num(r.evLossPer100)) }), h('small', { text: 'BB/100' })),
        h('span', { class: 'vw-hrow__go', 'aria-hidden': 'true', text: '›' })));
  }

  // =====================================================================
  //  HERRAMIENTAS
  // =====================================================================

  const nonNull = (c) => c !== null && c !== undefined;
  const rangeTo = (n) => Array.from({ length: n }, (_, i) => i + 1);

  // Pestañas, con su estado, que sobrevive mientras no se recargue la página
  let TS = null;
  function toolState() {
    if (TS) return TS;
    const P = (str) => E().parseCards(str);
    TS = {
      tab: 'equity',
      equity: { hero: P('Ah Kh'), board: [null, null, null, null, null], rivals: 1, range: 0 },
      outs: { mode: 'manual', pot: 300, call: 100, outs: 9, street: 'flop', toRiver: true, hero: [null, null], board: [null, null, null, null] },
      h2h: { a: P('Ah Ad'), b: P('Ks Kc'), board: [null, null, null, null, null] },
      ranges: { pct: 26, cls: 'AKs' },
      sizing: { pot: 300, stack: 1500 },
    };
    return TS;
  }

  function segEl(options, value, onPick, aria) {
    const wrap = h('div', { class: 'seg', role: 'group', 'aria-label': aria || null });
    const btns = options.map((o) => h('button', { type: 'button', 'aria-pressed': String(o.key === value), onclick: () => { set(o.key); onPick(o.key); } }, o.label));
    function set(k) { btns.forEach((b, i) => b.setAttribute('aria-pressed', String(options[i].key === k))); }
    wrap.append(...btns);
    wrap.setValue = set;
    return wrap;
  }

  function numField(label, value, onInput, o = {}) {
    const id = uid('vw-in');
    const input = h('input', { class: 'input num', id, type: 'number', inputmode: 'decimal', min: o.min !== undefined ? o.min : 0, step: o.step || 1 });
    input.value = String(value);
    input.addEventListener('input', () => onInput(Math.max(o.min || 0, parseFloat(input.value) || 0)));
    const field = h('div', { class: 'field' }, h('label', { for: id, text: label }), input, o.hint ? h('span', { class: 'vw-field__hint', text: o.hint }) : null);
    field.input = input;
    return field;
  }

  function sliderField(label, value, min, max, onInput, fmt) {
    const id = uid('vw-rg');
    const out = h('output', { class: 'vw-slider__out num', for: id });
    const input = h('input', { type: 'range', id, min, max, step: 1 });
    input.value = String(value);
    const sync = () => { out.textContent = fmt(parseFloat(input.value)); };
    input.addEventListener('input', () => { sync(); onInput(parseFloat(input.value)); });
    sync();
    const field = h('div', { class: 'field vw-slider' }, h('div', { class: 'vw-slider__top' }, h('label', { for: id, text: label }), out), input);
    field.set = (v) => { input.value = String(v); sync(); };
    return field;
  }

  // ----- Selector de cartas: huecos arriba, baraja 4x13 abajo -----
  // groups: [{label, cards:[int|null], random:n}] (las matrices se modifican en sitio).
  // Pulsar una carta de la baraja ocupa el hueco activo; pulsarla otra vez, o su hueco, la quita.
  function cardPicker(groups, onChange) {
    const cells = [];
    groups.forEach((g, gi) => g.cards.forEach((_, i) => cells.push({ g: gi, i })));
    const get = (c) => groups[c.g].cards[c.i];
    const set = (c, v) => { groups[c.g].cards[c.i] = v; };
    let cursor = cells.find((c) => get(c) === null) || null;
    const slotsBox = h('div', { class: 'vw-slots' });
    const deck = h('div', { class: 'vw-deck', role: 'group', 'aria-label': 'Baraja: pulsa una carta para colocarla en el hueco activo' });
    const keys = new Map();
    const SUIT_KEY = ['c', 'd', 'h', 's'];

    for (const suit of [3, 2, 1, 0]) {
      for (let rank = 12; rank >= 0; rank--) {
        const c = rank * 4 + suit;
        const key = h('button', { type: 'button', class: 'vw-key', 'data-suit': SUIT_KEY[suit], 'data-card': String(c), 'aria-pressed': 'false', 'aria-label': PK.UI.cardName(c), onclick: () => pick(c) },
          h('b', { text: E().RANKS[rank] === 'T' ? '10' : E().RANKS[rank] }), h('i', { text: E().SUIT_SYMBOLS[suit] }));
        keys.set(c, key);
        deck.appendChild(key);
      }
    }

    function nextEmptyAfter(cell) {
      const k = cells.indexOf(cell);
      return cells.slice(k + 1).concat(cells.slice(0, k + 1)).find((c) => get(c) === null) || null;
    }
    function pick(card) {
      const own = cells.find((c) => get(c) === card);
      if (own) { set(own, null); cursor = own; }
      else if (cursor) { set(cursor, card); cursor = nextEmptyAfter(cursor); }
      else return;
      draw(); onChange();
    }
    function slotClick(c) {
      if (get(c) !== null) set(c, null);
      cursor = c;
      draw(); onChange();
    }
    function draw() {
      clear(slotsBox);
      groups.forEach((g, gi) => {
        const row = h('div', { class: 'vw-slotrow' });
        g.cards.forEach((card, i) => {
          const c = { g: gi, i };
          const active = cursor && cursor.g === gi && cursor.i === i;
          row.appendChild(h('button', { type: 'button', class: 'vw-slot' + (active ? ' is-active' : ''), onclick: () => slotClick(c),
            'aria-label': g.label + ', carta ' + (i + 1) + ': ' + (card === null ? 'vacía, pulsa para elegirla' : PK.UI.cardName(card) + ', pulsa para quitarla') },
          PK.UI.cardEl(card, { size: 'md', ghost: card === null })));
        });
        slotsBox.appendChild(h('div', { class: 'vw-slotgroup' }, h('span', { class: 'eyebrow', text: g.label }), row));
      });
      const used = new Set(cells.map(get).filter(nonNull));
      keys.forEach((k, c) => k.setAttribute('aria-pressed', String(used.has(c))));
    }
    function reset(deal) {
      const d = E().shuffle(E().newDeck(), Math.random);
      cells.forEach((c) => set(c, null));
      if (deal) groups.forEach((g, gi) => { for (let i = 0; i < (g.random || 0); i++) set({ g: gi, i }, d.pop()); });
      cursor = cells.find((c) => get(c) === null) || null;
      draw(); onChange();
    }
    draw();
    const tools = h('div', { class: 'vw-picker__tools' },
      h('button', { type: 'button', class: 'btn btn--sm', onclick: () => reset(true) }, 'Repartir al azar'),
      h('button', { type: 'button', class: 'btn btn--sm btn--ghost', onclick: () => reset(false) }, 'Vaciar'));
    const el = h('div', { class: 'vw-picker' }, slotsBox, tools, deck);
    return { el, redraw: () => { cursor = cells.find((c) => get(c) === null) || null; draw(); } };
  }

  const emptyOut = (title, text) => h('div', { class: 'vw-ghostout' }, h('span', { class: 'vw-ghostout__n big-num', text: '?' }), h('strong', { text: title }), h('p', { class: 'muted', text: text }));
  const bigStat = (label, value, tone) => h('div', { class: 'vw-bigstat' + (tone ? ' is-' + tone : '') }, h('span', { class: 'eyebrow', text: label }), h('span', { class: 'big-num', text: value }));

  // Resumen de una mano o de lo que lleva hecho
  function handLine(hole, board) {
    const Eng = E();
    if (!board.length) {
      const cls = Eng.classOf(hole[0], hole[1]), top = Eng.TOP_PCT[cls];
      return { text: cls + ' · entre el ' + (top < 0.1 ? pct(top, 1) : pct(top, 0)) + ' mejor de las manos', tags: [] };
    }
    const info = Eng.strengthInfo(hole, board), tags = [];
    if (info.flushDraw) tags.push('Proyecto de color');
    if (info.oesd) tags.push('Escalera abierta');
    if (info.gutshot) tags.push('Gutshot');
    return { text: info.name, tags, outs: board.length < 5 ? Eng.outs(hole, board).count : 0 };
  }

  // Barra ganar / empatar / perder
  function splitBar(win, tie, lose) {
    return h('div', { class: 'vw-splitbar', role: 'img', 'aria-label': 'Ganas ' + pct(win, 1) + ', empatas ' + pct(tie, 1) + ', pierdes ' + pct(lose, 1) },
      h('span', { class: 'is-win', style: { flexGrow: String(Math.max(win, 0.0001)) } }), h('span', { class: 'is-tie', style: { flexGrow: String(Math.max(tie, 0.0001)) } }), h('span', { class: 'is-lose', style: { flexGrow: String(Math.max(lose, 0.0001)) } }));
  }

  // ----- 1. Equity -----
  function toolEquity(st) {
    const out = h('div', { class: 'vw-out', 'aria-live': 'polite' });
    const picker = cardPicker([
      { label: 'Tu mano', cards: st.hero, random: 2 },
      { label: 'Tablero', cards: st.board, random: 0 },
    ], update);
    const rivalSeg = segEl(rangeTo(8).map((n) => ({ key: n, label: String(n) })), st.rivals, (v) => { st.rivals = v; update(); }, 'Número de rivales');
    const modeSeg = segEl([{ key: 'random', label: 'Mano aleatoria' }, { key: 'top', label: 'Rango top' }], st.range ? 'top' : 'random', (k) => {
      st.range = k === 'top' ? (st.range || 0.2) : 0;
      syncRange(); update();
    }, 'Rango del rival');
    const slider = sliderField('Rival con el mejor', Math.round((st.range || 0.2) * 100), 2, 100, (v) => { st.range = v / 100; syncRange(); update(); }, (v) => v + NB + '% de las manos');
    const rangeNote = h('p', { class: 'vw-field__hint' });
    function syncRange() {
      slider.hidden = !st.range; rangeNote.hidden = !st.range;
      if (!st.range) return;
      slider.set(Math.round(st.range * 100));
      const cls = E().rangeClasses(st.range);
      const combos = cls.reduce((a, c) => a + E().combosOfClass(c), 0);
      rangeNote.textContent = combos + ' combinaciones de 1.326: ' + cls.slice(0, 7).join(', ') + (cls.length > 7 ? '…' : '');
    }
    function update() {
      clear(out);
      const hero = st.hero.filter(nonNull), board = st.board.filter(nonNull);
      if (hero.length < 2) { out.appendChild(emptyOut('Elige tus dos cartas', 'Pulsa cartas de la baraja: cada una ocupa el siguiente hueco libre. Pulsa una carta ya elegida para quitarla.')); return; }
      if (board.length === 1 || board.length === 2) { out.appendChild(emptyOut('Faltan cartas en el tablero', 'El tablero necesita 3 cartas (flop), 4 (turn) o 5 (river). Complétalo o vacíalo para ver el equity antes del flop.')); return; }
      const opps = Array.from({ length: st.rivals }, () => (st.range ? { max: st.range } : null));
      const res = E().equity({ hero, board, opps, iters: st.range && st.rivals > 3 ? 6000 : 15000, rng: E().makeRng(20261202) });
      const fair = 1 / (st.rivals + 1), line = handLine(hero, board);
      put(out,
        h('div', { class: 'vw-cam' },
          h('div', { class: 'vw-cam__cards' }, PK.UI.cardsEl(hero, { size: 'md' }), board.length ? PK.UI.cardsEl(board, { size: 'sm' }) : null),
          h('div', { class: 'vw-cam__eq' }, h('span', { class: 'eyebrow', text: 'Equity' }), h('span', { class: 'vw-cam__n big-num', text: pct(res.equity, 1) }))),
        splitBar(res.win, res.tie, res.lose),
        h('dl', { class: 'vw-legend' },
          h('div', { class: 'is-win' }, h('dt', { text: 'Ganas' }), h('dd', { class: 'num', text: pct(res.win, 1) })),
          h('div', { class: 'is-tie' }, h('dt', { text: 'Empatas' }), h('dd', { class: 'num', text: pct(res.tie, 1) })),
          h('div', { class: 'is-lose' }, h('dt', { text: 'Pierdes' }), h('dd', { class: 'num', text: pct(res.lose, 1) }))),
        h('div', { class: 'vw-readout' },
          h('p', null, h('b', { text: 'Tu mano: ' }), line.text),
          line.tags.length || line.outs ? h('p', { class: 'vw-tags' }, line.tags.map((t) => h('span', { class: 'pill pill--brass', text: t })), line.outs ? h('span', { class: 'pill', text: line.outs + ' outs' }) : null) : null,
          h('p', { class: 'muted', text: 'Un reparto justo contra ' + st.rivals + (st.rivals === 1 ? ' rival' : ' rivales') + ' sería ' + pct(fair, 1) + '. ' + (res.equity >= fair ? 'Llevas ' + signed((res.equity - fair) * 100, 1) + ' puntos de ventaja.' : 'Vas ' + signed((res.equity - fair) * 100, 1).replace('−', '') + ' puntos por debajo.') }),
          h('p', { class: 'dim', text: res.iters.toLocaleString('es-ES') + ' repartos simulados' + (st.range ? '; los rivales tienen su mano dentro del top ' + Math.round(st.range * 100) + ' %.' : ' con manos aleatorias.') })));
    }
    syncRange(); update();
    return h('div', { class: 'vw-split' },
      h('div', { class: 'vw-col' }, picker.el),
      h('div', { class: 'vw-col' },
        out,
        h('div', { class: 'vw-controls' },
          h('div', { class: 'field' }, h('span', { class: 'label', text: 'Rivales' }), rivalSeg),
          h('div', { class: 'field' }, h('span', { class: 'label', text: 'Rango del rival' }), modeSeg),
          slider, rangeNote)));
  }

  // ----- 2. Outs y pot odds -----
  const OUT_PRESETS = [['Color', 9], ['Escalera abierta', 8], ['Gutshot', 4], ['Dos overcards', 6], ['Color + escalera', 15]];
  function minOuts(req, boardLen, toRiver) {
    for (let n = 0; n <= 20; n++) if (E().outsProbability(n, boardLen, toRiver) >= req - 1e-9) return n;
    return null;
  }
  function toolOuts(st) {
    const out = h('div', { class: 'vw-out', 'aria-live': 'polite' });
    const manual = h('div', { class: 'vw-controls' });
    const picker = cardPicker([{ label: 'Tu mano', cards: st.hero, random: 2 }, { label: 'Flop o turn', cards: st.board, random: 3 }], update);
    const modeSeg = segEl([{ key: 'manual', label: 'Outs a mano' }, { key: 'cards', label: 'Contar con mis cartas' }], st.mode, (k) => { st.mode = k; syncMode(); update(); }, 'Origen de los outs');
    const streetSeg = segEl([{ key: 'flop', label: 'Flop' }, { key: 'turn', label: 'Turn' }], st.street, (k) => { st.street = k; syncMode(); update(); }, 'Calle');
    const riverSeg = segEl([{ key: 'one', label: 'Una carta' }, { key: 'river', label: 'Hasta el river' }], st.toRiver ? 'river' : 'one', (k) => { st.toRiver = k === 'river'; update(); }, 'Cartas por ver');
    const riverField = h('div', { class: 'field' }, h('span', { class: 'label', text: 'Cartas por ver' }), riverSeg);
    const potF = numField('Bote ahora, con su apuesta dentro', st.pot, (v) => { st.pot = v; update(); }, { step: 10 });
    const callF = numField('Lo que tienes que pagar', st.call, (v) => { st.call = v; update(); }, { step: 10 });
    const outsF = numField('Outs', st.outs, (v) => { st.outs = Math.min(46, Math.round(v)); presetSync(); update(); }, { step: 1 });
    const presets = h('div', { class: 'vw-chips', role: 'group', 'aria-label': 'Proyectos habituales' }, OUT_PRESETS.map(([name, n]) =>
      h('button', { type: 'button', class: 'vw-chip', 'data-outs': String(n), 'aria-pressed': 'false', onclick: () => { st.outs = n; outsF.input.value = String(n); presetSync(); update(); } }, name, h('b', { class: 'num', text: String(n) }))));
    const manualBox = h('div', { class: 'vw-controls__group' }, h('div', { class: 'field' }, h('span', { class: 'label', text: 'Calle' }), streetSeg), outsF, presets);
    function presetSync() { presets.querySelectorAll('.vw-chip').forEach((b) => b.setAttribute('aria-pressed', String(Number(b.dataset.outs) === st.outs))); }
    function syncMode() {
      const cards = st.mode === 'cards';
      picker.el.hidden = !cards;
      manualBox.hidden = cards;
      riverField.hidden = !(cards ? st.board.filter(nonNull).length === 3 : st.street === 'flop');
    }
    function update() {
      clear(out);
      syncMode();
      const cards = st.mode === 'cards';
      const hero = st.hero.filter(nonNull), board = st.board.filter(nonNull);
      let nOuts = st.outs, boardLen = st.street === 'flop' ? 3 : 4, extra = null;
      if (cards) {
        if (hero.length === 2 && (board.length === 3 || board.length === 4)) {
          const o = E().outs(hero, board);
          nOuts = o.count; boardLen = board.length;
          extra = h('div', { class: 'vw-outcards' },
            h('p', null, h('b', { text: o.count + (o.count === 1 ? ' out' : ' outs') }), o.count ? ': ' + Object.keys(o.byCategory).map((k) => E().CATEGORY_NAMES[k] + ' (' + o.byCategory[k] + ')').join(', ') : ' que mejoren tu mano.'),
            o.count ? h('p', { class: 'vw-outcards__list' }, o.cards.map((c) => PK.UI.cardInline(c))) : null,
            h('p', { class: 'dim', text: 'Cuenta solo cartas que mejoran tu categoría de mano. Algunas pueden mejorar también la de tu rival: úsalo como tope.' }));
        } else { nOuts = null; extra = h('p', { class: 'vw-field__hint', text: 'Elige tus dos cartas y un flop o un turn para contar los outs.' }); }
      }
      const P = st.pot, C = st.call, req = C > 0 ? C / (P + C) : 0;
      const riverOk = boardLen === 3, toRiver = riverOk && st.toRiver;
      const rows = [];
      let exact = null;
      if (nOuts !== null) {
        exact = E().outsProbability(nOuts, boardLen, toRiver);
        rows.push({ label: toRiver ? 'Regla del 4' : 'Regla del 2', v: Math.min(1, nOuts * (toRiver ? 4 : 2) / 100) }, { label: 'Exacta', v: exact, main: true });
      }
      const axis = Math.min(1, Math.max(0.25, req, ...rows.map((r) => r.v)) * 1.18);
      const meters = h('div', { class: 'vw-meters' },
        h('div', { class: 'vw-meter-row is-req' }, h('span', { class: 'vw-meter-row__l', text: 'Necesaria' }), h('span', { class: 'vw-meter-row__t' }), h('span', { class: 'num', text: C > 0 ? pct(req, 1) : '—' })),
        rows.map((r) => h('div', { class: 'vw-meter-row' + (r.main ? ' is-main' : '') + (r.main ? (r.v >= req ? ' is-ok' : ' is-ko') : '') },
          h('span', { class: 'vw-meter-row__l', text: r.label }),
          h('span', { class: 'vw-meter-row__t' }, h('span', { style: { width: (r.v / axis * 100).toFixed(1) + '%' } })),
          h('span', { class: 'num', text: pct(r.v, 1) }))));
      meters.style.setProperty('--req', (req / axis * 100).toFixed(1) + '%');
      const ev = exact === null ? null : exact * (P + C) - C;
      const need = minOuts(req, boardLen, toRiver);
      const implied = exact && exact > 0 ? Math.max(0, C / exact - P - C) : null;
      put(out,
        extra,
        h('div', { class: 'vw-bigrow' },
          bigStat('Equity que necesitas', C > 0 ? pct(req, 1) : '—'),
          bigStat('Equity por tus outs', exact === null ? '—' : pct(exact, 1), exact === null ? '' : exact >= req ? 'good' : 'bad')),
        meters,
        ev === null ? null : h('div', { class: 'vw-verdictbox ' + (ev >= 0 ? 'is-good' : 'is-bad') },
          h('strong', { text: ev >= 0 ? 'Pagar es rentable' : 'Pagar no compensa por ahora' }),
          h('p', { text: 'EV de pagar: ' + signed(ev, 0) + ' fichas (' + pct(exact, 1) + ' × ' + fmtChips(P + C) + ' − ' + fmtChips(C) + ').' }),
          ev < 0 && implied !== null ? h('p', { class: 'muted', text: 'Necesitarías ganar unas ' + fmtChips(implied) + ' fichas más cuando ligues (cuotas implícitas) para que el pago saliera a cuenta.' }) : null),
        C > 0 ? h('p', { class: 'vw-readout muted', text: 'Con ' + P + ' en el bote y ' + C + ' por pagar, el bote te da ' + fmtNum1(P / C) + ' a 1.' + (need !== null ? ' Con ' + (toRiver ? 'dos cartas' : 'una carta') + ' por ver necesitas al menos ' + need + (need === 1 ? ' out.' : ' outs.') : '') }) : null,
        exact !== null && nOuts > 8 && toRiver ? h('p', { class: 'dim', text: 'Con muchos outs la regla del 4 se pasa de optimista: la cuenta exacta es la que vale.' }) : null);
    }
    presetSync(); syncMode(); update();
    return h('div', { class: 'vw-split' },
      h('div', { class: 'vw-col' },
        h('div', { class: 'vw-controls' }, h('div', { class: 'field' }, h('span', { class: 'label', text: 'Cómo cuentas los outs' }), modeSeg),
          manualBox, picker.el,
          riverField,
          h('div', { class: 'vw-fieldpair' }, potF, callF))),
      h('div', { class: 'vw-col vw-col--out' }, out));
  }

  // ----- 3. Mano contra mano -----
  const H2H_PRESETS = [
    ['Moneda al aire', 'Qh Qd', 'As Kc'],
    ['Dominada', 'Ah Kd', 'As Qc'],
    ['Reyes contra ases', 'Ks Kc', 'Ah Ad'],
    ['Conectores contra pareja', 'Jh Th', '8s 8d'],
  ];
  function toolHeadsUp(st) {
    const out = h('div', { class: 'vw-out', 'aria-live': 'polite' });
    let picker;
    const presets = h('div', { class: 'vw-chips', role: 'group', 'aria-label': 'Enfrentamientos clásicos' }, H2H_PRESETS.map(([name, a, b]) =>
      h('button', { type: 'button', class: 'vw-chip', onclick: () => {
        E().parseCards(a).forEach((c, i) => { st.a[i] = c; }); E().parseCards(b).forEach((c, i) => { st.b[i] = c; });
        st.board.fill(null); picker.redraw(); update();
      } }, name)));
    picker = cardPicker([{ label: 'Jugador A', cards: st.a, random: 2 }, { label: 'Jugador B', cards: st.b, random: 2 }, { label: 'Tablero', cards: st.board, random: 0 }], update);
    function side(label, cards, res, win, tie, lead) {
      return h('div', { class: 'vw-versus__side' + (lead ? ' is-lead' : '') },
        h('span', { class: 'eyebrow', text: label }),
        PK.UI.cardsEl(cards, { size: 'md' }),
        h('span', { class: 'vw-versus__eq big-num', text: pct(res, 1) }),
        h('span', { class: 'vw-versus__sub num', text: 'Gana ' + pct(win, 1) + ' · empata ' + pct(tie, 1) }));
    }
    function update() {
      clear(out);
      const a = st.a.filter(nonNull), b = st.b.filter(nonNull), board = st.board.filter(nonNull);
      if (a.length < 2 || b.length < 2) { out.appendChild(emptyOut('Faltan las dos manos', 'Elige dos cartas para cada jugador, o prueba uno de los enfrentamientos de arriba.')); return; }
      if (board.length === 1 || board.length === 2) { out.appendChild(emptyOut('Faltan cartas en el tablero', 'El tablero necesita 3, 4 o 5 cartas. Complétalo o vacíalo para calcular desde antes del flop.')); return; }
      const res = E().headsUp(a, b, board, 60000, E().makeRng(20261202));
      const exact = board.length >= 3;
      const lead = res.eq1 > res.eq2 + 1e-9 ? 'a' : res.eq2 > res.eq1 + 1e-9 ? 'b' : '';
      let showdown = null;
      if (board.length === 5) {
        const sa = E().evaluate(a.concat(board)), sb = E().evaluate(b.concat(board));
        showdown = h('p', { class: 'vw-readout' }, h('b', { text: 'Showdown: ' }), 'A tiene ' + E().handName(sa).toLowerCase() + '; B, ' + E().handName(sb).toLowerCase() + '. ' + (sa > sb ? 'Gana A.' : sb > sa ? 'Gana B.' : 'Empate: se reparte el bote.'));
      }
      put(out,
        h('div', { class: 'vw-versus' }, side('Jugador A', a, res.eq1, res.p1, res.tie, lead === 'a'), h('span', { class: 'vw-versus__vs', text: 'VS' }), side('Jugador B', b, res.eq2, res.p2, res.tie, lead === 'b')),
        splitBar(res.p1, res.tie, res.p2),
        showdown,
        h('p', { class: 'dim', text: board.length >= 3 && res.n < 2000 ? 'Cuenta exacta: se han repasado los ' + res.n.toLocaleString('es-ES') + ' tableros posibles.' : exact ? 'Cuenta exacta sobre ' + res.n.toLocaleString('es-ES') + ' tableros posibles.' : 'Simulación de ' + res.n.toLocaleString('es-ES') + ' repartos desde antes del flop. El equity incluye la mitad de los empates.' }));
    }
    update();
    return h('div', { class: 'vw-split' },
      h('div', { class: 'vw-col' }, h('div', { class: 'field' }, h('span', { class: 'label', text: 'Enfrentamientos clásicos' }), presets), picker.el),
      h('div', { class: 'vw-col vw-col--out' }, out));
  }

  // ----- 4. Rangos -----
  const POSITIONS = [['UTG', 12], ['MP', 16], ['CO', 26], ['BTN', 42], ['SB', 36]];
  function toolRanges(st, ctx) {
    const Eng = E();
    const grid = h('div', { class: 'vw-grid13', role: 'group', 'aria-label': 'Cuadrícula de manos iniciales' });
    const info = h('div', { class: 'vw-inspect', 'aria-live': 'polite' });
    const summary = h('p', { class: 'vw-rangesum' });
    const cells = [];
    for (let i = 0; i < 13; i++) {
      for (let j = 0; j < 13; j++) {
        const cls = Eng.gridClass(i, j);
        const cell = h('button', { type: 'button', class: 'vw-cell ' + (i === j ? 'is-pair' : i < j ? 'is-suited' : 'is-off'), 'data-cls': cls, 'aria-label': cls,
          title: cls + ' · top ' + pct(Eng.TOP_PCT[cls], 1) + ' · ' + pct(Eng.PREFLOP_EQ[cls], 1) + ' contra una mano al azar',
          onclick: () => inspect(cls), onmouseenter: () => inspect(cls), onfocus: () => inspect(cls) }, cls);
        cells.push({ cls, el: cell });
        grid.appendChild(cell);
      }
    }
    const posSeg = segEl(POSITIONS.map(([k, v]) => ({ key: v, label: k + ' ' + v + NB + '%' })), POSITIONS.some((p) => p[1] === st.pct) ? st.pct : -1, (v) => { st.pct = v; slider.set(v); paint(); }, 'Rango por posición');
    const slider = sliderField('Rango: las mejores', st.pct, 1, 100, (v) => { st.pct = v; posSeg.setValue(v); paint(); }, (v) => v + NB + '% de las manos');
    function inspect(cls) {
      st.cls = cls;
      const top = Eng.TOP_PCT[cls], inR = top <= st.pct / 100 + 1e-9;
      clear(info).append(
        h('span', { class: 'vw-inspect__cls big-num', text: cls }),
        h('div', { class: 'vw-inspect__rows' },
          h('p', null, h('b', { text: 'Fuerza: ' }), 'entre el ' + (top < 0.1 ? pct(top, 1) : pct(top, 0)) + ' mejor · ' + Eng.combosOfClass(cls) + ' combinaciones'),
          h('p', null, h('b', { text: 'Equity: ' }), pct(Eng.PREFLOP_EQ[cls], 1) + ' contra una mano al azar · ' + pct(Eng.PREFLOP_EQ3[cls], 1) + ' contra tres'),
          h('p', { class: inR ? 'brass' : 'dim', text: inR ? 'Dentro de tu rango' : 'Fuera de tu rango' })));
      cells.forEach((c) => c.el.classList.toggle('is-sel', c.cls === cls));
    }
    function paint() {
      const max = st.pct / 100;
      let combos = 0;
      for (const c of cells) {
        const top = Eng.TOP_PCT[c.cls], inR = top <= max + 1e-9;
        c.el.classList.toggle('is-in', inR);
        if (inR) {
          combos += Eng.combosOfClass(c.cls);
          const k = 1 - top / max, a = 0.3 + 0.7 * k;
          c.el.style.setProperty('--a', a.toFixed(2));
          c.el.style.setProperty('--tx', a > 0.6 ? 'var(--on-brass)' : 'var(--ink)');
        } else { c.el.style.removeProperty('--a'); c.el.style.removeProperty('--tx'); }
      }
      clear(summary).append(h('b', { class: 'num', text: pct(combos / 1326, 1) }), ' de las manos · ', h('b', { class: 'num', text: String(combos) }), ' de 1.326 combinaciones');
      inspect(st.cls);
    }
    paint();
    return h('div', { class: 'vw-split vw-split--ranges' },
      h('div', { class: 'vw-col vw-col--grid' },
        grid,
        h('p', { class: 'vw-legend-line' }, h('span', null, 'Diagonal: parejas'), h('span', null, 'Encima: suited'), h('span', null, 'Debajo: offsuit')),
        h('p', { class: 'dim vw-fineprint', text: 'Cuanto más intenso el latón, más arriba está la mano dentro del rango.' })),
      h('div', { class: 'vw-col vw-col--side' },
        h('div', { class: 'vw-controls' },
          h('div', { class: 'field' }, h('span', { class: 'label', text: 'Apertura típica por posición' }), posSeg),
          slider, summary),
        info,
        h('button', { type: 'button', class: 'btn vw-usebtn', onclick: () => { ctx.state.equity.range = st.pct >= 100 ? 0 : Math.max(0.02, st.pct / 100); ctx.go('equity'); } }, 'Usar este rango en Equity')));
  }

  // ----- 5. Sizing -----
  const SIZES = [33, 50, 66, 75, 100, 150];
  const SIZING_COLS = [
    ['Apuesta, % del bote', 'Tamaño de la apuesta sobre el bote y fichas que supone'],
    ['El rival necesita', 'Equity mínima con la que al rival le sale a cuenta pagar, y la cuota que le das'],
    ['Tu farol funciona si se retiran', 'Porcentaje de veces que debe retirarse el rival para que un farol puro no pierda fichas'],
    ['SPR tras el pago', 'Stack restante entre bote si el rival paga'],
  ];
  function sprInfo(spr) {
    if (spr < 3) return { name: 'SPR bajo', text: 'El bote casi iguala lo que queda: con una pareja alta ya estás comprometido.' };
    if (spr < 7) return { name: 'SPR medio', text: 'Parejas fuertes, dobles parejas y proyectos buenos juegan cómodos hasta stackear.' };
    if (spr < 13) return { name: 'SPR alto', text: 'Para meter todo hacen falta manos fuertes: tríos, escaleras, colores o dobles parejas.' };
    return { name: 'SPR muy alto', text: 'Mandan las manos que ligan monstruos y los proyectos con implícitas. Una pareja sola vale poco.' };
  }
  function toolSizing(st) {
    const out = h('div', { class: 'vw-out' });
    const potF = numField('Bote antes de apostar', st.pot, (v) => { st.pot = v; update(); }, { step: 10 });
    const stackF = numField('Stack efectivo', st.stack, (v) => { st.stack = v; update(); }, { step: 50, hint: 'Lo que le queda al más corto de los dos' });
    function update() {
      clear(out);
      const P = st.pot, S = st.stack;
      if (P <= 0 || S <= 0) { out.appendChild(emptyOut('Indica el bote y el stack', 'Con el bote y el stack efectivo calculo cada tamaño de apuesta.')); return; }
      const spr = S / P, info = sprInfo(spr);
      put(out,
        h('div', { class: 'vw-spr' },
          h('div', null, h('span', { class: 'eyebrow', text: 'SPR (stack / bote)' }), h('span', { class: 'vw-spr__n big-num', text: fmtNum1(spr) })),
          h('div', { class: 'vw-spr__txt' }, h('strong', { text: info.name }), h('p', { class: 'muted', text: info.text }))),
        h('div', { class: 'vw-tablewrap' },
          h('table', { class: 'vw-table vw-table--sizing' },
            h('caption', { class: 'sr-only', text: 'Tamaños de apuesta' }),
            h('thead', null, h('tr', null, SIZING_COLS.map(([t, tip], i) => h('th', { scope: 'col', class: i ? 'is-num' : '', title: tip, text: t })))),
            h('tbody', null, SIZES.map((p) => {
              const raw = Math.max(1, Math.round(P * p / 100)), allIn = raw >= S, B = Math.min(raw, S);
              const needEq = B / (P + 2 * B), fold = B / (P + B), sprAfter = (S - B) / (P + 2 * B);
              return h('tr', { class: allIn ? 'is-allin' : '' },
                h('th', { scope: 'row' }, h('span', { class: 'vw-size__pct', text: p + NB + '%' }), h('span', { class: 'vw-size__bet num', text: fmtChips(B) + (allIn ? ' · all-in' : '') }), h('span', { class: 'vw-sizebar' }, h('span', { style: { width: Math.min(100, p / 150 * 100) + '%' } }))),
                h('td', { class: 'is-num num' }, pct(needEq, 1), h('em', { text: fmtNum1((P + B) / B) + ' a 1' })),
                h('td', { class: 'is-num num', text: pct(fold, 1) }),
                h('td', { class: 'is-num num', text: allIn ? '—' : fmtNum1(sprAfter) }));
            })))),
        h('p', { class: 'dim vw-fineprint', text: 'Apuestas pequeñas dan al rival buenas cuotas y piden pocas retiradas a tu farol; las grandes hacen lo contrario. Un farol de pot gana si se retira la mitad de las veces.' }));
    }
    update();
    return h('div', { class: 'vw-split' },
      h('div', { class: 'vw-col' }, h('div', { class: 'vw-controls' }, potF, stackF)),
      h('div', { class: 'vw-col vw-col--out vw-col--wide' }, out));
  }

  // ----- Contenedor con pestañas -----
  const TOOL_TABS = [
    { key: 'equity', label: 'Equity', blurb: 'Tu probabilidad de ganar contra uno o varios rivales, con la mano y el tablero que quieras.', build: toolEquity },
    { key: 'outs', label: 'Outs y pot odds', blurb: 'Compara el equity que te dan tus outs con el que necesitas para pagar.', build: toolOuts },
    { key: 'h2h', label: 'Mano contra mano', blurb: 'Dos manos concretas frente a frente, con o sin tablero.', build: toolHeadsUp },
    { key: 'ranges', label: 'Rangos', blurb: 'Qué manos entran en cada rango de apertura y cuánto valen.', build: toolRanges },
    { key: 'sizing', label: 'Tamaños', blurb: 'Tamaños de apuesta, cuotas que das y SPR resultante.', build: toolSizing },
  ];

  function renderTools(container) {
    clear(container);
    const state = toolState();
    const panel = h('div', { class: 'vw-tabpanel', role: 'tabpanel', tabindex: '0' });
    const blurb = h('p', { class: 'vw-toolblurb' });
    const tabs = h('div', { class: 'vw-tabs', role: 'tablist', 'aria-label': 'Herramientas' });
    const btns = TOOL_TABS.map((t, i) => h('button', { type: 'button', class: 'vw-tab', role: 'tab', id: 'vw-tab-' + t.key, 'aria-controls': 'vw-tabpanel', 'aria-selected': 'false', tabindex: '-1',
      onclick: () => select(t.key),
      onkeydown: (e) => {
        const d = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
        if (!d) return;
        e.preventDefault();
        const n = TOOL_TABS[(i + d + TOOL_TABS.length) % TOOL_TABS.length].key;
        select(n); document.getElementById('vw-tab-' + n).focus();
      } }, h('span', { class: 'vw-tab__n num', text: String(i + 1) }), t.label));
    tabs.append(...btns);
    panel.id = 'vw-tabpanel';
    function select(key) {
      const tab = TOOL_TABS.find((t) => t.key === key) || TOOL_TABS[0];
      state.tab = tab.key;
      btns.forEach((b, i) => {
        const on = TOOL_TABS[i].key === tab.key;
        b.setAttribute('aria-selected', String(on)); b.tabIndex = on ? 0 : -1;
        // En el móvil la pestaña activa se acerca al centro de la barra para que se vea que hay más a los lados
        if (on && b.scrollIntoView && b.isConnected) { try { b.scrollIntoView({ block: 'nearest', inline: 'center' }); } catch (e) { /* sin desplazamiento */ } }
      });
      panel.setAttribute('aria-labelledby', 'vw-tab-' + tab.key);
      blurb.textContent = tab.blurb;
      clear(panel).appendChild(tab.build(state[tab.key], { go: select, state }));
    }
    container.appendChild(h('div', { class: 'vw vw-tools' },
      h('div', { class: 'view-head vw-head' }, h('div', null,
        h('p', { class: 'eyebrow', text: 'Laboratorio' }), h('h1', { text: 'Herramientas' }),
        h('p', { class: 'sub', text: 'Calculadoras de póker con la misma matemática que usa el coach: equity, outs, pot odds, rangos y tamaños de apuesta.' }))),
      tabs, blurb, panel));
    select(state.tab);
  }

  PK.Views = { renderReport, renderStats, renderTools };
})(typeof window !== 'undefined' ? window : globalThis);
