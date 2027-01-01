// SWR_ARMY_COVER: while the base is hidden, the AI Empire values a move, and
// where it puts new units, by how many likely bases its army could then land on
// in enough strength. It used to have the bigger army in the wrong places.
// Run: node scripts/test-army-cover.mjs
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const { register } = await import('tsx/esm/api'); register();
const { createGame } = await import('../src/engine/setup.ts');
const M = await import('../src/engine/mechanics.ts');
const AI = await import('../src/play/randomAI.ts');
const R = await import('../src/play/empireReach.ts');
const j = (p) => JSON.parse(readFileSync(join(ROOT, 'assets', p), 'utf8'));
const data = { systems: j('systems.json'), adjacency: j('adjacency.json'), leaders: j('leaders.json'),
  actions: j('actions.json'), missions: j('missions.json'), objectives: j('objectives.json'),
  tactics: j('tactics.json'), probes: j('probes.json') };
let pass = 0, fail = 0;
const check = (n, ok, e = '') => { console.log(`  ${ok ? '✓' : '✗'} ${n}${ok ? '' : ' — ' + e}`); ok ? pass++ : fail++; };

// Only Endor and Hoth left. Bespin borders both, Mustafar only Hoth. The army
// stands at Sullust, which borders Bespin and Mustafar.
const board = (base = 'endor', live = ['endor', 'hoth']) => {
  const G = createGame(data, { seed: 77, forcedBaseSystem: base,
    forcedRebelLoyalty: ['naboo', 'kashyyyk', 'mon-calamari'], forcedImperialLoyalty: ['corellia', 'rodia', 'mandalore', 'sullust', 'saleucami'] });
  G.phase = 'Command'; G.currentPlayer = 'Empire'; G.timeMarker = 6; G.pendingChoice = undefined;
  for (const ss of Object.values(G.map.systems)) ss.units = [];
  G.empire.leadersOnBoard = {}; G.empire.missionHand = []; G.empire.leadersOnMissions = [];
  M.deployUnit(G, 'Empire', 'star-destroyer', 'sullust');
  for (let i = 0; i < 6; i++) M.deployUnit(G, 'Empire', 'at-st', 'sullust');
  G.map.rebelBaseSpace.units = Array.from({ length: 6 }, (_, i) => ({ instanceId: `t${i}`, typeId: 'rebel-trooper', side: 'Rebel', damage: 0 }));
  G.empireSearchedRuledOut = Object.keys(G.map.systems).filter((s) => !live.includes(s));
  return G;
};
const coverOf = (G) => R.armyCover(G, AI.empireLiveBaseCandidates(G), (s) => AI.rebelGarrisonIfBase(G, s));
const gain = (G, sid) => R.coverGain(G, coverOf(G), sid, AI.plannedMoveOrders(G, 'Empire', sid));

console.log('[ Getting into position ]');
{
  const G = board();
  check('an army two jumps away covers them only a little', coverOf(G).now > 0 && coverOf(G).now < 0.5, `${coverOf(G).now}`);
  check('moving beside both suspects beats moving beside one', gain(G, 'bespin') > gain(G, 'mustafar') && gain(G, 'mustafar') > 0, `${gain(G, 'bespin')} vs ${gain(G, 'mustafar')}`);
  check('moving away from them gains nothing', gain(G, 'corellia') <= 0, `${gain(G, 'corellia')}`);
  const top = AI.bestCommandAction(G, 'Empire').find((a) => a.kind === 'activate');
  check('the AI moves the army to Bespin', top?.targetSystemId === 'bespin', JSON.stringify(top));
}
console.log('[ Landing ]');
{
  const G = board();
  G.map.systems.bespin.units = G.map.systems.sullust.units; G.map.systems.sullust.units = [];
  G.map.rebelBaseSpace.units = G.map.rebelBaseSpace.units.slice(0, 3);
  const top = AI.bestCommandAction(G, 'Empire').find((a) => a.kind === 'activate');
  check('once in position it lands on a suspect', ['endor', 'hoth'].includes(top?.targetSystemId), JSON.stringify(top));
  const one = board('endor', ['endor', 'ilum', 'kessel']); // only Endor is in reach
  one.map.systems.bespin.units = one.map.systems.sullust.units; one.map.systems.sullust.units = [];
  one.map.rebelBaseSpace.units = one.map.rebelBaseSpace.units.slice(0, 3);
  check('with one suspect in reach it lands there anyway', gain(one, 'endor') > 0
    && AI.bestCommandAction(one, 'Empire').find((a) => a.kind === 'activate')?.targetSystemId === 'endor', `${gain(one, 'endor')}`);
}
console.log('[ The Death Star as the only ship ]');
{
  // Rebel ships next door hold the station back; it goes when nothing else can.
  const G = board('ilum', ['ilum']);
  G.map.systems.sullust.units = [];
  for (const t of ['death-star', 'stormtrooper', 'stormtrooper']) M.deployUnit(G, 'Empire', t, 'mygeeto');
  M.deployUnit(G, 'Rebel', 'corellian-corvette', 'ord-mantell');
  G.map.rebelBaseSpace.units = [];
  const ids = AI.plannedMoveOrders(G, 'Empire', 'ilum').flatMap((o) => o.unitInstanceIds);
  const types = G.map.systems.mygeeto.units.filter((u) => ids.includes(u.instanceId)).map((u) => u.typeId);
  check('it takes the troops with it', types.includes('death-star') && types.includes('stormtrooper'), types.join());
}
console.log('[ New units ]');
{
  const G = board();
  M.deployUnit(G, 'Empire', 'star-destroyer', 'bespin');
  const c = coverOf(G);
  check('a walker beside the suspects, with a ship to carry it, counts', R.coverDeployGain(G, c, 'bespin', 'at-at') > 0);
  check('the same walker where nothing is near does not', R.coverDeployGain(G, c, 'mandalore', 'at-at') === 0);
  check('nor does one with no ship to carry it', R.coverDeployGain(G, c, 'mustafar', 'at-at') === 0);
}
console.log('[ The guess ]');
{
  const live = ['endor', 'hoth', 'ilum', 'kessel', 'alderaan', 'dantooine'];
  const G = board('endor', live); M.deployUnit(G, 'Empire', 'stormtrooper', 'corellia'); M.deployUnit(G, 'Empire', 'stormtrooper', 'mandalore');
  const o = R.baseOdds(G, live);
  check('chances add up to one', Math.abs([...o.values()].reduce((a, b) => a + b, 0) - 1) < 1e-9);
  check('the far edge is likelier than a world beside the Empire', o.get('dantooine') > o.get('alderaan') && o.get('ilum') > o.get('alderaan'), JSON.stringify([...o]));
  const spread = (m) => Math.max(...m.values()) / Math.min(...m.values());
  const H = board('endor', live); M.deployUnit(H, 'Empire', 'stormtrooper', 'corellia'); M.deployUnit(H, 'Empire', 'stormtrooper', 'mandalore');
  H.turnLog.push({ turn: 6, phase: 'Command', kind: 'rapid-mobilization-base-established', side: 'Rebel', payload: {} });
  check('it is less sure after the base has moved', spread(R.baseOdds(H, live)) < spread(o));
  const views = live.map((b) => { const X = board(b, live); return JSON.stringify([[...R.baseOdds(X, live)], live.map((s) => gain(X, s)), gain(X, 'bespin')]); });
  check('guess and moves are the same wherever the base really is', new Set(views).size === 1, views.join('\n'));
  G.rebelBaseRevealed = true;
  check('it stands aside once the base is found', coverOf(G) === null);
}
console.log(fail === 0 ? `\nALL PASS — ${pass} passed, 0 failed` : `\nFAILURES — ${pass} passed, ${fail} failed`);
process.exit(fail === 0 ? 0 : 1);
