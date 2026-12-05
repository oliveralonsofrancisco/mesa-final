/* Mesa Final — store.js
 * Persistencia: informes de torneo en la cuenta del usuario (capacidad `db` del artifact, un documento por torneo en
 * data/users/<uid>/profile/tournaments/<id>) con copia en localStorage, y ajustes / torneo en curso solo en localStorage.
 * Si la nube no está disponible (vista previa local, sin sesión, sin permisos) todo sigue funcionando en modo local.
 * Sin DOM: el aviso de cuota usa PK.UI.toast, que se resuelve al llamar.
 */
(function (root) {
  'use strict';
  const PK = (root.PK = root.PK || {});

  const KEYS = { reports: 'mf.reports', settings: 'mf.settings', progress: 'mf.progress', training: 'mf.training', replays: 'mf.replays' };
  const MAX_DOC_BYTES = 200 * 1024; // margen bajo el límite de 256 KiB por documento
  // Códigos de error de db tras los que la nube ya no sirve en esta carga de página
  const DEAD_CODES = ['revoked', 'not_granted', 'capability_disabled', 'capability_removed'];
  // Errores en los que reintentar no puede salir bien
  const FINAL_CODES = ['invalid_argument', 'transform_error', 'resource_exhausted', 'quota_exceeded', 'timeout'];

  // ---------- localStorage con respaldo en memoria ----------
  // Si el navegador bloquea o llena el almacenamiento, la sesión sigue funcionando con la copia en memoria.
  const mem = {};
  const dirty = new Set(); // claves cuya última escritura no llegó a localStorage
  function lsRead(key, def) {
    if (dirty.has(key)) return key in mem ? mem[key] : def;
    try {
      const v = root.localStorage.getItem(key);
      if (v !== null && v !== undefined) return JSON.parse(v);
    } catch (e) { /* almacenamiento no disponible o JSON corrupto */ }
    return key in mem ? mem[key] : def;
  }
  function tryStore(key, val) {
    try { root.localStorage.setItem(key, JSON.stringify(val)); return true; } catch (e) { return false; }
  }
  function lsWrite(key, val) {
    mem[key] = val;
    if (tryStore(key, val)) { dirty.delete(key); return true; }
    dirty.add(key);
    return false;
  }
  function lsRemove(key) {
    delete mem[key];
    dirty.delete(key);
    try { root.localStorage.removeItem(key); } catch (e) { /* nada que borrar */ }
  }

  // ---------- Informes: utilidades ----------
  const clone = (o) => JSON.parse(JSON.stringify(o));
  const time = (v) => (typeof v === 'number' ? v : Date.parse(v) || 0);
  const stamp = (r) => time(r.endedAt) || time(r.startedAt) || 0;
  const sortReports = (list) => list.slice().sort((a, b) => stamp(b) - stamp(a));
  const byteSize = (obj) => {
    const s = JSON.stringify(obj);
    return typeof TextEncoder !== 'undefined' ? new TextEncoder().encode(s).length : s.length;
  };
  function downsample(arr, max) {
    if (!Array.isArray(arr) || arr.length <= max) return arr;
    const out = [];
    for (let i = 0; i < max; i++) out.push(arr[Math.round((i * (arr.length - 1)) / (max - 1))]);
    return out;
  }
  // Recorta las partes pesadas (errores caros, jugadas, historial de fichas) hasta que el informe quepa en `limit` bytes.
  function shrink(report, limit) {
    const doc = clone(report);
    const steps = [
      (d) => { if (Array.isArray(d.topMistakes)) d.topMistakes = d.topMistakes.slice(0, 3); },
      (d) => { d.chipHistory = downsample(d.chipHistory, 60); },
      (d) => { if (Array.isArray(d.bestPlays)) d.bestPlays = d.bestPlays.slice(0, 1); if (Array.isArray(d.topMistakes)) d.topMistakes = d.topMistakes.slice(0, 1); },
      (d) => { d.chipHistory = downsample(d.chipHistory, 20); if (Array.isArray(d.bestPlays)) d.bestPlays = []; if (Array.isArray(d.topMistakes)) d.topMistakes = []; },
    ];
    for (const step of steps) {
      if (byteSize(doc) <= limit) break;
      step(doc);
    }
    return doc;
  }
  // Versión mínima para la copia local cuando el navegador se queda sin espacio (la completa vive en la nube)
  const slim = (r) => Object.assign({}, r, { topMistakes: [], bestPlays: [], chipHistory: downsample(r.chipHistory, 20) || [] });

  function readLocal() {
    const v = lsRead(KEYS.reports, []);
    return Array.isArray(v) ? v.filter((r) => r && r.id) : [];
  }
  // Guarda la lista local (más recientes primero). Si no cabe: aligera los antiguos, luego todos y, al final, descarta los más viejos.
  // Si el navegador no deja escribir nada, la sesión sigue con la lista completa en memoria.
  function writeLocal(list) {
    const sorted = sortReports(list);
    const attempts = [sorted, sorted.map((r, i) => (i < 10 ? r : slim(r))), sorted.map(slim)];
    for (let n = sorted.length - 1; n >= 1; n--) attempts.push(sorted.slice(0, n).map(slim));
    for (const a of attempts) {
      if (tryStore(KEYS.reports, a)) { mem[KEYS.reports] = a; dirty.delete(KEYS.reports); return true; }
    }
    mem[KEYS.reports] = sorted;
    dirty.add(KEYS.reports);
    return false;
  }

  // ---------- Nube ----------
  let ctx = null; // { db, uid } cuando hay nube
  let initPromise = null;
  let chain = Promise.resolve(); // las llamadas a db van de una en una (un solo set a la vez por documento)

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const toast = (msg, kind) => { try { if (PK.UI && PK.UI.toast) PK.UI.toast(msg, kind); } catch (e) { /* sin UI */ } };

  // Resuelve con el valor de `p`, o con `fallback` si no responde a tiempo o falla (para claude.use / user.id)
  function orFallback(p, fallback) {
    return new Promise((resolve) => {
      const timer = setTimeout(() => resolve(fallback), Store.config.timeoutMs);
      Promise.resolve(p).then((v) => { clearTimeout(timer); resolve(v); }, () => { clearTimeout(timer); resolve(fallback); });
    });
  }
  // Rechaza con {code:'timeout'} si la llamada a db no responde a tiempo
  function withTimeout(p) {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject({ code: 'timeout', message: 'La nube no responde' }), Store.config.timeoutMs);
      Promise.resolve(p).then((v) => { clearTimeout(timer); resolve(v); }, (e) => { clearTimeout(timer); reject(e); });
    });
  }
  const collection = () => ctx.db.doc('data/users/' + ctx.uid + '/profile').collection('tournaments');
  const replaysCol = () => ctx.db.doc('data/users/' + ctx.uid + '/profile').collection('replays');
  const trainingDoc = () => ctx.db.doc('data/users/' + ctx.uid + '/profile').collection('training').doc('state');
  // Los ids de documento solo admiten letras, cifras y _ - . ~ : @ +
  const docId = (id) => {
    const s = String(id).replace(/[^A-Za-z0-9_\-.~:@+]/g, '_').slice(0, 200);
    return /^\.+$/.test(s) ? '_' : s;
  };

  function goLocal() {
    const was = Store.mode;
    ctx = null;
    Store.mode = 'local';
    Store.uid = null;
    initPromise = Promise.resolve({ mode: 'local' }); // init() está memoizado: que no siga diciendo 'cloud'
    if (was !== 'local') notifyMode();
    return { mode: 'local' };
  }
  // Avisa a la interfaz (Store.onModeChange) de que el almacenamiento ha cambiado de modo
  function notifyMode() {
    try { if (typeof Store.onModeChange === 'function') Store.onModeChange(Store.mode); } catch (e) { /* un fallo de la UI no afecta al guardado */ }
  }

  // Una llamada a db con el manejo de errores del contrato: `unavailable` se reintenta una vez tras una pausa aleatoria corta,
  // `quota_exceeded` avisa al usuario (salvo en los reintentos en segundo plano, `silent`) y el resto se propaga. Si el permiso se retira, la nube se da por perdida.
  async function cloudCall(fn, opts) {
    const silent = !!(opts && opts.silent);
    let err;
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        return await withTimeout(fn());
      } catch (e) {
        err = e;
        const code = e && e.code;
        if (code === 'quota_exceeded') {
          if (!silent) toast('Tu espacio en la nube está lleno: este informe se queda guardado solo en este navegador.', 'bad');
          throw e;
        }
        if (DEAD_CODES.includes(code)) { goLocal(); throw e; }
        if (FINAL_CODES.includes(code)) throw e;
        if (attempt === 0) {
          const { retryMinMs: lo, retryMaxMs: hi } = Store.config;
          await sleep(lo + Math.random() * Math.max(0, hi - lo));
        }
      }
    }
    throw err;
  }
  // Pone la tarea en cola tras las anteriores; un fallo no rompe la cola
  function enqueue(task) {
    const p = chain.then(task);
    chain = p.then(() => undefined, () => undefined);
    return p;
  }
  const cloudReady = () => Store.mode === 'cloud' && ctx;

  async function doInit() {
    const claude = root.claude;
    if (!claude || typeof claude.use !== 'function') return goLocal();
    try {
      const [db, user] = await Promise.all([orFallback(claude.use('db'), null), orFallback(claude.use('user'), null)]);
      if (!db || !user || typeof user.id !== 'function') return goLocal();
      const uid = await orFallback(user.id(), null);
      if (!uid || typeof uid !== 'string') return goLocal();
      ctx = { db, uid };
      collection(); // comprueba que el id forma una ruta válida (si no, lanza TypeError)
      Store.mode = 'cloud';
      Store.uid = uid;
      notifyMode();
      return { mode: 'cloud' };
    } catch (e) {
      return goLocal();
    }
  }

  // Sube a la nube los informes que solo estaban en local, uno a uno y sin bloquear al llamante.
  // Es un reintento en segundo plano: no avisa de cuota llena (el aviso ya salió al guardar cada informe).
  function uploadMissing(reports) {
    for (const r of reports) {
      enqueue(() => cloudCall(() => collection().doc(docId(r.id)).set(shrink(r, MAX_DOC_BYTES)), { silent: true })).catch(() => { /* se reintentará en la próxima lectura */ });
    }
  }

  const Store = {
    mode: 'local',
    uid: null,
    // Callback opcional que la interfaz asigna para enterarse de que el modo ha cambiado (p. ej. se pierde la nube)
    onModeChange: null,
    // Contador de borrados: una lectura de la nube que empezó antes de un borrado no debe reescribir lo borrado
    epoch: 0,
    // Ajustes que los tests pueden reducir
    config: { timeoutMs: 10000, retryMinMs: 250, retryMaxMs: 900 },

    // Averigua si hay nube. Se memoiza; nunca rechaza y tarda como mucho ~10 s (claude.use puede resolver null tarde).
    init() {
      if (!initPromise) initPromise = doInit();
      return initPromise;
    },

    // Espera a que terminen las operaciones pendientes con la nube
    flush() { return chain.then(() => undefined); },

    // Guarda un informe: copia local inmediata y, si hay nube, el documento de la cuenta. Nunca rechaza.
    async saveReport(report) {
      const res = { local: false, cloud: false };
      if (!report) return res;
      if (!report.id) report = Object.assign({}, report, { id: 'r' + Date.now().toString(36) + Math.floor(Math.random() * 1e6).toString(36) });
      const list = readLocal().filter((r) => r.id !== report.id);
      list.push(clone(report));
      res.local = writeLocal(list);
      await Store.init();
      if (cloudReady()) {
        try {
          await enqueue(() => cloudCall(() => collection().doc(docId(report.id)).set(shrink(report, MAX_DOC_BYTES))));
          res.cloud = true;
        } catch (e) { /* queda la copia local; listReports la subirá más adelante */ }
      }
      return res;
    },

    // Informes de nube + locales fusionados por id, los más recientes primero. Sube los que solo estén en local.
    async listReports() {
      const epoch = Store.epoch;
      await Store.init();
      if (!cloudReady()) return sortReports(readLocal());
      let remote = null;
      try {
        const snap = await enqueue(() => cloudCall(() => collection().get()));
        remote = snap.docs.map((d) => { const x = d.data(); return x ? Object.assign({ id: d.id }, x) : null; }).filter(Boolean);
      } catch (e) { /* sin nube ahora mismo: se muestra lo local */ }
      // Lo local se lee después de la espera: un informe guardado mientras tanto no debe perderse al fusionar
      const local = readLocal();
      if (!remote || epoch !== Store.epoch) return sortReports(local); // si hubo un borrado entre medias, esta lectura ya es vieja
      const byId = new Map(remote.map((r) => [r.id, r]));
      const onlyLocal = local.filter((r) => !byId.has(r.id));
      for (const r of onlyLocal) byId.set(r.id, r);
      const merged = sortReports([...byId.values()]);
      writeLocal(merged);
      uploadMissing(onlyLocal);
      return merged;
    },

    async deleteReport(id) {
      Store.epoch++;
      writeLocal(readLocal().filter((r) => r.id !== id));
      const reps = lsRead(KEYS.replays, {}) || {};
      if (reps[id]) { delete reps[id]; lsWrite(KEYS.replays, reps); }
      await Store.init();
      if (!cloudReady()) return true;
      try {
        await enqueue(() => cloudCall(() => collection().doc(docId(id)).delete()));
        await enqueue(() => cloudCall(() => replaysCol().doc(docId(id)).delete())).catch(() => {});
        return true;
      } catch (e) {
        toast('No se ha podido borrar el informe de tu cuenta. Inténtalo de nuevo más tarde.', 'bad');
        return false;
      }
    },

    // Borra todos los informes (local y nube)
    async clearAll() {
      Store.epoch++;
      lsRemove(KEYS.reports);
      lsRemove(KEYS.replays);
      await Store.init();
      if (!cloudReady()) return true;
      try {
        // Una sola tarea en la cola: ninguna lectura puede colarse entre la consulta y los borrados. Con los informes se van sus repeticiones.
        await enqueue(async () => {
          for (const col of [collection(), replaysCol()]) {
            const snap = await cloudCall(() => col.get());
            for (const d of snap.docs) await cloudCall(() => col.doc(d.id).delete());
          }
        });
        return true;
      } catch (e) {
        toast('No se han podido borrar todos los informes de tu cuenta. Inténtalo de nuevo más tarde.', 'bad');
        return false;
      }
    },

    // Repetición de un torneo (todas las manos con sus cartas): un documento por torneo en la nube y las 8 últimas en local
    async saveReplay(id, data) {
      const res = { local: false, cloud: false };
      if (!id || !data) return res;
      const all = lsRead(KEYS.replays, {}) || {};
      all[id] = Object.assign({}, data, { savedAt: Date.now() });
      const keep = Object.keys(all).sort((a, b) => (all[b].savedAt || 0) - (all[a].savedAt || 0)).slice(0, 8);
      const trimmed = {};
      for (const k of keep) trimmed[k] = all[k];
      res.local = lsWrite(KEYS.replays, trimmed);
      await Store.init();
      if (cloudReady() && byteSize(data) < MAX_DOC_BYTES) {
        try { await enqueue(() => cloudCall(() => replaysCol().doc(docId(id)).set(clone(data)), { silent: true })); res.cloud = true; } catch (e) { /* queda la copia local */ }
      }
      return res;
    },
    async getReplay(id) {
      if (!id) return null;
      const local = (lsRead(KEYS.replays, {}) || {})[id] || null;
      if (local) return clone(local);
      await Store.init();
      if (!cloudReady()) return null;
      try {
        const snap = await enqueue(() => cloudCall(() => replaysCol().doc(docId(id)).get()));
        return snap && snap.exists ? clone(snap.data()) : null;
      } catch (e) { return null; }
    },

    // Progreso de entrenamiento (nivel, racha, reto diario): un documento por persona, en la nube y en local.
    // Gana la copia con `updatedAt` más reciente; si la local era más nueva, se sube.
    async getTraining() {
      const local = lsRead(KEYS.training, null);
      await Store.init();
      if (!cloudReady()) return local ? clone(local) : null;
      try {
        const snap = await enqueue(() => cloudCall(() => trainingDoc().get()));
        const cloud = snap && snap.exists ? snap.data() : null;
        if (cloud && (!local || (cloud.updatedAt || 0) >= (local.updatedAt || 0))) { lsWrite(KEYS.training, cloud); return clone(cloud); }
        if (local) enqueue(() => cloudCall(() => trainingDoc().set(clone(local)), { silent: true })).catch(() => {});
        return local ? clone(local) : null;
      } catch (e) {
        return local ? clone(local) : null;
      }
    },
    async saveTraining(st) {
      const res = { local: false, cloud: false };
      if (!st) return res;
      const data = clone(Object.assign({}, st, { updatedAt: Date.now() }));
      res.local = lsWrite(KEYS.training, data);
      await Store.init();
      if (cloudReady()) {
        try { await enqueue(() => cloudCall(() => trainingDoc().set(data), { silent: true })); res.cloud = true; } catch (e) { /* queda la copia local */ }
      }
      return res;
    },

    // Ajustes (solo en este navegador). saveSettings fusiona con lo guardado.
    getSettings() {
      const v = lsRead(KEYS.settings, {});
      return v && typeof v === 'object' && !Array.isArray(v) ? v : {};
    },
    saveSettings(obj) {
      const merged = Object.assign({}, Store.getSettings(), obj || {});
      lsWrite(KEYS.settings, merged);
      return merged;
    },

    // Torneo en curso
    saveProgress(obj) { return lsWrite(KEYS.progress, obj); },
    loadProgress() {
      const v = lsRead(KEYS.progress, null);
      return v && typeof v === 'object' ? v : null;
    },
    clearProgress() { lsRemove(KEYS.progress); },
  };

  PK.Store = Store;
  if (typeof module !== 'undefined' && module.exports) module.exports = PK.Store;
})(typeof window !== 'undefined' ? window : globalThis);
