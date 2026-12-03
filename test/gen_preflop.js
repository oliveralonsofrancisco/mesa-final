require('../src/engine.js');
const E = globalThis.PK.Engine;
const rng = E.makeRng(12345);
const eq1 = {}, eq3 = {};
for (const cls of E.CLASSES) {
  const r1 = E.RANKS.indexOf(cls[0]), r2 = E.RANKS.indexOf(cls[1]);
  const suited = cls[2] === 's';
  const h = [E.makeCard(r1, 3), E.makeCard(r2, suited ? 3 : 2)];
  eq1[cls] = Math.round(E.equity({ hero: h, opps: [null], iters: 60000, rng }).equity * 10000) / 10000;
  eq3[cls] = Math.round(E.equity({ hero: h, opps: [null, null, null], iters: 40000, rng }).equity * 10000) / 10000;
}
const fmt = (o) => '{' + Object.entries(o).map(([k, v]) => `'${k}':${v}`).join(',') + '}';
console.log(`  Object.assign(PREFLOP_EQ, ${fmt(eq1)});\n  Object.assign(PREFLOP_EQ3, ${fmt(eq3)});`);
