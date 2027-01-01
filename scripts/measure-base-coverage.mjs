// Is the Empire's army in the right place as the possible bases run out?
// At the start of each round with the base still hidden it counts the worlds the
// base could be on and how many of them the Empire could land on that round, in
// enough strength to beat the garrison; then where that round's activations went.
//   --people : the archived games a person played as the Empire (read only)
//   default  : plays on, AI against AI, from round --turn of the archived games a
//              person played as the Rebel
//   node scripts/measure-base-coverage.mjs [--people] [--turn 3] [--seed 1] [--split even|odd] [--logs 400]
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readGameLog, snapshotToCodec } from './lib/log-reader.mjs';
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const arg = (k, d) => { const i = process.argv.indexOf(k); return i >= 0 ? process.argv[i + 1] : d; };
const PEOPLE = process.argv.includes('--people'), TURN = Number(arg('--turn', 3)), SEED = Number(arg('--seed', 1)), SPLIT = arg('--split', null), MAX = Number(arg('--logs', 400));
const { register } = await import('tsx/esm/api'); register();
const { buildCatalog } = await import('../src/engine/setup.ts');
const { nextInt } = await import('../src/engine/rng.ts');
const codec = await import('../src/engine/codec.ts');
const phases = await import('../src/engine/phases.ts');
const AI = await import('../src/play/randomAI.ts');
const j = (p) => JSON.parse(readFileSync(join(ROOT, 'assets', p), 'utf8'));
const catalog = buildCatalog({ systems: j('systems.json'), adjacency: j('adjacency.json'), leaders: j('leaders.json'), actions: j('actions.json'), missions: j('missions.json'), objectives: j('objectives.json'), tactics: j('tactics.json'), probes: j('probes.json') });

export function coverage(G) {
  const T = (u) => G.catalog.unitTypes[u.typeId];
  const live = AI.empireLiveBaseCandidates(G);
  const mobile = (sid) => G.map.systems[sid].units.filter((u) => u.side === 'Empire' && T(u)?.theater === 'ground' && T(u).class !== 'structure' && !T(u).transport.immobile);
  const cap = (sid) => G.map.systems[sid].units.filter((u) => u.side === 'Empire' && !T(u).transport.immobile).reduce((n, u) => n + (T(u)?.transport.capacity ?? 0), 0);
  const lift = (sid) => mobile(sid).map((u) => AI.unitStrength(G, u)).sort((a, b) => b - a).slice(0, cap(sid)).reduce((a, b) => a + b, 0);
  const reach = live.map((c) => ({ c, near: (G.catalog.adjacency[c] ?? []).reduce((n, s) => n + lift(s), 0), need: Math.max(1, AI.rebelGarrisonIfBase(G, c)) }));
  const all = Object.keys(G.map.systems);
  const total = all.reduce((n, s) => n + mobile(s).reduce((a, u) => a + AI.unitStrength(G, u), 0), 0);
  const liftable = all.reduce((n, s) => n + lift(s), 0);
  const stacks = all.map(lift).sort((a, b) => b - a);
  return { turn: G.timeMarker, n: live.length, live, ready: reach.filter((r) => r.near >= r.need).length, touch: reach.filter((r) => r.near > 0).length,
    best: Math.max(0, ...reach.map((r) => r.near / r.need)), need: reach[0]?.need ?? 0, total, liftable, top: stacks[0] ?? 0, top3: stacks.slice(0, 3).reduce((a, b) => a + b, 0),
    capacity: all.reduce((n, s) => n + cap(s), 0), pool: G.empire.leaderPool.length, rep: G.reputationMarker, base: G.rebelBaseSystemId };
}
const rows = [];
function addRound(rec, events, adj, ended) {
  const acts = events.filter((e) => e.kind === 'activate-system' && e.side === 'Empire' && e.turn === rec.turn);
  const on = (e) => rec.live.includes(e.payload.targetSystemId);
  const beside = (e) => !on(e) && (adj[e.payload.targetSystemId] ?? []).some((x) => rec.live.includes(x));
  rows.push({ ...rec, acts: acts.length, on: acts.filter(on).length, beside: acts.filter(beside).length, onUnits: acts.filter(on).map((e) => e.payload.unitsMoved ?? 0), missions: events.filter((e) => e.kind === 'reveal-mission' && e.side === 'Empire' && e.turn === rec.turn).length, found: ended });
}
const seen = new Set(); let games = 0, used = 0;
for (const f of readdirSync(join(ROOT, 'logs')).filter((x) => x.endsWith('.json')).sort()) {
  let L; try { L = readGameLog(join(ROOT, 'logs', f)); } catch { continue; }
  if (L.humanSide !== (PEOPLE ? 'Empire' : 'Rebel') || seen.has(L.gameId)) continue;
  if (PEOPLE) {
    seen.add(L.gameId); let any = false;
    for (const s of L.snapshots) {
      if (s.at !== 'turn-start' || s.turn < TURN) continue;
      try {
        const G = codec.decode(snapshotToCodec(s.state), catalog);
        if (G.rebelBaseRevealed || G.isGameOver) continue;
        const rec = coverage(G); rec.turn = s.turn; any = true;
        addRound(rec, L.events, catalog.adjacency, L.events.some((e) => e.kind === 'reveal-base' && e.turn === s.turn) || L.snapshots.some((x) => x.at === 'base-reveal' && x.turn === s.turn));
      } catch { /* unreadable */ }
    }
    if (any) games++;
    continue;
  }
  const s = L.snapshots.find((x) => x.turn === TURN && x.at === 'turn-start');
  if (!s) continue;
  let G; try { G = codec.decode(snapshotToCodec(s.state), catalog); } catch { continue; }
  if (G.isGameOver || G.rebelBaseRevealed || !G.rebelBaseSystemId) continue;
  seen.add(L.gameId); const i = used++;
  if (used > MAX) break;
  if (SPLIT && i % 2 !== (SPLIT === 'even' ? 0 : 1)) continue;
  games++;
  for (let k = 0; k <= SEED * 7 + i % 5; k++) nextInt(G.rng, 6);
  AI.seedAI(SEED * 1009 + i);
  if (G.phase === 'Refresh' && !G.pendingChoice) phases.resumeRefreshTurnStart(G);
  let cur = null, steps = 0, foundNow = false;
  const flush = () => { if (cur) addRound(cur, G.turnLog, catalog.adjacency, foundNow); cur = null; foundNow = false; };
  while (!G.isGameOver && steps++ < 20000) {
    if (G.phase === 'Assignment' && (!cur || cur.turn !== G.timeMarker)) { flush(); if (!G.rebelBaseRevealed) cur = coverage(G); }
    if (!AI.stepOnce(G, G.currentPlayer) && !AI.stepOnce(G, G.currentPlayer === 'Rebel' ? 'Empire' : 'Rebel')) break;
    if (G.rebelBaseRevealed) foundNow = true;
  }
  if (G.winner === 'Empire') foundNow = true;
  flush();
}
if (arg('--out', null)) writeFileSync(arg('--out'), JSON.stringify(rows));
const avg = (r, g) => (r.length ? r.reduce((a, x) => a + g(x), 0) / r.length : 0);
const med = (v) => { const s = [...v].sort((a, b) => a - b); return s.length ? s[s.length >> 1] : 0; };
console.log(`${PEOPLE ? 'people' : 'AI'} as the Empire, ${games} games`);
for (const [lo, hi] of [[1, 2], [3, 4], [5, 8], [9, 15], [16, 33]]) {
  const r = rows.filter((x) => x.n >= lo && x.n <= hi);
  if (!r.length) continue;
  console.log(`${`${lo}-${hi}`.padStart(5)} possible: rounds ${String(r.length).padStart(4)} (round ${avg(r, (x) => x.turn).toFixed(1)})  strike-ready ${(100 * avg(r, (x) => x.ready / x.n)).toFixed(0)}%  reachable ${(100 * avg(r, (x) => x.touch / x.n)).toFixed(0)}%  none ready ${(100 * avg(r, (x) => +(x.ready === 0))).toFixed(0)}%  need ${avg(r, (x) => x.need).toFixed(0)}  army ${avg(r, (x) => x.total).toFixed(0)} liftable ${avg(r, (x) => x.liftable).toFixed(0)} biggest ${avg(r, (x) => x.top).toFixed(0)}  slots ${avg(r, (x) => x.capacity).toFixed(0)}  moves ${avg(r, (x) => x.acts).toFixed(1)}: on ${avg(r, (x) => x.on).toFixed(2)} beside ${avg(r, (x) => x.beside).toFixed(2)}  units landed ${med(r.flatMap((x) => x.onUnits))}  missions ${avg(r, (x) => x.missions).toFixed(1)}  found that round ${(100 * avg(r, (x) => +x.found)).toFixed(0)}%`);
}
