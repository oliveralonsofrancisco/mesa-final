// Pruebas de replay.js: la repetición reconstruye exactamente la partida, la equity real es correcta y los datos caben.
const assert = require('assert');
const path = require('path');
for (const f of ['engine', 'ai', 'game', 'coach', 'replay']) require(path.join(__dirname, '..', 'src', f + '.js'));
const E = PK.Engine, AI = PK.AI, G = PK.Game, R = PK.Replay;
let groups = 0, compared = 0, maxBytes = 0;
const CFGS = [[1, 1500, 50], [2, 1500, 50], [3, 1000, 100], [5, 1500, 50], [5, 3000, 50], [8, 1500, 50], [8, 800, 100]];
for (let k = 0; k < 35; k++) {
  const [nb, st, bb] = CFGS[k % CFGS.length];
  const rng = E.makeRng(500 + k);
  const bots = AI.makeBots(nb, ['principiante', 'normal', 'dificil', 'pro'][k % 4], rng);
  const t = new G.Tournament({ seed: 900 + k, heroName: 'Tú', numBots: nb, startStack: st, startBB: bb, blindSpeed: 'turbo', bots, hiddenProfiles: false, difficulty: 'normal' }, { decide: (v, s) => AI.decide(v, s, { rng }) });
  const ses = new PK.Coach.Session({ numPlayers: nb + 1 });
  let rec = new R.Recorder();
  const states = []; // estado real tras cada evento grabado, por mano
  const snapState = () => { const s = t.getState(); states[states.length - 1].push({ stacks: s.players.map((p) => p.stack), bets: s.players.map((p) => p.bet), pot: s.pot, board: s.board.slice(), folded: s.players.map((p) => !!p.folded), out: s.players.map((p) => !!p.out) }); };
  for (let g = 0; g < 60000; g++) {
    const ev = t.advance();
    if (!ev || ev.type === 'tournamentEnd') break;
    if (ev.type === 'handStart') states.push([]);
    if (ev.type === 'heroTurn') {
      const view = t.getView(0);
      const an = AI.analyze(view, 0, { iters: 200, rng, useProfiles: true });
      const hv = JSON.parse(JSON.stringify(view)); hv.players[0].skill = 0.5;
      const action = AI.decide(hv, 0, { rng });
      const res = t.act(0, action);
      rec.decision(ses.recordDecision(an, action, view));
      rec.event(res, t); snapState();
      continue;
    }
    rec.event(ev, t);
    if (ev.type !== 'heroTurn') snapState();
    // A mitad de torneo: guardar y reanudar la grabación (como al recargar la página)
    if (ev.type === 'handEnd' && g % 7 === 0) rec = R.Recorder.fromJSON(JSON.parse(JSON.stringify(rec.toJSON())));
  }
  const data = rec.toJSON();
  maxBytes = Math.max(maxBytes, JSON.stringify(data).length);
  assert.strictEqual(data.hands.length, states.length, 'una mano grabada por mano jugada');
  data.hands.forEach((H, hi) => {
    const frames = R.buildHand(data, hi).filter((f) => f.kind !== 'decision');
    const real = states[hi];
    assert.strictEqual(frames.length, real.length, `t${k} mano ${H.n}: fotogramas ${frames.length} vs eventos ${real.length}`);
    frames.forEach((f, j) => {
      const r = real[j];
      const tag = `t${k} mano ${H.n} paso ${j} (${f.kind})`;
      assert.deepStrictEqual(f.players.map((p) => p.stack), r.stacks, tag + ' stacks');
      assert.deepStrictEqual(f.players.map((p) => p.bet), r.bets, tag + ' apuestas');
      assert.strictEqual(f.pot, r.pot, tag + ' bote');
      assert.deepStrictEqual(f.board, r.board, tag + ' tablero');
      assert.deepStrictEqual(f.players.map((p) => p.folded), r.folded, tag + ' retirados');
      assert.deepStrictEqual(f.players.map((p) => p.out), r.out, tag + ' eliminados');
      compared++;
    });
    // las decisiones enlazadas apuntan a acciones del héroe
    R.buildHand(data, hi).filter((f) => f.kind === 'action' && f.dec !== null && f.dec !== undefined).forEach((f) => assert.strictEqual(f.seat, 0));
  });
  // la conservación de fichas se mantiene en cada fotograma
  const sum0 = data.hands[0].st.reduce((a, b) => a + b, 0);
  data.hands.forEach((H, hi) => R.buildHand(data, hi).forEach((f) => assert.strictEqual(f.players.reduce((a, p) => a + p.stack, 0) + f.pot, sum0)));
  const sums = R.summaries(data);
  assert.strictEqual(sums.length, data.hands.length);
}
groups++;
// Equity real con cartas conocidas
const P = (s) => E.parseCards(s);
let eq = R.knownEquity([P('Ah Ad'), P('Kh Kd')], [], { iters: 20000 });
assert(Math.abs(eq[0] - 0.82) < 0.015 && Math.abs(eq[0] + eq[1] - 1) < 1e-9, 'AA vs KK ' + eq);
eq = R.knownEquity([P('Ah Kh'), P('Qs Qd')], P('2h 7h Qc'));
const ex = E.headsUp(P('Ah Kh'), P('Qs Qd'), P('2h 7h Qc'));
assert(Math.abs(eq[0] - ex.eq1) < 1e-9, 'flop exacto igual que headsUp');
eq = R.knownEquity([P('Ah Kh'), P('As Kd'), P('7c 2d')], P('Qh Jh 3h 4s 9d'));
assert(eq[0] === 1 && eq[1] === 0 && eq[2] === 0, 'river: color de corazones gana');
eq = R.knownEquity([P('Ac Kd'), P('Ad Kc')], P('2h 7s 9c Jd 3h'));
assert(eq[0] === 0.5 && eq[1] === 0.5, 'empate');
groups++;
console.log('replay OK', groups, 'grupos ·', compared, 'pasos comparados con la partida real · datos máx', (maxBytes / 1024).toFixed(1), 'KB');
