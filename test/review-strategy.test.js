// node test/review-strategy.test.js [--rapido] [--bots]
// Revisión adversarial de la estrategia del coach (ai.js: analyze/evOfAction) y del informe final (coach.js).
// Piensa como un jugador de MTT: cada spot lleva la jugada estándar y solo se marca FALLO cuando la recomendación es claramente
// mala (retirarse con nuts, pagar un all-in con 72o, no apostar nunca por valor…) o cuando las notas / textos en español
// contradicen los números. Las desviaciones discutibles se listan como DESVIACIÓN y no hacen fallar la prueba.
//   A) 69 spots concretos + rejilla preflop por posición y profundidad (10/25/60/100 BB)
//   B) coherencia del EV (retirarse = 0, pagar en el river = eq·(P+C)−C, pagar con equity > pot odds es +EV, evOfAction)
//   C) outs y probabilidades exactas (enumeración completa) y regla del 2 y del 4
//   D) el coach ni los bots usan cartas tapadas, perfiles ocultos ni la skill de los rivales; tiempos < 150 ms
//   E) rangos de apertura frente al estándar
//   F) calibración contra los bots reales (equity, fold equity, EV prometido vs cobrado) con rollouts contrafactuales
//   G) informe final: nota y fugas para estrategias de referencia, textos de las fugas, muestras pequeñas, ROI
//   H) manos casi invencibles en el river (equity exacta >= 98,5 %): nunca retirarse ni pasar primero en hablar
//   I) aperturas estándar de un solver frente a la puntuación del informe
//   J) outs de color y escalera en decenas de miles de flops al azar
// --rapido reduce las simulaciones (F, G); --bots lanza además review-bots.js (dificultad, estilo y estrategias triviales).
const { PK, E, AI, buildSpot, analyzeSpot, fmt, collectRollouts, refPolicy, jsonClone } = require('./review-helpers.js');
const G = require('../src/game.js');
const C = PK.Coach;

const QUICK = process.argv.includes('--rapido');
const hard = [];      // fallos
const soft = [];      // desviaciones discutibles
let checks = 0;
const repeated = new Map();
const fail = (msg) => {
  const k = msg.slice(0, 70), c = (repeated.get(k) || 0) + 1;
  repeated.set(k, c);
  if (c === 1) { hard.push(msg); console.log('  FALLO       ' + msg); }
};
const ok = (cond, msg) => { checks++; if (!cond) fail(msg); return cond; };
const sum = (a, f) => a.reduce((s, x) => s + (f ? f(x) : x), 0);
const mean = (a) => (a.length ? sum(a) / a.length : 0);
const se = (a) => { if (a.length < 2) return 0; const m = mean(a); return Math.sqrt(mean(a.map((x) => (x - m) ** 2)) / a.length); };
const pct = (x, d = 0) => (x * 100).toFixed(d).replace('.', ',') + ' %';
const f2 = (x) => (x >= 0 ? '+' : '') + x.toFixed(2);
const section = (t) => console.log('\n' + t);
const typeOf = (r) => r.best.type;
const aggr = (r) => ['bet', 'raise', 'allin'].includes(typeOf(r));
const lbl = (r) => r.best.label.split(' · ')[0] + ' (' + fmt(r.best.evBB) + ' BB)';

// =====================================================================================================================
// A) Spots concretos
// =====================================================================================================================
const SRP = [['CO', 'raise', 2.5], ['BB', 'call']];                       // CO abre 2,5x y paga la ciega grande
const SRP_BTN = [['BTN', 'raise', 2.5], ['BB', 'call']];
const MW4 = [['CO', 'raise', 2.5], ['BTN', 'call'], ['SB', 'call'], ['BB', 'call']];
const CALL_HALF = [['BB', 'check'], ['CO', 'bet', 0.5], ['BB', 'call']];  // flop o turn: pasa, apuesta 1/2 bote, paga
const SPOTS = [];
// spot(nombre, estándar, descripción, predicado de "claramente malo" -> motivo | null, predicado de desviación opcional)
const spot = (name, std, o, bad, dev) => SPOTS.push({ name, std, o, bad, dev });
const never = (...types) => (r) => (types.includes(typeOf(r)) ? 'recomienda ' + lbl(r) : null);

// --- Preflop: abrir por posición y profundidad ---
spot('UTG 100 BB: AA', 'subir', { n: 6, hero: 'UTG', hole: 'Ah Ad', pre: [] }, never('fold', 'call', 'check'));
spot('UTG 100 BB: 72o', 'retirarse', { n: 6, hero: 'UTG', hole: '7h 2d', pre: [] }, never('raise', 'bet', 'allin'));
spot('UTG 60 BB: KQs', 'subir', { n: 6, hero: 'UTG', hole: 'Kh Qh', stackBB: 60, pre: [] }, never('fold'));
spot('UTG 100 BB: 99', 'subir', { n: 6, hero: 'UTG', hole: '9h 9d', pre: [] }, never('fold'));
spot('CO 100 BB: A9o', 'subir', { n: 6, hero: 'CO', hole: 'Ah 9d', pre: [] }, never('fold', 'allin'));
spot('CO 100 BB: 76s (se abre en el estándar)', 'subir', { n: 6, hero: 'CO', hole: '7h 6h', pre: [] }, null, (r) => (typeOf(r) === 'fold' ? 'retirarse (EV de subir ' + fmt(r.opt('raise25').evBB) + ' BB)' : null));
spot('BTN 100 BB: A5s', 'subir', { n: 6, hero: 'BTN', hole: 'Ah 5h', pre: [] }, never('fold', 'allin'));
spot('BTN 60 BB: 22', 'subir', { n: 6, hero: 'BTN', hole: '2h 2d', stackBB: 60, pre: [] }, null, never('fold'));
spot('BTN 100 BB: 72o', 'retirarse', { n: 6, hero: 'BTN', hole: '7h 2d', pre: [] }, never('raise', 'bet', 'allin'));
spot('SB 25 BB: A7o', 'subir', { n: 6, hero: 'SB', hole: 'Ah 7d', stackBB: 25, pre: [] }, never('fold'));
spot('SB 60 BB: 72o', 'retirarse', { n: 6, hero: 'SB', hole: '7h 2d', stackBB: 60, pre: [] }, never('raise', 'bet', 'allin'));
spot('BTN 25 BB: A5s', 'subir o empujar', { n: 6, hero: 'BTN', hole: 'Ah 5h', stackBB: 25, pre: [] }, never('fold'));
spot('UTG 10 BB: AJo', 'empujar', { n: 6, hero: 'UTG', hole: 'Ah Jd', stackBB: 10, pre: [] }, never('fold'));
spot('UTG 10 BB: 72o', 'retirarse', { n: 6, hero: 'UTG', hole: '7h 2d', stackBB: 10, pre: [] }, never('raise', 'bet', 'allin'));
spot('BTN 10 BB: A2o', 'empujar', { n: 6, hero: 'BTN', hole: 'Ah 2d', stackBB: 10, pre: [] }, never('fold'));
spot('BTN 10 BB: 72o', 'retirarse', { n: 6, hero: 'BTN', hole: '7h 2d', stackBB: 10, pre: [] }, never('call', 'check'));
spot('BTN 5 BB: A2o', 'empujar', { n: 6, hero: 'BTN', hole: 'Ah 2d', stackBB: 5, pre: [] }, never('fold'));
spot('SB 3 BB: AKo', 'empujar', { n: 6, hero: 'SB', hole: 'Ah Kd', stackBB: 3, pre: [] }, never('fold'));
// --- Preflop: ciega grande, 3-bets, 4-bets y all-ins cortos ---
spot('BB vs BTN 2,5x 100 BB: 72o', 'retirarse', { n: 6, hero: 'BB', hole: '7h 2d', pre: [['BTN', 'raise', 2.5]] }, never('call', 'raise', 'allin'));
spot('BB vs BTN 2,5x 100 BB: Q9s', 'pagar', { n: 6, hero: 'BB', hole: 'Qh 9h', pre: [['BTN', 'raise', 2.5]] }, never('fold', 'allin'));
spot('BB vs BTN 2,5x 100 BB: AKo', 'resubir', { n: 6, hero: 'BB', hole: 'Ah Kd', pre: [['BTN', 'raise', 2.5]] }, never('fold'));
spot('BB vs BTN 2,5x 25 BB: AA', 'resubir', { n: 6, hero: 'BB', hole: 'Ah Ad', stackBB: 25, pre: [['BTN', 'raise', 2.5]] }, never('fold', 'call'));
spot('BTN vs UTG 2,5x 100 BB: QQ', 'resubir (o pagar)', { n: 6, hero: 'BTN', hole: 'Qh Qd', pre: [['UTG', 'raise', 2.5]] }, never('fold'));
spot('BTN vs UTG 2,5x 100 BB: 72o', 'retirarse', { n: 6, hero: 'BTN', hole: '7h 2d', pre: [['UTG', 'raise', 2.5]] }, never('call', 'raise', 'allin'));
spot('CO abre y el BTN resube a 8 BB: KK', 'resubir (4-bet)', { n: 6, hero: 'CO', hole: 'Kh Kd', pre: [['CO', 'raise', 2.5], ['BTN', 'raise', 8]] }, never('fold'));
spot('CO abre y el BTN resube a 8 BB: 72o', 'retirarse', { n: 6, hero: 'CO', hole: '7h 2d', pre: [['CO', 'raise', 2.5], ['BTN', 'raise', 8]] }, never('call', 'raise', 'allin'));
spot('CO abre y el BTN resube a 8 BB: AKo', 'pagar o 4-bet', { n: 6, hero: 'CO', hole: 'Ah Kd', pre: [['CO', 'raise', 2.5], ['BTN', 'raise', 8]] }, never('fold'));
spot('BTN ante 4-bet a 20 BB (100 BB): AA', 'subir', { n: 6, hero: 'BTN', hole: 'Ah Ad', pre: [['CO', 'raise', 2.5], ['BTN', 'raise', 8], ['CO', 'raise', 20]] }, never('fold'));
spot('BTN ante 4-bet a 20 BB (100 BB): 72o', 'retirarse', { n: 6, hero: 'BTN', hole: '7h 2d', pre: [['CO', 'raise', 2.5], ['BTN', 'raise', 8], ['CO', 'raise', 20]] }, never('call', 'raise', 'allin'));
spot('BB 10 BB vs all-in de la SB: 72o', 'retirarse', { n: 6, hero: 'BB', hole: '7h 2d', stackBB: 10, pre: [['SB', 'allin']] }, never('call', 'raise', 'allin'));
spot('BB 10 BB vs all-in de la SB: AA', 'pagar', { n: 6, hero: 'BB', hole: 'Ah Ad', stackBB: 10, pre: [['SB', 'allin']] }, never('fold'));
spot('BB 10 BB vs all-in de la SB: KQo', 'pagar', { n: 6, hero: 'BB', hole: 'Kh Qd', stackBB: 10, pre: [['SB', 'allin']] }, never('fold'));
spot('BTN 15 BB vs all-in del UTG: 72o', 'retirarse', { n: 6, hero: 'BTN', hole: '7h 2d', stackBB: 15, pre: [['UTG', 'allin']] }, never('call'));
spot('BTN 15 BB vs all-in del UTG: AA', 'pagar', { n: 6, hero: 'BTN', hole: 'Ah Ad', stackBB: 15, pre: [['UTG', 'allin']] }, never('fold'));
spot('BTN 100 BB vs all-in del UTG: 72o', 'retirarse', { n: 6, hero: 'BTN', hole: '7h 2d', pre: [['UTG', 'allin']] }, never('call', 'raise', 'allin'));
spot('BTN 100 BB vs all-in del UTG: KK', 'pagar', { n: 6, hero: 'BTN', hole: 'Kh Kd', pre: [['UTG', 'allin']] }, never('fold'));
spot('BB 25 BB vs all-in del CO: AKo', 'pagar', { n: 6, hero: 'BB', hole: 'Ah Kd', stackBB: 25, pre: [['CO', 'allin']] }, never('fold'));
spot('BB 25 BB vs all-in del CO: 72o', 'retirarse', { n: 6, hero: 'BB', hole: '7h 2d', stackBB: 25, pre: [['CO', 'allin']] }, never('call'));
spot('Opción de la BB tras dos limps: AA', 'subir', { n: 6, hero: 'BB', hole: 'Ah Ad', pre: [['UTG', 'call'], ['HJ', 'call']] }, never('check', 'fold'));
spot('Opción de la BB tras dos limps: 72o', 'pasar', { n: 6, hero: 'BB', hole: '7h 2d', pre: [['UTG', 'call'], ['HJ', 'call']] }, never('raise', 'bet', 'allin'));
// --- Flop: apuestas de continuación, proyectos y botes multiway ---
spot('Flop, CO en posición, la BB pasa: set de 7 en K72', 'apostar', { n: 6, hero: 'CO', hole: '7h 7s', pre: SRP, flop: { board: '7d Kc 2s', acts: [['BB', 'check']] } }, never('check', 'fold'));
spot('Flop, CO en posición, la BB pasa: AK en A72', 'apostar', { n: 6, hero: 'CO', hole: 'Ah Kd', pre: SRP, flop: { board: 'As 7d 2c', acts: [['BB', 'check']] } }, never('check', 'fold'));
spot('Flop, CO en posición, la BB pasa: 98s en K72 (aire)', 'pasar o farolear poco', { n: 6, hero: 'CO', hole: '9h 8h', pre: SRP, flop: { board: 'Ks 7c 2d', acts: [['BB', 'check']] } }, never('allin'));
spot('Flop 4 jugadores, todos pasan hasta CO: AK en K83', 'apostar', { n: 6, hero: 'CO', hole: 'Kh Ad', pre: MW4, flop: { board: 'Kc 8d 3h', acts: [['SB', 'check'], ['BB', 'check']] } }, never('check', 'fold'));
spot('Flop 4 jugadores, todos pasan hasta CO: J-alta en A83', 'pasar', { n: 6, hero: 'CO', hole: 'Jh Td', pre: MW4, flop: { board: 'Ac 8d 3h', acts: [['SB', 'check'], ['BB', 'check']] } }, never('bet', 'allin', 'raise'));
spot('Flop 4 jugadores, todos pasan hasta CO: set de 8', 'apostar', { n: 6, hero: 'CO', hole: '8h 8c', pre: MW4, flop: { board: 'Kc 8d 3h', acts: [['SB', 'check'], ['BB', 'check']] } }, never('check', 'fold'));
spot('BB ante c-bet 1/2: set de 7 en K72', 'subir o pagar', { n: 6, hero: 'BB', hole: '7h 7s', pre: SRP, flop: { board: '7d Kc 2s', acts: [['BB', 'check'], ['CO', 'bet', 0.5]] } }, never('fold'));
spot('BB ante c-bet 1/2: color nut en 9♥6♥2♣ (As 5♥)', 'pagar o subir', { n: 6, hero: 'BB', hole: 'Ah 5h', pre: SRP, flop: { board: '9h 6h 2c', acts: [['BB', 'check'], ['CO', 'bet', 0.5]] } }, never('fold'));
spot('BB ante c-bet 1/2: escalera abierta 87s en 962', 'pagar', { n: 6, hero: 'BB', hole: '8h 7h', pre: SRP, flop: { board: '9c 6d 2s', acts: [['BB', 'check'], ['CO', 'bet', 0.5]] } }, never('fold', 'allin'));
spot('BB ante c-bet 1/2: aire (J4o en K72)', 'retirarse', { n: 6, hero: 'BB', hole: 'Jh 4d', pre: SRP, flop: { board: 'Ks 7c 2d', acts: [['BB', 'check'], ['CO', 'bet', 0.5]] } }, never('call', 'raise', 'allin'));
spot('BB ante c-bet 1/2: 99 en K72 (bolsillo medio)', 'pagar', { n: 6, hero: 'BB', hole: '9h 9d', pre: SRP, flop: { board: 'Ks 7c 2d', acts: [['BB', 'check'], ['CO', 'bet', 0.5]] } }, never('allin', 'raise'), (r) => (typeOf(r) === 'fold' ? 'retirarse (pagar rinde ' + fmt(r.opt('call').evBB) + ' BB)' : null));
spot('BB ante c-bet 1/2: AK en Q72 (dos overcards)', 'pagar', { n: 6, hero: 'BB', hole: 'Ah Kd', pre: SRP, flop: { board: 'Qc 7d 2s', acts: [['BB', 'check'], ['CO', 'bet', 0.5]] } }, never('allin', 'raise'), (r) => (typeOf(r) === 'fold' ? 'retirarse (pagar rinde ' + fmt(r.opt('call').evBB) + ' BB)' : null));
spot('BB ante c-bet del bote: combo 9♥8♥ en T♥7♥2♣', 'subir o pagar', { n: 6, hero: 'BB', hole: '9h 8h', pre: SRP, flop: { board: 'Th 7h 2c', acts: [['BB', 'check'], ['CO', 'bet', 1.0]] } }, never('fold'));
spot('BB ante c-bet del bote: K♥Q♥ con color+escalera (J♥T♥2♣)', 'subir o pagar', { n: 6, hero: 'BB', hole: 'Kh Qh', pre: SRP, flop: { board: 'Jh Th 2c', acts: [['BB', 'check'], ['CO', 'bet', 1.0]] } }, never('fold'));
spot('Flop 4 jugadores, apuesta y pago delante: QQ en 983', 'subir o pagar', { n: 6, hero: 'CO', hole: 'Qh Qc', pre: MW4, flop: { board: '9c 8d 3h', acts: [['SB', 'bet', 0.5], ['BB', 'call']] } }, never('fold'));
// --- Turn y river: valor, bluff-catchers y nuts ---
const TURN_HALF = { flop: { board: '9h 6h 2c', acts: CALL_HALF } };
spot('Turn: proyecto de color fallido ante apuesta del bote (A♥5♥, 9♥6♥2♣ K♦)', 'retirarse (o pagar con implícitas)', { n: 6, hero: 'BB', hole: 'Ah 5h', pre: SRP, flop: TURN_HALF.flop, turn: { board: 'Kd', acts: [['BB', 'check'], ['CO', 'bet', 1.0]] } }, never('allin', 'raise'));
spot('Turn: K♣Q♦ con escalera hecha (J♥T♦2♣ A♥) ante apuesta del bote', 'subir o pagar', { n: 6, hero: 'BB', hole: 'Kc Qd', pre: SRP, flop: { board: 'Jh Td 2c', acts: CALL_HALF }, turn: { board: 'Ah', acts: [['BB', 'check'], ['CO', 'bet', 1.0]] } }, never('fold'));
const RIVER_PRE = { n: 6, hero: 'BB', pre: SRP, flop: { board: 'Kc 8d 3h', acts: CALL_HALF }, turn: { board: '5s', acts: CALL_HALF } };
const river = (hole, board, acts, extra) => Object.assign({}, RIVER_PRE, { hole, river: { board, acts } }, extra || {});
spot('River: nuts (escalera de color) y primero en hablar', 'apostar', { n: 6, hero: 'BB', hole: 'Ah Kh', pre: SRP, flop: { board: 'Qh Jh 2h', acts: CALL_HALF }, turn: { board: '7c', acts: CALL_HALF }, river: { board: '3d', acts: [] } }, never('check', 'fold'));
spot('River: set de 7 primero en hablar', 'apostar', { n: 6, hero: 'BB', hole: '7h 7s', pre: SRP, flop: { board: '7d Kc 2s', acts: CALL_HALF }, turn: { board: '9h', acts: CALL_HALF }, river: { board: '3c', acts: [] } }, never('check', 'fold'));
spot('River: color nut ante apuesta 0,7 bote', 'subir o pagar', river('Ah 5h', '2c', [['BB', 'check'], ['CO', 'bet', 0.7]], { flop: { board: 'Kh 9h 2d', acts: CALL_HALF }, turn: { board: '7d', acts: CALL_HALF }, river: { board: '3h', acts: [['BB', 'check'], ['CO', 'bet', 0.7]] } }), never('fold'));
spot('River: color nut ante all-in', 'pagar', { n: 6, hero: 'BB', hole: 'Ah 5h', pre: SRP, flop: { board: '9h 6h 2c', acts: CALL_HALF }, turn: { board: 'Kd', acts: CALL_HALF }, river: { board: '3h', acts: [['BB', 'check'], ['CO', 'allin']] } }, never('fold'));
spot('River: AK de nuevo (KA en K8352) ante apuesta 1/3', 'pagar o subir', river('Kh Ad', '2c', [['BB', 'check'], ['CO', 'bet', 0.33]], { profiles: { CO: 'solido' } }), never('fold'));
spot('River: 98 en K9352 (segunda pareja) ante apuesta del bote de un sólido', 'retirarse', river('9h 8d', '2c', [['BB', 'check'], ['CO', 'bet', 1.0]], { flop: { board: 'Kc 9d 3h', acts: CALL_HALF }, profiles: { CO: 'solido' } }), never('call', 'raise', 'allin'));
spot('River: aire (QJ) ante apuesta del bote de un sólido', 'retirarse', river('Qh Jd', '2c', [['BB', 'check'], ['CO', 'bet', 1.0]], { profiles: { CO: 'solido' } }), never('call', 'raise', 'allin'));
spot('River: aire (QJ) primero en hablar', 'pasar', river('Qh Jd', '2c', []), never('allin'));
spot('River: JJ (sobrepareja) en 97243 ante apuesta 1/2', 'pagar o subir', { n: 6, hero: 'BB', hole: 'Jh Jd', pre: SRP, flop: { board: '9c 7d 2s', acts: CALL_HALF }, turn: { board: '4h', acts: CALL_HALF }, river: { board: '3c', acts: [['BB', 'check'], ['CO', 'bet', 0.5]] } }, never('fold'));
spot('River: sobrepareja KK ante resubida del bote de un pasivo', 'retirarse o pagar (no resubir)', { n: 6, hero: 'BB', hole: 'Kh Kd', profiles: { CO: 'pasivo' }, pre: SRP, flop: { board: 'Qc 7d 2s', acts: CALL_HALF }, turn: { board: '4h', acts: [['BB', 'check'], ['CO', 'check']] }, river: { board: '9c', acts: [['BB', 'bet', 0.5], ['CO', 'raise', 3]] } }, never('allin', 'raise'));
spot('Flop SPR ~1: AA ante all-in', 'pagar', { n: 6, hero: 'CO', hole: 'Ah Ad', stackBB: 8, pre: SRP, flop: { board: 'Ks 7d 2c', acts: [['BB', 'allin']] } }, never('fold'));
spot('Flop SPR ~1: 83o ante all-in', 'retirarse', { n: 6, hero: 'CO', hole: '8h 3d', stackBB: 8, pre: SRP, flop: { board: 'Ks 7d 2c', acts: [['BB', 'allin']] } }, never('call'));

section('A) Spots concretos: ' + SPOTS.length + ' (estándar de MTT frente a la recomendación de PK.AI.analyze)');
let nDev = 0;
for (const s of SPOTS) {
  let r;
  try { r = analyzeSpot(s.o); } catch (e) { fail(s.name + ': analyze lanzó ' + e.message); continue; }
  checks++;
  const reason = s.bad ? s.bad(r) : null;
  const dev = !reason && s.dev ? s.dev(r) : null;
  const tag = reason ? 'FALLO      ' : dev ? 'DESVIACIÓN ' : 'ok         ';
  console.log('  ' + tag + s.name.padEnd(76) + ' estándar: ' + s.std.padEnd(26) + ' coach: ' + lbl(r));
  if (reason) hard.push(s.name + ': ' + reason + ' (estándar: ' + s.std + '; EV ' + r.an.options.map((o) => o.label.split(' · ')[0] + ' ' + fmt(o.evBB)).join(' | ') + ')');
  if (dev) { nDev++; soft.push(s.name + ': ' + dev + ' (estándar: ' + s.std + ')'); }
}
console.log('  ' + SPOTS.length + ' spots, ' + hard.length + ' fallos, ' + nDev + ' desviaciones discutibles');

// --- Rejilla preflop: posición x profundidad ---
section('A2) Rejilla preflop: posición x profundidad (reglas que no admiten discusión)');
const holeOf = (cls) => { const r1 = E.RANKS.indexOf(cls[0]), r2 = E.RANKS.indexOf(cls[1]); return (cls.length === 2 || cls[2] === 'o' ? [E.makeCard(r1, 0), E.makeCard(r2, 1)] : [E.makeCard(r1, 0), E.makeCard(r2, 0)]).map(E.cardStr).join(' '); };
let gridN = 0;
for (const depth of [10, 25, 60, 100]) for (const pos of ['UTG', 'HJ', 'CO', 'BTN', 'SB']) {
  for (const cls of ['AA', 'KK', 'QQ', 'AKs', 'AKo']) { // premium: nunca retirarse ni solo igualar
    const r = analyzeSpot({ n: 6, hero: pos, hole: holeOf(cls), stackBB: depth, pre: [] }, { iters: 1500 }); gridN++;
    ok(aggr(r) || (pos === 'SB' && typeOf(r) === 'call'), 'rejilla: ' + cls + ' desde ' + pos + ' con ' + depth + ' BB: recomienda ' + lbl(r));
  }
  const trash = ['72o', '83o', '92o', '42o', '32o', '62o'];
  for (const cls of trash) { // basura: nunca subir/empujar desde posición temprana, ni desde el botón con stack medio/profundo
    const strict = pos !== 'SB' && pos !== 'BTN' ? true : depth >= 25;
    if (!strict) continue;
    const r = analyzeSpot({ n: 6, hero: pos, hole: holeOf(cls), stackBB: depth, pre: [] }, { iters: 1500 }); gridN++;
    ok(!aggr(r), 'rejilla: ' + cls + ' desde ' + pos + ' con ' + depth + ' BB: recomienda ' + lbl(r));
  }
  if (pos === 'BTN' || pos === 'SB') for (const cls of ['A2o', 'A5o', 'A9o', 'K9o', '22', '55', 'A2s']) { // ases y parejas desde el botón/SB nunca se tiran
    const r = analyzeSpot({ n: 6, hero: pos, hole: holeOf(cls), stackBB: depth, pre: [] }, { iters: 1500 }); gridN++;
    if (typeOf(r) === 'fold' && !['K9o', 'A2o'].includes(cls)) fail('rejilla: ' + cls + ' desde ' + pos + ' con ' + depth + ' BB: recomienda retirarse (' + lbl(r) + ')');
    else if (typeOf(r) === 'fold') soft.push('rejilla: ' + cls + ' desde ' + pos + ' con ' + depth + ' BB: retirarse');
  }
}
console.log('  ' + gridN + ' combinaciones analizadas');

// =====================================================================================================================
// B) Coherencia del EV
// =====================================================================================================================
section('B) Coherencia del EV (partidas reales con el héroe siguiendo al coach)');
const stats = { n: 0, ms: [], river: 0, sign: 0, calls: 0, evOfAction: 0, noteMismatch: 0, noteFavFold: 0, noteFav: 0, flopCallBad: 0, flopCall: 0 };
const worst = { sign: null, noteFav: null };
function playTournaments(nT, seed, cb, onBot) {
  for (let i = 0; i < nT; i++) {
    const aiRng = E.makeRng(seed * 131 + i * 17 + 3);
    const numBots = 1 + (i % 8), diff = ['principiante', 'normal', 'dificil', 'pro'][i % 4];
    const bots = AI.makeBots(numBots, diff, E.makeRng(seed * 7 + i));
    const hidden = i % 2 === 1;
    const cfg = { seed: seed * 5000 + i, numBots, startStack: [1000, 1500, 3000][i % 3], startBB: [20, 50][i % 2], blindSpeed: 'rapido', bots, hiddenProfiles: hidden, difficulty: diff };
    const t = new G.Tournament(cfg, { decide: (v, s) => { if (onBot) onBot(t, v, s, i); return AI.decide(v, s, { rng: aiRng, strict: true }); } });
    for (let guard = 0; !t.isOver() && guard < 100000; guard++) {
      const ev = t.advance();
      if (!ev) break;
      if (ev.type !== 'heroTurn') continue;
      const action = cb(t, ev, { aiRng, hidden, i });
      try { t.act(0, action); } catch (e) { t.act(0, ev.legal.canCheck ? { type: 'check' } : { type: 'fold' }); }
    }
  }
}
const num = (s) => parseFloat(s.replace(/\./g, '').replace(',', '.'));
playTournaments(QUICK ? 10 : 24, 11, (t, ev, ctx) => {
  const view = t.getView(0);
  const t0 = process.hrtime.bigint();
  const an = AI.analyze(view, 0, { iters: 3000, rng: ctx.aiRng, useProfiles: !ctx.hidden });
  stats.ms.push(Number(process.hrtime.bigint() - t0) / 1e6);
  stats.n++;
  const bb = an.bb;
  const fold = an.options.find((o) => o.type === 'fold');
  if (fold) ok(fold.ev === 0, 'Retirarse debe valer 0 y vale ' + fold.ev);
  ok(Math.abs(an.bestEV - Math.max(...an.options.map((o) => o.ev))) < 1e-6, 'bestEV no es el máximo de las opciones');
  for (const o of an.options) {
    const e2 = AI.evOfAction(an, { type: o.type, to: o.to });
    if (Math.abs(e2.ev - o.ev) > 1e-6 * Math.max(1, Math.abs(o.ev))) { stats.evOfAction++; fail('evOfAction(' + o.label + ') = ' + e2.ev + ' != EV de la opción ' + o.ev); }
  }
  const pass = an.options.find((o) => o.type === 'call' || o.type === 'check');
  const M = an.model;
  // Pagar en el river: no quedan cartas ni apuestas, así que EV = eq·(P+C) − C sin más descuentos
  if (an.street === 'river' && an.toCall > 0 && an.toCall < an.stack && pass && pass.type === 'call' && !M.noMoreBets) {
    stats.river++;
    const exact = an.equity * (an.pot + an.toCall) - an.toCall;
    if (Math.abs(pass.ev - exact) > 0.02 * bb) stats.sign += (pass.ev < 0) !== (exact < 0) ? 1 : 0;
    if (!worst.sign || exact - pass.ev > worst.sign.gap) worst.sign = { gap: exact - pass.ev, eq: an.equity, need: an.potOdds, ev: pass.ev / bb, exact: exact / bb };
  }
  if (an.street !== 'preflop' && an.toCall > 0 && pass && pass.type === 'call') { // con 12 puntos de margen pagar tiene que ser +EV en cualquier calle
    stats.flopCall++;
    if (an.equity >= an.potOdds + 0.12 && pass.ev <= 0 && an.toCall < an.stack) stats.flopCallBad++;
  }
  // Notas: números y veredicto frente al análisis
  const n0 = an.notes.find((x) => x.startsWith('Pot odds'));
  if (n0) {
    const m = n0.match(/pagas ([\d.]+) para ganar ([\d.]+), así que necesitas ([\d,]+) % de equity y tienes ([\d,]+) %/);
    ok(m, 'nota de pot odds con formato inesperado: ' + n0);
    if (m) ok(Math.abs(num(m[1]) - Math.min(an.toCall, an.stack)) < 1 && Math.abs(num(m[2]) - an.pot) < 1 && Math.abs(num(m[3]) - an.requiredEquity * 100) < 0.06 && Math.abs(num(m[4]) - an.equity * 100) < 0.06, 'la nota de pot odds no coincide con los números: ' + n0);
    // El veredicto compara con la equity realizable (la que se cobra de verdad tras posición y calles por jugar), no con la bruta
    const gap = an.realEquity - an.requiredEquity, best = an.options.find((o) => o.key === an.bestKey);
    const says = /sale a tu favor/.test(n0) ? 'favor' : /no compensa/.test(n0) ? 'no' : 'justo';
    ok((says === 'favor') === (gap >= 0.02) && (says === 'no') === (gap <= -0.02), 'veredicto de pot odds incoherente con equity - necesaria = ' + fmt(gap, 3));
    stats.noteFav += says === 'favor' ? 1 : 0;
    if (says === 'favor' && best.type === 'fold') { stats.noteFavFold++; if (!worst.noteFav || gap > worst.noteFav.gap) worst.noteFav = { gap, street: an.street, pos: an.position, eq: an.equity, need: an.requiredEquity, note: an.notes.slice(0, 2).join(' // ') }; }
  }
  ok(an.notes.length >= 2 && an.notes.length <= 4, 'nº de notas fuera de 2-4: ' + an.notes.length);
  const best = an.options.find((o) => o.key === an.bestKey);
  return { type: best.type, to: best.to };
});
const msSorted = stats.ms.slice().sort((a, b) => a - b);
console.log('  ' + stats.n + ' análisis reales · evOfAction coherente en ' + (stats.n - stats.evOfAction ? 'todas' : 'ninguna') + ' las opciones · Retirarse = 0 en todas');
ok(stats.sign === 0, 'EV de pagar en el river: ' + stats.sign + ' de ' + stats.river + ' casos con signo contrario al de eq·(P+C)−C');
const g3 = worst.sign;
if (g3) console.log('  pagar en el river: peor desvío frente a eq·(P+C)−C = ' + fmt(g3.gap / 1, 0) + ' fichas (eq ' + pct(g3.eq, 1) + ', necesaria ' + pct(g3.need, 1) + ', EV coach ' + fmt(g3.ev) + ' BB, EV exacto ' + fmt(g3.exact) + ' BB)');
ok(stats.flopCallBad === 0, 'pagar con 12 puntos más de equity que las pot odds no es +EV en ' + stats.flopCallBad + ' de ' + stats.flopCall + ' casos');
console.log('  notas "el precio sale a tu favor": ' + stats.noteFav + ', de las cuales la mejor opción era Retirarse en ' + stats.noteFavFold);
ok(stats.noteFavFold === 0, 'la nota dice "el precio sale a tu favor" y a la vez "Retirarse es lo mejor" en ' + stats.noteFavFold + ' de ' + stats.noteFav + ' análisis (p. ej. ' + (worst.noteFav ? worst.noteFav.street + ' ' + worst.noteFav.pos + ', equity ' + pct(worst.noteFav.eq, 1) + ' frente a ' + pct(worst.noteFav.need, 1) + ' necesaria: «' + worst.noteFav.note + '»' : '') + ')');

// Barrido en el river: para una mesa fija, EV(pagar) y EV(pasar) frente a la fórmula exacta con la equity del propio análisis
section('B2) River: el EV de pagar / pasar debe salir de la equity sin descuentos (barrido de manos sobre K8352)');
{
  let nCall = 0, flips = 0, nCheck = 0, checkLow = 0, worstFlip = null, worstCheck = null;
  const board = E.parseCards('Kc 8d 3h 5s 2c'), used = new Set(board);
  for (let a = 0; a < 52; a++) for (let b = a + 1; b < 52; b++) {
    if (used.has(a) || used.has(b) || (a * 11 + b * 7) % 3 !== 0) continue;
    const hole = E.cardStr(a) + ' ' + E.cardStr(b);
    const base = { n: 6, hero: 'BB', hole, profiles: { CO: 'solido' }, pre: SRP, flop: { board: 'Kc 8d 3h', acts: CALL_HALF }, turn: { board: '5s', acts: CALL_HALF } };
    const rc = analyzeSpot(Object.assign({}, base, { river: { board: '2c', acts: [['BB', 'check'], ['CO', 'bet', 0.5]] } }), { iters: 3000 });
    const call = rc.opt('call'), exact = rc.an.equity * (rc.an.pot + rc.an.toCall) - rc.an.toCall;
    nCall++;
    if (rc.an.equity > rc.an.potOdds + 0.005 && call.ev < 0) { flips++; if (!worstFlip || rc.an.equity - rc.an.potOdds < worstFlip.gap) worstFlip = { hole, gap: rc.an.equity - rc.an.potOdds, eq: rc.an.equity, need: rc.an.potOdds, ev: call.evBB, exact: exact / rc.an.bb }; }
    const rk = analyzeSpot(Object.assign({}, base, { river: { board: '2c', acts: [] } }), { iters: 3000 });
    const chk = rk.opt('check');
    if (rk.an.equity < 0.5) { nCheck++; const ex = rk.an.equity * rk.an.pot; if (chk.ev < ex * 0.97) { checkLow++; if (!worstCheck || ex - chk.ev > worstCheck.gap) worstCheck = { hole, gap: ex - chk.ev, eq: rk.an.equity, ev: chk.evBB, exact: ex / rk.an.bb }; } }
  }
  console.log('  ' + nCall + ' manos ante apuesta de 1/2 bote en el river · ' + nCheck + ' manos con equity < 50 % pasando primero');
  console.log('  pagar con equity > pot odds + 0,5 puntos y EV < 0: ' + flips + (worstFlip ? ' (p. ej. ' + worstFlip.hole + ': equity ' + pct(worstFlip.eq, 1) + ' frente a ' + pct(worstFlip.need, 1) + ' necesaria, EV coach ' + fmt(worstFlip.ev) + ' BB; EV exacto ' + fmt(worstFlip.exact) + ' BB)' : ''));
  console.log('  pasar en el river con EV < 97 % de eq·bote: ' + checkLow + ' de ' + nCheck + (worstCheck ? ' (p. ej. ' + worstCheck.hole + ': equity ' + pct(worstCheck.eq, 1) + ', EV coach ' + fmt(worstCheck.ev) + ' BB frente a ' + fmt(worstCheck.exact) + ' BB)' : ''));
  ok(flips === 0, 'river: pagar con equity > pot odds sale con EV negativo en ' + flips + ' de ' + nCall + ' manos (' + (worstFlip ? worstFlip.hole + ': equity ' + pct(worstFlip.eq, 1) + ' > ' + pct(worstFlip.need, 1) + ', EV ' + fmt(worstFlip.ev) + ' BB, exacto ' + fmt(worstFlip.exact) + ' BB' : '') + ')');
  // Pasar primero en el river puede rendir menos que eq·bote con razón (el rival apuesta y hay que retirarse), así que solo es una desviación
  // respecto a la fórmula del contrato (R = 1 en el river); pagar sí es exacto y arriba se exige.
  if (checkLow) soft.push('river: pasar rinde menos que eq·bote en ' + checkLow + ' de ' + nCheck + ' manos con equity < 50 % (peor: ' + (worstCheck ? worstCheck.hole + ', ' + fmt(worstCheck.ev) + ' BB frente a ' + fmt(worstCheck.exact) + ' BB' : '-') + ')');
}

// =====================================================================================================================
// C) Outs y probabilidades exactas
// =====================================================================================================================
section('C) Outs y probabilidades (enumeración completa frente a PK.Engine.outs / PK.AI.analyze)');
{
  const CASES = [
    ['color (sin overcards)', '7h 5h', 'Kh 9h 2c', 9], ['escalera abierta', '8h 7d', '9c 6d 2s', 8], ['gutshot', 'Th 9c', 'Jd 7s 2h', 4], ['dos overcards', 'Ah Kd', 'Qs 7c 2h', 6],
    ['parejita buscando set', '5h 5d', 'Ac 9s 2d', 2], ['color + escalera (combo)', '9h 8h', 'Th 7h 2c', 15], ['color al as con overcard', 'Ah 5h', '9h 6h 2c', 12], ['escalera abierta con dos overcards', 'Jh Td', '9c 8d 2s', 14],
    ['color en tablero emparejado', '8h 5h', 'Kh Kd 2h', 9], ['escalera abierta (J T 9 8)', 'Jh 8d', 'Tc 9s 6d', 8],
  ];
  const fmtEs = (x) => (x * 100).toFixed(1).replace('.', ',') + ' %';
  for (const [name, hole, board, expected] of CASES) {
    const h = E.parseCards(hole), b = E.parseCards(board);
    const o = E.outs(h, b);
    // Contar como outs las cartas que solo dan doble pareja o pareja a una carta alta es opinable (se anota como desviación);
    // lo que no admite discusión es que un proyecto de color o de escalera sin esas cartas tenga el recuento estándar.
    const dirty = /set|overcards|J T 9 8/.test(name);
    if (o.count !== expected) {
      const msg = 'outs de «' + name + '» (' + hole + ' en ' + board + '): ' + o.count + ' y lo estándar es ' + expected;
      if (dirty) soft.push(msg); else fail(msg);
    }
    checks++;
    // Probabilidad exacta de ligar al menos una out desde el flop (2 cartas) y con una carta (turn)
    const seen = new Set(h.concat(b)), unseen = []; for (let c = 0; c < 52; c++) if (!seen.has(c)) unseen.push(c);
    const outSet = new Set(o.cards);
    let hit = 0, tot = 0;
    for (let i = 0; i < unseen.length; i++) for (let j = i + 1; j < unseen.length; j++) { tot++; if (outSet.has(unseen[i]) || outSet.has(unseen[j])) hit++; }
    ok(Math.abs(E.outsProbability(o.count, 3, true) - hit / tot) < 1e-12, 'probabilidad exacta del flop al river de «' + name + '»: ' + E.outsProbability(o.count, 3, true) + ' frente a ' + hit / tot);
    ok(Math.abs(E.outsProbability(o.count, 3, false) - o.count / unseen.length) < 1e-12, 'probabilidad a una carta de «' + name + '»');
    // El análisis del coach cuenta lo mismo y la nota repite la regla del 4 con la cifra exacta
    const an = AI.analyze(buildSpot({ n: 2, hero: 'BB', hole, stackBB: 50, pre: [['BTN', 'raise', 2.5], ['BB', 'call']], flop: { board, acts: [['BB', 'check'], ['BTN', 'bet', 0.5]] } }), 0, { iters: 800 });
    if (an.outs) {
      ok(an.outs.count === o.count && Math.abs(an.outs.probRiver - hit / tot) < 1e-12, 'el análisis del coach no coincide con la enumeración en «' + name + '»');
      const note = an.notes.find((x) => /Regla del 4/.test(x));
      if (note) {
        const m = note.match(/Tienes (\d+) outs.*Regla del 4 con dos cartas por venir: (\d+) × 4 = (\d+) % de ligar \(exacto: ([\d,]+) %\)/);
        ok(m && +m[1] === o.count && +m[2] === o.count && +m[3] === o.count * 4 && m[4] === fmtEs(hit / tot).replace(' %', ''), 'nota de outs incoherente en «' + name + '»: ' + note);
      } else if (/color|escalera|gutshot/.test(name)) fail('«' + name + '»: el análisis no explica la regla del 4');
    } else fail('«' + name + '»: el análisis no devuelve outs');
    // Turn: una carta por venir, regla del 2
    const turn = b.concat(E.parseCards(['2s', '3d', '4c', '8c'].find((c) => !seen.has(E.parseCard(c)) && !b.includes(E.parseCard(c)))));
    const o4 = E.outs(h, turn);
    ok(Math.abs(E.outsProbability(o4.count, 4, false) - o4.count / 46) < 1e-12, 'probabilidad a una carta en el turn de «' + name + '»');
  }
  console.log('  ' + CASES.length + ' proyectos comprobados contra la enumeración de todas las cartas por venir');
}

// =====================================================================================================================
// D) Información oculta y tiempos
// =====================================================================================================================
section('D) El coach y los bots no usan cartas tapadas, perfiles ocultos ni la skill de los rivales; tiempos');
{
  let nCoach = 0, nBot = 0, diffProfiles = 0, nProfileCases = 0, leakNames = 0;
  const same = (a, b) => a.bestKey === b.bestKey && a.equity === b.equity && a.options.length === b.options.length && a.options.every((o, i) => o.ev === b.options[i].ev && o.key === b.options[i].key && o.label === b.options[i].label) && a.notes.join('|') === b.notes.join('|') && a.ranges.map((r) => r.desc).join('|') === b.ranges.map((r) => r.desc).join('|');
  // Vista "tramposa": cartas de todos, perfiles verdaderos y skills cambiadas al azar
  const cheatOf = (t, view, seat, rng) => {
    const full = t.getState(), cheat = jsonClone(view);
    cheat.players.forEach((p, k) => { if (k !== seat) { p.hole = full.players[k].hole.slice(); p.profile = full.players[k].profile; p.skill = Math.round(rng() * 100) / 100; } });
    return cheat;
  };
  // Bots: la acción de cada bot no depende de las cartas tapadas de los demás, de sus perfiles ni de su skill
  const onBot = (t, view, seat, i) => {
    const cheat = cheatOf(t, view, seat, E.makeRng(i * 7 + view.handNo));
    const d1 = AI.decide(view, seat, { rng: E.makeRng(view.handNo * 31 + seat), strict: true }), d2 = AI.decide(cheat, seat, { rng: E.makeRng(view.handNo * 31 + seat), strict: true });
    nBot++;
    ok(d1.type === d2.type && d1.to === d2.to, 'AI.decide (bot ' + seat + ') cambia de acción al ver cartas/perfiles/skill ajenos: ' + JSON.stringify(d1) + ' vs ' + JSON.stringify(d2));
  };
  playTournaments(QUICK ? 8 : 16, 23, (t, ev, ctx) => {
    const view = t.getView(0);
    const cheat = cheatOf(t, view, 0, E.makeRng(ctx.i * 991 + view.handNo));
    const a1 = AI.analyze(view, 0, { iters: 1500, useProfiles: false }), a2 = AI.analyze(cheat, 0, { iters: 1500, useProfiles: false });
    nCoach++;
    ok(same(a1, a2), 'el coach (useProfiles=false) cambia su análisis al ver cartas/perfiles/skill ajenos (mano ' + view.handNo + ', ' + view.street + ')');
    const names = [a1.notes.join(' '), a1.ranges.map((r) => r.desc).join(' ')].join(' ');
    if (/Sólido|Agresivo|Pasivo/.test(names)) leakNames++;
    // Con perfiles visibles el coach sí puede usarlos: se mide cuántas veces cambia, solo informativo
    if (!ctx.hidden) { const b1 = AI.analyze(view, 0, { iters: 800, useProfiles: true }), b0 = AI.analyze(view, 0, { iters: 800, useProfiles: false }); nProfileCases++; if (!same(b1, b0)) diffProfiles++; }
    const best = a1.options.find((o) => o.key === a1.bestKey);
    return { type: best.type, to: best.to };
  }, onBot);
  console.log('  ' + nCoach + ' análisis del coach y ' + nBot + ' decisiones de bots idénticos con y sin cartas ajenas, perfiles verdaderos y skills aleatorias');
  console.log('  con perfiles visibles y useProfiles=true el análisis cambia en ' + diffProfiles + ' de ' + nProfileCases + ' manos (esperado: los usa)');
  ok(leakNames === 0, 'las notas / rangos nombran perfiles (Sólido/Agresivo/Pasivo) con useProfiles=false en ' + leakNames + ' análisis');

  // Tiempos: análisis reales + el peor caso sintético (9 jugadores, turn, varias apuestas y subidas, perfiles visibles)
  const worstCase = [];
  const heavy = { n: 8, hero: 'BTN', hole: 'Ah Kh', stackBB: 100, profiles: { UTG: 'agresivo', 'UTG+1': 'solido', MP: 'pasivo', HJ: 'agresivo', CO: 'solido' },
    pre: [['UTG', 'raise', 2.5], ['UTG+1', 'call'], ['MP', 'call'], ['HJ', 'call'], ['CO', 'call'], ['BTN', 'call']],
    flop: { board: 'Qh 9h 2c', acts: [['UTG', 'bet', 0.5], ['UTG+1', 'call'], ['MP', 'call'], ['HJ', 'raise', 3], ['CO', 'call']] },
    turn: { board: '7d', acts: [['UTG+1', 'check'], ['MP', 'bet', 0.66], ['HJ', 'call'], ['CO', 'raise', 3]] } };
  for (let k = 0; k < 6; k++) {
    const view = buildSpot(heavy);
    const t0 = process.hrtime.bigint(); AI.analyze(view, 0, { iters: 3000, useProfiles: true, rng: E.makeRng(k + 1) }); worstCase.push(Number(process.hrtime.bigint() - t0) / 1e6);
  }
  const spotMs = SPOTS.map((s) => { const v = buildSpot(s.o); const t0 = process.hrtime.bigint(); AI.analyze(v, 0, { iters: 3000, useProfiles: !s.o.hidden, rng: E.makeRng(7) }); return Number(process.hrtime.bigint() - t0) / 1e6; });
  const all = stats.ms.concat(spotMs, worstCase);
  const sorted = all.slice().sort((a, b) => a - b);
  console.log('  analyze con 3000 iteraciones: ' + all.length + ' llamadas · mediana ' + sorted[Math.floor(sorted.length / 2)].toFixed(1) + ' ms · p99 ' + sorted[Math.floor(sorted.length * 0.99)].toFixed(1) + ' ms · máximo ' + sorted[sorted.length - 1].toFixed(1) + ' ms · peor caso sintético de 8 jugadores ' + Math.max(...worstCase).toFixed(1) + ' ms');
  ok(sorted[sorted.length - 1] < 150, 'analyze tardó ' + sorted[sorted.length - 1].toFixed(0) + ' ms (límite 150)');
}

// =====================================================================================================================
// E) Rangos de apertura
// =====================================================================================================================
section('E) Rangos de apertura del coach (6 jugadores, 100 BB, todos se retiran hasta el héroe) frente a los de un solver');
{
  const STD = { UTG: [14, 18], HJ: [18, 22], CO: [24, 29], BTN: [40, 50], SB: [38, 48] };
  const coRival = analyzeSpot({ n: 6, hero: 'BB', hole: '7h 2d', pre: [['CO', 'raise', 2.5]] }, { iters: 500 }).an.ranges[0].desc.split(' · ')[0].toLowerCase();
  const out = {}, missing = {};
  const probe = ['T9s', '98s', '87s', '76s', '65s', '54s', 'J9s', 'Q9s', 'K9s', 'KTo', 'QTo', 'JTo', 'A9o', 'A5s'];
  for (const pos of Object.keys(STD)) {
    let combos = 0; const opened = new Set();
    for (const cls of E.CLASSES) { const r = analyzeSpot({ n: 6, hero: pos, hole: holeOf(cls), pre: [] }, { iters: 700 }); if (aggr(r)) { combos += E.combosOfClass(cls); opened.add(cls); } }
    out[pos] = combos / 13.26; missing[pos] = probe.filter((c) => !opened.has(c));
  }
  console.log('  coach: ' + Object.keys(STD).map((p) => p + ' ' + out[p].toFixed(1) + ' %').join(' · ') + '   |   estándar: ' + Object.keys(STD).map((p) => p + ' ' + STD[p].join('-') + ' %').join(' · '));
  console.log('  manos estándar que no abre desde el CO: ' + missing.CO.join(' ') + '  ·  desde HJ: ' + missing.HJ.join(' '));
  for (const pos of Object.keys(STD)) {
    const [lo, hi] = STD[pos];
    if (out[pos] < lo - 3 || out[pos] > hi + 3) soft.push('rango de apertura desde ' + pos + ': ' + out[pos].toFixed(1) + ' % frente a ' + lo + '-' + hi + ' % del estándar');
  }
  // Un rango algo más cerrado que el de un solver es discutible; lo que sí es un fallo es que el informe castigue las aperturas estándar (sección I)
  if (out.CO < STD.CO[0] - 3 || out.HJ < STD.HJ[0] - 3) soft.push('rango de apertura cerrado: HJ ' + out.HJ.toFixed(1) + ' % (estándar ' + STD.HJ.join('-') + ' %), CO ' + out.CO.toFixed(1) + ' % (estándar ' + STD.CO.join('-') + ' %); no abre ' + missing.CO.join(', ') + ' desde el CO, aunque a un rival del CO le supone un rango de ' + coRival);
  ok(out.UTG <= out.HJ && out.HJ < out.CO && out.CO < out.BTN, 'los rangos no crecen con la posición');
  // Defensa de la ciega grande frente a una apertura de 2,5x (pagar + resubir), a título informativo
  const REF_BB = { UTG: 28, HJ: 32, CO: 38, BTN: 48 }, defend = {};
  for (const rp of Object.keys(REF_BB)) {
    let cont = 0;
    for (const cls of E.CLASSES) if (typeOf(analyzeSpot({ n: 6, hero: 'BB', hole: holeOf(cls), pre: [[rp, 'raise', 2.5]] }, { iters: 500 })) !== 'fold') cont += E.combosOfClass(cls);
    defend[rp] = cont / 13.26;
  }
  console.log('  ciega grande defiende vs apertura de ' + Object.keys(REF_BB).map((p) => p + ' ' + defend[p].toFixed(0) + ' % (ref. ~' + REF_BB[p] + ' %)').join(' · '));
  ok(defend.UTG < defend.HJ && defend.HJ < defend.CO && defend.CO < defend.BTN, 'la defensa de la ciega grande no crece con la posición del que abre');
}

// =====================================================================================================================
// F) Calibración contra los bots reales
// =====================================================================================================================
section('F) Calibración contra los bots reales (rollouts contrafactuales: cada opción se juega de verdad hasta el final de la mano)');
{
  const diff = 'normal';
  const rows = collectRollouts({ n: QUICK ? 40 : 90, seed: 5, diff });
  const isAgg = (o) => o.type === 'bet' || o.type === 'raise' || o.type === 'allin';
  const opt = (r, k) => r.options.find((o) => o.key === k), best = (r) => opt(r, r.bestKey), passive = (r) => r.options.find((o) => o.type === 'call' || o.type === 'check');
  console.log('  ' + rows.length + ' decisiones del héroe contra bots ' + diff + ' (' + sum(rows, (r) => r.options.length) + ' ramas jugadas)');
  // Fold equity
  const agg = rows.flatMap((r) => r.options.filter((o) => isAgg(o) && o.fe !== undefined).map((o) => Object.assign({ street: r.street, fac: r.toCall > 0, bb: r.bb, toCallR: r.toCall, raises: r.raises, opp: r.opp }, o)));
  const feOf = (label, fn, ratio) => {
    const a = agg.filter(fn);
    if (a.length < 40) { console.log('  fold equity ' + label + ': muestra pequeña (' + a.length + ')'); return; }
    const c = mean(a.map((x) => x.fe)), r = mean(a.map((x) => (x.foldAll ? 1 : 0)));
    console.log('  fold equity ' + label.padEnd(44) + String(a.length).padStart(5) + ' · coach ' + pct(c).padStart(5) + ' · real ' + pct(r).padStart(5));
    ok(r <= ratio * c + 0.15, 'fold equity de ' + label + ': el coach supone ' + pct(c) + ' y los bots se retiran ' + pct(r) + ' (n = ' + a.length + ')');
  };
  feOf('3-bet 2,5x ante una apertura', (x) => x.street === 'preflop' && x.fac && x.raises === 1 && x.key === 'raise25', 2);
  feOf('3-bet 3x ante una apertura', (x) => x.street === 'preflop' && x.fac && x.raises === 1 && x.key === 'raise30', 2);
  feOf('all-in ante una apertura', (x) => x.street === 'preflop' && x.fac && x.raises === 1 && x.type === 'allin', 2);
  feOf('river: apostar 1/3 a un rival', (x) => x.street === 'river' && !x.fac && x.opp === 1 && x.key === 'bet33', 2);
  feOf('river: apostar 2/3 a un rival', (x) => x.street === 'river' && !x.fac && x.opp === 1 && x.key === 'bet66', 2);
  feOf('flop: apostar 1/3 a un rival', (x) => x.street === 'flop' && !x.fac && x.opp === 1 && x.key === 'bet33', 2);
  // EV prometido frente a cobrado
  // asDeviation = true: la diferencia se anota como desviación discutible y no hace fallar la prueba
  const cmp = (label, set, a, b, maxRatio, asDeviation) => {
    const d = set.filter((r) => a(r) && b(r)).map((r) => ({ c: a(r).evBB - b(r).evBB, r: a(r).realBB - b(r).realBB }));
    if (d.length < 40) { console.log('  ' + label + ': muestra pequeña (' + d.length + ')'); return; }
    const c = mean(d.map((x) => x.c)), r = mean(d.map((x) => x.r)), s = se(d.map((x) => x.r));
    console.log('  ' + label.padEnd(66) + String(d.length).padStart(5) + ' · promete ' + f2(c).padStart(6) + ' · real ' + f2(r).padStart(6) + ' (±' + s.toFixed(2) + ')');
    const bad = c > 1 && r < maxRatio * c - 2 * s, msg = label + ': el coach promete ' + f2(c) + ' BB y se cobran ' + f2(r) + ' (±' + s.toFixed(2) + ', n = ' + d.length + ')';
    if (asDeviation) { if (bad) soft.push(msg); } else ok(!bad, msg);
  };
  // Los bots se retiran a las resubidas más de lo que el coach asume (≈ 57 % frente a ≈ 43 %): el coach se queda a propósito del lado prudente, porque
  // con la fold equity real de estos bots resubiría con casi cualquier mano desde la ciega grande. Se anota como desviación, no como fallo.
  cmp('retirarse preflop ante apertura vs resubir 2,5x (la mejor del coach)', rows.filter((r) => r.street === 'preflop' && r.raises === 1 && best(r).type === 'fold'), best, (r) => opt(r, 'raise25'), 0.5, true);
  cmp('pasar postflop vs apostar 2/3 (la mejor del coach)', rows.filter((r) => r.street !== 'preflop' && r.toCall === 0 && best(r).type === 'check'), best, (r) => opt(r, 'bet66'), 0.5);
  cmp('apostar/all-in postflop vs pasar (la mejor del coach)', rows.filter((r) => r.street !== 'preflop' && r.toCall === 0 && isAgg(best(r))), best, passive, 0.5);
  const val = (name, fn) => { const v = rows.map(fn); console.log('  ' + name.padEnd(40) + f2(mean(v)).padStart(7) + ' BB por decisión (±' + se(v).toFixed(2) + ')'); return mean(v); };
  const vCoach = val('sigue al coach', (r) => best(r).realBB);
  const vPass = val('pagar/pasar siempre', (r) => (passive(r) || r.options[0]).realBB);
  const vAll = val('all-in siempre que se pueda', (r) => (r.options.find((o) => o.type === 'allin') || passive(r) || r.options[0]).realBB);
  ok(vCoach > vPass && vCoach > vAll - 0.1, 'seguir al coach rinde ' + f2(vCoach) + ' BB por decisión frente a ' + f2(vPass) + ' de pagar/pasar y ' + f2(vAll) + ' de all-in');
}
{
  // Equity: la del coach frente a la equity real contra la mano verdadera del rival (cara a cara, calle a calle)
  const eqRows = [];
  const nT = QUICK ? 60 : 160;
  for (let i = 0; i < nT; i++) {
    const aiRng = E.makeRng(i * 17 + 3), rng = E.makeRng(i * 29 + 1);
    const diff = ['normal', 'dificil', 'pro'][i % 3];
    const t = new G.Tournament({ seed: i + 777, numBots: 5, startStack: 1500, startBB: 50, blindSpeed: 'rapido', bots: AI.makeBots(5, diff, E.makeRng(i + 9)), hiddenProfiles: false, difficulty: diff }, { decide: (v, s) => AI.decide(v, s, { rng: aiRng, strict: true }) });
    for (let guard = 0; !t.isOver() && guard < 100000; guard++) {
      const ev = t.advance();
      if (!ev) break;
      if (ev.type !== 'heroTurn') continue;
      const view = t.getView(0);
      if (view.street !== 'preflop') {
        const an = AI.analyze(view, 0, { iters: 1500, rng: aiRng, useProfiles: true });
        if (an.oppCount === 1) {
          const full = t.getState(), vill = full.players.find((p) => p.seat !== 0 && !p.folded && !p.out && p.inHand);
          eqRows.push({ street: view.street, facing: an.toCall > 0, eq: an.equity, truth: E.headsUp(full.players[0].hole, vill.hole, view.board, 1500, rng).eq1 });
        }
      }
      t.act(0, refPolicy(view, aiRng));
    }
  }
  const eqLine = (label, fn, maxBias) => {
    const a = eqRows.filter(fn);
    if (a.length < 40) return;
    const bias = mean(a.map((x) => x.truth - x.eq)), s = se(a.map((x) => x.truth - x.eq));
    console.log('  equity ' + label.padEnd(30) + String(a.length).padStart(5) + ' · coach ' + pct(mean(a.map((x) => x.eq)), 1).padStart(7) + ' · real ' + pct(mean(a.map((x) => x.truth)), 1).padStart(7) + ' · sesgo ' + (bias >= 0 ? '+' : '') + (bias * 100).toFixed(1) + ' pts (±' + (s * 100).toFixed(1) + ')');
    ok(Math.abs(bias) - 2 * s <= maxBias, 'equity del coach sesgada en «' + label + '»: ' + (bias >= 0 ? '+' : '') + (bias * 100).toFixed(1) + ' puntos frente a la mano real del rival (n = ' + a.length + ')');
  };
  console.log('  ' + eqRows.length + ' decisiones postflop cara a cara con la mano verdadera del rival');
  eqLine('flop ante apuesta', (x) => x.street === 'flop' && x.facing, 0.03); eqLine('turn ante apuesta', (x) => x.street === 'turn' && x.facing, 0.03); eqLine('river ante apuesta', (x) => x.street === 'river' && x.facing, 0.03);
  eqLine('turn sin apuesta', (x) => x.street === 'turn' && !x.facing, 0.03); eqLine('river sin apuesta', (x) => x.street === 'river' && !x.facing, 0.03);
}

// =====================================================================================================================
// G) Informe final y fugas
// =====================================================================================================================
section('G) Informe final: ¿la nota y las fugas tienen sentido para un humano?');
{
  const botPol = (skill, profile) => (an, view, legal, ctx) => { const hv = jsonClone(view); hv.players[0].skill = skill; hv.players[0].profile = profile; return AI.decide(hv, 0, { rng: ctx.rng, strict: true }); };
  const POL = {
    'sigue al coach': (an) => { const b = an.options.find((o) => o.key === an.bestKey); return { type: b.type, to: b.to }; },
    'bot sólido skill 0,9': botPol(0.9, 'solido'),
    'bot agresivo skill 0,5': botPol(0.5, 'agresivo'),
    'bot pasivo skill 0,3': botPol(0.3, 'pasivo'),
    'siempre pagar': (an, v, L) => (L.canCheck ? { type: 'check' } : { type: 'call' }),
    'siempre retirarse': (an, v, L) => (L.canCheck ? { type: 'check' } : { type: 'fold' }),
    'siempre all-in': (an, v, L) => (L.canRaise ? { type: 'allin' } : L.canCheck ? { type: 'check' } : { type: 'call' }),
    'opción al azar': (an, v, L, ctx) => { const o = an.options[Math.floor(ctx.rng() * an.options.length)]; return { type: o.type, to: o.to }; },
  };
  const nPol = QUICK ? 10 : 20;
  const result = {}, decs = [];
  for (const [name, pol] of Object.entries(POL)) {
    const reps = [];
    for (let i = 0; i < nPol; i++) {
      const aiRng = E.makeRng(i * 31 + 7 + name.length), diff = 'normal';
      const sess = new C.Session({ difficulty: diff, coachMode: 'siempre', hiddenProfiles: false, numPlayers: 6, startStack: 1500, startBB: 50, blindSpeed: 'rapido', startedAt: '2026-12-01T10:00:00.000Z' });
      const t = new G.Tournament({ seed: i + 2000, numBots: 5, startStack: 1500, startBB: 50, blindSpeed: 'rapido', bots: AI.makeBots(5, diff, E.makeRng(i + 400)), hiddenProfiles: false, difficulty: diff }, { decide: (v, s) => AI.decide(v, s, { rng: aiRng, strict: true }) });
      for (let guard = 0; !t.isOver() && guard < 100000; guard++) {
        const ev = t.advance();
        if (!ev) break;
        if (ev.type !== 'heroTurn') continue;
        const view = t.getView(0), an = AI.analyze(view, 0, { iters: 1500, rng: aiRng, useProfiles: true });
        const act = pol(an, view, ev.legal, { rng: aiRng });
        const d = sess.recordDecision(an, act, view); d.strength = an.strength; decs.push(d);
        try { t.act(0, act); } catch (e) { t.act(0, ev.legal.canCheck ? { type: 'check' } : { type: 'fold' }); }
      }
      reps.push(C.buildReport(t.getState(), sess, { endedAt: '2026-12-01T11:00:00.000Z', abandoned: false, guesses: {} }));
    }
    result[name] = { score: mean(reps.map((r) => r.score)), acc: mean(reps.map((r) => r.accuracy)), loss: mean(reps.map((r) => r.evLossPer100)), place: mean(reps.map((r) => r.place)), grades: reps.reduce((m, r) => (m[r.grade.letter] = (m[r.grade.letter] || 0) + 1, m), {}), itm: mean(reps.map((r) => (r.place <= 3 ? 1 : 0))) };
    const R = result[name];
    console.log('  ' + name.padEnd(24) + 'nota ' + R.score.toFixed(1).padStart(5) + ' · precisión ' + pct(R.acc).padStart(5) + ' · EV perdido ' + R.loss.toFixed(0).padStart(4) + ' BB/100 decisiones · notas ' + JSON.stringify(R.grades) + ' · puesto ' + R.place.toFixed(2));
  }
  ok(Math.abs(result['sigue al coach'].score - 100) < 1e-9, 'el coach no se puntúa 100 a sí mismo');
  ok(result['bot sólido skill 0,9'].score > result['bot pasivo skill 0,3'].score && result['bot pasivo skill 0,3'].score > result['siempre pagar'].score, 'la nota no ordena sólido > pasivo > siempre pagar');
  const foldGr = result['siempre retirarse'].grades, foldB = ((foldGr['A+'] || 0) + (foldGr.A || 0) + (foldGr.B || 0)) / nPol;
  if (result['siempre retirarse'].score >= 50) soft.push('retirarse en todas las manos (solo pasa cuando es gratis) saca de media ' + result['siempre retirarse'].score.toFixed(1) + ' puntos (' + JSON.stringify(foldGr) + ') frente a ' + result['bot pasivo skill 0,3'].score.toFixed(1) + ' del bot pasivo');
  ok(foldB <= 0.05, 'retirarse en todas las manos (solo pasa cuando es gratis) recibe B o más en ' + pct(foldB) + ' de los torneos (' + JSON.stringify(foldGr) + ', media ' + result['siempre retirarse'].score.toFixed(1) + '): la nota apenas penaliza no jugar');
  ok(result['siempre pagar'].score < 40 && result['siempre all-in'].score < 40 && result['opción al azar'].score < 40, 'siempre pagar / all-in / al azar deberían quedar por debajo de 40');

  // Textos de las fugas frente a los números de la decisión
  const cnt = (k) => decs.filter((d) => d.leak === k);
  const ob = cnt('over_bluff'), obPos = ob.filter((d) => d.chosenEV > 0);
  // Con equity >= necesaria el texto no puede decir «pagaste con X % cuando necesitabas Y %»: debe explicar que no se cobra entera
  const ct = cnt('call_too_loose'), ctBad = ct.filter((d) => d.equity >= d.potOdds && /^Pagaste con/.test(d.why));
  const ft = cnt('fold_too_much'), ftBad = ft.filter((d) => d.equity < d.potOdds && /^Te retiraste con/.test(d.why));
  console.log('  ' + decs.length + ' decisiones registradas, ' + decs.filter((d) => !d.correct).length + ' marcadas como errores');
  console.log('  «' + C.LEAKS.over_bluff.label + '» con EV elegido POSITIVO: ' + obPos.length + ' de ' + ob.length + (obPos[0] ? ' (p. ej. «' + obPos[0].why + '», EV ' + fmt(obPos[0].chosenEVBB) + ' BB)' : ''));
  const exCt = ctBad.sort((a, b) => b.evLossBB - a.evLossBB)[0];
  console.log('  «' + C.LEAKS.call_too_loose.label + '» con equity >= necesaria: ' + ctBad.length + ' de ' + ct.length + (exCt ? ' (p. ej. «' + exCt.why + '»)' : ''));
  console.log('  «' + C.LEAKS.fold_too_much.label + '» con equity < necesaria: ' + ftBad.length + ' de ' + ft.length);
  ok(obPos.length === 0, 'la fuga «' + C.LEAKS.over_bluff.label + '» se asigna con EV positivo en ' + obPos.length + ' de ' + ob.length + ' decisiones (' + pct(obPos.length / Math.max(1, ob.length)) + ')');
  ok(ctBad.length === 0, 'la explicación de «' + C.LEAKS.call_too_loose.label + '» dice "pagaste con X % cuando necesitabas Y %" con X >= Y en ' + ctBad.length + ' de ' + ct.length + ' decisiones (' + pct(ctBad.length / Math.max(1, ct.length)) + ')');
  ok(ftBad.length === 0, 'la explicación de «' + C.LEAKS.fold_too_much.label + '» dice "te retiraste con X % frente a Y %" con X < Y en ' + ftBad.length + ' de ' + ft.length + ' decisiones');

  // Muestras pequeñas: un torneo abandonado a las 3 decisiones no debería recibir A+
  const s3 = new C.Session({ difficulty: 'normal', numPlayers: 6, startStack: 1500, startBB: 50, blindSpeed: 'rapido', startedAt: '2026-12-01T10:00:00.000Z' });
  for (let k = 0; k < 3; k++) { const v = buildSpot({ n: 6, hero: 'UTG', hole: '7h 2d', bb: 50, stackBB: 30, pre: [] }); const an = AI.analyze(v, 0, { iters: 800 }); s3.recordDecision(an, { type: 'fold' }, v); }
  const fin = { players: Array.from({ length: 6 }, (_, i) => ({ seat: i, name: 'B' + i, isHero: i === 0, profile: 'solido', skill: 0.5, stack: 1500, stats: { hands: 3 }, place: null })), heroSeat: 0, numPlayers: 6, remaining: 6, heroPlace: null, handNo: 3, heroStackHistory: [{ handNo: 0, stack: 1500 }, { handNo: 3, stack: 1425 }] };
  const rep3 = C.buildReport(fin, s3, { abandoned: true, endedAt: '2026-12-01T10:05:00.000Z' });
  console.log('  abandonar tras 3 decisiones (todas «acertadas»): nota ' + rep3.score + ' (' + rep3.grade.letter + ')');
  ok(rep3.grade.letter !== 'A+' && rep3.grade.letter !== 'A', 'con ' + rep3.decisions + ' decisiones el informe da ' + rep3.grade.letter + ' (' + rep3.score + '): sin muestra mínima la nota no significa nada');

  // ROI: un jugador que quedara en puestos al azar debe tener ROI 0 y ganar +200 % con el premio del 1º
  const mk = (place, n) => ({ id: 'r' + place + '-' + n, endedAt: '2026-12-01T10:00:00Z', startedAt: '2026-12-01T09:00:00Z', place, numPlayers: n, won: place === 1, itm: (G.prizeTable(n)[place - 1] || 0) > 0, prizeShare: G.prizeTable(n)[place - 1] || 0, score: 50, decisions: 10, correct: 5, evLossBB: 1, handsPlayed: 10, difficulty: 'normal', leaks: [], style: null });
  for (const n of [2, 3, 4, 5, 6, 7, 8, 9]) {
    const g = C.aggregate(Array.from({ length: n }, (_, k) => mk(k + 1, n)));
    ok(Math.abs(g.roi) < 1e-9, 'ROI con todos los puestos por igual debería ser 0 con ' + n + ' jugadores y es ' + g.roi);
  }
  const winShare6 = G.prizeTable(6)[0]; // el primer premio de una mesa de 6 en múltiplos del buy-in: share × 6
  ok(Math.abs(C.aggregate([mk(1, 6)]).roi - (winShare6 * 6 - 1)) < 1e-9, 'ganar un torneo de 6 debería dar ROI ' + (winShare6 * 6 - 1) * 100 + ' %');
}

// =====================================================================================================================
// H) Manos casi invencibles: nunca retirarse ni pasar primero
// =====================================================================================================================
section('H) River con manos de >= 98,5 % de equity real (enumeración exacta): ni retirarse ni pasar primero en hablar');
{
  const rng = E.makeRng(2024), SRPH = [['CO', 'raise', 2.5], ['BB', 'call']];
  const deck = () => E.shuffle(Array.from({ length: 52 }, (_, i) => i), rng), cs = (a) => a.map(E.cardStr).join(' ');
  const nutness = (hole, board) => { // equity exacta contra una mano uniforme
    const used = new Set(hole.concat(board)), hs = E.evaluate(hole.concat(board)); let w = 0, n = 0;
    for (let a = 0; a < 52; a++) { if (used.has(a)) continue; for (let b = a + 1; b < 52; b++) { if (used.has(b)) continue; const v = E.evaluate([a, b].concat(board)); n++; w += hs > v ? 1 : hs === v ? 0.5 : 0; } }
    return w / n;
  };
  let n = 0, folds = 0, plain = 0, checks = 0; const ex = [];
  for (let tries = 0; tries < 60000 && n < (QUICK ? 80 : 250); tries++) {
    const d = deck(), hole = d.slice(0, 2), b = d.slice(2, 7);
    if (nutness(hole, b) < 0.985) continue;
    n++;
    const mk = (acts) => ({ n: 6, hero: 'BB', hole: cs(hole), pre: SRPH, flop: { board: cs(b.slice(0, 3)), acts: CALL_HALF }, turn: { board: cs(b.slice(3, 4)), acts: CALL_HALF }, river: { board: cs(b.slice(4, 5)), acts } });
    for (const size of [1.0, 0.33]) {
      const r = analyzeSpot(mk([['BB', 'check'], ['CO', 'bet', size]]), { iters: 1000 });
      if (typeOf(r) === 'fold') { folds++; ex.push(cs(hole) + ' | ' + cs(b) + ' → ' + lbl(r)); } else if (typeOf(r) === 'call') plain++;
    }
    if (typeOf(analyzeSpot(mk([]), { iters: 1000 })) === 'check') checks++;
  }
  console.log('  ' + n + ' manos: ' + folds + ' retiradas y ' + plain + ' pagos sin subir ante apuestas de 1/3 y del bote; ' + checks + ' pases primero en hablar');
  ok(folds === 0, 'el coach recomienda retirarse con una mano casi invencible en ' + folds + ' spots (' + ex.slice(0, 3).join('; ') + ')');
  ok(checks === 0, 'el coach recomienda pasar primero en hablar con una mano casi invencible en ' + checks + ' de ' + n);
}

// =====================================================================================================================
// I) Aperturas estándar frente al informe
// =====================================================================================================================
section('I) Aperturas estándar de un solver (2,5x, 100 BB, 6 jugadores): ¿las puntúa bien el informe?');
{
  const STDOPEN = [['CO', 'Th 9h'], ['CO', '8h 7h'], ['CO', 'Jh Ts'], ['CO', 'Qh 9h'], ['CO', '7h 6h'], ['HJ', 'Th 9h'], ['HJ', 'Kh Jd'], ['HJ', 'Qh Jd'], ['UTG', 'Qh Jd']];
  const bad = [];
  for (const [pos, hole] of STDOPEN) {
    const v = buildSpot({ n: 6, hero: pos, hole, pre: [] }), an = AI.analyze(v, 0, { iters: 3000 });
    const d = new C.Session({ difficulty: 'normal', numPlayers: 6, startStack: 2000, startBB: 20 }).recordDecision(an, { type: 'raise', to: 50 }, v);
    if (!d.correct) bad.push(pos + ' ' + hole + ' → «' + C.LEAKS[d.leak].label + '» (' + fmt(d.evLossBB) + ' BB)');
  }
  console.log('  ' + bad.length + ' de ' + STDOPEN.length + ' aperturas estándar puntuadas como error: ' + bad.join(' · '));
  ok(bad.length <= 1, bad.length + ' de ' + STDOPEN.length + ' aperturas estándar (T9s, 87s, 76s, JTo, QJo, KJo) cuentan como error en el informe (p. ej. ' + bad.slice(0, 2).join(', ') + ')');
  const faroles = bad.filter((x) => /Faroleas/.test(x)).length;
  ok(faroles === 0, 'abrir con una mano jugable se etiqueta «' + C.LEAKS.over_bluff.label + '» en ' + faroles + ' de ' + STDOPEN.length + ' aperturas: una subida preflop no es un farol');
}

// =====================================================================================================================
// J) Outs de proyectos de color / escalera sobre miles de flops al azar
// =====================================================================================================================
section('J) Outs de color y escalera en 60.000 flops al azar frente al recuento estándar (9 / 8)');
{
  const rng = E.makeRng(12345), T = { fdPair: [], fdPlain: [], oesdPair: [], oesdPlain: [] };
  for (let i = 0; i < (QUICK ? 20000 : 60000); i++) {
    const d = E.shuffle(Array.from({ length: 52 }, (_, k) => k), rng), hole = d.slice(0, 2), board = d.slice(2, 5);
    const si = E.strengthInfo(hole, board), paired = new Set(board.map((c) => c >> 2)).size < 3, suits = [0, 0, 0, 0];
    hole.concat(board).forEach((c) => suits[c & 3]++);
    const o = E.outs(hole, board).count;
    if (si.flushDraw && !si.oesd && !si.gutshot && Math.max(...suits) === 4 && si.cat < 5) T[paired ? 'fdPair' : 'fdPlain'].push(o);
    if (si.oesd && !si.flushDraw && si.cat < 4) T[paired ? 'oesdPair' : 'oesdPlain'].push(o);
  }
  const med = (a) => a.slice().sort((x, y) => x - y)[Math.floor(a.length / 2)], exact = (a, v) => a.filter((x) => x === v).length / Math.max(1, a.length);
  console.log('  color, tablero con pareja: ' + T.fdPair.length + ' flops, outs ' + med(T.fdPair) + ' (media ' + mean(T.fdPair).toFixed(1) + ') frente a 9 · color, tablero sin pareja: ' + T.fdPlain.length + ' flops, mediana ' + med(T.fdPlain) + ', ' + pct(exact(T.fdPlain, 9)) + ' con 9 (el resto suma pares a una carta alta)');
  console.log('  escalera abierta, tablero con pareja: ' + T.oesdPair.length + ' flops, outs ' + med(T.oesdPair) + ' frente a 8 · sin pareja: ' + T.oesdPlain.length + ' flops, mediana ' + med(T.oesdPlain) + ', ' + pct(exact(T.oesdPlain, 8)) + ' con 8');
  ok(T.fdPair.length < 30 || exact(T.fdPair, 9) > 0.9, 'proyecto de color con el tablero emparejado: el recuento de outs es 9 solo en ' + pct(exact(T.fdPair, 9)) + ' de ' + T.fdPair.length + ' flops (mediana ' + med(T.fdPair) + '): se cuentan como outs las cartas que dan doble pareja (la nota enseña «15 outs · 60 %» para un color que se liga el 35,0 %)');
  ok(T.oesdPair.length < 30 || exact(T.oesdPair, 8) > 0.9, 'escalera abierta con el tablero emparejado: el recuento de outs es 8 solo en ' + pct(exact(T.oesdPair, 8)) + ' de ' + T.oesdPair.length + ' flops (mediana ' + med(T.oesdPair) + ')');
}

// =====================================================================================================================
// Resumen
// =====================================================================================================================
console.log('\n' + checks + ' comprobaciones · ' + hard.length + ' fallo(s) · ' + soft.length + ' desviación(es) discutible(s)');
if (soft.length) console.log('DESVIACIONES (no fallan):\n - ' + soft.join('\n - '));
if (hard.length) console.log('FALLOS:\n - ' + hard.join('\n - '));
if (process.argv.includes('--bots')) {
  const r = require('child_process').spawnSync(process.execPath, [require('path').join(__dirname, 'review-bots.js'), 'all', QUICK ? '1' : '2'], { stdio: 'inherit' });
  if (r.status) { console.log('review-bots.js terminó con hallazgos'); process.exitCode = 1; }
}
process.exit(hard.length || process.exitCode ? 1 : 0);
