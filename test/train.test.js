// Pruebas de train.js: generador, corrección, nivel, reto diario y racha, plan y repaso.
const assert = require('assert');
const fs = require('fs');
const path = require('path');
for (const f of ['engine', 'ai', 'game', 'coach', 'train']) require(path.join(__dirname, '..', 'src', f + '.js'));
const T = PK.Train;
let n = 0;
const t = async (name, fn) => { await fn(); n++; };
(async () => {
  await t('generador: ejercicios válidos, temas y fugas', async () => {
    const { spots } = await T.generate({ count: 30, seed: 3 });
    assert.strictEqual(spots.length, 30);
    for (const s of spots) {
      assert(s.analysis.options.length >= 2);
      assert(s.gapBB >= 0.25, 'respuesta clara');
      assert(s.analysis.options.some((o) => o.key === s.bestKey));
      assert.deepStrictEqual(s.view.players.slice(1).map((p) => p.hole.length === 0 || p.revealed), s.view.players.slice(1).map(() => true), 'sin cartas ajenas a la vista');
      assert([1, 2, 3].includes(s.difficulty));
    }
  });
  await t('generador: temas filtrados', async () => {
    for (const k of ['short', 'facing', 'river']) {
      const { spots } = await T.generate({ count: 5, seed: 9, accept: (s) => T.THEMES[k].test(s) });
      assert(spots.length === 5 && spots.every((s) => T.THEMES[k].test(s)), k);
    }
  });
  await t('reto diario: mismo día, mismas manos; otro día, otras', async () => {
    const k = T.dayKey(new Date(2026, 11, 5));
    const ids = async (key) => (await T.generate({ count: 10, seed: T.dailySeed(key), accept: T.mixAccept() })).spots.map((s) => s.id).join();
    assert.strictEqual(await ids(k), await ids(k));
    assert.notStrictEqual(await ids(k), await ids(T.dayKey(new Date(2026, 11, 6))));
  });
  await t('variado: como mucho un 40 % de preflop', async () => {
    const { spots } = await T.generate({ count: 20, seed: 5, accept: T.mixAccept() });
    assert(spots.filter((s) => s.street === 'preflop').length <= 9);
  });
  await t('corrección y puntos', async () => {
    const { spots } = await T.generate({ count: 8, seed: 21 });
    const st = T.newState();
    for (const s of spots) {
      const best = T.score(s, s.bestKey);
      assert(best.correct && best.evLossBB === 0);
      const worst = s.analysis.options.slice().sort((a, b) => a.ev - b.ev)[0];
      const w = T.score(s, worst.key);
      assert(!w.correct && w.evLossBB > 0);
      const r0 = st.rating;
      assert(T.applyAnswer(st, s, best) > 0 && st.rating > r0);
      const r1 = st.rating;
      const d = T.applyAnswer(st, s, w);
      assert(d <= -5 && d >= -20 && st.rating === r1 + d);
    }
    assert.strictEqual(st.answered, 16);
    assert.strictEqual(st.correct, 8);
  });
  await t('racha del reto diario', async () => {
    const st = T.newState();
    T.finishDaily(st, '2026-12-04', Array(10).fill(true));
    assert.strictEqual(st.streak.days, 1);
    T.finishDaily(st, '2026-12-05', Array(10).fill(true));
    assert.strictEqual(st.streak.days, 2);
    assert.strictEqual(T.streakAlive(st, '2026-12-06'), 2);
    assert.strictEqual(T.streakAlive(st, '2026-12-08'), 0);
    T.finishDaily(st, '2026-12-08', [true, false, false, false, false, false, false, false, false, false]);
    assert.strictEqual(st.streak.days, 1);
    assert.strictEqual(T.prevDay('2027-01-01'), '2026-12-31');
    const b = T.newState(); const r = b.rating;
    assert.strictEqual(T.finishDaily(b, '2026-12-05', Array(10).fill(true)), 25);
    assert.strictEqual(b.rating, r + 25);
  });
  await t('niveles', async () => {
    assert.strictEqual(T.rankOf(1000).name, 'Aficionado');
    assert.strictEqual(T.rankOf(1000).next, 'Regular');
    assert.strictEqual(T.rankOf(1750).name, 'Leyenda');
    assert.strictEqual(T.rankOf(1750).progress, 1);
    assert.strictEqual(T.rankOf(0).name, 'Novato');
  });
  await t('plan y repaso desde informes', async () => {
    const reps = [1, 2, 3].map((i) => JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'report-' + i + '.json'))));
    const focus = T.planFocus(reps, T.newState());
    assert(focus.length >= 1 && focus.every((f) => PK.Coach.LEAKS[f.key]));
    const st = T.newState();
    const items = T.reviewItems(reps, st);
    assert(items.length >= 1);
    const sp = T.reviewSpot(items[0]);
    assert.strictEqual(new Set(sp.analysis.options.map((o) => o.key)).size, sp.analysis.options.length);
    T.markReviewed(st, items[0].id, true);
    assert(T.reviewItems(reps, st).pop().mastered, 'los dominados van al final');
    assert.deepStrictEqual(T.planFocus([], T.newState()), []);
  });
  console.log('train OK', n, 'grupos');
})().catch((e) => { console.error(e); process.exit(1); });
