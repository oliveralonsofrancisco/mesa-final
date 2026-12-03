// node test/profiles.sim.js [torneosEstilo=40] [torneosSkill=120] [semilla=1]
// Simula torneos solo de bots con src/game.js y mide (1) VPIP/PFR/AF por perfil frente a los objetivos del contrato
// y (2) cuánto ganan los bots "pro" frente a los "principiante" en mesas mixtas (puesto medio y victorias).
require('../src/engine.js');
require('../src/ai.js');
const G = require('../src/game.js');
const E = globalThis.PK.Engine;
const AI = globalThis.PK.AI;

const N_STYLE = Number(process.argv[2]) || 40;
const N_SKILL = Number(process.argv[3]) || 120;
const SEED = Number(process.argv[4]) || 1;
const TARGETS = {
  pasivo: { vpip: [0.40, 0.55], pfr: [0.05, 0.12], af: [0, 1] },
  agresivo: { vpip: [0.30, 0.42], pfr: [0.22, 0.32], af: [2.5, 99] },
  solido: { vpip: [0.17, 0.25], pfr: [0.13, 0.20], af: [1.5, 2.6] },
};

// Todos los asientos (el héroe incluido) los juega la IA. seats = [{profile, skill}] del asiento 0 en adelante.
// onHand(state0, state1) se llama al terminar cada mano con las estadísticas de antes y después.
function playBots(seats, seed, extra, opts) {
  opts = opts || {};
  const rng = E.makeRng(seed * 7919 + 13);
  const cfg = Object.assign({ seed, numBots: seats.length - 1, startStack: 1500, startBB: 20, blindSpeed: 'rapido', bots: seats.slice(1).map((s, i) => ({ name: 'B' + (i + 1), profile: s.profile, skill: s.skill })) }, extra);
  const t = new G.Tournament(cfg, { decide: (view, seat) => AI.decide(view, seat, { rng, strict: true }) });
  seats.forEach((s, i) => { t.players[i].profile = s.profile; t.players[i].skill = s.skill; });
  let snap = null, hands = 0;
  for (let guard = 0; !t.isOver() && guard < 80000; guard++) {
    const ev = t.advance();
    if (!ev) break;
    if (ev.type === 'handStart') snap = t.players.map((p) => (p.inHand ? Object.assign({}, p.stats) : null)), snap.alive = t.players.filter((p) => !p.out).length;
    if (ev.type === 'handEnd' && snap) { hands++; if (opts.onHand) opts.onHand(snap, t.players); if (opts.maxHands && hands >= opts.maxHands) break; }
    if (ev.type === 'heroTurn') t.act(0, AI.decide(t.getView(0), 0, { rng, strict: true }));
  }
  return t;
}
const pct = (x) => (x * 100).toFixed(1).padStart(5) + '%';
const inRange = (x, [a, b]) => (x >= a && x <= b ? 'ok ' : 'FUERA');

// Estadísticas por perfil contando solo las manos con mesa de al menos minAlive jugadores
function styleRun(skill, label, extra, opts) {
  const acc = {};
  const t0 = Date.now();
  for (let i = 0; i < N_STYLE; i++) {
    const order = E.shuffle(['solido', 'solido', 'agresivo', 'agresivo', 'pasivo', 'pasivo'], E.makeRng(SEED * 1000 + i));
    playBots(order.map((profile) => ({ profile, skill })), SEED * 1000 + i, extra, {
      maxHands: opts.maxHands,
      onHand(before, players) {
        if (before.alive < opts.minAlive) return;
        players.forEach((p, k) => {
          const b = before[k];
          if (!b) return;
          const a = acc[p.profile] || (acc[p.profile] = { hands: 0, vpip: 0, pfr: 0, bets: 0, calls: 0, wtsd: 0, saw: 0 });
          a.hands++; a.vpip += p.stats.vpip - b.vpip; a.pfr += p.stats.pfr - b.pfr; a.bets += p.stats.postBets - b.postBets; a.calls += p.stats.postCalls - b.postCalls;
          a.wtsd += p.stats.wtsd - b.wtsd; a.saw += p.stats.sawFlop - b.sawFlop;
        });
      },
    });
  }
  console.log('\nEstilo con skill ' + skill + ' (' + label + ', ' + N_STYLE + ' torneos, ' + ((Date.now() - t0) / 1000).toFixed(0) + ' s)');
  console.log('perfil     manos   VPIP              PFR               AF          WTSD');
  const out = {};
  for (const k of ['pasivo', 'agresivo', 'solido']) {
    const a = acc[k];
    if (!a) continue;
    const vpip = a.vpip / a.hands, pfr = a.pfr / a.hands, af = a.calls ? a.bets / a.calls : 99, w = a.saw ? a.wtsd / a.saw : 0;
    out[k] = { vpip, pfr, af };
    console.log(k.padEnd(9), String(a.hands).padStart(6), pct(vpip), inRange(vpip, TARGETS[k].vpip).padEnd(6), pct(pfr), inRange(pfr, TARGETS[k].pfr).padEnd(6), af.toFixed(2).padStart(5), inRange(af, TARGETS[k].af).padEnd(6), pct(w));
  }
  return out;
}

// Mesa de 6 con 3 bots de cada nivel. mode 'mezcla': cada grupo sale de makeBots (perfiles de su dificultad);
// mode 'perfiles': los dos grupos llevan los mismos perfiles (aísla el efecto de la skill). El héroe alterna de grupo.
function skillRun(hiDiff, loDiff, mode) {
  const res = { hi: { n: 0, place: 0, wins: 0 }, lo: { n: 0, place: 0, wins: 0 } };
  const t0 = Date.now();
  const profiles = ['solido', 'agresivo', 'pasivo'];
  for (let i = 0; i < N_SKILL; i++) {
    const rng = E.makeRng(SEED * 9000 + i);
    const heroGroup = i % 2 === 0 ? 'hi' : 'lo';
    let hi = AI.makeBots(3, hiDiff, rng), lo = AI.makeBots(3, loDiff, rng);
    if (mode === 'perfiles') {
      hi = hi.map((b, k) => Object.assign(b, { profile: profiles[k] }));
      lo = lo.map((b, k) => Object.assign(b, { profile: profiles[k] }));
    }
    const mine = heroGroup === 'hi' ? hi : lo, other = heroGroup === 'hi' ? lo : hi;
    const seats = [mine[0]].concat(E.shuffle(mine.slice(1).concat(other), rng));
    const st = playBots(seats.map((b) => ({ profile: b.profile, skill: b.skill })), SEED * 3000 + i).getState();
    res[heroGroup].n++;
    res[heroGroup].place += st.heroPlace;
    if (st.heroPlace === 1) res[heroGroup].wins++;
  }
  const D = AI.DIFFICULTIES;
  console.log('\nHabilidad (' + (mode === 'mezcla' ? 'perfiles según dificultad' : 'mismos perfiles') + '): ' + D[hiDiff].label + ' vs ' + D[loDiff].label + ', mesa de 6, ' + N_SKILL + ' torneos, ' + ((Date.now() - t0) / 1000).toFixed(0) + ' s');
  for (const g of ['hi', 'lo']) {
    const r = res[g];
    console.log((g === 'hi' ? D[hiDiff].label : D[loDiff].label).padEnd(13), 'puesto medio', (r.place / r.n).toFixed(2), ' victorias', r.wins + '/' + r.n, '(' + pct(r.wins / r.n) + ', azar 16,7%)');
  }
  return res;
}

console.log('Simulación de bots (semilla ' + SEED + ')');
const FULL = { minAlive: 5 };
const ONLY = process.argv[5] || 'todo';
if (ONLY === 'todo' || ONLY === 'estilo') {
  for (const sk of [0.5, 0.25, 0.9]) styleRun(sk, 'torneo rápido, mesas de 5+ jugadores', {}, FULL);
  styleRun(0.5, 'sin subida de ciegas, 150 BB, mesas de 5+', { blindSpeed: 'sin', startStack: 3000 }, { minAlive: 5, maxHands: 300 });
  styleRun(0.5, 'sin subida de ciegas, 150 BB, todas las mesas (incluye 2-4 jugadores)', { blindSpeed: 'sin', startStack: 3000 }, { minAlive: 2, maxHands: 300 });
  styleRun(0.5, 'torneo rápido completo: todas las manos, con pocas ciegas y mesas cortas', {}, { minAlive: 2 });
}
if (ONLY === 'todo' || ONLY === 'skill') {
  skillRun('pro', 'principiante', 'mezcla');
  skillRun('pro', 'principiante', 'perfiles');
  skillRun('dificil', 'normal', 'mezcla');
  skillRun('normal', 'principiante', 'mezcla');
}
