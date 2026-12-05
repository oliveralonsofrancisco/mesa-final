// Utilidades compartidas por las pruebas de interfaz (ui-play.js, ui-cloud.js): navegador, esperas y política del héroe.
const { chromium } = require('playwright-core');
const path = require('path');
const EXE = process.env.CHROMIUM_PATH || process.env.HOME + '/Library/Caches/ms-playwright/chromium_headless_shell-1223/chrome-headless-shell-mac-arm64/chrome-headless-shell';
const DIST = path.join(__dirname, '..', 'dist');
const URL = 'file://' + path.join(DIST, 'preview.html');

let seed = Number(process.env.SEED) || 20260512;
const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296);
let failures = 0;
const check = (ok, msg) => { console.log((ok ? '  ok    ' : '  FALLO ') + msg); if (!ok) failures++; return ok; };

// initScript: código que se ejecuta antes que la página (p. ej. para simular window.claude)
async function open(browser, viewport, initScript) {
  const ctx = await browser.newContext({ viewport, deviceScaleFactor: Number(process.env.DPR) || 1 });
  if (initScript) await ctx.addInitScript(initScript);
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
  // Las fuentes de Google pueden no cargar sin red: no es un fallo de la app
  page.on('console', (m) => { if (m.type() === 'error' && !/fonts\.g|ERR_|Failed to load resource/.test(m.text())) errors.push('console: ' + m.text()); });
  await page.goto(URL);
  await page.waitForSelector('.diff', { timeout: 10000 });
  return { page, errors, ctx };
}

// ---------- Utilidades de página ----------
const noHScroll = (page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
const shot = (page, name, full) => page.screenshot({ path: path.join(DIST, 'int-' + name + '.png'), fullPage: !!full });
const pressed = (page, group, text) => page.click(`[aria-label="${group}"] button:has-text("${text}")`);
const route = (page) => page.evaluate(() => location.hash);
const textOf = (page, sel) => page.evaluate((s) => (document.querySelector(s) || {}).innerText || '', sel);
// Texto de interfaz roto: valores sin resolver que se cuelan como texto
const BROKEN = /\bNaN\b|undefined|\[object|\bnull\b|Infinity/;

async function goTo(page, label) {
  await page.click(`#rail .rail__item:has-text("${label}")`);
  await page.waitForTimeout(250);
}

// Espera hasta que le toque al héroe ('turn'), acabe el torneo ('end') o, si el héroe se ha retirado, haya que avanzar ('watch')
async function waitState(page, timeout = 90000) {
  await page.waitForFunction(() => {
    if (document.querySelector('.endcard')) return true;
    const a = document.querySelector('.abar');
    return !!a && !a.classList.contains('is-wait');
  }, null, { timeout });
  return page.evaluate(() => {
    if (document.querySelector('.endcard')) return 'end';
    return document.querySelector('.abar').classList.contains('is-watch') ? 'watch' : 'turn';
  });
}

// Juega una decisión con botones legales. Al principio es prudente (para que el torneo dure unas cuantas manos) y
// con el tiempo sube la probabilidad de subir / ir all-in para que acabe.
// nit = true: se retira ante cualquier apuesta y pasa gratis (el héroe no cae en unas pocas manos).
async function playDecision(page, n, nit) {
  const aggression = Math.min(0.5, n / 60), early = n < 5;
  const s = await page.evaluate(() => ({
    fold: !document.querySelector('.abar__act:nth-child(1)').disabled,
    raise: !document.querySelector('.abar__raise').disabled,
    compact: window.matchMedia('(max-width: 760px)').matches,
  }));
  if (nit) {
    if (s.fold) { await page.click('.abar__act:nth-child(1)'); return 'fold'; }
    await page.click('.abar__call');
    return 'call';
  }
  const r = rnd();
  const allin = s.raise && !early && r < 0.12 + 0.5 * aggression;
  const raise = s.raise && !allin && r < 0.35 + 0.5 * aggression;
  if (allin || raise) {
    if (s.compact) await page.click('.abar__raise'); // en móvil el primer toque abre el deslizador
    if (allin) await page.click('.abar__q.is-allin');
    else {
      const sizes = await page.$$('.abar__q:not(.is-allin)');
      if (sizes.length) await sizes[Math.floor(rnd() * sizes.length)].click();
    }
    await page.click('.abar__raise');
    return allin ? 'allin' : 'raise';
  }
  if (s.fold && r > (early ? 0.75 : 0.9)) { await page.click('.abar__act:nth-child(1)'); return 'fold'; }
  await page.click('.abar__call');
  return 'call';
}

// Juega hasta que acabe el torneo (o hasta maxDecisions si se indica). Devuelve el resumen de lo jugado.
async function playTournament(page, o) {
  const res = { decisions: 0, kinds: {}, ended: false };
  const t0 = Date.now();
  let shotTable = false;
  while (Date.now() - t0 < (o.timeout || 300000)) {
    const st = await waitState(page, 90000);
    if (st === 'end') { res.ended = true; break; }
    if (st === 'watch') { await page.click('.abar__advance:not([hidden])').catch(() => {}); await page.waitForTimeout(80); continue; }
    if (o.maxDecisions && res.decisions >= o.maxDecisions) break;
    await page.waitForTimeout(150); // deja que pinte el análisis del coach
    if (o.shots && !shotTable && res.decisions >= 2) {
      const board = await page.evaluate(() => document.querySelectorAll('.tbl__board .pk-card:not(.is-ghost)').length);
      if (board >= 3) { await shot(page, 'mesa-' + o.shots); shotTable = true; }
    }
    let kind;
    try { kind = await playDecision(page, res.decisions, o.nit); } catch (e) {
      // El torneo puede acabar justo mientras se pulsa (p. ej. un rival se queda sin fichas): no es un fallo
      if (await page.evaluate(() => !!document.querySelector('.endcard'))) { res.ended = true; break; }
      const dump = await page.evaluate(() => ({ abar: document.querySelector('.abar').className, hash: location.hash, end: !!document.querySelector('.endcard') }));
      throw new Error('fallo al jugar la decisión ' + (res.decisions + 1) + ' ' + JSON.stringify(dump) + ': ' + e.message.split('\n')[0]);
    }
    res.kinds[kind] = (res.kinds[kind] || 0) + 1;
    res.decisions++;
    await page.waitForTimeout(40);
  }
  return res;
}


module.exports = { chromium, EXE, DIST, open, check, failures: () => failures, noHScroll, shot, pressed, route, textOf, BROKEN, goTo, waitState, playDecision, playTournament };
