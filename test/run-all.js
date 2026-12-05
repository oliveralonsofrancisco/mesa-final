// node test/run-all.js [--sin-ui] [--sin-sim] [--bots]
// Compila (node build.js), comprueba la sintaxis de src/ y test/ y ejecuta todas las pruebas en orden, incluidas las de la revisión
// adversarial (reglas, estrategia del coach y comprobaciones de interfaz). --bots añade la simulación larga de bots (review-bots.js, varios minutos).
// Muestra una línea por prueba con su resultado y termina con código 1 si alguna falla.
const { spawnSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const args = process.argv.slice(2);
const noUI = args.includes('--sin-ui'), noSim = args.includes('--sin-sim'), withBots = args.includes('--bots');

const steps = [
  ['build', ['build.js']],
  ['engine', ['test/engine.test.js']],
  ['game', ['test/game.test.js']],
  ['store', ['test/store.test.js']],
  ['ai', ['test/ai.test.js']],
  ['coach', ['test/coach.test.js']],
  ['train (entrenamiento)', ['test/train.test.js']],
  ['replay (repetición)', ['test/replay.test.js']],
  ['review-rules (reglas, motor y store)', ['test/review-rules.test.js']],
  ['review-strategy (coach e informe)', ['test/review-strategy.test.js']],
];
if (!noSim) steps.push(['sim (integración, 150 torneos)', ['test/sim.js', '150', '1']]);
if (!noUI) {
  steps.push(['smoke', ['test/smoke.js']], ['views-preview', ['test/views-preview.js']], ['ui-play (escritorio y móvil)', ['test/ui-play.js']],
    ['ui-modes', ['test/ui-modes.js']], ['ui-sizes', ['test/ui-sizes.js']], ['ui-cloud', ['test/ui-cloud.js']], ['ui-review (hallazgos de interfaz)', ['test/ui-review.js']], ['ui-landscape (móvil en horizontal)', ['test/ui-landscape.js']], ['ui-train (entrenar)', ['test/ui-train.js']], ['ui-replay (repetición)', ['test/ui-replay.js']]);
}
if (withBots) steps.push(['review-bots (dificultad, estilo y estrategias triviales)', ['test/review-bots.js', 'all', '1']]);

let failed = 0;
// Sintaxis de todos los ficheros JS
const files = ['build.js'].concat(['src', 'test'].flatMap((d) => fs.readdirSync(path.join(root, d)).filter((f) => f.endsWith('.js')).map((f) => d + '/' + f)));
const bad = files.filter((f) => spawnSync(process.execPath, ['--check', f], { cwd: root }).status !== 0);
console.log((bad.length ? 'FALLO ' : 'ok    ') + 'node --check en ' + files.length + ' ficheros' + (bad.length ? ': ' + bad.join(', ') : ''));
if (bad.length) failed++;

for (const [name, argv] of steps) {
  const t0 = Date.now();
  const r = spawnSync(process.execPath, argv, { cwd: root, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  const out = (r.stdout || '') + (r.stderr || '');
  const lines = out.trim().split('\n').filter(Boolean);
  const last = lines[lines.length - 1] || '';
  const ok = r.status === 0;
  if (!ok) failed++;
  console.log((ok ? 'ok    ' : 'FALLO ') + name.padEnd(32) + ((Date.now() - t0) / 1000).toFixed(1).padStart(6) + ' s  ' + last.slice(0, 90));
  if (!ok) console.log(lines.slice(-12).map((l) => '        ' + l).join('\n'));
}
console.log(failed ? '\n' + failed + ' paso(s) con fallos' : '\nTodo correcto');
process.exit(failed ? 1 : 0);
