// How does an AI side do from positions real human opponents created? Takes the
// round-N snapshot (hidden base) of each archived game a human played as --human
// (default Empire, so it judges the AI Rebel) and plays it on with the AI on
// both sides. --mcts uses the browser's search at the harness's fast setting.
//   node scripts/play-real-boards.mjs [--human Empire|Rebel] [--mcts] [--turn 3] [--seed 1] [--split even|odd] [--logs 400] [--base-game] [--out f.json]
import { readdirSync, writeFileSync } from 'node:fs';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readGameLog, snapshotToCodec } from './lib/log-reader.mjs';
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const arg = (k, d) => { const i = process.argv.indexOf(k); return i >= 0 ? process.argv[i + 1] : d; };
const TURN = Number(arg('--turn', 3)), SEED = Number(arg('--seed', 1)), SPLIT = arg('--split', null), MAX = Number(arg('--logs', 400));
const HUMAN = arg('--human', 'Empire');
const MCTS = process.argv.includes('--mcts');
const ROUNDS = Number(arg('--rounds', 99)); // stop after this many rounds
if (MCTS) { process.env.SWR_MCTS_BUDGET ??= '24'; process.env.SWR_MCTS_HORIZON ??= '2'; process.env.SWR_MCTS_MS ??= '600000'; }
const BASEGAME = process.argv.includes('--base-game');
const { register } = await import('tsx/esm/api'); register();
const { buildCatalog } = await import('../src/engine/setup.ts');
const { nextInt } = await import('../src/engine/rng.ts');
const codec = await import('../src/engine/codec.ts');
const AI = await import('../src/play/randomAI.ts');
const j = (p) => JSON.parse(readFileSync(join(ROOT, 'assets', p), 'utf8'));
const catalog = buildCatalog({ systems: j('systems.json'), adjacency: j('adjacency.json'), leaders: j('leaders.json'), actions: j('actions.json'), missions: j('missions.json'), objectives: j('objectives.json'), tactics: j('tactics.json'), probes: j('probes.json') });
const phases = await import('../src/engine/phases.ts');
const mcts = MCTS ? await import('../src/play/mctsAI.ts') : null;
// --rebel / --empire "budget=192,horizonRounds=4,honest=1,assign=1" configure one side's search; "rules" turns it off for that side.
const sideCfg = (k) => Object.fromEntries((arg(k, '') || '').split(',').filter(Boolean).map((p) => { const [a, v] = p.split('='); return [a, a === 'honest' || a === 'assign' ? v === '1' : Number(v)]; }));
const timing = { Rebel: { ms: 0, n: 0 }, Empire: { ms: 0, n: 0 } };
if (mcts) for (const side of ['Rebel', 'Empire']) {
  if (arg(side === 'Rebel' ? '--rebel' : '--empire', '') === 'rules') continue; // this side plays by the rules alone
  const { assign, ...cfg } = sideCfg(side === 'Rebel' ? '--rebel' : '--empire');
  AI.setCommandPolicyOverride(side, (g, sd) => { const t = Date.now(); const r = mcts.mctsCommandStep(g, sd, cfg); timing[sd].ms += Date.now() - t; timing[sd].n++; return r; });
  if (assign) AI.setAssignmentPolicyOverride(side, (g, sd) => {
    const plan = mcts.searchAssignment(g, sd, cfg);
    return !!plan && mcts.commitAssignment(g, sd, plan);
  });
}
const boards = []; const seen = new Set();
if (!arg('--boards', null)) for (const f of readdirSync(join(ROOT, 'logs')).filter((x) => x.endsWith('.json')).sort()) {
  try {
    const L = readGameLog(join(ROOT, 'logs', f));
    if (L.humanSide !== HUMAN || seen.has(L.gameId)) continue;
    const s = L.snapshots.find((x) => x.turn === TURN && x.at === 'turn-start');
    if (!s) continue;
    const text = snapshotToCodec(s.state);
    const G = codec.decode(text, catalog);
    if (G.isGameOver || G.rebelBaseRevealed || !G.rebelBaseSystemId) continue;
    if (BASEGAME && G.expansion?.enabled) continue;
    seen.add(L.gameId); boards.push({ f, text });
  } catch { /* unreadable log */ }
  if (boards.length >= MAX) break;
}
// --dump-moves f.json saves the position at the start of the round after a found
// base moved; --boards f.json plays on from such a file instead of the archive.
const DUMP = arg('--dump-moves', null), dumped = [];
if (arg('--boards', null)) { boards.length = 0; boards.push(...JSON.parse(readFileSync(arg('--boards'), 'utf8')).slice(0, MAX)); }
const use = SPLIT ? boards.filter((_, i) => i % 2 === (SPLIT === 'even' ? 0 : 1)) : boards;
const rows = [];
/** Ground strength on, beside and two jumps from the base when it is found. */
function standing(G) {
  const b = G.rebelBaseSystemId, adj = G.catalog.adjacency;
  const st = (sid, side) => (G.map.systems[sid]?.units ?? []).filter((u) => u.side === side && G.catalog.unitTypes[u.typeId]?.theater === 'ground').reduce((n, u) => n + AI.unitStrength(G, u), 0);
  const one = adj[b] ?? [], two = [...new Set(one.flatMap((a) => adj[a] ?? []))].filter((x) => x !== b && !one.includes(x));
  return { rebels: st(b, 'Rebel'), on: st(b, 'Empire'), one: one.reduce((n, x) => n + st(x, 'Empire'), 0), two: two.reduce((n, x) => n + st(x, 'Empire'), 0), leaders: G.empire.leaderPool.length };
}
for (const [i, b] of use.entries()) {
  const G = codec.decode(b.text, catalog);
  for (let k = 0; k <= SEED * 7 + i % 5; k++) nextInt(G.rng, 6);
  AI.seedAI(SEED * 1009 + i); mcts?.seedMCTS(SEED * 2003 + i);
  if (G.phase === 'Refresh' && !G.pendingChoice) phases.resumeRefreshTurnStart(G); // the snapshot is taken mid-Refresh
  const rep0 = G.reputationMarker; let found = null, steps = 0, wasFound = false, movedIn = 0; const finds = [], chases = [], t0 = G.timeMarker;
  while (!G.isGameOver && steps++ < 20000 && G.timeMarker < t0 + ROUNDS) {
    if (!AI.stepOnce(G, G.currentPlayer) && !AI.stepOnce(G, G.currentPlayer === 'Rebel' ? 'Empire' : 'Rebel')) break;
    if (movedIn && G.timeMarker > movedIn && G.phase === 'Assignment' && !G.pendingChoice && !G.isGameOver) {
      // Could the Empire land troops on the moved base this round?
      const lands = (AI.plannedMoveOrders(G, 'Empire', G.rebelBaseSystemId) ?? []).some((o) => o.unitInstanceIds.some((id) => G.catalog.unitTypes[G.map.systems[o.fromSystemId].units.find((u) => u.instanceId === id)?.typeId]?.theater === 'ground'));
      chases.push({ t: G.timeMarker, lands, left: G.reputationMarker - G.timeMarker });
      if (DUMP && !G.rebelBaseRevealed && G.reputationMarker - G.timeMarker >= 2) dumped.push({ f: `${b.f}@${SEED}@${G.timeMarker}`, text: codec.encode(G) });
      movedIn = 0;
    }
    if (found === null && G.rebelBaseRevealed) found = G.timeMarker;
    if (G.rebelBaseRevealed !== wasFound) { // found, or moved away: what stood where
      wasFound = G.rebelBaseRevealed;
      if (wasFound) finds.push({ t: G.timeMarker, phase: G.phase, base: G.rebelBaseSystemId, ...standing(G), rm: !!(G.rapidMobilizationPending ?? G.pendingRapidMobilization) });
      else if (finds.length) { finds[finds.length - 1].movedAt = G.timeMarker; movedIn = G.timeMarker; }
    }
  }
  const cards = G.turnLog.filter((e) => e.kind === 'action-card-play' && e.side === 'Empire' && e.turn >= TURN && e.payload?.timing === 'Assignment').map((e) => `${e.payload.cardId}@${e.turn}`);
  rows.push({ f: b.f, t0, cards, rep: rep0 - G.reputationMarker, end: G.timeMarker, found, finds, chases, winner: G.winner ?? null, reason: G.winReason ?? null });
  if (arg('--out', null)) writeFileSync(arg('--out'), JSON.stringify(rows));
}
if (DUMP) { writeFileSync(DUMP, JSON.stringify(dumped)); console.log(`positions after a move: ${dumped.length}`); }
const n = rows.length, avg = (g) => (rows.reduce((a, r) => a + g(r), 0) / n).toFixed(2);
if (mcts) console.log('ms per decision', Object.entries(timing).map(([k, v]) => `${k} ${Math.round(v.ms / Math.max(1, v.n))}`).join('  '));
console.log(`boards ${n}  reputation gained ${avg((r) => r.rep)}  per round ${avg((r) => r.rep / Math.max(1, r.end - TURN + 1))}  rounds lasted ${avg((r) => r.end - TURN)}  base found ${rows.filter((r) => r.found !== null).length}  captured ${rows.filter((r) => r.winner === 'Empire').length}  Rebel won ${rows.filter((r) => r.winner === 'Rebel').length}  unfinished ${rows.filter((r) => !r.winner).length}  Empire cards ${avg((r) => r.cards.length)}`);
