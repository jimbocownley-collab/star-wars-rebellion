// The Empire's search over whole mission line-ups at the start of a round
// (mctsAI scoreLineUps / searchAssignment) and its fairness: it must not see the
// Rebel's hand, face-down missions or objectives.
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const { register } = await import('tsx/esm/api'); register();
const { createGame } = await import('../src/engine/setup.ts');
const AI = await import('../src/play/randomAI.ts');
const M = await import('../src/play/mctsAI.ts');
const { hideCards } = await import('../src/play/hiddenCards.ts');
const j = (p) => JSON.parse(readFileSync(join(ROOT, 'assets', p), 'utf8'));
const data = { systems: j('systems.json'), adjacency: j('adjacency.json'), leaders: j('leaders.json'), actions: j('actions.json'), missions: j('missions.json'), objectives: j('objectives.json'), tactics: j('tactics.json'), probes: j('probes.json') };
let pass = 0, fail = 0;
const check = (name, ok, extra = '') => { ok ? pass++ : fail++; console.log(`  ${ok ? '\u2713' : '\u2717'} ${name}${ok ? '' : ` — ${extra}`}`); };
const copy = (G) => { const { catalog, ...rest } = G; const c = structuredClone(rest); c.catalog = catalog; return c; };

/** The Empire's assignment in round `round`, Rebel leaders already face down. */
function atAssignment(seed, round) {
  AI.seedAI(seed);
  const G = createGame(data, { seed, autoSetupUnits: false });
  for (let k = 0; k < 6000 && !G.isGameOver; k++) {
    if (G.phase === 'Assignment' && G.currentPlayer === 'Empire' && G.timeMarker >= round && !G.pendingChoice && !G.rebelBaseRevealed
      && G.empire.leadersOnMissions.length === 0 && G.rebel.leadersOnMissions.length > 0) return G;
    if (!AI.stepOnce(G, G.currentPlayer) && !AI.stepOnce(G, G.currentPlayer === 'Rebel' ? 'Empire' : 'Rebel')) break;
  }
  return null;
}
const boards = [1, 2, 3, 4, 5, 6, 7, 8].map((s) => atAssignment(s, 2 + (s % 3))).filter(Boolean).slice(0, 4);
check('there are boards to test on', boards.length === 4, String(boards.length));
const bag = (f) => [...f.missionHand, ...f.leadersOnMissions.map((m) => m.missionId), ...f.missionDeck].sort().join();
const objBag = (f) => [...(f.objectiveHand ?? []), ...(f.objectiveDeck ?? [])].sort().join();
const start = (G, f) => [...f.missionHand, ...f.leadersOnMissions.map((m) => m.missionId)].filter((m) => G.catalog.missions[m]?.isStarting).sort().join();

console.log('[ re-dealing the hidden Rebel cards ]');
{
  let bags = 0, sizes = 0, starts = 0, leaders = 0, able = 0, n = 0, real = 0, slots = 0;
  const seen = new Set();
  for (const G of boards) for (let k = 0; k < 25; k++) {
    const c = copy(G); hideCards(c, 'Empire', k, 7); n++;
    bags += bag(c.rebel) === bag(G.rebel) && objBag(c.rebel) === objBag(G.rebel);
    sizes += c.rebel.missionHand.length === G.rebel.missionHand.length && c.rebel.missionDeck.length === G.rebel.missionDeck.length
      && (c.rebel.objectiveDeck ?? []).map((o) => o.slice(-1)).join() === (G.rebel.objectiveDeck ?? []).map((o) => o.slice(-1)).join();
    starts += start(G, c.rebel) === start(G, G.rebel);
    leaders += c.rebel.leadersOnMissions.every((m, i) => m.leaderIds.join() === G.rebel.leadersOnMissions[i].leaderIds.join());
    c.rebel.leadersOnMissions.forEach((m, i) => { slots++; real += m.missionId === G.rebel.leadersOnMissions[i].missionId; seen.add(m.missionId); });
    able += c.rebel.leadersOnMissions.every((m) => m.missionId in G.catalog.missions);
  }
  check('no card is lost or invented', bags === n, `${bags}/${n}`);
  check('hand and deck sizes and the objective stages stay as they were', sizes === n, `${sizes}/${n}`);
  check('the starting missions stay with the Rebel', starts === n, `${starts}/${n}`);
  check('the same leaders stand on the face-down cards', leaders === n && able === n);
  check('the face-down cards are guesses, not the real ones', real < slots * 0.6 && seen.size >= 6, `${real}/${slots}, ${seen.size} kinds`);
}

console.log('[ the line-up search ]');
{
  const G = boards[0], before = JSON.stringify({ ...G, catalog: 0 });
  const cfg = { budget: 40, msCap: 1e9 };
  M.seedMCTS(5); AI.seedAI(5);
  const rows = M.scoreLineUps(G, 'Empire', cfg);
  check('several line-ups are compared, each played out', rows.length >= 4 && rows.filter((r) => !r.dead).every((r) => r.vals.length >= 6), JSON.stringify(rows.map((r) => r.vals.length)));
  check("the rules' own comes first", JSON.stringify(rows[0].p) === JSON.stringify(AI.__testPlanAssignment(G, 'Empire')));
  check('thinking changes nothing on the board', JSON.stringify({ ...G, catalog: 0 }) === before);

  // Swap the Rebel's real secrets for others. A fair search cannot tell.
  const H = copy(G), f = H.rebel;
  const plain = (id) => !H.catalog.missions[id]?.isStarting;
  const di = f.missionDeck.findIndex(plain);
  const slot = f.leadersOnMissions[0], hi = f.missionHand.findIndex((id) => id !== slot.missionId);
  [slot.missionId, f.missionHand[hi]] = [f.missionHand[hi], slot.missionId];
  const hp = f.missionHand.findIndex(plain);
  if (hp >= 0 && di >= 0) [f.missionHand[hp], f.missionDeck[di]] = [f.missionDeck[di], f.missionHand[hp]];
  const st = (id) => id.slice(-1), oi = (f.objectiveDeck ?? []).findIndex((o) => st(o) === st(f.objectiveHand?.[0] ?? '?'));
  if (oi >= 0) [f.objectiveHand[0], f.objectiveDeck[oi]] = [f.objectiveDeck[oi], f.objectiveHand[0]];
  check('(the secrets really were swapped)', JSON.stringify(f) !== JSON.stringify(G.rebel));
  M.seedMCTS(5); AI.seedAI(5);
  const again = M.scoreLineUps(H, 'Empire', cfg);
  check("it scores the same whatever the Rebel really holds: it cannot peek", JSON.stringify(again) === JSON.stringify(rows));

  M.seedMCTS(5); AI.seedAI(5);
  const plan = M.searchAssignment(G, 'Empire', cfg), c = copy(G);
  check('its choice can be played', plan !== null && M.commitAssignment(c, 'Empire', plan) && c.empire.leadersOnMissions.length === plan.length);
}
console.log(`\n${fail === 0 ? 'ALL PASS' : 'FAILURES'} — ${pass} passed, ${fail} failed`);
process.exit(fail === 0 ? 0 : 1);
