// Prueba de punta a punta de la interfaz con Chromium headless sobre dist/preview.html (todos los módulos reales).
//   node build.js && node test/ui-play.js
// Recorrido, a 1440x900 y a 390x844 (contextos nuevos, sin datos previos):
//   lobby -> Principiante, 2 rivales, turbo, animación rápida -> torneo COMPLETO con botones legales (pagar / subir / all-in)
//   -> informe -> Estadísticas (1 torneo; tras recargar sigue ahí, vía localStorage) -> Herramientas (las 5 pestañas)
//   -> torneo en modo examen con perfiles ocultos, abandonado -> informe abandonado -> Estadísticas (2 torneos).
// En cada vista comprueba que no hay scroll horizontal, y en toda la sesión 0 errores de consola o de página.
// Capturas en dist/int-*.png (las de móvil terminan en -m). Variables: SEED (política del héroe), FAST=1 (animación mínima en escritorio), ONLY=escritorio|movil.
const H = require('./ui-helpers.js');
const { chromium, EXE, open, check, noHScroll, shot, pressed, route, textOf, BROKEN, goTo, playTournament } = H;
// El informe debe contener datos reales, no valores sin resolver
async function checkReportView(page, tag, abandoned) {
  await page.waitForSelector('#view-report .vw-hero', { timeout: 8000 });
  const txt = await textOf(page, '#view-report');
  check(!BROKEN.test(txt), tag + ': el informe no tiene NaN / undefined / null en el texto' + (BROKEN.test(txt) ? ' (' + (txt.match(BROKEN) || [])[0] + ')' : ''));
  check(/Puesto final/i.test(txt) && /Nota de decisiones/i.test(txt), tag + ': cabecera del informe con puesto y nota');
  check(abandoned ? /Abandonaste la mesa/i.test(txt) : !/Abandonaste la mesa/i.test(txt), tag + ': ' + (abandoned ? 'el informe dice que abandonaste' : 'el informe no es de abandono'));
  const parts = await page.evaluate(() => ({
    place: (document.querySelector('.vw-place__n') || {}).textContent,
    chart: !!document.querySelector('#view-report svg'),
    cards: document.querySelectorAll('#view-report .pk-card').length,
  }));
  check(/^\d+$/.test(parts.place || ''), tag + ': puesto numérico en la cabecera (' + parts.place + ')');
  check(parts.chart, tag + ': el informe dibuja el gráfico de fichas');
  return parts;
}

async function checkStats(page, tag, expected) {
  await goTo(page, 'Estadísticas');
  await page.waitForSelector('#view-stats .vw-hist, #view-stats .vw-emptystats', { timeout: 8000 });
  const info = await page.evaluate(() => ({
    rows: document.querySelectorAll('#view-stats .vw-hist li').length,
    txt: document.querySelector('#view-stats').innerText,
    empty: !!document.querySelector('#view-stats .vw-emptystats'),
  }));
  check(!info.empty && info.rows === expected, tag + ': Estadísticas muestra ' + expected + ' torneo(s) (filas: ' + info.rows + ')');
  check(new RegExp('\\b' + expected + (expected === 1 ? ' torneo guardado' : ' torneos guardados'), 'i').test(info.txt), tag + ': el historial dice «' + expected + (expected === 1 ? ' torneo guardado' : ' torneos guardados') + '»');
  check(!BROKEN.test(info.txt), tag + ': Estadísticas sin NaN / undefined / null' + (BROKEN.test(info.txt) ? ' (' + (info.txt.match(BROKEN) || [])[0] + ')' : ''));
  check(await noHScroll(page), tag + ': Estadísticas sin scroll horizontal');
  return info;
}

async function checkTools(page, tag, label) {
  await goTo(page, 'Herramientas');
  await page.waitForSelector('.vw-tab', { timeout: 8000 });
  const tabs = await page.$$('.vw-tab');
  check(tabs.length === 5, tag + ': herramientas con 5 pestañas (' + tabs.length + ')');
  for (let i = 0; i < tabs.length; i++) {
    const name = ((await tabs[i].innerText()) || '').replace(/\s+/g, ' ').trim();
    await tabs[i].click();
    await page.waitForTimeout(200);
    const info = await page.evaluate(() => ({ len: document.querySelector('.vw-tabpanel').innerText.length, txt: document.querySelector('.vw-tabpanel').innerText }));
    check(info.len > 80 && !BROKEN.test(info.txt), tag + ': pestaña «' + name + '» con contenido y sin valores rotos');
    check(await noHScroll(page), tag + ': pestaña «' + name + '» sin scroll horizontal');
    if (i === 0) {
      // Equity real: AA contra un rival al azar (el selector coloca cada carta en el siguiente hueco libre)
      await page.click('.vw-picker__tools .btn--ghost'); // Vaciar: la herramienta arranca con una mano al azar
      await page.click('.vw-key[data-card="51"]'); // A de picas
      await page.click('.vw-key[data-card="50"]'); // A de corazones
      await page.waitForTimeout(500);
      const eq = await textOf(page, '.vw-tabpanel');
      check(/8[4-6][,.]\d\s?%|8[4-6]\s?%/.test(eq), tag + ': Equity de AA contra un rival al azar ≈ 85 %');
    }
    await shot(page, 'tools-' + (i + 1) + label);
  }
}

// ---------- Escenario completo ----------
async function scenario(browser, viewport, label) {
  const tag = label === '' ? 'escritorio' : 'móvil';
  console.log('\n' + tag + ' ' + viewport.width + 'x' + viewport.height);
  const h = await open(browser, viewport);
  const { page } = h;
  const speed = label === '' && !process.env.FAST ? 'Rápida' : 'Mínima';

  // 1) Lobby
  check(await page.evaluate(() => document.querySelectorAll('.diff').length === 5), tag + ': lobby con 5 mesas');
  check(await noHScroll(page), tag + ': lobby sin scroll horizontal');
  await shot(page, 'lobby' + label);
  await page.click('.diff[data-d="principiante"]');
  await pressed(page, 'Número de rivales', '2');
  await pressed(page, 'Velocidad de ciegas', 'Turbo');
  await pressed(page, 'Velocidad de animación', speed);
  const summary = await textOf(page, '.lobby__summary');
  check(/principiante/i.test(summary) && /3 jugadores/i.test(summary) && /turbo/i.test(summary), tag + ': el resumen del lobby refleja los ajustes (' + summary + ')');
  await shot(page, 'lobby-ajustes' + label, true);

  // 2) Torneo completo
  await page.click('.lobby__go');
  await page.waitForSelector('#view-table .seat', { timeout: 8000 });
  check(await page.evaluate(() => document.querySelectorAll('#view-table .seat').length === 3), tag + ': mesa con 3 asientos');
  const play = await playTournament(page, { shots: label === '' ? 'd' : 'm' });
  console.log('        ' + play.decisions + ' decisiones: ' + JSON.stringify(play.kinds));
  check(play.ended, tag + ': el torneo termina');
  check(play.decisions >= 2, tag + ': el héroe tomó varias decisiones (' + play.decisions + ')');
  check(play.decisions < 6 || ((play.kinds.call || 0) > 0 && ((play.kinds.raise || 0) + (play.kinds.allin || 0)) > 0), tag + ': mezcla de pagar y subir / all-in');
  const end = await textOf(page, '.endcard');
  check(/Ganas el torneo|Eliminado en/i.test(end) && /Nota de tus decisiones/i.test(end), tag + ': tarjeta de fin con resultado y nota (' + end.replace(/\s+/g, ' ').slice(0, 90) + ')');
  check(await noHScroll(page), tag + ': mesa final sin scroll horizontal');
  await page.waitForTimeout(1200); // termina la animación de la tarjeta de fin
  await shot(page, 'end' + label);
  await page.click('.endcard .btn--primary'); // «Ver informe»
  await page.waitForTimeout(400);
  check((await route(page)) === '#informe', tag + ': «Ver informe» abre el informe');
  await checkReportView(page, tag, false);
  check(await noHScroll(page), tag + ': informe sin scroll horizontal');
  await shot(page, 'report' + label, true);
  const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('mf.reports') || '[]').length);
  check(saved === 1, tag + ': el informe se guardó en localStorage (' + saved + ')');
  check(await page.evaluate(() => !localStorage.getItem('mf.progress')), tag + ': sin torneo en curso guardado al terminar');

  // 3) Estadísticas, y sigue ahí tras recargar
  await checkStats(page, tag, 1);
  await shot(page, 'stats' + label, true);
  await page.reload();
  await page.waitForSelector('#view-stats .vw-hist', { timeout: 8000 });
  await page.waitForTimeout(500);
  await checkStats(page, tag + ' tras recargar', 1);
  await goTo(page, 'Jugar');
  check(await page.evaluate(() => !document.querySelector('.lobby__stats').hidden), tag + ': el lobby enseña «Tus números» tras recargar');
  check(await noHScroll(page), tag + ': lobby con estadísticas sin scroll horizontal');

  // 4) Herramientas
  await checkTools(page, tag, label);

  // 5) Examen + perfiles ocultos, abandonado
  await goTo(page, 'Jugar');
  await page.click('.diff[data-d="normal"]');
  await pressed(page, 'Número de rivales', '3');
  await pressed(page, 'Ayuda del coach', 'Examen');
  await pressed(page, 'Perfiles de los rivales', 'Ocultos');
  await pressed(page, 'Velocidad de animación', 'Mínima');
  await page.click('.lobby__go');
  await page.waitForSelector('#view-table .seat', { timeout: 8000 });
  const exam = await playTournament(page, { maxDecisions: 4, nit: true });
  check(exam.decisions >= 2, tag + ': modo examen, ' + exam.decisions + ' decisiones jugadas');
  const ui = await page.evaluate(() => ({
    coach: document.querySelector('.coach').innerText,
    equity: !!document.querySelector('.cam'),
    guess: document.querySelectorAll('#view-table .seat:not(.is-out) .seat__prof.is-guess:not([hidden])').length,
    verdict: !!document.querySelector('.verdict:not([hidden])'),
  }));
  check(/examen/i.test(ui.coach) && !ui.equity, tag + ': examen sin panel de ayuda');
  // Un rival puede haber caído en estas pocas manos: sus placas ya no llevan selector
  check(ui.guess >= 1, tag + ': perfiles ocultos con selector de lectura en los rivales vivos (' + ui.guess + ')');
  check(await noHScroll(page), tag + ': mesa en examen sin scroll horizontal');
  await shot(page, 'examen' + label);
  await page.click('#view-table .seat:not(.is-hero):not(.is-out) .seat__prof.is-guess:not([hidden])');
  await page.click('.tbar__quit'); // Abandonar
  await page.waitForSelector('.modal', { timeout: 4000 });
  await shot(page, 'abandonar' + label);
  await page.click('.modal .btn--fold');
  await page.waitForTimeout(600);
  check((await route(page)) === '#informe', tag + ': abandonar lleva al informe');
  await checkReportView(page, tag + ' abandono', true);
  const modal = await page.evaluate(() => !!document.querySelector('.modal'));
  check(!modal, tag + ': el modal de confirmación se cierra');
  check(await noHScroll(page), tag + ': informe de abandono sin scroll horizontal');
  await shot(page, 'report-abandonado' + label, true);
  const rep = await page.evaluate(() => { const l = JSON.parse(localStorage.getItem('mf.reports') || '[]'); return { n: l.length, last: l[0] }; });
  check(rep.n === 2 && rep.last.abandoned === true && rep.last.hiddenProfiles === true && rep.last.coachMode === 'examen' && rep.last.reading && rep.last.reading.total === 3, tag + ': informe de abandono guardado con modo examen y lectura de rivales');
  await checkStats(page, tag + ' (2 torneos)', 2);

  check(h.errors.length === 0, tag + ': 0 errores de consola o de página (' + h.errors.length + ')');
  h.errors.forEach((e) => console.log('        ' + e));
  await h.ctx.close();
}

(async () => {
  const browser = await chromium.launch({ executablePath: EXE });
  const t0 = Date.now();
  if (process.env.ONLY !== 'movil') await scenario(browser, { width: 1440, height: 900 }, '');
  if (process.env.ONLY !== 'escritorio') await scenario(browser, { width: 390, height: 844 }, '-m');
  await browser.close();
  console.log('\n' + (H.failures() ? H.failures() + ' comprobación(es) fallida(s)' : 'ui-play OK: todo correcto') + ' (' + ((Date.now() - t0) / 1000).toFixed(0) + ' s)');
  process.exit(H.failures() ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
