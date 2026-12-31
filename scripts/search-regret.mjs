// How good are the search's choices, and does more thinking help? On positions
// from archived human games, a long independent search scores every option; a
// setting's REGRET is how much worse its pick scores than the best option.
// Win chance and position are on one 0..1 scale (mctsAI leafValue).
// Writes every option's rollout values; resample them to compare budgets.
//   node scripts/search-regret.mjs --side Rebel --positions 40 --ref 700 --out f.json
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readGameLog, snapshotToCodec } from './lib/log-reader.mjs';
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const arg = (k, d) => { const i = process.argv.indexOf(k); return i >= 0 ? process.argv[i + 1] : d; };
const SIDE = arg('--side', 'Rebel'), WANT = Number(arg('--positions', 40)), REF = Number(arg('--ref', 1000));
const { register } = await import('tsx/esm/api'); register();
const { buildCatalog } = await import('../src/engine/setup.ts');
const codec = await import('../src/engine/codec.ts');
const phases = await import('../src/engine/phases.ts');
const AI = await import('../src/play/randomAI.ts');
const M = await import('../src/play/mctsAI.ts');
const j = (p) => JSON.parse(readFileSync(join(ROOT, 'assets', p), 'utf8'));
const catalog = buildCatalog({ systems: j('systems.json'), adjacency: j('adjacency.json'), leaders: j('leaders.json'), actions: j('actions.json'), missions: j('missions.json'), objectives: j('objectives.json'), tactics: j('tactics.json'), probes: j('probes.json') });
const H = { horizonRounds: 4, msCap: 1e9 };
const human = SIDE === 'Rebel' ? 'Empire' : 'Rebel';
let done = 0;
const rows = [];
for (const f of readdirSync(join(ROOT, 'logs')).filter((x) => x.endsWith('.json')).sort()) {
  if (done >= WANT) break;
  let G;
  try {
    const L = readGameLog(join(ROOT, 'logs', f));
    if (L.humanSide !== human) continue;
    const turn = 2 + (done % 5);
    const s = L.snapshots.find((x) => x.turn === turn && x.at === 'turn-start');
    if (!s) continue;
    G = codec.decode(snapshotToCodec(s.state), catalog);
    if (G.isGameOver || G.expansion?.enabled || G.rebelBaseRevealed) continue;
    if (G.phase === 'Refresh' && !G.pendingChoice) phases.resumeRefreshTurnStart(G);
    AI.seedAI(done);
    // Play to this side's (1 + done % 4)-th Command decision.
    let need = 1 + (done % 4), k = 0;
    while (!G.isGameOver && k++ < 800) {
      if (G.phase === 'Command' && G.currentPlayer === SIDE && !G.pendingChoice && !G.pendingMission && !G.pendingCombat && --need <= 0) break;
      if (!AI.stepOnce(G, G.currentPlayer) && !AI.stepOnce(G, G.currentPlayer === 'Rebel' ? 'Empire' : 'Rebel')) break;
    }
    if (G.phase !== 'Command' || G.currentPlayer !== SIDE || G.rebelBaseRevealed) continue;
  } catch { continue; }
  // The reference draws its own luck, so no setting is marked on its own rolls.
  const R = codec.decode(codec.encode(G), catalog);
  R.rng = { state: (G.rng.state ^ 0x2545f491) >>> 0 };
  M.seedMCTS(7000 + done);
  const ref = M.searchMctsCommand(R, SIDE, { ...H, budget: REF, honest: true, ucbC: 5, keepValues: true });
  if (!ref?.arms || ref.arms.length < 3) continue;
  const same = (a, b) => ['kind', 'missionId', 'leaderId', 'targetSystemId'].every((k) => a?.[k] === b?.[k]);
  const rules = AI.bestCommandAction(G, SIDE)[0];
  const full = M.searchMctsCommand(G, SIDE, { ...H, budget: 64 })?.chosen;
  rows.push({ turn: G.timeMarker, rules: ref.arms.findIndex((a) => same(a.action, rules)), old: ref.arms.findIndex((a) => same(a.action, full)),
    refPick: ref.arms.findIndex((a) => same(a.action, ref.chosen)), arms: ref.arms.map((a) => ({ kind: a.action.kind, mission: a.action.missionId, score: a.action.score, values: a.values.map((v) => +v.toFixed(4)) })) });
  done++;
  writeFileSync(arg('--out', 'regret.json'), JSON.stringify(rows));
}
console.log('positions', rows.length);
