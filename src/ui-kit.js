/* Mesa Final — ui-kit.js: utilidades de DOM y formato compartidas por todas las vistas. */
(function (root) {
  'use strict';
  const PK = (root.PK = root.PK || {});
  const E = () => PK.Engine;
  const SUIT_KEYS = ['c', 'd', 'h', 's'];
  const SVGNS = 'http://www.w3.org/2000/svg';

  // h('div', {class:'x', onclick: fn, dataset:{a:1}, style:{...}, text:'..'}, child, [children], 'texto')
  function h(tag, props, ...children) {
    const el = document.createElement(tag);
    if (props) applyProps(el, props);
    appendKids(el, children);
    return el;
  }
  function s(tag, props, ...children) {
    const el = document.createElementNS(SVGNS, tag);
    if (props) for (const [k, v] of Object.entries(props)) {
      if (v === undefined || v === null || v === false) continue;
      if (k === 'text') el.textContent = v;
      else if (k === 'class') el.setAttribute('class', v);
      else el.setAttribute(k, v);
    }
    appendKids(el, children);
    return el;
  }
  function applyProps(el, props) {
    for (const [k, v] of Object.entries(props)) {
      if (v === undefined || v === null || v === false) continue;
      if (k === 'class') el.className = v;
      else if (k === 'text') el.textContent = v;
      else if (k === 'html') el.innerHTML = v; // solo para cadenas estáticas propias (iconos)
      else if (k === 'style' && typeof v === 'object') Object.assign(el.style, v);
      else if (k === 'dataset') Object.assign(el.dataset, v);
      else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v);
      else if (v === true) el.setAttribute(k, '');
      else el.setAttribute(k, v);
    }
  }
  function appendKids(el, kids) {
    for (const c of kids.flat(Infinity)) {
      if (c === null || c === undefined || c === false) continue;
      el.appendChild(c instanceof Node ? c : document.createTextNode(String(c)));
    }
  }
  const clear = (el) => { while (el.firstChild) el.removeChild(el.firstChild); return el; };
  const delay = (ms) => new Promise((r) => setTimeout(r, ms));
  const escape = (str) => String(str).replace(/[&<>"']/g, (m) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[m]));

  // ---------- Formato (es-ES) ----------
  const nf0 = new Intl.NumberFormat('es-ES', { maximumFractionDigits: 0 });
  const nf1 = new Intl.NumberFormat('es-ES', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
  function fmtChips(n) {
    n = Math.round(n || 0);
    const a = Math.abs(n);
    if (a >= 1e6) return (n / 1e6).toFixed(a >= 1e7 ? 0 : 1).replace('.', ',') + 'M';
    if (a >= 100000) return Math.round(n / 1000) + 'k';
    // es-ES no agrupa 4 cifras; forzamos el punto para que 1.500 se lea como fichas
    const str = nf0.format(a);
    const grouped = a >= 1000 && !str.includes('.') ? str.replace(/^(\d+)(\d{3})$/, '$1.$2') : str;
    return (n < 0 ? '−' : '') + grouped;
  }
  const fmtBB = (chips, bb) => (bb ? (Math.abs(chips / bb) >= 100 ? nf0.format(chips / bb) : nf1.format(chips / bb)) + ' BB' : '');
  const fmtNum1 = (x) => nf1.format(x);
  // En es-ES el % va separado de la cifra; el espacio duro evita que salte de línea
  const pct = (x, d = 0) => (x === null || x === undefined || isNaN(x) ? '—' : (x * 100).toFixed(d).replace('.', ',') + '\u00a0%');
  // Con signo; una cifra que redondea a cero no lleva signo (nada de «−0,0»)
  const signed = (x, d = 1) => {
    const r = Number(Math.abs(x).toFixed(d));
    return (r === 0 ? '±' : x > 0 ? '+' : '−') + r.toFixed(d).replace('.', ',');
  };
  const ordinal = (n) => n + 'º';
  function fmtDate(iso) {
    try { return new Date(iso).toLocaleDateString('es-ES', { day: 'numeric', month: 'short', year: 'numeric' }); } catch (e) { return iso; }
  }
  function fmtDuration(sec) {
    sec = Math.max(0, Math.round(sec || 0));
    const m = Math.floor(sec / 60), r = sec % 60;
    return m >= 60 ? Math.floor(m / 60) + ' h ' + (m % 60) + ' min' : m + ' min ' + String(r).padStart(2, '0') + ' s';
  }

  // ---------- Cartas ----------
  // opts: {size:'xs'|'sm'|'md'|'lg', back, ghost, dim, hl, anim:'deal'|'flip', delay(ms), title}
  function cardEl(c, opts = {}) {
    const cls = ['pk-card', 'size-' + (opts.size || 'md')];
    if (opts.back) cls.push('is-back');
    if (opts.ghost || c === null || c === undefined) cls.push('is-ghost');
    if (opts.dim) cls.push('is-dim');
    if (opts.hl) cls.push('is-hl');
    if (opts.anim) cls.push('anim-' + opts.anim);
    const el = h('div', { class: cls.join(' ') });
    if (opts.delay) el.style.animationDelay = opts.delay + 'ms';
    if (c !== null && c !== undefined && !opts.back && !opts.ghost) {
      const rank = E().RANKS[c >> 2], suit = c & 3;
      el.dataset.suit = SUIT_KEYS[suit];
      el.append(h('span', { class: 'pk-card__rank', text: rank === 'T' ? '10' : rank }), h('span', { class: 'pk-card__pip' }, suitEl(suit)));
      el.setAttribute('aria-label', cardName(c));
      el.setAttribute('role', 'img');
    } else if (opts.back) {
      el.setAttribute('aria-label', 'Carta boca abajo');
    }
    if (opts.title) el.title = opts.title;
    return el;
  }
  // Palos dibujados en SVG: los caracteres ♣♦♥♠ salen como emoji en iOS (con su propio color y forma)
  const SUIT_PATHS = [
    'M50 6a19 19 0 0 0-18.6 23A19 19 0 1 0 45 63c-.6 12-4.5 23-13 31h36c-8.5-8-12.4-19-13-31a19 19 0 1 0 13.6-34A19 19 0 0 0 50 6z',
    'M50 3 87 50 50 97 13 50z',
    'M50 92C31 77 5 59 5 34 5 18 17 7 31 7c9 0 15.5 5 19 12.5C53.5 12 60 7 69 7c14 0 26 11 26 27 0 25-26 43-45 58z',
    'M50 4C38 20 6 38 6 62c0 15 11 26 25 26 7 0 12-3 15-7-1 7-5 12-12 16h32c-7-4-11-9-12-16 3 4 8 7 15 7 14 0 25-11 25-26C94 38 62 20 50 4z',
  ];
  const suitEl = (suit) => s('svg', { class: 'suit', viewBox: '0 0 100 100', 'aria-hidden': 'true', focusable: 'false' }, s('path', { d: SUIT_PATHS[suit], fill: 'currentColor' }));
  const SUIT_NAMES = ['tréboles', 'diamantes', 'corazones', 'picas'];
  const RANK_WORDS = ['2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K', 'A'];
  const cardName = (c) => RANK_WORDS[c >> 2] + ' de ' + SUIT_NAMES[c & 3];
  // Texto compacto con símbolo: 'A♥'
  const cardText = (c) => (E().RANKS[c >> 2] === 'T' ? '10' : E().RANKS[c >> 2]) + E().SUIT_SYMBOLS[c & 3];
  // Span coloreado para usar dentro de texto (historial, notas)
  const cardInline = (c) => h('span', { class: 'card-inline', 'data-suit': SUIT_KEYS[c & 3], 'aria-label': cardName(c) }, E().RANKS[c >> 2] === 'T' ? '10' : E().RANKS[c >> 2], suitEl(c & 3));
  function cardsEl(cards, opts = {}) {
    const wrap = h('div', { class: 'pk-cards' + (opts.tight ? ' pk-cards--tight' : '') });
    const n = Math.max(cards.length, opts.slots || 0);
    for (let i = 0; i < n; i++) {
      const c = cards[i];
      const o = Object.assign({}, opts, { delay: opts.stagger ? i * opts.stagger : opts.delay });
      if (opts.hlSet && c !== undefined) o.hl = opts.hlSet.includes(c);
      if (opts.dimUnused && opts.hlSet && c !== undefined) o.dim = !opts.hlSet.includes(c);
      wrap.appendChild(cardEl(c === undefined ? null : c, o));
    }
    return wrap;
  }

  // ---------- Fichas ----------
  // Pila visual: hasta 5 fichas según la cantidad en ciegas grandes.
  function chipStackEl(amount, bb, label = true) {
    const ratio = bb ? amount / bb : amount / 100;
    const n = Math.max(1, Math.min(5, Math.ceil(Math.log2(1 + ratio))));
    const d = ratio >= 40 ? 6 : ratio >= 15 ? 5 : ratio >= 6 ? 4 : ratio >= 2 ? 3 : ratio >= 1 ? 2 : 1;
    const chips = h('span', { class: 'pk-stack__chips' });
    for (let i = 0; i < n; i++) chips.appendChild(h('span', { class: 'pk-chip', 'data-d': String(Math.max(1, d - (i % 2))) }));
    return h('span', { class: 'pk-stack' }, chips, label ? h('span', { class: 'num', text: fmtChips(amount) }) : null);
  }

  // ---------- Toasts y modales ----------
  function toast(msg, kind = '', ms = 2600) {
    const rootEl = document.getElementById('toast-root');
    if (!rootEl) return;
    const t = h('div', { class: 'toast' + (kind ? ' toast--' + kind : ''), role: 'status' }, msg);
    rootEl.appendChild(t);
    setTimeout(() => t.remove(), ms);
  }
  // actions: [{label, kind:'primary'|'ghost'|'fold', onClick, keepOpen}]
  function modal({ title, body, actions = [], dismissible = true }) {
    const rootEl = document.getElementById('modal-root');
    const close = () => { clear(rootEl); document.removeEventListener('keydown', onKey); };
    const onKey = (e) => { if (e.key === 'Escape' && dismissible) close(); };
    const box = h('div', { class: 'modal', role: 'dialog', 'aria-modal': 'true' },
      title ? h('h2', { style: { fontSize: 'var(--t-xl)' }, text: title }) : null,
      typeof body === 'string' ? h('p', { class: 'muted', text: body }) : body,
      actions.length ? h('div', { class: 'modal__actions' }, actions.map((a) => h('button', {
        class: 'btn' + (a.kind ? ' btn--' + a.kind : ''),
        onclick: () => { if (!a.keepOpen) close(); a.onClick && a.onClick(); },
      }, a.label))) : null);
    const scrim = h('div', { class: 'modal-scrim', onclick: (e) => { if (e.target === scrim && dismissible) close(); } }, box);
    clear(rootEl).appendChild(scrim);
    document.addEventListener('keydown', onKey);
    const first = box.querySelector('.btn--primary') || box.querySelector('button');
    if (first) first.focus();
    return close;
  }

  // ---------- Gráfico de línea (SVG) ----------
  // points: números o {x, y}; opts: {height, yFmt, xFmt, ref (valor de referencia), refLabel, yMin, yMax, endLabel, ticks}
  let chartSeq = 0;
  function lineChart(points, opts = {}) {
    const pts = points.map((p, i) => (typeof p === 'number' ? { x: i, y: p } : p));
    const W = opts.width || 640, H = opts.height || 220;
    const padL = 46, padR = 54, padT = 14, padB = 26;
    const svg = s('svg', { class: 'chart', viewBox: `0 0 ${W} ${H}`, preserveAspectRatio: 'none', role: 'img', 'aria-label': opts.label || 'Gráfico' });
    if (!pts.length) return svg;
    let yMin = opts.yMin !== undefined ? opts.yMin : Math.min(...pts.map((p) => p.y), opts.ref !== undefined ? opts.ref : Infinity);
    let yMax = opts.yMax !== undefined ? opts.yMax : Math.max(...pts.map((p) => p.y), opts.ref !== undefined ? opts.ref : -Infinity);
    if (yMax === yMin) { yMax += 1; yMin -= 1; }
    const nice = niceTicks(yMin, yMax, opts.ticks || 4);
    yMin = Math.min(yMin, nice[0]); yMax = Math.max(yMax, nice[nice.length - 1]);
    const xMin = pts[0].x, xMax = pts.length > 1 ? pts[pts.length - 1].x : pts[0].x + 1;
    const X = (x) => padL + ((x - xMin) / (xMax - xMin || 1)) * (W - padL - padR);
    const Y = (y) => padT + (1 - (y - yMin) / (yMax - yMin)) * (H - padT - padB);
    const id = 'chart-fill-' + ++chartSeq;
    const defs = s('defs', null, s('linearGradient', { id, x1: 0, x2: 0, y1: 0, y2: 1 },
      s('stop', { offset: '0%', 'stop-color': 'var(--brass)', 'stop-opacity': '0.28' }),
      s('stop', { offset: '100%', 'stop-color': 'var(--brass)', 'stop-opacity': '0' })));
    svg.appendChild(defs);
    const yFmt = opts.yFmt || ((v) => fmtChips(v));
    for (const t of nice) {
      if (t < yMin - 1e-9 || t > yMax + 1e-9) continue;
      svg.appendChild(s('line', { class: 'grid', x1: padL, x2: W - padR, y1: Y(t), y2: Y(t) }));
      svg.appendChild(s('text', { class: 'axis-label', x: padL - 8, y: Y(t) + 4, 'text-anchor': 'end', text: yFmt(t) }));
    }
    if (opts.ref !== undefined) {
      svg.appendChild(s('line', { class: 'ref', x1: padL, x2: W - padR, y1: Y(opts.ref), y2: Y(opts.ref) }));
      if (opts.refLabel) svg.appendChild(s('text', { class: 'axis-label', x: W - padR + 6, y: Y(opts.ref) + 4, text: opts.refLabel }));
    }
    const xFmt = opts.xFmt || ((v) => String(v));
    const xTicks = niceTicks(xMin, xMax, Math.min(6, pts.length)).filter((t) => t >= xMin && t <= xMax && Number.isInteger(t));
    for (const t of xTicks) svg.appendChild(s('text', { class: 'axis-label', x: X(t), y: H - 6, 'text-anchor': 'middle', text: xFmt(t) }));
    const d = pts.map((p, i) => (i ? 'L' : 'M') + X(p.x).toFixed(1) + ' ' + Y(p.y).toFixed(1)).join(' ');
    const base = Y(Math.max(yMin, Math.min(yMax, opts.ref !== undefined ? opts.ref : yMin)));
    svg.appendChild(s('path', { d: d + ` L${X(pts[pts.length - 1].x).toFixed(1)} ${base.toFixed(1)} L${X(pts[0].x).toFixed(1)} ${base.toFixed(1)} Z`, fill: `url(#${id})`, stroke: 'none' }));
    svg.appendChild(s('path', { class: 'line', d }));
    const last = pts[pts.length - 1];
    svg.appendChild(s('circle', { class: 'end-dot', cx: X(last.x), cy: Y(last.y), r: 4.5 }));
    svg.appendChild(s('text', { class: 'end-label', x: X(last.x) + 8, y: Y(last.y) + 4, text: opts.endLabel !== undefined ? opts.endLabel : yFmt(last.y) }));
    return svg;
  }
  function niceTicks(min, max, count) {
    const span = max - min || 1;
    const step0 = span / Math.max(1, count);
    const mag = Math.pow(10, Math.floor(Math.log10(step0)));
    const err = step0 / mag;
    const step = (err >= 7.5 ? 10 : err >= 3.5 ? 5 : err >= 1.5 ? 2 : 1) * mag;
    const out = [];
    for (let v = Math.floor(min / step) * step; v <= max + step * 0.5; v += step) out.push(Math.round(v * 1e6) / 1e6);
    return out;
  }

  // ---------- Almacenamiento local seguro ----------
  function lsGet(key, def) {
    try { const v = localStorage.getItem(key); return v === null ? def : JSON.parse(v); } catch (e) { return def; }
  }
  function lsSet(key, val) {
    try { if (val === undefined) localStorage.removeItem(key); else localStorage.setItem(key, JSON.stringify(val)); return true; } catch (e) { return false; }
  }

  // ---------- Iconos (cadenas SVG estáticas) ----------
  const ICONS = {
    mark: '<svg viewBox="0 0 40 40" class="mark" aria-hidden="true"><circle cx="20" cy="20" r="18" fill="none" stroke="currentColor" stroke-width="1.5" opacity=".35"/><circle cx="20" cy="20" r="13.5" fill="none" stroke="var(--brass)" stroke-width="3" stroke-dasharray="5.3 5.3"/><path d="M20 11.5c3.6 4.2 7 6.6 7 10a4 4 0 0 1-6 3.4l1 3.6h-4l1-3.6a4 4 0 0 1-6-3.4c0-3.4 3.4-5.8 7-10z" fill="var(--brass)"/></svg>',
    play: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" aria-hidden="true"><ellipse cx="12" cy="12" rx="10" ry="6.5"/><ellipse cx="12" cy="12" rx="6.5" ry="3.6" opacity=".5"/></svg>',
    report: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" aria-hidden="true"><rect x="5" y="3" width="14" height="18" rx="2"/><path d="M9 8h6M9 12h6M9 16h3"/></svg>',
    stats: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" aria-hidden="true"><path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/></svg>',
    tools: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" aria-hidden="true"><rect x="4" y="3" width="16" height="18" rx="2"/><path d="M8 7h8M8 11h2M12 11h2M16 11h0M8 15h2M12 15h2M8 18h2M12 18h2M16 15v3"/></svg>',
    coach: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" aria-hidden="true"><path d="M12 3a6 6 0 0 0-3.5 10.9V17h7v-3.1A6 6 0 0 0 12 3zM9.5 20h5"/></svg>',
  };
  const icon = (name, cls) => h('span', { class: 'icon' + (cls ? ' ' + cls : ''), html: ICONS[name] || '' });

  PK.UI = {
    h, s, clear, delay, escape,
    fmtChips, fmtBB, fmtNum1, pct, signed, ordinal, fmtDate, fmtDuration,
    cardEl, cardsEl, cardName, cardText, cardInline, suitEl, chipStackEl,
    toast, modal, lineChart, niceTicks, lsGet, lsSet, ICONS, icon,
  };
})(typeof window !== 'undefined' ? window : globalThis);
