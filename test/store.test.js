// node test/store.test.js — PK.Store con mocks en memoria de window.claude (db + user) y localStorage
const assert = require('assert');
const path = require('path');

let groups = 0;
const tests = [];
const t = (name, fn) => tests.push([name, fn]);

// ---------- Mocks ----------
function makeLocalStorage(limitBytes) {
  const data = new Map();
  const size = () => [...data].reduce((s, [k, v]) => s + k.length + v.length, 0);
  return {
    data,
    getItem: (k) => (data.has(k) ? data.get(k) : null),
    setItem(k, v) {
      v = String(v);
      const next = size() - (data.has(k) ? k.length + data.get(k).length : 0) + k.length + v.length;
      if (limitBytes && next > limitBytes) { const e = new Error('The quota has been exceeded.'); e.name = 'QuotaExceededError'; throw e; }
      data.set(k, v);
    },
    removeItem: (k) => { data.delete(k); },
  };
}

// db mínimo con la misma gramática de rutas que el real y errores inyectables por operación
function makeDb() {
  const docs = new Map();
  const calls = [];
  const fail = { set: [], get: [], delete: [] };
  const maybeFail = (op) => {
    if (fail[op].length) {
      const e = fail[op].shift();
      if (e === 'hang') return new Promise(() => {});
      if (e) throw { code: e, message: e };
    }
    return null;
  };
  const segs = (p) => p.split('/');
  const checkPath = (p, even) => {
    if (segs(p).some((s) => !/^[A-Za-z0-9_\-.~:@+]{1,200}$/.test(s) || /^\.+$/.test(s))) throw new TypeError('segmento no válido en ' + p);
    if ((segs(p).length % 2 === 0) !== even) throw new TypeError((even ? 'un documento necesita' : 'una colección necesita') + ' un número ' + (even ? 'par' : 'impar') + ' de segmentos: ' + p);
  };
  const mkDoc = (p) => {
    checkPath(p, true);
    return {
      id: segs(p).pop(), path: p,
      async get() { const d = docs.get(p); return { id: segs(p).pop(), exists: !!d, data: () => (d ? JSON.parse(d) : undefined) }; },
      async set(data) {
        calls.push(['set', p]);
        const h = maybeFail('set'); if (h) return h;
        assert(data && typeof data === 'object' && !Array.isArray(data), 'el cuerpo debe ser un objeto');
        const json = JSON.stringify(data);
        assert(Buffer.byteLength(json) <= 256 * 1024, 'documento de más de 256 KiB: ' + Buffer.byteLength(json));
        docs.set(p, json);
      },
      async delete() { calls.push(['delete', p]); const h = maybeFail('delete'); if (h) return h; docs.delete(p); },
      collection: (name) => mkCol(p + '/' + name),
    };
  };
  const mkCol = (p) => {
    checkPath(p, false);
    return {
      path: p,
      doc: (id) => mkDoc(p + '/' + id),
      async get() {
        calls.push(['get', p]);
        const h = maybeFail('get'); if (h) return h;
        const out = [];
        for (const [k, v] of docs) if (k.startsWith(p + '/') && !k.slice(p.length + 1).includes('/')) out.push({ id: k.slice(p.length + 1), exists: true, data: () => JSON.parse(v) });
        return { docs: out, size: out.length, empty: !out.length };
      },
    };
  };
  return { doc: mkDoc, collection: mkCol, docs, calls, fail };
}

function installClaude(opts = {}) {
  const db = makeDb();
  const user = { id: async () => ('uid' in opts ? opts.uid : 'u_abc123') };
  globalThis.claude = {
    use: async (name) => {
      if (opts.useThrows) throw new Error('boom');
      if (opts.useHangs) return new Promise(() => {});
      if (name === 'db') return opts.dbNull ? null : db;
      if (name === 'user') return opts.userNull ? null : (opts.userIdThrows ? { id: async () => { throw new Error('sin id'); } } : user);
      return null;
    },
  };
  return db;
}

const toasts = [];
function setup({ claude, limit, noStorage } = {}) {
  toasts.length = 0;
  delete globalThis.claude;
  globalThis.localStorage = noStorage ? undefined : makeLocalStorage(limit);
  globalThis.PK = globalThis.PK || {};
  globalThis.PK.UI = { toast: (m, k) => toasts.push([m, k]) };
  const db = claude ? installClaude(claude === true ? {} : claude) : null;
  delete require.cache[require.resolve('../src/store.js')];
  const Store = require('../src/store.js');
  Store.config.timeoutMs = 60;
  Store.config.retryMinMs = 0;
  Store.config.retryMaxMs = 1;
  return { Store, db, ls: globalThis.localStorage };
}

// Informe de prueba con las partes pesadas que recorta el almacén
function mkReport(i, extra = {}) {
  const t0 = Date.UTC(2026, 10, 1 + i, 20, 0, 0);
  return Object.assign({
    id: 'r' + i, version: 1, startedAt: new Date(t0).toISOString(), endedAt: new Date(t0 + 1800e3).toISOString(), durationSec: 1800,
    difficulty: 'normal', numPlayers: 6, place: 1 + (i % 6), score: 50 + i, decisions: 80, accuracy: 0.7,
    chipHistory: Array.from({ length: 120 }, (_, k) => ({ handNo: k, stack: 1500 + k * 3 })),
    topMistakes: Array.from({ length: 5 }, (_, k) => ({ handNo: k, evLossBB: 3 - k * 0.3, options: [{ label: 'Pagar', evBB: -1 }] })),
    bestPlays: [{ handNo: 4 }], leaks: [{ key: 'call_too_loose', count: 3, evLossBB: 4 }],
  }, extra);
}

// ---------- Modo local ----------
t('modo local sin window.claude: informes, orden, borrado', async () => {
  const { Store, ls } = setup();
  assert.deepEqual(await Store.init(), { mode: 'local' });
  assert.equal(Store.mode, 'local');
  assert.deepEqual(await Store.listReports(), []);
  for (const i of [2, 0, 1]) assert.deepEqual(await Store.saveReport(mkReport(i)), { local: true, cloud: false });
  assert.deepEqual((await Store.listReports()).map((r) => r.id), ['r2', 'r1', 'r0'], 'más recientes primero');
  // volver a guardar el mismo id lo reemplaza
  await Store.saveReport(mkReport(1, { score: 99 }));
  const list = await Store.listReports();
  assert.equal(list.length, 3);
  assert.equal(list.find((r) => r.id === 'r1').score, 99);
  assert(JSON.parse(ls.getItem('mf.reports')).length === 3);
  assert.equal(await Store.deleteReport('r2'), true);
  assert.deepEqual((await Store.listReports()).map((r) => r.id), ['r1', 'r0']);
  await Store.clearAll();
  assert.deepEqual(await Store.listReports(), []);
  assert.equal(ls.getItem('mf.reports'), null);
  // sin id: se genera uno
  const r = await Store.saveReport(Object.assign(mkReport(5), { id: undefined }));
  assert.equal(r.local, true);
  assert.match((await Store.listReports())[0].id, /^r/);
});

t('modo local: ajustes se fusionan y el torneo en curso se guarda y se borra', async () => {
  const { Store, ls } = setup();
  assert.deepEqual(Store.getSettings(), {});
  Store.saveSettings({ animSpeed: 'rapida', numBots: 5 });
  Store.saveSettings({ numBots: 7 });
  assert.deepEqual(Store.getSettings(), { animSpeed: 'rapida', numBots: 7 });
  assert(ls.getItem('mf.settings').includes('rapida'));
  assert.equal(Store.loadProgress(), null);
  const prog = { v: 1, savedAt: 123, tournament: { handNo: 4, players: [1, 2, 3] } };
  assert.equal(Store.saveProgress(prog), true);
  assert.deepEqual(Store.loadProgress(), prog);
  assert(ls.getItem('mf.progress'));
  Store.clearProgress();
  assert.equal(Store.loadProgress(), null);
  assert.equal(ls.getItem('mf.progress'), null);
});

t('modo local: JSON corrupto o de tipo equivocado en localStorage no rompe nada', async () => {
  const { Store, ls } = setup();
  ls.setItem('mf.settings', '{{no es json');
  ls.setItem('mf.reports', '[[');
  ls.setItem('mf.progress', 'xx');
  assert.deepEqual(Store.getSettings(), {});
  assert.deepEqual(await Store.listReports(), []);
  assert.equal(Store.loadProgress(), null);
  ls.setItem('mf.settings', '[1,2]');
  ls.setItem('mf.reports', '{"id":"x"}');
  ls.setItem('mf.progress', '7');
  assert.deepEqual(Store.getSettings(), {});
  assert.deepEqual(await Store.listReports(), []);
  assert.equal(Store.loadProgress(), null);
  // y se puede seguir guardando encima
  ls.setItem('mf.reports', '[[');
  await Store.saveReport(mkReport(1));
  assert.deepEqual((await Store.listReports()).map((r) => r.id), ['r1']);
});

t('modo local: localStorage lleno aligera los informes antiguos y conserva el nuevo', async () => {
  const one = JSON.stringify(mkReport(0)).length;
  const { Store, ls } = setup({ limit: Math.round(one * 5.5) }); // caben unos 5 completos
  for (let i = 0; i < 14; i++) assert.equal((await Store.saveReport(mkReport(i))).local, true, 'informe ' + i);
  const list = await Store.listReports();
  assert.equal(list[0].id, 'r13');
  assert.equal(list[0].topMistakes.length, 5, 'el más reciente se conserva completo');
  assert(list.length >= 6, 'se conservan varios informes: ' + list.length);
  assert(list.every((r) => r.score >= 50 && Array.isArray(r.chipHistory) && Array.isArray(r.topMistakes)));
  assert(list.some((r) => r.topMistakes.length === 0), 'los antiguos se han aligerado');
  assert(ls.getItem('mf.reports').length <= Math.round(one * 5.5));
});

t('modo local: sin localStorage (bloqueado) todo funciona en memoria durante la sesión', async () => {
  const { Store } = setup({ noStorage: true });
  assert.equal(Store.saveSettings({ a: 1 }).a, 1);
  assert.deepEqual(Store.getSettings(), { a: 1 });
  await Store.saveReport(mkReport(1));
  await Store.saveReport(mkReport(2));
  assert.deepEqual((await Store.listReports()).map((r) => r.id), ['r2', 'r1']);
  assert.equal(Store.saveProgress({ x: 1 }), false);
  assert.deepEqual(Store.loadProgress(), { x: 1 });
  Store.clearProgress();
  assert.equal(Store.loadProgress(), null);
  await Store.clearAll();
  assert.deepEqual(await Store.listReports(), []);
});

// ---------- Cuando la nube no está disponible ----------
for (const [label, claude] of [
  ['db nula', { dbNull: true }],
  ['user nulo', { userNull: true }],
  ['id nulo (sin sesión)', { uid: null }],
  ['id() rechaza', { userIdThrows: true }],
  ['use() rechaza', { useThrows: true }],
  ['use() nunca responde (timeout)', { useHangs: true }],
  ['id con caracteres no válidos para una ruta', { uid: 'u/1' }],
]) {
  t('cae a modo local: ' + label, async () => {
    const { Store, db } = setup({ claude });
    const t0 = Date.now();
    assert.deepEqual(await Store.init(), { mode: 'local' });
    assert(Date.now() - t0 < 1500, 'init tardó demasiado');
    assert.equal(Store.mode, 'local');
    assert.deepEqual(await Store.saveReport(mkReport(1)), { local: true, cloud: false });
    assert.deepEqual((await Store.listReports()).map((r) => r.id), ['r1']);
    assert.equal(db.docs.size, 0);
  });
}

// ---------- Modo nube ----------
t('modo nube: ruta data/users/<uid>/profile/tournaments/<id>, copia local y lectura', async () => {
  const { Store, db, ls } = setup({ claude: true });
  assert.equal(Store.mode, 'local', 'antes de init el modo es local');
  assert.deepEqual(await Store.init(), { mode: 'cloud' });
  assert.equal(Store.mode, 'cloud');
  assert.equal(Store.uid, 'u_abc123');
  assert.strictEqual(Store.init(), Store.init(), 'init está memoizado');
  assert.deepEqual(await Store.saveReport(mkReport(3)), { local: true, cloud: true });
  assert.deepEqual([...db.docs.keys()], ['data/users/u_abc123/profile/tournaments/r3']);
  assert.equal(JSON.parse(ls.getItem('mf.reports'))[0].id, 'r3');
  await Store.saveReport(mkReport(4));
  const list = await Store.listReports();
  assert.deepEqual(list.map((r) => r.id), ['r4', 'r3']);
  assert.deepEqual(list[1], JSON.parse(JSON.stringify(mkReport(3))), 'el informe vuelve igual que se guardó');
});

t('modo nube: fusiona por id, incluye lo de otros dispositivos y sube lo que solo estaba en local', async () => {
  const { Store, db, ls } = setup({ claude: true });
  // r1 solo en local (por ejemplo guardado sin conexión), r2 en ambos, r9 solo en la nube (otro dispositivo)
  ls.setItem('mf.reports', JSON.stringify([mkReport(2, { score: 1 }), mkReport(1)]));
  db.docs.set('data/users/u_abc123/profile/tournaments/r2', JSON.stringify(mkReport(2, { score: 77 })));
  db.docs.set('data/users/u_abc123/profile/tournaments/r9', JSON.stringify(mkReport(9)));
  const list = await Store.listReports();
  assert.deepEqual(list.map((r) => r.id), ['r9', 'r2', 'r1']);
  assert.equal(list.find((r) => r.id === 'r2').score, 77, 'si está en las dos, manda la nube');
  await Store.flush();
  assert.deepEqual([...db.docs.keys()].sort(), ['data/users/u_abc123/profile/tournaments/r1', 'data/users/u_abc123/profile/tournaments/r2', 'data/users/u_abc123/profile/tournaments/r9']);
  assert.deepEqual(JSON.parse(ls.getItem('mf.reports')).map((r) => r.id), ['r9', 'r2', 'r1'], 'la copia local se actualiza');
  // una segunda lectura ya no tiene nada que subir
  const sets = db.calls.filter((c) => c[0] === 'set').length;
  await Store.listReports(); await Store.flush();
  assert.equal(db.calls.filter((c) => c[0] === 'set').length, sets);
});

t('modo nube: borrar un informe y borrarlo todo', async () => {
  const { Store, db, ls } = setup({ claude: true });
  for (const i of [1, 2, 3]) await Store.saveReport(mkReport(i));
  assert.equal(db.docs.size, 3);
  assert.equal(await Store.deleteReport('r2'), true);
  assert.deepEqual([...db.docs.keys()].sort(), ['data/users/u_abc123/profile/tournaments/r1', 'data/users/u_abc123/profile/tournaments/r3']);
  assert.deepEqual((await Store.listReports()).map((r) => r.id), ['r3', 'r1']);
  // otro dispositivo había guardado r7: clearAll también se lo lleva
  db.docs.set('data/users/u_abc123/profile/tournaments/r7', JSON.stringify(mkReport(7)));
  assert.equal(await Store.clearAll(), true);
  assert.equal(db.docs.size, 0);
  assert.equal(ls.getItem('mf.reports'), null);
  assert.deepEqual(await Store.listReports(), []);
});

t('modo nube: unavailable se reintenta una vez', async () => {
  const { Store, db } = setup({ claude: true });
  await Store.init();
  db.fail.set.push('unavailable');
  assert.deepEqual(await Store.saveReport(mkReport(1)), { local: true, cloud: true });
  assert.equal(db.calls.filter((c) => c[0] === 'set').length, 2, 'un intento fallido y uno bueno');
  assert.equal(db.docs.size, 1);
  assert.equal(toasts.length, 0);
  // dos fallos seguidos: no se guarda en la nube, pero la copia local queda y la próxima lectura la sube
  db.fail.set.push('unavailable', 'unavailable');
  assert.deepEqual(await Store.saveReport(mkReport(2)), { local: true, cloud: false });
  assert.equal(db.docs.size, 1);
  assert.deepEqual((await Store.listReports()).map((r) => r.id), ['r2', 'r1']);
  await Store.flush();
  assert.equal(db.docs.size, 2, 'el informe pendiente se sube en la lectura siguiente');
  // la lectura también se reintenta
  db.fail.get.push('unavailable');
  assert.equal((await Store.listReports()).length, 2);
  assert.equal(db.calls.filter((c) => c[0] === 'get').length >= 3, true);
});

t('modo nube: quota_exceeded avisa con un toast y no reintenta', async () => {
  const { Store, db } = setup({ claude: true });
  await Store.init();
  db.fail.set.push('quota_exceeded');
  assert.deepEqual(await Store.saveReport(mkReport(1)), { local: true, cloud: false });
  assert.equal(db.calls.filter((c) => c[0] === 'set').length, 1, 'sin reintento');
  assert.equal(toasts.length, 1);
  assert.equal(toasts[0][1], 'bad');
  assert.match(toasts[0][0], /nube/);
  assert.equal((await Store.listReports()).length, 1, 'el informe sigue disponible desde local');
  assert.equal(Store.mode, 'cloud', 'una cuota llena no apaga la nube');
});

t('modo nube: tiempo máximo de la nube sin respuesta y vuelta a lo local', async () => {
  const { Store, db } = setup({ claude: true });
  await Store.init();
  db.fail.set.push('hang');
  const t0 = Date.now();
  assert.deepEqual(await Store.saveReport(mkReport(1)), { local: true, cloud: false });
  assert(Date.now() - t0 < 1000);
  db.fail.get.push('hang');
  assert.deepEqual((await Store.listReports()).map((r) => r.id), ['r1']);
});

t('modo nube: permiso retirado (revoked) pasa a modo local', async () => {
  const { Store, db } = setup({ claude: true });
  await Store.init();
  await Store.saveReport(mkReport(1));
  db.fail.set.push('revoked');
  assert.deepEqual(await Store.saveReport(mkReport(2)), { local: true, cloud: false });
  assert.equal(Store.mode, 'local');
  assert.deepEqual((await Store.listReports()).map((r) => r.id), ['r2', 'r1']);
});

t('modo nube: errores de borrado avisan al usuario', async () => {
  const { Store, db } = setup({ claude: true });
  await Store.saveReport(mkReport(1));
  db.fail.delete.push('unavailable', 'unavailable');
  assert.equal(await Store.deleteReport('r1'), false);
  assert.equal(toasts.length, 1);
  assert.deepEqual(await Store.listReports().then((l) => l.map((r) => r.id)), ['r1'], 'sigue en la nube y vuelve a aparecer');
});

t('modo nube: un informe de más de 256 KiB se recorta para caber', async () => {
  const { Store, db, ls } = setup({ claude: true });
  const big = mkReport(1, {
    chipHistory: Array.from({ length: 4000 }, (_, k) => ({ handNo: k, stack: 1500 + k })),
    topMistakes: Array.from({ length: 5 }, () => ({ handNo: 1, note: 'x'.repeat(60000) })),
    bestPlays: [{ handNo: 1, note: 'y'.repeat(30000) }],
  });
  assert(JSON.stringify(big).length > 256 * 1024);
  assert.deepEqual(await Store.saveReport(big), { local: true, cloud: true });
  const stored = JSON.parse([...db.docs.values()][0]);
  assert(Buffer.byteLength(JSON.stringify(stored)) <= 200 * 1024);
  assert(stored.topMistakes.length < 5, 'topMistakes recortado');
  assert.equal(stored.score, big.score);
  assert.equal(stored.id, 'r1');
  assert(stored.chipHistory.length <= 60 && stored.chipHistory[0].handNo === 0 && stored.chipHistory.at(-1).handNo === 3999, 'chipHistory reducido conservando extremos');
  // los datos de un informe normal no se tocan
  await Store.saveReport(mkReport(2));
  assert.deepEqual(JSON.parse(db.docs.get('data/users/u_abc123/profile/tournaments/r2')), JSON.parse(JSON.stringify(mkReport(2))));
  assert(ls.getItem('mf.reports'));
});

t('ids de informe con caracteres raros se adaptan a la ruta', async () => {
  const { Store, db } = setup({ claude: true });
  await Store.saveReport(mkReport(1, { id: 'a b/c' }));
  assert.deepEqual([...db.docs.keys()], ['data/users/u_abc123/profile/tournaments/a_b_c']);
  assert.equal(await Store.deleteReport('a b/c'), true);
  assert.equal(db.docs.size, 0);
});

// ---------- Ejecución ----------
(async () => {
  let failed = 0;
  for (const [name, fn] of tests) {
    const t0 = Date.now();
    try {
      await fn();
      groups++;
      console.log('  ok  ' + name + ' (' + (Date.now() - t0) + ' ms)');
    } catch (e) {
      failed++;
      console.log('  FALLA  ' + name + '\n' + (e && e.stack ? e.stack : e));
    }
  }
  console.log(failed ? 'store: ' + failed + ' grupos con fallos' : 'store OK ' + groups + ' grupos');
  process.exit(failed ? 1 : 0);
})();
