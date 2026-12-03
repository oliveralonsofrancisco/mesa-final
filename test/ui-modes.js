// Modos de ayuda, modo lectura, atajos de teclado, mesa de 9 jugadores y reanudación de un torneo guardado.
//   node test/ui-modes.js
const { chromium } = require('playwright-core');
const path = require('path');
const EXE = process.env.CHROMIUM_PATH || process.env.HOME + '/Library/Caches/ms-playwright/chromium_headless_shell-1223/chrome-headless-shell-mac-arm64/chrome-headless-shell';
const DIST = path.join(__dirname, '..', 'dist');
const URL = 'file://' + path.join(DIST, 'preview.html');
let failures = 0;
const check = (ok, msg) => { console.log((ok ? '  ok   ' : '  FALLO ') + msg); if (!ok) failures++; };

async function open(browser, viewport) {
  const ctx = await browser.newContext({ viewport });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
  page.on('console', (m) => { if (m.type() === 'error' && !/fonts\.g|ERR_|Failed to load resource/.test(m.text())) errors.push('console: ' + m.text()); });
  await page.goto(URL);
  await page.waitForTimeout(400);
  return { page, errors, ctx };
}
const pressed = (page, group, text) => page.click(`[aria-label="${group}"] button:has-text("${text}")`);
async function waitTurn(page) {
  await page.waitForFunction(() => { const a = document.querySelector('.abar'); return document.querySelector('.endcard') || (a && !a.classList.contains('is-wait') && !a.classList.contains('is-watch')); }, null, { timeout: 60000 });
}

(async () => {
  const browser = await chromium.launch({ executablePath: EXE });

  console.log('A petición + perfiles ocultos + 9 jugadores (escritorio)');
  const a = await open(browser, { width: 1440, height: 900 });
  const p = a.page;
  await p.click('.diff[data-d="principiante"]');
  await pressed(p, 'Número de rivales', '8');
  await pressed(p, 'Ayuda del coach', 'A petición');
  await pressed(p, 'Perfiles de los rivales', 'Ocultos');
  await pressed(p, 'Velocidad de animación', 'Mínima');
  await p.click('.lobby__go');
  await waitTurn(p);
  await p.waitForTimeout(300);
  check(await p.evaluate(() => document.querySelectorAll('#view-table .seat').length) === 9, 'mesa con 9 asientos');
  check(await p.evaluate(() => !!document.querySelector('.coach .btn--primary') && !document.querySelector('.cam')), 'a petición: el coach no enseña nada hasta pedir consejo');
  await p.screenshot({ path: path.join(DIST, 'app-9max.png') });
  const sel = await p.evaluate(() => document.querySelectorAll('#view-table .seat__prof.is-guess').length);
  check(sel >= 7, 'modo lectura: selectores de perfil en las placas (' + sel + ')');
  await p.click('#view-table .seat:not(.is-hero) .seat__prof.is-guess');
  check(await p.evaluate(() => document.querySelector('#view-table .seat:not(.is-hero) .seat__prof.is-guess').textContent.trim() === 'A'), 'pulsar el selector rota la lectura (? -> A)');
  await p.keyboard.press('h');
  await p.waitForTimeout(200);
  check(await p.evaluate(() => !!document.querySelector('.cam')), 'tecla H: aparece el coach');
  // Atajos: A prepara el all-in y Enter lo confirma
  const canRaise = await p.evaluate(() => !document.querySelector('.abar__raise').disabled);
  if (canRaise) {
    await p.keyboard.press('a');
    check(await p.evaluate(() => /All-in/.test(document.querySelector('.abar__raise').textContent)), 'tecla A: el botón pasa a All-in');
    await p.keyboard.press('r');
    check(await p.evaluate(() => document.activeElement === document.querySelector('.abar .input')), 'tecla R: enfoca el campo de importe');
    await p.keyboard.press('Enter');
    await p.waitForTimeout(150);
    check(await p.evaluate(() => document.querySelector('.abar').classList.contains('is-wait') || document.querySelector('.abar').classList.contains('is-watch')), 'Intro confirma la subida');
  }
  await p.waitForTimeout(300);
  check(await p.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), 'sin scroll horizontal');
  check(a.errors.length === 0, 'sin errores de consola (' + a.errors.length + ')');
  a.errors.forEach((e) => console.log('   ', e));
  await a.ctx.close();

  console.log('9 jugadores en móvil');
  const m = await open(browser, { width: 390, height: 844 });
  await m.page.click('.diff[data-d="pro"]');
  await pressed(m.page, 'Número de rivales', '8');
  await pressed(m.page, 'Velocidad de animación', 'Mínima');
  await m.page.click('.lobby__go');
  await waitTurn(m.page);
  await m.page.waitForTimeout(300);
  await m.page.screenshot({ path: path.join(DIST, 'app-9max-m.png') });
  check(await m.page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), '9 jugadores móvil sin scroll horizontal');
  check(m.errors.length === 0, 'sin errores de consola (' + m.errors.length + ')');
  await m.ctx.close();

  console.log('Modo examen');
  const e = await open(browser, { width: 1440, height: 900 });
  await pressed(e.page, 'Ayuda del coach', 'Examen');
  await pressed(e.page, 'Velocidad de animación', 'Mínima');
  await e.page.click('.lobby__go');
  await waitTurn(e.page);
  check(await e.page.evaluate(() => /examen/i.test(document.querySelector('.coach').textContent) && !document.querySelector('.cam')), 'examen: sin panel de ayuda');
  await e.page.click('.abar__call');
  await e.page.waitForTimeout(300);
  check(await e.page.evaluate(() => !document.querySelector('.verdict') || document.querySelector('.verdict').hidden), 'examen: sin aviso de óptima');
  await e.ctx.close();

  console.log('Reanudar torneo guardado');
  const r = await open(browser, { width: 1440, height: 900 });
  await r.page.click('.diff[data-d="principiante"]');
  await pressed(r.page, 'Número de rivales', '3');
  await pressed(r.page, 'Velocidad de animación', 'Mínima');
  await r.page.click('.lobby__go');
  let saved = false;
  for (let i = 0; i < 30 && !saved; i++) {
    await waitTurn(r.page);
    if (await r.page.evaluate(() => !!document.querySelector('.endcard'))) break;
    const st = await r.page.evaluate(() => !document.querySelector('.abar__act:nth-child(1)').disabled);
    await r.page.click(st ? '.abar__act:nth-child(1)' : '.abar__call');
    await r.page.waitForTimeout(250);
    saved = await r.page.evaluate(() => !!localStorage.getItem('mf.progress'));
  }
  check(saved, 'se guarda el progreso al terminar una mano');
  await r.page.reload();
  await r.page.waitForTimeout(500);
  check(await r.page.evaluate(() => !document.querySelector('.lobby__resume').hidden), 'el lobby ofrece reanudar');
  await r.page.screenshot({ path: path.join(DIST, 'app-resume.png') });
  await r.page.click('.lobby__resume .btn--primary');
  await waitTurn(r.page);
  check(await r.page.evaluate(() => !document.querySelector('#view-table').hidden && document.querySelectorAll('#view-table .seat').length === 4), 'reanudar devuelve a la mesa con 4 jugadores');
  check(r.errors.length === 0, 'sin errores de consola (' + r.errors.length + ')');
  r.errors.forEach((x) => console.log('   ', x));
  await r.ctx.close();

  await browser.close();
  console.log(failures ? failures + ' comprobación(es) fallida(s)' : 'todo correcto');
  process.exit(failures ? 1 : 0);
})().catch((err) => { console.error(err); process.exit(1); });
