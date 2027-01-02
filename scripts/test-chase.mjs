// SWR_CHASE: after the base has moved, the AI Empire lands on suspects with what
// the new base's garrison calls for, not the whole army, and keeps leaders for
// it. SWR_KNOWN_EMPTY: it never suspects a world the base cannot be on.
// Run: node scripts/test-chase.mjs
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
// Pinned to the rules this test was written against (see docs/ab-levers.md, prisoners and sized moves).
process.env.SWR_STRONG_ODDS ??= '0';
const { register } = await import('tsx/esm/api'); register();
const { createGame } = await import('../src/engine/setup.ts');
const M = await import('../src/engine/mechanics.ts');
const AI = await import('../src/play/randomAI.ts');
const mcts = await import('../src/play/mctsAI.ts');
const j = (p) => JSON.parse(readFileSync(join(ROOT, 'assets', p), 'utf8'));
const data = { systems: j('systems.json'), adjacency: j('adjacency.json'), leaders: j('leaders.json'),
  actions: j('actions.json'), missions: j('missions.json'), objectives: j('objectives.json'),
  tactics: j('tactics.json'), probes: j('probes.json') };
let pass = 0, fail = 0;
const check = (n, ok, e = '') => { console.log(`  ${ok ? '✓' : '✗'} ${n}${ok ? '' : ' — ' + e}`); ok ? pass++ : fail++; };
const IMPERIAL = ['corellia', 'rodia', 'mandalore', 'sullust', 'saleucami'];

// The army at Bespin borders Endor and Hoth, the last two suspects.
const board = (garrison, moved = true, base = 'endor', live = ['endor', 'hoth']) => {
  const G = createGame(data, { seed: 77, forcedBaseSystem: base, forcedRebelLoyalty: ['naboo', 'kashyyyk', 'mon-calamari'], forcedImperialLoyalty: IMPERIAL });
  G.phase = 'Command'; G.currentPlayer = 'Empire'; G.timeMarker = 6; G.pendingChoice = undefined;
  for (const ss of Object.values(G.map.systems)) ss.units = [];
  G.empire.leadersOnBoard = {}; G.empire.missionHand = []; G.empire.leadersOnMissions = [];
  for (const t of ['star-destroyer', 'assault-carrier', 'assault-carrier', ...Array(8).fill('stormtrooper')]) M.deployUnit(G, 'Empire', t, 'bespin');
  G.map.rebelBaseSpace.units = Array.from({ length: garrison }, (_, i) => ({ instanceId: `t${i}`, typeId: 'rebel-trooper', side: 'Rebel', damage: 0 }));
  G.empireSearchedRuledOut = Object.keys(G.map.systems).filter((s) => !live.includes(s));
  if (moved) G.turnLog.push({ turn: 5, phase: 'Command', kind: 'rapid-mobilization-base-established', side: 'Rebel', payload: {} });
  return G;
};
const ground = (G, sid) => AI.plannedMoveOrders(G, 'Empire', sid).flatMap((o) => o.unitInstanceIds
  .map((id) => G.map.systems[o.fromSystemId].units.find((u) => u.instanceId === id))).filter((u) => G.catalog.unitTypes[u.typeId].theater === 'ground');
const str = (G, us) => us.reduce((n, u) => n + AI.unitStrength(G, u), 0);

console.log('[ sizing a landing after the base has moved ]');
{
  const empty = board(0), few = board(2), before = board(0, false);
  check('an empty new base: a small group goes, the rest stay free', ground(empty, 'endor').length === 2, `${ground(empty, 'endor').length}`);
  check('before any move the last suspects still get everything but the garrison', ground(before, 'endor').length === 7, `${ground(before, 'endor').length}`);
  const need = AI.rebelGarrisonIfBase(few, 'endor');
  check('a small garrison: enough to beat it', str(few, ground(few, 'endor')) >= 1.5 * need && ground(few, 'endor').length < 7, `${str(few, ground(few, 'endor'))} against ${need}`);
  const big = board(12);
  check('more than one group can beat: back to sending everything', ground(big, 'endor').length === 7, `${ground(big, 'endor').length}`);
  const views = ['endor', 'hoth'].map((b) => JSON.stringify([ground(board(2, true, b), 'endor').length, ground(board(2, true, b), 'hoth').length]));
  check('the size is the same wherever the base really is', views[0] === views[1], views.join(' '));
}
console.log('[ a first landing in strength ]');
{
  // Eight suspects left, no move yet: detachments were two ground units each.
  const live = ['endor', 'hoth', 'yavin', 'ilum', 'dantooine', 'kessel', 'tatooine', 'dagobah'];
  const G = board(3, false, 'endor', live), strong = ground(G, 'endor');
  check('enough in reach to win: it all goes', strong.length === 7 && str(G, strong) >= AI.rebelGarrisonIfBase(G, 'endor'), `${strong.length}`);
  const weak = board(12, false, 'endor', live);
  check('not enough to win: only a detachment searches', ground(weak, 'endor').length === 2, `${ground(weak, 'endor').length}`);
  const none = board(0, false, 'endor', live);
  check('nobody to fight: a detachment is plenty', ground(none, 'endor').length === 2, `${ground(none, 'endor').length}`);
}
console.log('[ places the base cannot be ]');
{
  const G = board(0, true, 'endor', [...Object.keys(data.adjacency.neighbors)]);
  for (const s of IMPERIAL) G.map.systems[s].loyalty = 'neutral'; // lost since
  for (const s of IMPERIAL) G.map.systems[s].subjugated = false;
  const live = AI.empireLiveBaseCandidates(G), search = mcts.baseCandidates(G);
  check('its own starting worlds are never suspects, even once lost', IMPERIAL.every((s) => !live.includes(s) && !search.includes(s)), live.join());
  check('other worlds still are', live.includes('endor') && live.includes('yavin'));
  const H = board(0, false); H.map.systems.yavin.units = []; M.deployUnit(H, 'Empire', 'star-destroyer', 'yavin');
  H.rebelBaseSystemId = 'hoth'; M.resetEmpireSearchedForBaseMove(H);
  check('a world with Imperial ships over it when the base moved is ruled out', H.empireSearchedRuledOut.includes('yavin'));
  check('the new base never is', !H.empireSearchedRuledOut.includes('hoth'));
}
console.log(fail === 0 ? `\nALL PASS — ${pass} passed, 0 failed` : `\nFAILURES — ${pass} passed, ${fail} failed`);
process.exit(fail === 0 ? 0 : 1);
