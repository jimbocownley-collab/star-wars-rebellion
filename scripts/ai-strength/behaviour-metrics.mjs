#!/usr/bin/env node
// How well each AI plays its own side, from a tournament.mjs output directory.
//   node scripts/tournament.mjs --games 800 --seed 100 --deterministic --out /tmp/run
//   node scripts/ai-strength/behaviour-metrics.mjs /tmp/run
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const dir = process.argv[2];
if (!dir) { console.error('usage: behaviour-metrics.mjs <tournament-dir>'); process.exit(2); }
const files = readdirSync(dir).filter((f) => /^game-\d+\.json$/.test(f));
const t = { n: 0, objectives: 0, stage1: 0, firstObj: 0, gotObj: 0, hidden5: 0,
  empMissions: 0, empOpposed: 0, rebMissions: 0, rebOpposed: 0,
  found: 0, foundRound: 0, captured: 0, subj: 0, held: 0, heldN: 0 };
for (const f of files) {
  const d = JSON.parse(readFileSync(join(dir, f), 'utf-8'));
  t.n++;
  const plays = d.log.filter((e) => e.kind === 'play-objective' || e.kind === 'objective-played' || e.kind === 'death-star-plans-success');
  t.objectives += plays.length;
  t.stage1 += plays.filter((e) => String(e.payload?.objectiveId).endsWith('-1')).length;
  if (plays.length) { t.gotObj++; t.firstObj += plays[0].turn; }
  const found = d.metrics.baseFoundTurn;
  if (found == null || found > 5) t.hidden5++;
  if (found != null) { t.found++; t.foundRound += found; if (d.winReason === 'base-captured') t.captured++; }
  t.subj += d.metrics.subjugations;
  for (const s of d.spread ?? []) { t.held += s.held; t.heldN++; }
  for (const e of d.log) {
    if (e.kind !== 'mission-unopposed' && e.kind !== 'mission-roll') continue;
    const opposed = e.kind === 'mission-roll';
    if (e.side === 'Empire') { t.empMissions++; if (opposed) t.empOpposed++; }
    else { t.rebMissions++; if (opposed) t.rebOpposed++; }
  }
}
const per = (a, b = t.n) => (b ? a / b : 0).toFixed(2);
const pct = (a, b = t.n) => (b ? (100 * a) / b : 0).toFixed(1) + '%';
console.log(`games ${t.n}
REBEL  objectives/game ${per(t.objectives)} (level 1: ${per(t.stage1)})   first objective: round ${per(t.firstObj, t.gotObj)}
REBEL  base still hidden after round 5: ${pct(t.hidden5)}   Empire missions opposed: ${pct(t.empOpposed, t.empMissions)}
EMPIRE finds base: ${pct(t.found)} (round ${per(t.foundRound, t.found)})   captures a found base: ${pct(t.captured, t.found)}
EMPIRE subjugations/game ${per(t.subj)}   systems held per round ${per(t.held, t.heldN)}   Rebel missions opposed: ${pct(t.rebOpposed, t.rebMissions)}`);
