// Capturas finales de la revisión: dist/final-desktop-*.png (1440x900) y dist/final-phone-*.png (390x844).
//   node build.js && node test/final-shots.js
// Lobby, mesa con el coach en una decisión con apuesta delante, informe, estadísticas y herramientas en escritorio;
// mesa e informe en móvil. Juega torneos reales (animación mínima) con la política de ui-helpers.
const path = require('path');
const H = require('./ui-helpers.js');
const { chromium, EXE, DIST, open, check, waitState, goTo, playTournament } = H;

const shot = (page, name, full) => page.screenshot({ path: path.join(process.env.SHOTS_DIR || DIST, 'final-' + name + '.png'), fullPage: !!full });
const pressed = (page, group, text) => page.click(`[aria-label="${group}"] button:has-text("${text}")`);

// Juega pagando lo mínimo hasta un turno con una apuesta delante y cartas en el tablero (o, si no llega, la primera con apuesta delante)
async function toBetFacingTurn(page, needBoard) {
  for (let i = 0; i < 90; i++) {
    const st = await waitState(page, 60000);
    if (st === 'end') return false;
    if (st === 'watch') { await page.click('.abar__advance:not([hidden])').catch(() => {}); await page.waitForTimeout(60); continue; }
    await page.waitForTimeout(140);
    const s = await page.evaluate(() => ({
      toCall: /Pagar/.test(document.querySelector('.abar__call').textContent) && !document.querySelector('.abar__call').disabled,
      board: document.querySelectorAll('#view-table .tbl__board .pk-card:not(.is-ghost)').length,
      raise: !document.querySelector('.abar__raise').disabled,
    }));
    if (s.toCall && s.raise && (needBoard ? s.board >= 3 : true)) { await page.waitForSelector('.cam', { timeout: 8000 }); await page.waitForTimeout(250); return true; }
    await page.click('.abar__call');
    await page.waitForTimeout(40);
  }
  return false;
}

// Juega torneos completos hasta que el informe tenga muestra suficiente para llevar nota (si un torneo acaba muy pronto, empieza otro)
async function playUntilGraded(page, tag) {
  for (let attempt = 1; attempt <= 6; attempt++) {
    const play = await playTournament(page, {});
    check(play.ended, tag + ': el torneo termina (' + play.decisions + ' decisiones)');
    await page.waitForTimeout(800);
    await page.click('.endcard .btn--primary');
    await page.waitForSelector('#view-report .vw-hero', { timeout: 8000 });
    const provisional = await page.evaluate(() => !!PK.App.state.report.provisional);
    if (!provisional) return true;
    await goTo(page, 'Jugar');
    await page.click('.lobby__go');
    await page.waitForSelector('#view-table .seat', { timeout: 8000 });
  }
  return false;
}

(async () => {
  const browser = await chromium.launch({ executablePath: EXE });
  const t0 = Date.now();

  // ---------- Escritorio ----------
  {
    const { page, errors, ctx } = await open(browser, { width: 1440, height: 900 });
    await page.waitForTimeout(500);
    await shot(page, 'desktop-lobby');
    await page.click('.diff[data-d="principiante"]');
    await pressed(page, 'Número de rivales', '2');
    await pressed(page, 'Velocidad de ciegas', 'Normal');
    await pressed(page, 'Velocidad de animación', 'Mínima');
    await page.click('.lobby__go');
    await page.waitForSelector('#view-table .seat', { timeout: 8000 });
    // Mesa con el coach y una apuesta delante (postflop si se puede)
    const got = await toBetFacingTurn(page, true) || await toBetFacingTurn(page, false);
    check(got, 'escritorio: turno con apuesta delante y coach para la captura');
    await page.mouse.move(5, 5);
    await shot(page, 'desktop-mesa');
    check(await playUntilGraded(page, 'escritorio'), 'escritorio: el informe tiene muestra suficiente para llevar nota');
    await page.waitForTimeout(500);
    await shot(page, 'desktop-informe');
    await shot(page, 'desktop-informe-completo', true);
    await goTo(page, 'Estadísticas');
    await page.waitForSelector('#view-stats .vw-hist', { timeout: 8000 });
    await shot(page, 'desktop-estadisticas');
    await goTo(page, 'Herramientas');
    await page.waitForSelector('.vw-tab', { timeout: 8000 });
    await page.waitForTimeout(500);
    await shot(page, 'desktop-herramientas');
    check(errors.length === 0, 'escritorio: 0 errores de consola (' + errors.join(' | ') + ')');
    await ctx.close();
  }

  // ---------- Móvil ----------
  {
    const { page, errors, ctx } = await open(browser, { width: 390, height: 844 });
    await page.click('.diff[data-d="principiante"]');
    await pressed(page, 'Número de rivales', '2');
    await pressed(page, 'Velocidad de ciegas', 'Normal');
    await pressed(page, 'Velocidad de animación', 'Mínima');
    await page.click('.lobby__go');
    await page.waitForSelector('#view-table .seat', { timeout: 8000 });
    const got = await toBetFacingTurn(page, true) || await toBetFacingTurn(page, false);
    check(got, 'móvil: turno con apuesta delante para la captura');
    await shot(page, 'phone-mesa');
    check(await playUntilGraded(page, 'móvil'), 'móvil: el informe tiene muestra suficiente para llevar nota');
    await page.waitForTimeout(500);
    await shot(page, 'phone-informe');
    await shot(page, 'phone-informe-completo', true);
    check(errors.length === 0, 'móvil: 0 errores de consola (' + errors.join(' | ') + ')');
    await ctx.close();
  }

  await browser.close();
  console.log('\n' + (H.failures() ? H.failures() + ' comprobación(es) fallida(s)' : 'final-shots OK') + ' (' + ((Date.now() - t0) / 1000).toFixed(0) + ' s)');
  process.exit(H.failures() ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
