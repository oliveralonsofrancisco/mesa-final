// Genera test/fixtures/report-table.json: un informe real (torneo simulado) cuyas decisiones guardan la mesa (d.table).
const fs = require('fs');
const path = require('path');
for (const f of ['engine', 'ai', 'game', 'coach', 'replay']) require(path.join(__dirname, '..', 'src', f + '.js'));
const E = PK.Engine, AI = PK.AI;
const rng = E.makeRng(4242);
const bots = AI.makeBots(5, 'normal', rng);
const t = new PK.Game.Tournament({ seed: 4242, heroName: 'Tú', numBots: 5, startStack: 1500, startBB: 50, blindSpeed: 'rapido', bots, hiddenProfiles: false, difficulty: 'normal' },
  { decide: (v, s) => AI.decide(v, s, { rng, difficulty: 'normal' }) });
const rec = new PK.Replay.Recorder();
const session = new PK.Coach.Session({ difficulty: 'normal', coachMode: 'siempre', numPlayers: 6, startStack: 1500, startBB: 50, blindSpeed: 'rapido', startedAt: '2026-12-05T10:00:00.000Z' });
for (let guard = 0; guard < 20000; guard++) {
  const ev = t.advance();
  if (!ev || ev.type === 'tournamentEnd') break;
  if (ev.type === 'heroTurn') {
    const view = t.getView(0);
    const an = AI.analyze(view, 0, { iters: 1500, rng, useProfiles: true });
    // Héroe flojo a propósito (skill baja) para que haya errores que repasar
    const hv = JSON.parse(JSON.stringify(view)); hv.players[0].profile = 'pasivo'; hv.players[0].skill = 0.2;
    const action = AI.decide(hv, 0, { rng, difficulty: 'normal' });
    const res = t.act(0, action);
    rec.decision(session.recordDecision(an, action, view));
    rec.event(res, t);
    continue;
  }
  rec.event(ev, t);
}
const rep = PK.Coach.buildReport(t.getState(), session, { endedAt: '2026-12-05T10:30:00.000Z' });
rep.id = 'rtable';
rep.hasReplay = true;
fs.writeFileSync(path.join(__dirname, 'fixtures', 'report-table.json'), JSON.stringify(rep));
fs.writeFileSync(path.join(__dirname, 'fixtures', 'replay-table.json'), JSON.stringify(rec.toJSON()));
console.log('repetición:', rec.toJSON().hands.length, 'manos,', (JSON.stringify(rec.toJSON()).length / 1024).toFixed(1), 'KB');
console.log('informe con', rep.topMistakes.length, 'errores;', rep.topMistakes.filter((d) => d.table && d.table.seats).length, 'con mesa;', (JSON.stringify(rep).length / 1024).toFixed(1), 'KB');
const d = rep.topMistakes[0];
console.log(d.street, d.position, 'acts', JSON.stringify(d.table.acts), 'seats', d.table.seats.map((s) => s.pos + (s.f ? '(fuera)' : '')).join(' '));
