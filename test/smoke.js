// Prueba mínima: abre dist/preview.html en Chromium headless y lista errores de consola.
const { chromium } = require('playwright-core');
const path = require('path');
const EXE = process.env.CHROMIUM_PATH || process.env.HOME + '/Library/Caches/ms-playwright/chromium_headless_shell-1223/chrome-headless-shell-mac-arm64/chrome-headless-shell';
(async () => {
  const browser = await chromium.launch({ executablePath: EXE });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const errors = [];
  page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text()); });
  await page.goto('file://' + path.join(__dirname, '..', 'dist', 'preview.html'));
  await page.waitForTimeout(800);
  console.log('title:', await page.title());
  console.log('PK modules:', await page.evaluate(() => Object.keys(window.PK || {}).join(',')));
  await page.screenshot({ path: path.join(__dirname, '..', 'dist', 'smoke.png') });
  console.log(errors.length ? errors.join('\n') : 'sin errores');
  await browser.close();
})();
