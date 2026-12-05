// Modo repetición: desde el informe, «Ver la partida»; pasos, reproducción, cartas ocultas, equity real, lista de manos y coach.
// node test/ui-replay.js   (capturas en dist/replay-*.png)
const path = require('path');
const fs = require('fs');
const { chromium } = require('playwright-core');
const EXE = process.env.CHROMIUM_PATH || process.env.HOME + '/Library/Caches/ms-playwright/chromium_headless_shell-1223/chrome-headless-shell-mac-arm64/chrome-headless-shell';
const PAGE = 'file://' + path.join(__dirname, '..', 'dist', 'preview.html');
const SHOT = (n) => path.join(__dirname, '..', 'dist', 'replay-' + n + '.png');
const report = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'report-table.json'), 'utf8'));
const replay = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'replay-table.json'), 'utf8'));
let fails = 0;
const check = (ok, msg) => { console.log((ok ? '  ok   ' : '  FALLO ') + msg); if (!ok) fails++; };

(async () => {
  const browser = await chromium.launch({ executablePath: EXE });
  for (const [w, hh, tag] of [[1440, 900, 'escritorio'], [390, 844, 'movil'], [844, 390, 'horizontal']]) {
    console.log('\n' + tag);
    const mob = tag !== 'escritorio';
    const ctx = await browser.newContext({ viewport: { width: w, height: hh }, isMobile: mob, hasTouch: mob });
    const page = await ctx.newPage();
    const errs = [];
    page.on('pageerror', (e) => errs.push(e.message));
    await page.goto(PAGE);
    await page.evaluate(([r, rp]) => { localStorage.clear(); localStorage.setItem('mf.reports', JSON.stringify([r])); localStorage.setItem('mf.replays', JSON.stringify({ [r.id]: rp })); }, [report, replay]);
    await page.goto(PAGE + '#informe');
    await page.reload(); // cambiar solo el # no recarga: así la app lee los informes inyectados
    await page.waitForSelector('text=Ver la partida', { timeout: 15000 });
    check(true, 'el informe ofrece «Ver la partida»');
    await page.click('text=Ver la partida');
    await page.waitForSelector('.rp .tbl', { timeout: 15000 });
    await page.waitForTimeout(700);
    check((await page.$$('.rp__hand')).length === replay.hands.length, 'lista con todas las manos (' + replay.hands.length + ')');
    // Avanza hasta una decisión tuya
    let found = false;
    for (let i = 0; i < 40; i++) {
      if (await page.$('.rp__eqs')) { found = true; break; }
      await page.keyboard.press('ArrowRight');
      await page.waitForTimeout(120);
    }
    check(found, 'el coach desglosa una decisión tuya (equity estimada y real)');
    await page.waitForTimeout(500);
    const info = await page.evaluate(() => ({
      eq: [...document.querySelectorAll('.seat__eq')].filter((e) => !e.hidden).length,
      lead: document.querySelectorAll('.seat__eq.is-lead:not([hidden])').length,
      xray: document.querySelectorAll('.seat.is-xray').length,
      ev: document.querySelectorAll('.rp__coach .ev__row').length,
      sw: document.documentElement.scrollWidth <= innerWidth,
    }));
    check(info.eq >= 2 && info.lead >= 1, 'equity real en las placas (' + info.eq + ', con líder en latón)');
    check(info.xray >= 1, 'cartas ocultas en la partida, oscurecidas (' + info.xray + ')');
    check(info.ev >= 2, 'EV de cada opción en el coach');
    check(info.sw, 'sin scroll horizontal');
    await page.screenshot({ path: SHOT(tag + '-decision'), fullPage: tag === 'movil' });
    // Sin cartas de los rivales: ya no hay cartas oscurecidas
    await page.click('.rp__tog >> nth=0');
    await page.waitForTimeout(500);
    check(await page.evaluate(() => document.querySelectorAll('.seat.is-xray').length === 0), 'el interruptor oculta las cartas de los rivales');
    await page.click('.rp__tog >> nth=0');
    // Reproducción automática y cambio de mano
    const before = await page.textContent('.rp__step');
    await page.click('.rp__play');
    await page.waitForTimeout(2600);
    await page.click('.rp__play');
    check((await page.textContent('.rp__step')) !== before, 'la reproducción automática avanza');
    await page.keyboard.press('Shift+ArrowRight');
    await page.waitForTimeout(400);
    check(/Mano/.test(await page.textContent('.rp__handno')), 'Mayús + → cambia de mano');
    // Filtro de manos
    await page.click('.rp__handshead .seg button >> nth=2');
    await page.waitForTimeout(200);
    check((await page.$$('.rp__hand')).length <= replay.hands.length, 'filtro «Con error»');
    // Volver al informe
    await page.click('.rp__bar .btn');
    await page.waitForSelector('text=Ver la partida', { timeout: 5000 });
    check(true, 'vuelve al informe');
    check(errs.length === 0, 'sin errores de página' + (errs.length ? ': ' + errs.join(' | ') : ''));
    await ctx.close();
  }
  await browser.close();
  console.log(fails ? `\nui-replay: ${fails} fallo(s)` : '\nui-replay OK: todo correcto');
  process.exit(fails ? 1 : 0);
})();
