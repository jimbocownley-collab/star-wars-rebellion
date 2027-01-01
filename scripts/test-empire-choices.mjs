// What the AI Empire keeps at a recruit (SWR_RECRUIT_RANK) and from Research and
// Development (SWR_PROJECT_RANK), and how it finishes a game with Superlaser
// Online (SWR_LASER_PLAN).
// Run: node scripts/test-empire-choices.mjs
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const { register } = await import('tsx/esm/api'); register();
const { createGame } = await import('../src/engine/setup.ts');
const M = await import('../src/engine/mechanics.ts');
const AI = await import('../src/play/randomAI.ts');
const CH = await import('../src/play/empireChoices.ts');
const j = (p) => JSON.parse(readFileSync(join(ROOT, 'assets', p), 'utf8'));
const data = { systems: j('systems.json'), adjacency: j('adjacency.json'), leaders: j('leaders.json'),
  actions: j('actions.json'), missions: j('missions.json'), objectives: j('objectives.json'),
  tactics: j('tactics.json'), probes: j('probes.json') };
let pass = 0, fail = 0;
const check = (n, ok, e = '') => { console.log(`  ${ok ? '✓' : '✗'} ${n}${ok ? '' : ' — ' + e}`); ok ? pass++ : fail++; };

// The Death Star and two troopers at Bespin border Endor and Hoth, the last two
// suspects; the base holds ten troopers, far more than can land.
const board = ({ base = 'endor', hand = ['superlaser-online'], phase = 'Assignment', station = true, live = ['endor', 'hoth'] } = {}) => {
  const G = createGame(data, { seed: 77, forcedBaseSystem: base, forcedRebelLoyalty: ['naboo', 'kashyyyk', 'mon-calamari'], forcedImperialLoyalty: ['corellia', 'rodia', 'mandalore', 'sullust', 'saleucami'] });
  G.phase = phase; G.currentPlayer = 'Empire'; G.timeMarker = 6; G.pendingChoice = undefined;
  for (const ss of Object.values(G.map.systems)) ss.units = [];
  G.empire.leadersOnBoard = {}; G.empire.missionHand = [...hand]; G.empire.leadersOnMissions = [];
  for (const t of [station ? 'death-star' : 'star-destroyer', 'stormtrooper', 'stormtrooper']) M.deployUnit(G, 'Empire', t, 'bespin');
  G.map.rebelBaseSpace.units = Array.from({ length: 10 }, (_, i) => ({ instanceId: `t${i}`, typeId: 'rebel-trooper', side: 'Rebel', damage: 0 }));
  G.empireSearchedRuledOut = Object.keys(G.map.systems).filter((s) => !live.includes(s));
  return G;
};
const assigned = (G) => {
  G.phase = 'Command'; G.empire.missionHand = [];
  G.empire.leaderPool = G.empire.leaderPool.filter((l) => l !== 'general-tagge');
  G.empire.leadersOnMissions = [{ missionId: 'superlaser-online', leaderIds: ['general-tagge'] }];
  return G;
};

console.log('[ recruiting ]');
{
  const pick = (cards, deck = []) => {
    const G = board({ hand: [] });
    G.phase = 'Refresh'; G.empire.actionDeck = deck; G.empire.actionHand = [];
    G.refreshPaused = { logStart: 0, pendingRecruitPicks: [{ side: 'Empire', drawnIds: cards }] };
    G.pendingChoice = { kind: 'RecruitActionCardPick', side: 'Empire', drawnIds: cards, canDrawMore: false };
    AI.stepOnce(G, 'Empire');
    return G;
  };
  for (const cards of [['boba-fett-where', 'local-rumors'], ['local-rumors', 'boba-fett-where']]) {
    const G = pick(cards);
    check(`Yularen over Fett, whichever comes first (${cards[0]} first)`, G.empire.leaderPool.includes('colonel-yularen') && !G.empire.leaderPool.includes('boba-fett'), G.empire.leaderPool.join());
  }
  check('of two leaders on a card, Ozzel before Jerjerrod', CH.bestRecruitLeader(['moff-jerjerrod', 'admiral-ozzel']) === 'admiral-ozzel');
  const H = board({ hand: [] }); H.empire.leaderPool.push('colonel-yularen'); H.phase = 'Refresh';
  H.refreshPaused = { logStart: 0, pendingRecruitPicks: [{ side: 'Empire', drawnIds: ['local-rumors', 'boba-fett-where'] }] };
  H.pendingChoice = { kind: 'RecruitActionCardPick', side: 'Empire', drawnIds: ['local-rumors', 'boba-fett-where'], canDrawMore: false };
  AI.stepOnce(H, 'Empire');
  check('a card whose leader is already recruited loses to one that gives a leader', H.empire.leaderPool.includes('boba-fett'), H.empire.leaderPool.join());
}
console.log('[ projects ]');
{
  const G = board({ hand: [] });
  check('a factory over Oversee Project', CH.bestProjectToKeep(G, ['oversee-project', 'construct-factory']) === 'construct-factory');
  check('Superlaser Online over Oversee Project with a Death Star to fire it', CH.bestProjectToKeep(G, ['oversee-project', 'superlaser-online']) === 'superlaser-online');
  check('…not without one', CH.bestProjectToKeep(board({ hand: [], station: false }), ['oversee-project', 'superlaser-online']) === 'oversee-project');
  check('…and not a second copy', CH.bestProjectToKeep(board(), ['oversee-project', 'superlaser-online']) === 'oversee-project');
}
console.log('[ Superlaser Online as a finisher ]');
{
  const G = board(), t = AI.laserTarget(G);
  check('a suspect the Death Star can land on is a target', !!t && ['endor', 'hoth'].includes(t.systemId), JSON.stringify(t));
  check('it gets a leader', AI.assignmentCandidates(G, 'Empire').some((p) => p.some((m) => m.missionId === 'superlaser-online')), JSON.stringify(AI.assignmentCandidates(G, 'Empire').slice(0, 3)));
  check('no Death Star: no target', AI.laserTarget(board({ station: false })) === null);
  check('the same target wherever the base really is', JSON.stringify(t) === JSON.stringify(AI.laserTarget(board({ base: 'hoth' }))));
  const C = assigned(board()), first = AI.bestCommandAction(C, 'Empire')[0];
  check('with the mission ready, it lands there although the garrison is stronger', first.kind === 'activate' && first.targetSystemId === t.systemId, JSON.stringify(first));
  check('…with the Death Star', AI.plannedMoveOrders(C, 'Empire', t.systemId).some((o) => o.unitInstanceIds.some((id) => C.map.systems.bespin.units.find((u) => u.instanceId === id)?.typeId === 'death-star')));
  // Landed on the base and lost the ground battle: fire.
  const F = assigned(board());
  F.map.systems.endor.units = [...F.map.systems.bespin.units.filter((u) => u.typeId === 'death-star'), ...F.map.rebelBaseSpace.units];
  F.map.systems.bespin.units = []; F.map.rebelBaseSpace.units = []; F.rebelBaseRevealed = true;
  const shot = AI.bestCommandAction(F, 'Empire')[0];
  check('over the revealed base it fires before anything else', shot.kind === 'reveal' && shot.missionId === 'superlaser-online' && shot.targetSystemId === 'endor', JSON.stringify(shot));
  for (let i = 0; i < 6 && !F.isGameOver; i++) AI.stepOnce(F, 'Empire');
  check('and that wins the game', F.isGameOver && F.winner === 'Empire', `${F.winner} ${F.winReason}`);
  const R = board(); R.ephemeralSearchClone = true; R.searchSide = 'Rebel';
  check("a search by the Rebel does not plan around the Empire's hand", AI.laserTarget(R) === null);
}
console.log(fail === 0 ? `\nALL PASS — ${pass} passed, 0 failed` : `\nFAILURES — ${pass} passed, ${fail} failed`);
process.exit(fail === 0 ? 0 : 1);
