// Persistencia en la nube con un window.claude simulado (db + user), sobre dist/preview.html y todos los módulos reales.
//   node build.js && node test/ui-cloud.js
// El db simulado vive en localStorage ('mock.cloud') para sobrevivir a las recargas, igual que la nube sobrevive a la página.
//   1) La app detecta la nube (indicador «Guardado en tu cuenta»).
//   2) Un torneo abandonado se guarda en data/users/<uid>/profile/tournaments/<id>.
//   3) Se borra la copia local de informes, se recarga y Estadísticas lee el torneo desde la nube.
//   4) «Borrar historial» vacía también la nube.
//   5) Sin nube (window.claude sin db) el indicador dice «este navegador» y todo sigue funcionando.
const H = require('./ui-helpers.js');
const { chromium, EXE, open, check, noHScroll, pressed, goTo, playTournament } = H;

const MOCK_CLAUDE = `(() => {
  const KEY = 'mock.cloud';
  const load = () => { try { return JSON.parse(localStorage.getItem(KEY) || '{}'); } catch (e) { return {}; } };
  const save = (d) => localStorage.setItem(KEY, JSON.stringify(d));
  const last = (p) => p.split('/').pop();
  const doc = (p) => ({
    id: last(p), path: p,
    async get() { const d = load()[p]; return { id: last(p), exists: d !== undefined, data: () => d }; },
    async set(data) { const d = load(); d[p] = JSON.parse(JSON.stringify(data)); save(d); },
    async delete() { const d = load(); delete d[p]; save(d); },
    collection: (name) => col(p + '/' + name),
  });
  const col = (p) => ({
    path: p,
    doc: (id) => doc(p + '/' + id),
    async get() {
      const d = load();
      const docs = Object.keys(d).filter((k) => k.startsWith(p + '/') && !k.slice(p.length + 1).includes('/')).map((k) => ({ id: last(k), exists: true, data: () => d[k] }));
      return { docs, size: docs.length, empty: !docs.length };
    },
  });
  const db = { doc, collection: col };
  window.claude = { use: async (name) => (name === 'db' ? db : name === 'user' ? { id: async () => 'u_test1' } : null) };
})();`;
// Nube que retira el permiso al guardar: el indicador del raíl debe dejar de decir «Guardado en tu cuenta»
const REVOKED_CLAUDE = `(() => {
  const err = () => Object.assign(new Error('revoked'), { code: 'revoked' });
  const doc = (p) => ({ id: p.split('/').pop(), async get() { return { exists: false, data: () => undefined }; }, async set() { throw err(); }, async delete() { throw err(); }, collection: () => col(p) });
  const col = (p) => ({ doc: (id) => doc(p + '/' + id), async get() { return { docs: [], size: 0, empty: true }; } });
  window.claude = { use: async (name) => (name === 'db' ? { doc, collection: col } : name === 'user' ? { id: async () => 'u_test2' } : null) };
})();`;
// Visor sin capacidades: use() resuelve null para todo
const NO_CLOUD = 'window.claude = { use: async () => null };';

const cloudDocs = (page) => page.evaluate(() => Object.keys(JSON.parse(localStorage.getItem('mock.cloud') || '{}')));
const storeText = (page) => page.evaluate(() => document.querySelector('#rail-store').innerText.replace(/\s+/g, ' ').trim());

// Un torneo corto y prudente que se abandona: genera un informe real
async function playAndAbandon(page) {
  await page.click('.diff[data-d="principiante"]');
  await pressed(page, 'Número de rivales', '2');
  await pressed(page, 'Velocidad de animación', 'Mínima');
  await page.click('.lobby__go');
  await page.waitForSelector('#view-table .seat', { timeout: 8000 });
  const play = await playTournament(page, { maxDecisions: 3, nit: true });
  check(play.decisions >= 2 && !play.ended, 'se juegan ' + play.decisions + ' decisiones sin que acabe el torneo');
  await page.click('.tbar__quit');
  await page.waitForSelector('.modal', { timeout: 4000 });
  await page.click('.modal .btn--fold');
  await page.waitForSelector('#view-report .vw-hero', { timeout: 8000 });
}

(async () => {
  const browser = await chromium.launch({ executablePath: EXE });
  const t0 = Date.now();

  console.log('Con nube simulada');
  const c = await open(browser, { width: 1440, height: 900 }, MOCK_CLAUDE);
  const { page } = c;
  await page.waitForSelector('#rail-store.is-cloud', { timeout: 8000 }).catch(() => {});
  check(/tu cuenta/i.test(await storeText(page)), 'el indicador dice «Guardado en tu cuenta» (' + (await storeText(page)) + ')');
  await playAndAbandon(page);
  await page.waitForTimeout(500);
  const docs = await cloudDocs(page);
  const tdocs = docs.filter((d) => /\/profile\/tournaments\//.test(d));
  check(tdocs.length === 1 && /^data\/users\/u_test1\/profile\/tournaments\/[A-Za-z0-9_\-.~:@+]+$/.test(tdocs[0]), 'el informe está en la nube en data/users/<uid>/profile/tournaments/<id> (' + docs.join(', ') + ')');
  check(docs.some((d) => /\/profile\/replays\//.test(d)), 'la repetición del torneo también está en la nube');
  const saved = await page.evaluate(() => { const d = JSON.parse(localStorage.getItem('mock.cloud') || '{}'); const k = Object.keys(d).find((x) => x.includes('/tournaments/')); return k ? { score: d[k].score, abandoned: d[k].abandoned, id: d[k].id, size: JSON.stringify(d[k]).length } : null; });
  check(saved && Number.isInteger(saved.score) && saved.abandoned === true && saved.size < 262144, 'el documento es el informe completo y cabe en 256 KiB (' + (saved && saved.size) + ' bytes)');

  // La copia local desaparece (otro dispositivo, navegador nuevo): los datos tienen que volver de la nube
  await page.evaluate(() => localStorage.removeItem('mf.reports'));
  await page.reload();
  await page.waitForSelector('#rail-store.is-cloud', { timeout: 8000 }).catch(() => {});
  await goTo(page, 'Estadísticas');
  await page.waitForSelector('#view-stats .vw-hist', { timeout: 8000 }).catch(() => {});
  const rows = await page.evaluate(() => document.querySelectorAll('#view-stats .vw-hist li').length);
  check(rows === 1, 'tras perder la copia local, Estadísticas muestra el torneo desde la nube (filas: ' + rows + ')');
  check(/tu cuenta/i.test(await page.evaluate(() => document.querySelector('#view-stats').innerText)) || /tu cuenta/i.test(await storeText(page)), 'la vista indica que se guarda en la cuenta');
  check(await noHScroll(page), 'Estadísticas sin scroll horizontal');

  // Borrar historial: confirmación y vaciado de nube y copia local
  await page.click('#view-stats button:has-text("Borrar historial")');
  await page.waitForSelector('.modal', { timeout: 4000 });
  await page.click('.modal .btn--fold');
  await page.waitForTimeout(600);
  check((await cloudDocs(page)).length === 0, 'borrar el historial vacía la nube');
  check(await page.evaluate(() => !JSON.parse(localStorage.getItem('mf.reports') || '[]').length), 'borrar el historial vacía la copia local');
  check(await page.evaluate(() => !!document.querySelector('#view-stats .vw-emptystats')), 'Estadísticas vuelve al estado vacío');
  await page.reload();
  await goTo(page, 'Estadísticas');
  await page.waitForTimeout(400);
  check(await page.evaluate(() => !!document.querySelector('#view-stats .vw-emptystats')), 'tras recargar sigue vacío (no reaparece desde ningún sitio)');
  check(c.errors.length === 0, '0 errores de consola o de página (' + c.errors.length + ')');
  c.errors.forEach((e) => console.log('        ' + e));
  await c.ctx.close();

  console.log('Sin nube (use() resuelve null)');
  const n = await open(browser, { width: 1440, height: 900 }, NO_CLOUD);
  await n.page.waitForTimeout(600);
  check(/navegador/i.test(await storeText(n.page)), 'el indicador dice «Guardado en este navegador» (' + (await storeText(n.page)) + ')');
  await playAndAbandon(n.page);
  await goTo(n.page, 'Estadísticas');
  await n.page.waitForSelector('#view-stats .vw-hist', { timeout: 8000 }).catch(() => {});
  check(await n.page.evaluate(() => document.querySelectorAll('#view-stats .vw-hist li').length === 1), 'con solo almacenamiento local, Estadísticas muestra el torneo');
  check(n.errors.length === 0, '0 errores de consola o de página (' + n.errors.length + ')');
  n.errors.forEach((e) => console.log('        ' + e));
  await n.ctx.close();

  console.log('Permiso de la nube retirado al guardar');
  const r = await open(browser, { width: 1440, height: 900 }, REVOKED_CLAUDE);
  await r.page.waitForSelector('#rail-store.is-cloud', { timeout: 8000 }).catch(() => {});
  check(/tu cuenta/i.test(await storeText(r.page)), 'arranca con nube (' + (await storeText(r.page)) + ')');
  await playAndAbandon(r.page);
  await r.page.waitForTimeout(600);
  check(/navegador/i.test(await storeText(r.page)), 'al perder el permiso el indicador pasa a «Guardado en este navegador» (' + (await storeText(r.page)) + ')');
  check(await r.page.evaluate(() => JSON.parse(localStorage.getItem('mf.reports') || '[]').length === 1), 'el informe sigue guardado en el navegador');
  check(r.errors.length === 0, '0 errores de consola o de página (' + r.errors.length + ')');
  await r.ctx.close();

  await browser.close();
  console.log('\n' + (H.failures() ? H.failures() + ' comprobación(es) fallida(s)' : 'ui-cloud OK: todo correcto') + ' (' + ((Date.now() - t0) / 1000).toFixed(0) + ' s)');
  process.exit(H.failures() ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
