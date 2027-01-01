// The AI Empire captures with a purpose and uses the prisoner (SWR_PRISONERS),
// keeps and aims its search cards (SWR_SEARCH_CARDS), and sizes a move to the job
// (SWR_STRONG_ODDS, SWR_SIZED_ATTACK). From James's loss of 1 January 2027.
// Run: node scripts/test-empire-prisoners.mjs
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const { register } = await import('tsx/esm/api'); register();
const { createGame } = await import('../src/engine/setup.ts');
const M = await import('../src/engine/mechanics.ts');
const phases = await import('../src/engine/phases.ts');
const AI = await import('../src/play/randomAI.ts');
const CH = await import('../src/play/empireChoices.ts');
const j = (p) => JSON.parse(readFileSync(join(ROOT, 'assets', p), 'utf8'));
const data = { systems: j('systems.json'), adjacency: j('adjacency.json'), leaders: j('leaders.json'),
  actions: j('actions.json'), missions: j('missions.json'), objectives: j('objectives.json'),
  tactics: j('tactics.json'), probes: j('probes.json') };
let pass = 0, fail = 0;
const check = (n, ok, e = '') => { console.log(`  ${ok ? '✓' : '✗'} ${n}${ok ? '' : ' — ' + e}`); ok ? pass++ : fail++; };
const START = ['darth-vader', 'emperor-palpatine', 'general-tagge', 'grand-moff-tarkin'];
const board = ({ hand = [], pool = START, live = null, base = 'endor', garrison = 3, turn = 5 } = {}) => {
  const G = createGame(data, { seed: 77, forcedBaseSystem: base, forcedRebelLoyalty: ['naboo', 'kashyyyk', 'mon-calamari'], forcedImperialLoyalty: ['corellia', 'rodia', 'mandalore', 'sullust', 'saleucami'] });
  G.phase = 'Assignment'; G.currentPlayer = 'Empire'; G.timeMarker = turn; G.pendingChoice = undefined;
  for (const ss of Object.values(G.map.systems)) ss.units = [];
  G.empire.leadersOnBoard = {}; G.rebel.leadersOnBoard = {}; G.empire.missionHand = [...hand]; G.empire.leadersOnMissions = []; G.empire.leaderPool = [...pool]; G.empire.capturedLeaders = [];
  G.map.rebelBaseSpace.units = Array.from({ length: garrison }, (_, i) => ({ instanceId: `t${i}`, typeId: 'rebel-trooper', side: 'Rebel', damage: 0 }));
  if (live) G.empireSearchedRuledOut = Object.keys(G.map.systems).filter((s) => !live.includes(s));
  return G;
};
const hold = (G, lid, at) => { M.deployUnit(G, 'Empire', 'stormtrooper', at); G.rebel.leaderPool = G.rebel.leaderPool.filter((l) => l !== lid); G.empire.capturedLeaders = [{ leaderId: lid, ring: 'captured', systemId: at }]; };
const plan = (G) => AI.assignmentCandidates(G, 'Empire')[0] ?? [];
const has = (P, m) => P.find((x) => x.missionId === m);

console.log('[ who can play a prisoner card ]');
{
  const G = board({ hand: ['lure-of-the-dark-side'], pool: [...START, 'boba-fett', 'colonel-yularen'] });
  hold(G, 'jan-dodonna', 'corellia');
  const p = has(plan(G), 'lure-of-the-dark-side');
  const dip = (p?.leaderIds ?? []).reduce((n, l) => n + data.leaders.leaders.find((x) => x.id === l).skills.diplomacy, 0);
  check('Lure of the Dark Side goes to three diplomacy, not to Boba Fett', !!p && dip >= 3, JSON.stringify(p));
  G.phase = 'Command'; G.empire.leadersOnMissions = [p]; G.empire.leaderPool = G.empire.leaderPool.filter((l) => !p.leaderIds.includes(l)); G.empire.missionHand = [];
  G.rebel.leaderPool = [];
  const r = phases.revealMission(G, 'Empire', 'lure-of-the-dark-side', 'corellia');
  check('…and the rules accept it', r.ok, r.reason);
}
console.log('[ capturing with a purpose ]');
{
  const value = (hand) => { const G = board({ hand: ['capture-rebel-operative', ...hand] }); M.deployUnit(G, 'Empire', 'stormtrooper', 'corellia'); G.rebel.leaderPool = G.rebel.leaderPool.filter((l) => l !== 'mon-mothma'); G.rebel.leadersOnBoard = { corellia: ['mon-mothma'] }; return AI.bestRevealTarget(G, 'Empire', 'capture-rebel-operative', null).revealScore; };
  check('worth more with a prisoner card in hand', value(['interrogation-droid']) > value([]), `${value(['interrogation-droid'])} against ${value([])}`);
  const G = board({ hand: ['capture-rebel-operative', 'interrogation-droid'], pool: [...START, 'colonel-yularen', 'boba-fett', 'admiral-piett', 'general-veers'] });
  for (const s of ['corellia', 'rodia', 'mandalore']) M.deployUnit(G, 'Empire', 'stormtrooper', s);
  const P = plan(G);
  check('both get leaders in the same round', !!has(P, 'capture-rebel-operative') && !!has(P, 'interrogation-droid'), JSON.stringify(P));
  const alone = board({ hand: ['interrogation-droid'], pool: [...START, 'colonel-yularen', 'boba-fett', 'admiral-piett', 'general-veers'] });
  check('a prisoner card alone, with nobody held, gets none', !has(plan(alone), 'interrogation-droid'));
}
console.log('[ which prisoner card, and when ]');
{
  const many = Object.keys(data.adjacency.neighbors).slice(0, 14);
  check('Interrogation Droid is near the top while many bases are possible', CH.findingCardValue('interrogation-droid', 14, false) >= 12);
  check('…and worthless once the base is found', CH.findingCardValue('interrogation-droid', 1, true) <= 1);
  const G = board({ hand: ['interrogation-droid', 'rule-by-fear'], pool: [...START, 'colonel-yularen'], live: many });
  hold(G, 'jan-dodonna', 'corellia'); M.deployUnit(G, 'Empire', 'star-destroyer', 'corellia');
  G.phase = 'Command'; G.empire.missionHand = []; G.empire.leadersOnMissions = [{ missionId: 'interrogation-droid', leaderIds: ['colonel-yularen'] }, { missionId: 'rule-by-fear', leaderIds: ['emperor-palpatine'] }];
  G.empire.leaderPool = ['darth-vader', 'general-tagge', 'grand-moff-tarkin'];
  const first = AI.bestCommandAction(G, 'Empire')[0];
  check('with someone held it is played first', first.kind === 'reveal' && first.missionId === 'interrogation-droid', JSON.stringify(first));
}
console.log('[ Homing Beacon names the region ]');
{
  const G = board({ base: 'endor' });
  hold(G, 'jan-dodonna', 'corellia');
  const region = G.catalog.systems.endor.region, inside = Object.values(G.catalog.systems).filter((s) => s.region === region).map((s) => s.id);
  G.phase = 'Command'; G.pendingChoice = { kind: 'HomingBeaconPlace', side: 'Rebel', leaderCandidates: ['jan-dodonna'], systemCandidates: inside };
  phases.resolveHomingBeaconPlace(G, 'jan-dodonna', inside.find((s) => s !== 'endor'));
  const live = AI.empireLiveBaseCandidates(G);
  check('only that region is left', live.length > 0 && live.every((s) => inside.includes(s)) && live.includes('endor'), live.join());
}
console.log('[ search cards ]');
{
  const trim = (revealed) => { const G = board({}); G.rebelBaseRevealed = revealed; G.phase = 'Refresh';
    return ['long-range-probe', 'intercept-transmissions', 'address-delays', 'detained'].sort((a, b) => CH.keepValue(G, a, AI.__testMissionBaseValue(a, 'Empire'), 1) - CH.keepValue(G, b, AI.__testMissionBaseValue(b, 'Empire'), 1)); };
  check('hunting: Detained and Address Delays go before Long-Range Probe', trim(false).slice(0, 2).sort().join() === 'address-delays,detained', trim(false).join());
  check('base found: the search cards go first', trim(true).slice(0, 2).sort().join() === 'intercept-transmissions,long-range-probe', trim(true).join());
  const G = board({ live: ['endor', 'dagobah'] }); G.phase = 'Command';
  for (const t of ['assault-carrier', 'stormtrooper', 'stormtrooper', 'stormtrooper']) M.deployUnit(G, 'Empire', t, 'bespin');
  const far = AI.bestRevealTarget(G, 'Empire', 'long-range-probe', null);
  check('Long-Range Probe looks at a suspect, where the army cannot', far?.targetSystemId === 'dagobah', JSON.stringify(far));
  const H = board({ live: ['endor', 'dagobah'], base: 'dagobah' }); H.phase = 'Command';
  for (const t of ['assault-carrier', 'stormtrooper', 'stormtrooper', 'stormtrooper']) M.deployUnit(H, 'Empire', t, 'bespin');
  check('the same choice wherever the base really is', AI.bestRevealTarget(H, 'Empire', 'long-range-probe', null)?.targetSystemId === far?.targetSystemId);
}
console.log('[ size of a move ]');
{
  const army = (G) => { for (const s of ['coruscant', 'mandalore', 'mygeeto']) for (const t of ['star-destroyer', 'assault-carrier', 'tie-fighter', 'tie-fighter', 'stormtrooper', 'stormtrooper', 'stormtrooper']) M.deployUnit(G, 'Empire', t, s); return G; };
  const sent = (G, to) => AI.plannedMoveOrders(G, 'Empire', to).reduce((n, o) => n + o.unitInstanceIds.length, 0);
  const early = army(board({ turn: 1 }));
  check("round 1 of James's game: a detachment to Ord Mantell, not three fleets", sent(early, 'ord-mantell') > 0 && sent(early, 'ord-mantell') <= 6, `${sent(early, 'ord-mantell')}`);
  const late = army(board({ base: 'ord-mantell', live: ['ord-mantell', 'endor'] }));
  check('one of the last two suspects: full strength', sent(late, 'ord-mantell') >= 9, `${sent(late, 'ord-mantell')}`);
  const fight = army(board({ live: ['endor', 'hoth', 'yavin', 'ilum', 'dantooine', 'dagobah', 'tatooine'] }));
  M.deployUnit(fight, 'Rebel', 'rebel-trooper', 'kashyyyk');
  for (const t of ['star-destroyer', 'assault-carrier', 'tie-fighter', 'stormtrooper', 'stormtrooper', 'stormtrooper', 'stormtrooper', 'at-st']) M.deployUnit(fight, 'Empire', t, 'alderaan');
  const o = AI.plannedMoveOrders(fight, 'Empire', 'kashyyyk');
  const str = o.flatMap((x) => x.unitInstanceIds.map((id) => fight.map.systems[x.fromSystemId].units.find((u) => u.instanceId === id))).filter((u) => fight.catalog.unitTypes[u.typeId].theater === 'ground').reduce((n, u) => n + AI.unitStrength(fight, u), 0);
  check('one Rebel trooper: one neighbour sends enough to win, and no more', o.length === 1 && str >= 4 && sent(fight, 'kashyyyk') <= 6, `${o.length} stacks, ${sent(fight, 'kashyyyk')} units, strength ${str}`);
}
console.log(fail === 0 ? `\nALL PASS — ${pass} passed, 0 failed` : `\nFAILURES — ${pass} passed, ${fail} failed`);
process.exit(fail === 0 ? 0 : 1);
