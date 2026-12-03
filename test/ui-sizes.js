// Capturas de la mesa en tamaños intermedios (tableta y portátil bajito) y comprobación de scroll horizontal.
//   node test/ui-sizes.js
const { chromium } = require('playwright-core');
const path = require('path');
const EXE = process.env.CHROMIUM_PATH || process.env.HOME + '/Library/Caches/ms-playwright/chromium_headless_shell-1223/chrome-headless-shell-mac-arm64/chrome-headless-shell';
const DIST = path.join(__dirname, '..', 'dist');
const SIZES = [[1024, 768], [820, 1180], [1366, 680], [360, 640]];
let failures = 0;
(async () => {
  const browser = await chromium.launch({ executablePath: EXE });
  for (const [w, h] of SIZES) {
    const ctx = await browser.newContext({ viewport: { width: w, height: h } });
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto('file://' + path.join(DIST, 'preview.html'));
    await page.waitForTimeout(400);
    await page.click('[aria-label="Velocidad de animación"] button:has-text("Mínima")');
    await page.click('.lobby__go');
    await page.waitForFunction(() => { const a = document.querySelector('.abar'); return a && !a.classList.contains('is-wait'); }, null, { timeout: 30000 });
    await page.waitForTimeout(300);
    await page.screenshot({ path: path.join(DIST, `app-size-${w}x${h}.png`) });
    const sw = await page.evaluate(() => [document.documentElement.scrollWidth, window.innerWidth]);
    const ok = sw[0] <= sw[1] && errors.length === 0;
    if (!ok) failures++;
    console.log((ok ? '  ok   ' : '  FALLO ') + `${w}x${h}: scrollWidth ${sw[0]} / ${sw[1]}` + (errors.length ? ' errores: ' + errors.join(' | ') : ''));
    await ctx.close();
  }
  await browser.close();
  process.exit(failures ? 1 : 0);
})();
