// Prueba visual y funcional de src/views.js: build -> dist/preview.html en Chromium headless -> render con fixtures -> capturas dist/views-*.png.
// Uso: node test/views-preview.js   (requiere node build.js, que este script ejecuta; fixtures: node test/make-fixtures.js)
const { chromium } = require('playwright-core');
const { execFileSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const DIST = path.join(ROOT, 'dist');
const EXE = process.env.CHROMIUM_PATH || process.env.HOME + '/Library/Caches/ms-playwright/chromium_headless_shell-1223/chrome-headless-shell-mac-arm64/chrome-headless-shell';
const fx = (f) => JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', f), 'utf8'));
const REPORTS = [1, 2, 3, 4].map((i) => fx(`report-${i}.json`));
const GLOBAL = fx('global.json');
const SIZES = [{ name: '1440', width: 1440, height: 900 }, { name: '390', width: 390, height: 844 }];

let failures = 0;
const check = (ok, msg) => { console.log((ok ? '  ok    ' : '  FALLA ') + msg); if (!ok) failures++; };
const near = (x, target, tol) => Math.abs(x - target) <= tol;
const parsePct = (txt) => parseFloat(txt.replace('%', '').replace(',', '.'));

(async () => {
  execFileSync('node', [path.join(ROOT, 'build.js')], { stdio: 'inherit' });
  const browser = await chromium.launch({ executablePath: EXE });
  const errors = [];
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text()); });
  await page.goto('file://' + path.join(DIST, 'preview.html'));
  await page.waitForTimeout(600);

  // Prepara la página: sin app.js, muestra la sección a mano; si coach.js aún no existe, aggregate sale del fixture
  await page.evaluate(({ GLOBAL }) => {
    window.__calls = [];
    if (!PK.Coach) PK.Coach = { aggregate: (list) => Object.assign({}, GLOBAL, { tournaments: list.length, trend: GLOBAL.trend.slice(0, list.length) }), LEAKS: {} };
    window.__show = (id) => {
      for (const sec of document.querySelectorAll('#stage > section')) sec.hidden = sec.id !== id;
      return document.getElementById(id);
    };
  }, { GLOBAL });
  await page.evaluate(() => document.fonts.ready);

  const shot = async (name, size, opts = {}) => {
    await page.setViewportSize({ width: size.width, height: size.height });
    await page.waitForTimeout(350);
    await page.screenshot({ path: path.join(DIST, `views-${name}-${size.name}.png`), fullPage: opts.fullPage !== false });
  };
  const overflow = async (label, size) => {
    const w = await page.evaluate(() => ({ doc: document.documentElement.scrollWidth, win: window.innerWidth }));
    check(w.doc <= w.win, `${label} a ${size.name}px sin scroll horizontal (${w.doc} <= ${w.win})`);
  };

  // ---------- Informes ----------
  console.log('Informes');
  for (let i = 0; i < REPORTS.length; i++) {
    await page.evaluate(({ r, i, GLOBAL }) => {
      const el = window.__show('view-report');
      PK.Views.renderReport(el, r, {
        global: i === 0 ? GLOBAL : undefined,
        onPlayAgain: () => window.__calls.push('again'), onStats: () => window.__calls.push('stats'),
      });
    }, { r: REPORTS[i], i, GLOBAL });
    for (const size of SIZES) {
      await shot(`report-${i + 1}`, size);
      await overflow(`informe ${i + 1}`, size);
    }
  }
  // Las tipografías web se descargan al usarse: se comprueba tras pintar un informe
  const fontsOk = await page.evaluate(async () => { await document.fonts.ready; return document.fonts.check('800 20px "Big Shoulders Display"') && document.fonts.check('500 16px "Barlow"'); });
  console.log(fontsOk ? '  Tipografías web cargadas' : '  AVISO: las tipografías web no se han cargado (¿sin red?); las capturas usan las de reserva');
  await page.setViewportSize({ width: 1440, height: 900 });
  const heroTxt = await page.evaluate(() => document.querySelector('.vw-hero').innerText.replace(/\s+/g, ' '));
  check(/Puesto final/i.test(heroTxt) && /2º de 3/i.test(heroTxt.replace(/\s*º\s*/, 'º ').replace(/(\d)º DE/i, '$1º de')) && /Abandonaste/.test(heroTxt), `cabecera del informe 4: puesto 2º de 3 y abandonado (${heroTxt.slice(0, 120)})`);
  await page.evaluate(({ r }) => PK.Views.renderReport(document.getElementById('view-report'), r, { onPlayAgain: () => window.__calls.push('again'), onStats: () => window.__calls.push('stats') }), { r: REPORTS[0] });
  const counts = await page.evaluate(() => ({
    sections: document.querySelectorAll('.vw-sec').length, mistakes: document.querySelectorAll('.vw-dec--miss').length, best: document.querySelectorAll('.vw-dec--best').length,
    evRows: document.querySelectorAll('.vw-ev__row').length, gauges: document.querySelectorAll('.vw-gauge').length, opps: document.querySelectorAll('.vw-opp').length,
    cards: document.querySelectorAll('.vw-dec--miss .pk-card').length, tag: document.querySelectorAll('.vw-tag--best').length,
  }));
  check(counts.mistakes === 5 && counts.best === 3, `informe 1: 5 errores caros y 3 mejores jugadas (${counts.mistakes}/${counts.best})`);
  check(counts.gauges === 4 && counts.opps === 6, `informe 1: 4 medidores de estilo y 6 filas de clasificación (${counts.gauges}/${counts.opps})`);
  const expectedCards = REPORTS[0].topMistakes.reduce((a, d) => a + d.hole.length + d.board.length, 0);
  check(counts.cards === expectedCards, `errores con sus cartas reales: ${counts.cards} cartas pintadas, ${expectedCards} esperadas`);
  check(counts.tag === 8, `una barra "Óptima" por decisión (${counts.tag})`);
  await page.click('.vw-actions .btn--primary'); await page.click('.vw-actions .btn--ghost');
  const calls = await page.evaluate(() => window.__calls.slice());
  check(calls.includes('again') && calls.includes('stats'), 'botones Jugar otro y Ver estadísticas llaman a sus callbacks');
  // Tolerancia: informe mínimo y vacío
  await page.evaluate(() => {
    const el = document.getElementById('view-report');
    PK.Views.renderReport(el, { place: 1, numPlayers: 2, score: 91, decisions: 10 }, {});
    PK.Views.renderReport(el, null, {});
  });
  check(await page.evaluate(() => !!document.querySelector('.vw-empty')), 'informe vacío y informe mínimo se renderizan sin errores');
  await shot('report-vacio', SIZES[0]);
  await page.evaluate(() => PK.Views.renderReport(document.getElementById('view-report'), { place: 2, numPlayers: 6, score: 91, grade: { letter: 'A+', verdict: 'Prueba' }, accuracy: 91, decisions: 10, correct: 9, leaks: [{ key: 'x', count: 1, evLossBB: 1 }], topMistakes: [{ hole: [50, 51], board: [], chosen: { label: 'Pagar', type: 'call' }, bestLabel: 'Subir', evLossBB: 1 }] }, {}));
  check(await page.evaluate(() => !!document.querySelector('.vw-dec')), 'informe con campos a medias (grade como objeto, sin opciones) también se pinta');

  // ---------- Estadísticas ----------
  console.log('Estadísticas');
  await page.evaluate(({ reports }) => {
    PK.Views.renderStats(window.__show('view-stats'), reports, { storeMode: 'cloud', onOpenReport: (r) => window.__calls.push('open:' + r.id), onNewTournament: () => window.__calls.push('new'), onClear: () => window.__calls.push('clear') });
  }, { reports: REPORTS });
  for (const size of SIZES) { await shot('stats', size); await overflow('estadísticas', size); }
  await page.setViewportSize({ width: 1440, height: 900 });
  const st = await page.evaluate(() => ({ ticks: document.querySelectorAll('.vw-ticker--stats .vw-tick').length, rows: document.querySelectorAll('.vw-hrow').length, charts: document.querySelectorAll('.vw-chart svg').length, tbl: document.querySelectorAll('.vw-table tbody tr').length }));
  check(st.ticks === 8 && st.rows === 4 && st.charts === 2 && st.tbl === 4, `estadísticas: 8 KPIs, 4 filas de historial, 2 gráficos, 4 dificultades (${JSON.stringify(st)})`);
  await page.click('.vw-hrow');
  await page.click('.vw-head .btn--primary');
  await page.click('.vw-actions--end .btn');
  await page.click('#modal-root .btn--fold');
  const c2 = await page.evaluate(() => window.__calls.slice());
  check(c2.some((c) => c.startsWith('open:')) && c2.includes('new') && c2.includes('clear'), 'historial, Nuevo torneo y Borrar historial (con confirmación) llaman a sus callbacks');
  await page.evaluate(({ reports }) => PK.Views.renderStats(window.__show('view-stats'), [reports[0]], { storeMode: 'local' }), { reports: REPORTS });
  check(await page.evaluate(() => /dos torneos/.test(document.querySelector('.vw-statsview').innerText)), 'con un solo torneo se avisa de que hace falta otro para la tendencia');
  await shot('stats-uno', SIZES[0]);
  await page.evaluate(() => PK.Views.renderStats(window.__show('view-stats'), [], { storeMode: 'local', onNewTournament: () => window.__calls.push('new0') }));
  for (const size of SIZES) { await shot('stats-vacio', size); await overflow('estadísticas vacías', size); }
  check(await page.evaluate(() => !!document.querySelector('.vw-emptystats')), 'estado vacío de estadísticas');

  // ---------- Herramientas ----------
  console.log('Herramientas');
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.evaluate(() => PK.Views.renderTools(window.__show('view-tools')));
  const tab = async (key) => { await page.click(`#vw-tab-${key}`); await page.waitForTimeout(80); };
  const key = (c) => page.click(`.vw-key[data-card="${c}"]`);
  const card = (s) => page.evaluate((x) => PK.Engine.parseCard(x), s);
  const E = {
    pick: async (s) => key(await card(s)),
    clear: async () => { await page.click('.vw-tabpanel .vw-picker__tools .btn--ghost'); },
  };

  // Equity: AA contra una mano al azar ~85 %
  await tab('equity');
  for (const size of SIZES) { await shot('tools-equity', size); await overflow('herramienta Equity', size); }
  await page.setViewportSize({ width: 1440, height: 900 });
  await E.clear(); await E.pick('As'); await E.pick('Ah');
  let eq = parsePct(await page.textContent('.vw-cam__n'));
  check(near(eq, 85.2, 1.2), `equity AA vs mano al azar ~85 % (${eq})`);
  await E.pick('2c'); await E.pick('7d'); await E.pick('9h');   // flop seco
  eq = parsePct(await page.textContent('.vw-cam__n'));
  check(near(eq, 85.5, 1.2), `equity AA en el flop 2c 7d 9h ~85,5 % (${eq})`);
  await page.click('.vw-controls .seg button:nth-child(3)');   // 3 rivales
  const eq3 = parsePct(await page.textContent('.vw-cam__n'));
  check(eq3 < eq, `más rivales bajan el equity (${eq3} < ${eq})`);
  await E.pick('As');   // pulsar una carta elegida la quita: la mano queda incompleta
  check(await page.evaluate(() => !!document.querySelector('.vw-ghostout')), 'con la mano incompleta se pide elegir cartas');
  await E.pick('As');

  // Outs y pot odds: 9 outs en el flop ~35 %
  await tab('outs');
  for (const size of SIZES) { await shot('tools-outs', size); await overflow('herramienta Outs', size); }
  await page.setViewportSize({ width: 1440, height: 900 });
  const outsInfo = async () => page.evaluate(() => [...document.querySelectorAll('.vw-bigstat .big-num')].map((n) => n.textContent));
  let [need, mine] = await outsInfo();
  check(near(parsePct(need), 25, 0.1), `equity necesaria con bote 300 y pago 100 = 25 % (${need})`);
  check(near(parsePct(mine), 35, 0.2), `9 outs en el flop, hasta el river ~35 % (${mine})`);
  const verdict = await page.textContent('.vw-verdictbox strong');
  check(/rentable/i.test(verdict), `veredicto: ${verdict}`);
  await page.click('.vw-chip[data-outs="4"]');
  [need, mine] = await outsInfo();
  check(near(parsePct(mine), 16.5, 0.3), `gutshot (4 outs) ~16,5 % (${mine})`);
  check(/no compensa/i.test(await page.textContent('.vw-verdictbox strong')), 'con 4 outs pagar no compensa');
  // Contar con mis cartas
  await page.evaluate(() => [...document.querySelectorAll('.vw-tabpanel .seg button')].find((b) => /Contar/.test(b.textContent)).click());
  await E.pick('Ah'); await E.pick('Kh'); await E.pick('2h'); await E.pick('7h'); await E.pick('Qc');
  const outCount = await page.textContent('.vw-outcards p b');
  check(/15 outs/.test(outCount), `Ah Kh en 2h 7h Qc: 15 outs (${outCount})`);
  await shot('tools-outs-cartas', SIZES[0]);
  await shot('tools-outs-cartas', SIZES[1]);
  await overflow('Outs con cartas', SIZES[1]);

  // Mano contra mano: AA contra KK ~82/18
  await page.setViewportSize({ width: 1440, height: 900 });
  await tab('h2h');
  const h2h = async () => page.evaluate(() => [...document.querySelectorAll('.vw-versus__eq')].map((n) => n.textContent));
  await page.evaluate(() => [...document.querySelectorAll('.vw-chip')].find((b) => /Reyes contra ases/.test(b.textContent)).click());
  let [a, b] = await h2h();
  check(near(parsePct(a), 18, 1.5) && near(parsePct(b), 82, 1.5), `Reyes vs Ases: KK ${a} / AA ${b} (esperado ~18/82)`);
  for (const size of SIZES) { await shot('tools-h2h', size); await overflow('herramienta Mano contra mano', size); }
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.evaluate(() => [...document.querySelectorAll('.vw-chip')].find((b) => /Moneda/.test(b.textContent)).click());
  [a, b] = await h2h();
  check(near(parsePct(a) + parsePct(b), 100, 1.2) && parsePct(a) > 50, `QQ vs AKo: QQ favorita (${a} / ${b})`);
  await E.pick('2s'); await E.pick('7d'); await E.pick('9c'); // flop: cuenta exacta
  check(/exacta/i.test(await page.textContent('.vw-out')), 'con flop la cuenta es exacta');

  // Rangos
  await tab('ranges');
  for (const size of SIZES) { await shot('tools-ranges', size); await overflow('herramienta Rangos', size); }
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.evaluate(() => [...document.querySelectorAll('.vw-tabpanel .seg button')].find((b) => /^UTG/.test(b.textContent)).click());
  const inCount = await page.evaluate(() => document.querySelectorAll('.vw-cell.is-in').length);
  const expected = await page.evaluate(() => PK.Engine.rangeClasses(0.12).length);
  check(inCount === expected && inCount > 15, `UTG 12 %: ${inCount} clases coloreadas (esperadas ${expected})`);
  const sum = await page.textContent('.vw-rangesum');
  check(/^1[12],\d\s%\sde las manos/.test(sum), `resumen del rango UTG: ${sum}`);
  await page.hover('.vw-cell[data-cls="AKs"]');
  check(/AKs/.test(await page.textContent('.vw-inspect__cls')) && /6\d,\d\s%/.test(await page.textContent('.vw-inspect__rows')), 'el inspector muestra AKs con su equity');
  await page.click('.vw-split--ranges .btn:not(.btn--ghost):not(.btn--sm)');
  check(await page.evaluate(() => document.getElementById('vw-tab-equity').getAttribute('aria-selected') === 'true'), '"Usar este rango en Equity" cambia de pestaña');
  check(await page.evaluate(() => /top 12 %/.test(document.querySelector('.vw-out').innerText)), 'el equity usa el rango top 12 %');

  // Sizing
  await tab('sizing');
  for (const size of SIZES) { await shot('tools-sizing', size); await overflow('herramienta Sizing', size); }
  await page.setViewportSize({ width: 1440, height: 900 });
  const rows = async () => page.evaluate(() => [...document.querySelectorAll('.vw-table--sizing tbody tr')].map((tr) => tr.innerText.replace(/\s+/g, ' ').toLowerCase()));
  let row = await rows();
  check(/^100\s%\s300\s33,3\s%\s2,0 a 1\s50,0\s%\s/.test(row[4]), `100 % del bote de 300: rival necesita 33,3 %, cuota 2 a 1, farol 50 % (${row[4]})`);
  check(/^50\s%\s150\s25,0\s%\s3,0 a 1\s33,3\s%\s/.test(row[1]), `50 % del bote: rival necesita 25 % y farol 33,3 % (${row[1]})`);
  check(!row.some((r) => /all-in/.test(r)), 'con stack 1.500 ningún tamaño es all-in');
  const spr = await page.textContent('.vw-spr__n');
  check(spr === '5,0', `SPR = 1.500 / 300 = ${spr}`);
  await page.fill('.vw-tabpanel input[type=number] >> nth=1', '250');
  row = await rows();
  check(/all-in/.test(row[4]) && /all-in/.test(row[5]) && !/all-in/.test(row[3]), `con stack 250 el 100 % y el 150 % son all-in, el 75 % no (${row[3]} | ${row[4]})`);

  // Navegación por teclado de las pestañas
  await page.focus('#vw-tab-sizing');
  await page.keyboard.press('ArrowRight');
  check(await page.evaluate(() => document.getElementById('vw-tab-equity').getAttribute('aria-selected') === 'true'), 'flechas del teclado cambian de pestaña');

  // Anchos intermedios y móvil pequeño: solo se vigila que no haya scroll horizontal
  console.log('Anchos intermedios');
  for (const width of [320, 768, 1024]) {
    const size = { name: String(width), width, height: 800 };
    await page.setViewportSize({ width, height: 800 });
    await page.evaluate(({ r, reports }) => {
      PK.Views.renderReport(window.__show('view-report'), r, {});
      PK.Views.renderStats(document.getElementById('view-stats'), reports, { storeMode: 'cloud' });
    }, { r: REPORTS[2], reports: REPORTS });
    await page.evaluate(() => window.__show('view-report'));
    await overflow('informe', size);
    await page.evaluate(() => window.__show('view-stats'));
    await overflow('estadísticas', size);
    await page.evaluate(() => window.__show('view-tools'));
    for (const k of ['equity', 'outs', 'h2h', 'ranges', 'sizing']) { await tab(k); await overflow('herramienta ' + k, size); }
  }

  // Integración con app.js (si existe): las rutas pintan las vistas sin pasar por el stub
  console.log('Integración con la app');
  const appPage = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  appPage.on('pageerror', (e) => errors.push('pageerror(app): ' + e.message));
  appPage.on('console', (m) => { if (m.type() === 'error') errors.push('console(app): ' + m.text()); });
  await appPage.goto('file://' + path.join(DIST, 'preview.html') + '#herramientas');
  await appPage.waitForTimeout(700);
  const hasApp = await appPage.evaluate(() => !!(window.PK && PK.App));
  if (hasApp) {
    check(await appPage.evaluate(() => !!document.querySelector('#view-tools .vw-tools') && !document.getElementById('view-tools').hidden), 'la ruta #herramientas muestra las herramientas dentro de la app');
    await appPage.evaluate(() => { location.hash = '#estadisticas'; });
    await appPage.waitForTimeout(300);
    check(await appPage.evaluate(() => !!document.querySelector('#view-stats .vw')), 'la ruta #estadisticas pinta la vista (estado vacío o datos)');
    await appPage.screenshot({ path: path.join(DIST, 'views-app-stats-1440.png') });
  } else console.log('  (app.js no cargado: se omite)');
  await appPage.close();

  console.log(errors.length ? 'Errores de consola:\n' + errors.join('\n') : 'Sin errores de consola');
  if (errors.length) failures++;
  await browser.close();
  console.log(failures ? `\n${failures} comprobaciones fallidas` : '\nTodo correcto');
  process.exit(failures ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
