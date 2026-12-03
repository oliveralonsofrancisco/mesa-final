// Captura de una tarjeta de error del informe con la línea «Por qué»
const { chromium } = require('playwright-core');
const path = require('path');
const fs = require('fs');
const EXE = process.env.CHROMIUM_PATH || process.env.HOME + '/Library/Caches/ms-playwright/chromium_headless_shell-1223/chrome-headless-shell-mac-arm64/chrome-headless-shell';
(async () => {
  const b = await chromium.launch({ executablePath: EXE });
  const p = await b.newPage({ viewport: { width: 1280, height: 900 } });
  const errs = [];
  p.on('pageerror', (e) => errs.push(e.message));
  await p.goto('file://' + path.join(__dirname, '..', 'dist', 'preview.html'));
  await p.waitForTimeout(600);
  const rep = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'report-1.json'), 'utf8'));
  if (rep.topMistakes && rep.topMistakes[0] && !rep.topMistakes[0].why) rep.topMistakes[0].why = 'Pagaste con 21 % de equity cuando necesitabas 29 %: ese pago rinde −1,4 BB de media.';
  await p.evaluate((r) => {
    document.querySelectorAll('.view').forEach((v) => (v.hidden = true));
    const el = document.getElementById('view-report');
    el.hidden = false;
    PK.Views.renderReport(el, r, {});
  }, rep);
  const card = await p.$('.vw-dec--miss');
  await card.scrollIntoViewIfNeeded();
  await card.screenshot({ path: path.join(__dirname, '..', 'dist', 'why.png') });
  console.log(errs.length ? errs : 'ok');
  await b.close();
})();
