// Utilidades de la revisión UX: diagnósticos de solapes, texto cortado, contraste y legalidad de botones.
const path = require('path');
const { DIST } = require('./ui-helpers');
const out = (n) => path.join(DIST, 'rev-' + n + '.png');

// Devuelve problemas de maquetación visibles en el DOM actual
const diag = (page) => page.evaluate(() => {
  const res = { trunc: [], overlaps: [], hscroll: document.documentElement.scrollWidth > window.innerWidth, offscreen: [] };
  const vis = (el) => { const r = el.getBoundingClientRect(); const cs = getComputedStyle(el); return r.width > 0 && r.height > 0 && cs.visibility !== 'hidden' && cs.display !== 'none' && +cs.opacity > 0.05; };
  const sels = ['.seat__name', '.seat__hand', '.seat__flag', '.ev__lab span', '.banner b', '.banner span', '.verdict', '.tbar__cell b', '.abar .btn', '.rail__item span', '.hud__title', '.ranges__txt span', '.ranges__txt b', '.coach__verdict b', '.endcard h2'];
  sels.forEach((s) => document.querySelectorAll(s).forEach((el) => {
    if (!vis(el)) return;
    if (el.scrollWidth > el.clientWidth + 1) res.trunc.push(s + ' "' + el.textContent.trim().slice(0, 40) + '" ' + el.scrollWidth + '>' + el.clientWidth);
  }));
  const boxes = [];
  document.querySelectorAll('#view-table .seat').forEach((s) => {
    const p = s.querySelector('.seat__plate'); if (p && vis(p)) boxes.push({ k: 'plate:' + (s.querySelector('.seat__name').textContent), r: p.getBoundingClientRect() });
    const f = s.querySelector('.seat__flag'); if (f && vis(f) && f.classList.contains('is-on')) boxes.push({ k: 'flag:' + f.textContent, r: f.getBoundingClientRect() });
  });
  document.querySelectorAll('#view-table .bet.is-on').forEach((b) => boxes.push({ k: 'bet', r: b.getBoundingClientRect() }));
  const pot = document.querySelector('#view-table .pot'); if (pot && vis(pot)) boxes.push({ k: 'pot', r: pot.getBoundingClientRect() });
  const bd = document.querySelector('#view-table .tbl__board'); if (bd && vis(bd)) boxes.push({ k: 'board', r: bd.getBoundingClientRect() });
  const dl = document.querySelector('#view-table .dealer.is-on'); if (dl) boxes.push({ k: 'dealer', r: dl.getBoundingClientRect() });
  for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) {
    const a = boxes[i].r, b = boxes[j].r;
    const w = Math.min(a.right, b.right) - Math.max(a.left, b.left), h = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
    if (w > 3 && h > 3) res.overlaps.push(boxes[i].k + ' x ' + boxes[j].k + ' (' + Math.round(w) + 'x' + Math.round(h) + ')');
  }
  document.querySelectorAll('#view-table .seat__plate, #view-table .abar, #view-table .coach').forEach((el) => {
    if (!vis(el)) return;
    const r = el.getBoundingClientRect();
    if (r.left < -1 || r.right > window.innerWidth + 1) res.offscreen.push(el.className + ' ' + Math.round(r.left) + '..' + Math.round(r.right));
  });
  return res;
});

// Comprueba que los botones de la barra de acciones corresponden a lo legal en el turno del héroe
const legalCheck = (page) => page.evaluate(() => {
  const run = PK.App.state.run; if (!run || !run.legal) return null;
  const l = run.legal, q = (s) => document.querySelector(s);
  return {
    legal: { canFold: l.canFold, canCheck: l.canCheck, canCall: l.canCall, canRaise: l.canRaise, toCall: l.toCall, stack: l.stack, min: l.minRaiseTo, max: l.maxRaiseTo },
    ui: { foldDis: q('.abar__act:nth-child(1)').disabled, callDis: q('.abar__call').disabled, raiseDis: q('.abar__raise').disabled, callTxt: q('.abar__call').innerText.replace(/\n/g, ' '), raiseTxt: q('.abar__raise').innerText.replace(/\n/g, ' '), foldTxt: q('.abar__act:nth-child(1)').innerText.replace(/\n/g, ' '), input: q('.abar .input').value, slider: [q('.abar input[type=range]').min, q('.abar input[type=range]').max, q('.abar input[type=range]').value] },
  };
});

// Espera turno / fin / observación; mientras tanto captura la primera vez que aparece un selector (banner, verdict…)
async function waitTurn(page, caps, timeout = 90000) {
  const t0 = Date.now(); caps = caps || {};
  for (;;) {
    const s = await page.evaluate(() => {
      if (document.querySelector('.endcard')) return 'end';
      const a = document.querySelector('.abar');
      if (a && !a.classList.contains('is-wait')) return a.classList.contains('is-watch') ? 'watch' : 'turn';
      return 'wait';
    });
    if (s !== 'wait') return s;
    for (const k of Object.keys(caps)) {
      if (caps[k].done) continue;
      const on = await page.evaluate((sel) => { const e = document.querySelector(sel); return !!e && !e.hidden && e.getBoundingClientRect().width > 0; }, caps[k].sel);
      if (on) { await page.screenshot({ path: out(caps[k].name) }); caps[k].done = true; }
    }
    if (Date.now() - t0 > timeout) throw new Error('timeout esperando turno');
    await page.waitForTimeout(60);
  }
}
module.exports = { out, diag, legalCheck, waitTurn };
