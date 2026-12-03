// node test/coach.sim.js [torneos=40] [dificultad=normal]
// Un "héroe" que sigue siempre la jugada de mayor EV del coach juega torneos reales (src/game.js) contra bots.
// Sirve para comprobar que el consejo es bueno de verdad: debe ganar bastante más que el 16,7 % del azar en mesas de 6.
require('../src/engine.js');
require('../src/ai.js');
require('../src/game.js');
require('../src/coach.js');
const { Engine: E, AI, Game: G, Coach: C } = globalThis.PK;

const N = Number(process.argv[2]) || 40;
const DIFF = process.argv[3] || 'normal';
const places = [];
let worstMs = 0;
for (let i = 0; i < N; i++) {
  const rng = E.makeRng(100 + i);
  const bots = AI.makeBots(5, DIFF, rng);
  const session = new C.Session({ difficulty: DIFF, numPlayers: 6, startStack: 1500, startBB: 20, blindSpeed: 'normal' });
  const tour = new G.Tournament({ seed: 3000 + i, numBots: 5, startStack: 1500, startBB: 20, blindSpeed: 'normal', bots, difficulty: DIFF },
    { decide: (view, seat) => AI.decide(view, seat, { rng, strict: true }) });
  for (let g = 0; !tour.isOver() && g < 40000; g++) {
    const ev = tour.advance();
    if (!ev) break;
    if (ev.type !== 'heroTurn') continue;
    const view = tour.getView(0);
    const t0 = process.hrtime.bigint();
    const an = AI.analyze(view, 0, { iters: 3000, rng });
    worstMs = Math.max(worstMs, Number(process.hrtime.bigint() - t0) / 1e6);
    const best = an.options.find((o) => o.key === an.bestKey);
    const action = { type: best.type, to: best.to };
    session.recordDecision(an, action, view);
    tour.act(0, action);
  }
  places.push(tour.getState().heroPlace);
}
const wins = places.filter((p) => p === 1).length;
console.log('Héroe que sigue al coach contra bots ' + DIFF + ': ' + N + ' torneos de 6 jugadores');
console.log('  puesto medio ' + (places.reduce((a, b) => a + b, 0) / N).toFixed(2) + ' (azar 3,50) · victorias ' + wins + '/' + N + ' (' + ((wins / N) * 100).toFixed(0) + ' %, azar 17 %) · analyze más lento ' + worstMs.toFixed(1) + ' ms');
console.log('  puestos: ' + places.join(' '));
