// Móvil en horizontal: la mesa y los botones caben en una pantalla, sin scroll; coach y menú como paneles.
// node test/ui-landscape.js   (capturas en dist/land-*.png)
const path = require('path');
const { chromium } = require('playwright-core');
const EXE = process.env.CHROMIUM_PATH || process.env.HOME + '/Library/Caches/ms-playwright/chromium_headless_shell-1223/chrome-headless-shell-mac-arm64/chrome-headless-shell';
const PAGE = 'file://' + path.join(__dirname, '..', 'dist', 'preview.html');
const SHOT = (n) => path.join(__dirname, '..', 'dist', 'land-' + n + '.png');
const SIZES = [[844, 390], [667, 375], [932, 430], [740, 360]];
let fails = 0;
const check = (ok, msg) => { console.log((ok ? '  ok   ' : '  FALLO ') + msg); if (!ok) fails++; };

async function toHeroTurn(page) {
  for (let i = 0; i < 120; i++) {
    if (await page.$('.abar:not(.is-wait) .abar__act:not([disabled])')) return true;
    const adv = await page.$('.abar__advance:not([hidden]):not([disabled])');
    if (adv) await adv.click().catch(() => {});
    await page.waitForTimeout(250);
  }
  return false;
}
const inView = (page, sel) => page.evaluate((s) => {
  const el = document.querySelector(s);
  if (!el) return false;
  const r = el.getBoundingClientRect();
  return r.width > 0 && r.top >= 0 && r.left >= 0 && r.bottom <= innerHeight + 1 && r.right <= innerWidth + 1;
}, sel);

(async () => {
  const browser = await chromium.launch({ executablePath: EXE });
  for (const [w, hgt] of SIZES) {
    console.log(`\n${w}×${hgt}`);
    const ctx = await browser.newContext({ viewport: { width: w, height: hgt }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
    const page = await ctx.newPage();
    const errs = [];
    page.on('pageerror', (e) => errs.push(e.message));
    await page.goto(PAGE);
    await page.evaluate(() => localStorage.clear());
    await page.reload();
    await page.waitForTimeout(500);
    await page.click('.lobby__go');
    check(await toHeroTurn(page), 'llega el turno del héroe');
    await page.waitForTimeout(700);
    const m = await page.evaluate(() => {
      // El elemento que más sobresale por abajo (para diagnosticar si hay scroll)
      let worst = '', wb = 0;
      document.querySelectorAll('body *').forEach((e) => { if (e.closest('.coach-wrap')) return; const x = e.getBoundingClientRect(); if (x.height > 0 && x.bottom > wb) { wb = x.bottom; worst = e.className; } });
      return { sh: document.documentElement.scrollHeight, sw: document.documentElement.scrollWidth, ih: innerHeight, iw: innerWidth, rail: getComputedStyle(document.querySelector('.rail')).display, worst: worst + ' ' + Math.round(wb) };
    });
    check(m.sh <= m.ih + 1 && m.sw <= m.iw + 1, `sin scroll (${m.sw}×${m.sh} en ${m.iw}×${m.ih}; más bajo: ${m.worst})`);
    check(m.rail === 'none', 'la navegación no ocupa sitio en la mesa');
    for (const s of ['.abar__act.btn--fold', '.abar__call', '.abar__raise', '#view-table .seat.is-hero .seat__plate', '#view-table .tbl__board']) check(await inView(page, s), `${s} visible entero`);
    await page.screenshot({ path: SHOT(w + 'x' + hgt) });
    // Coach desplegable
    await page.click('.tbar__coach');
    await page.waitForTimeout(400);
    check(await inView(page, '.coach-wrap'), 'el coach se abre como panel');
    if (w === 844) await page.screenshot({ path: SHOT('coach') });
    await page.click('.coach__close');
    await page.waitForTimeout(400);
    check(await page.evaluate(() => !document.body.classList.contains('drawer-coach')), 'el coach se cierra');
    // Menú de secciones
    await page.click('.tbar__menu');
    await page.waitForTimeout(300);
    check(await inView(page, '.rail__item[data-route="estadisticas"]'), 'el menú enseña las secciones');
    if (w === 844) await page.screenshot({ path: SHOT('menu') });
    await page.click('.drawer-scrim', { position: { x: w - 20, y: hgt / 2 } });
    await page.waitForTimeout(300);
    // Jugar una acción tocando el botón de pagar o pasar
    await page.click('.abar__call');
    await page.waitForTimeout(400);
    check(errs.length === 0, 'sin errores de página' + (errs.length ? ': ' + errs.join(' | ') : ''));
    // Al girar a vertical vuelve el diseño vertical con su aviso
    if (w === 844) {
      await page.setViewportSize({ width: 390, height: 844 });
      await page.waitForTimeout(500);
      check(await page.evaluate(() => getComputedStyle(document.querySelector('.rail')).display !== 'none'), 'en vertical vuelve la barra de navegación');
      check(await inView(page, '.rotate-hint'), 'en vertical aparece el aviso de girar el móvil');
      await page.screenshot({ path: SHOT('vertical') });
    }
    await ctx.close();
  }
  await browser.close();
  console.log(fails ? `\nui-landscape: ${fails} fallo(s)` : '\nui-landscape OK: todo correcto');
  process.exit(fails ? 1 : 0);
})();
