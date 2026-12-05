// Entrenar: portada, reto diario completo, tanda por temas y repaso de errores (con informes de ejemplo), escritorio y móvil.
// node test/ui-train.js   (capturas en dist/train-*.png)
const path = require('path');
const fs = require('fs');
const { chromium } = require('playwright-core');
const EXE = process.env.CHROMIUM_PATH || process.env.HOME + '/Library/Caches/ms-playwright/chromium_headless_shell-1223/chrome-headless-shell-mac-arm64/chrome-headless-shell';
const PAGE = 'file://' + path.join(__dirname, '..', 'dist', 'preview.html');
const SHOT = (n) => path.join(__dirname, '..', 'dist', 'train-' + n + '.png');
const reports = [1, 2, 3].map((i) => JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'report-' + i + '.json'), 'utf8')));
let fails = 0;
const check = (ok, msg) => { console.log((ok ? '  ok   ' : '  FALLO ') + msg); if (!ok) fails++; };

async function playSession(page, label, shots) {
  await page.waitForSelector('.trn-opt', { timeout: 30000 });
  let n = 0;
  for (;;) {
    await page.waitForSelector('.trn-opt:not([disabled])', { timeout: 30000 });
    if (shots && n === 0) await page.screenshot({ path: SHOT(label + '-pregunta') });
    await page.click('.trn-opt >> nth=0');
    await page.waitForSelector('.trn-verdict', { timeout: 5000 });
    if (shots && n === 0) await page.screenshot({ path: SHOT(label + '-respuesta'), fullPage: true });
    n++;
    const last = /resultado/i.test(await page.textContent('.trn-next'));
    await page.click('.trn-next');
    if (last) break;
  }
  await page.waitForSelector('.trn-end__card', { timeout: 5000 });
  return n;
}

(async () => {
  const browser = await chromium.launch({ executablePath: EXE });
  for (const [w, hgt, tag] of [[1440, 900, 'escritorio'], [390, 844, 'movil']]) {
    console.log('\n' + tag);
    const ctx = await browser.newContext({ viewport: { width: w, height: hgt }, isMobile: tag === 'movil', hasTouch: tag === 'movil' });
    const page = await ctx.newPage();
    const errs = [];
    page.on('pageerror', (e) => errs.push(e.message));
    await page.goto(PAGE);
    await page.evaluate((r) => { localStorage.clear(); localStorage.setItem('mf.reports', JSON.stringify(r)); }, reports);
    await page.goto(PAGE + '#entrenar');
    await page.waitForSelector('.trn__daily', { timeout: 15000 });
    check(await page.isVisible('.rail__item[data-route="entrenar"]'), 'la sección Entrenar está en el menú');
    check((await page.$$('.trn__theme')).length === 7, 'siete temas');
    check((await page.$$('.trn__revlist li')).length >= 1, 'hay errores de torneo para repasar');
    check((await page.$$('.trn__leaks li')).length >= 1, 'el plan muestra tus fugas');
    await page.screenshot({ path: SHOT(tag + '-portada'), fullPage: true });
    const sw = await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth);
    check(sw, 'portada sin scroll horizontal');
    // Reto diario
    await page.click('.trn__daily .btn');
    const n = await playSession(page, tag + '-reto', true);
    check(n === 10, 'reto diario: 10 manos (' + n + ')');
    check(await page.isVisible('.trn-end__score'), 'pantalla de resultado');
    await page.screenshot({ path: SHOT(tag + '-resultado'), fullPage: true });
    await page.click('.trn-end__card .btn >> nth=0');
    await page.waitForSelector('.trn__daily.is-done', { timeout: 5000 });
    check(true, 'el reto queda hecho hasta mañana');
    const st = await page.evaluate(() => JSON.parse(localStorage.getItem('mf.training')));
    check(st && st.answered === 10 && st.streak.days === 1 && st.daily.done, 'progreso guardado (10 respuestas, racha 1)');
    // Tema
    await page.click('.trn__theme >> nth=3');
    const n2 = await playSession(page, tag + '-tema', tag === 'escritorio');
    check(n2 === 10, 'tanda por temas: 10 manos');
    await page.click('.trn-end__card .btn >> nth=0');
    // Repaso
    await page.waitForSelector('.trn__review .btn');
    await page.click('.trn__review .btn');
    const n3 = await playSession(page, tag + '-repaso', true);
    check(n3 >= 1, 'repaso de errores: ' + n3 + ' manos');
    check(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'sin scroll horizontal en el entrenador');
    check(errs.length === 0, 'sin errores de página' + (errs.length ? ': ' + errs.join(' | ') : ''));
    await ctx.close();
  }
  await browser.close();
  console.log(fails ? `\nui-train: ${fails} fallo(s)` : '\nui-train OK: todo correcto');
  process.exit(fails ? 1 : 0);
})();
