// Is there anything to gain by thinking about the Empire's whole mission line-up
// at the start of a round? On boards from games people played as the Rebel, every
// line-up is played out many times; choosing on one half of those games and
// scoring on the other shows what any amount of thinking would win.
//   SWR_EMPIRE_PLANNER=1 SWR_HUNT_OCCUPY=1 SWR_MCTS_BELIEF=1 SWR_RANKER=1 \
//     node scripts/line-up-gain.mjs --positions 24 --games 200 --out f.json
import { readdirSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readGameLog, snapshotToCodec } from './lib/log-reader.mjs';
import { readFileSync } from 'node:fs';
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const arg = (k, d) => { const i = process.argv.indexOf(k); return i >= 0 ? process.argv[i + 1] : d; };
const WANT = Number(arg('--positions', 24)), GAMES = Number(arg('--games', 200)), SKIP = Number(arg('--skip', 0)), STEP = Number(arg('--step', 1));
const { register } = await import('tsx/esm/api'); register();
const { buildCatalog } = await import('../src/engine/setup.ts');
const codec = await import('../src/engine/codec.ts');
const phases = await import('../src/engine/phases.ts');
const AI = await import('../src/play/randomAI.ts');
const M = await import('../src/play/mctsAI.ts');
const j = (p) => JSON.parse(readFileSync(join(ROOT, 'assets', p), 'utf8'));
const catalog = buildCatalog({ systems: j('systems.json'), adjacency: j('adjacency.json'), leaders: j('leaders.json'), actions: j('actions.json'), missions: j('missions.json'), objectives: j('objectives.json'), tactics: j('tactics.json'), probes: j('probes.json') });
const rows = [];
let seen = 0;
for (const f of readdirSync(join(ROOT, 'logs')).filter((x) => x.endsWith('.json')).sort()) {
  if (rows.length >= WANT) break;
  let G;
  try {
    const L = readGameLog(join(ROOT, 'logs', f));
    if (L.humanSide !== 'Rebel') continue;
    const s = L.snapshots.find((x) => x.turn === 2 + (seen % 5) && x.at === 'turn-start');
    if (!s) continue;
    G = codec.decode(snapshotToCodec(s.state), catalog);
    if (G.isGameOver || G.expansion?.enabled || G.rebelBaseRevealed) continue;
    if (G.phase === 'Refresh' && !G.pendingChoice) phases.resumeRefreshTurnStart(G);
    AI.seedAI(seen);
    const ready = () => G.phase === 'Assignment' && G.currentPlayer === 'Empire' && !G.pendingChoice && G.empire.leadersOnMissions.length === 0;
    for (let k = 0; k < 400 && !G.isGameOver && !ready(); k++) if (!AI.stepOnce(G, G.currentPlayer) && !AI.stepOnce(G, G.currentPlayer === 'Rebel' ? 'Empire' : 'Rebel')) break;
    if (!ready() || G.rebelBaseRevealed) continue;
    if (seen++ % STEP !== SKIP) continue;
  } catch { continue; }
  M.seedMCTS(9000 + seen); AI.seedAI(9000 + seen);
  const t0 = Date.now();
  const r = M.scoreLineUps(G, 'Empire', { budget: 1e9, per: GAMES, msCap: 1e9 });
  const live = r.filter((x) => !x.dead);
  if (live.length < 2 || r[0].dead) continue;
  rows.push({ file: f, turn: G.timeMarker, ms: (Date.now() - t0) / live.length / GAMES, plans: live.map((x) => ({ p: x.p, vals: x.vals.map((v) => +v.toFixed(4)) })) });
  writeFileSync(arg('--out', 'line-ups.json'), JSON.stringify(rows));
  console.log(rows.length, f, 'round', G.timeMarker, live.length, 'line-ups', Math.round(rows.at(-1).ms), 'ms a game');
}
