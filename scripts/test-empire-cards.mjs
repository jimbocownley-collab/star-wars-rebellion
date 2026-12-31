// SWR_EMPIRE_CARDS: the AI Empire plays its Assignment-phase action cards.
// It finished 578 archived games without playing one. Each card must be played
// in a sensible place, resolve completely, and be chosen without using the
// hidden base's real location.
// Run: node scripts/test-empire-cards.mjs
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const { register } = await import('tsx/esm/api'); register();
const { createGame } = await import('../src/engine/setup.ts');
const M = await import('../src/engine/mechanics.ts');
const phases = await import('../src/engine/phases.ts');
const AI = await import('../src/play/randomAI.ts');
const { chooseEmpireCard } = await import('../src/play/empireCards.ts');
const j = (p) => JSON.parse(readFileSync(join(ROOT, 'assets', p), 'utf8'));
const data = { systems: j('systems.json'), adjacency: j('adjacency.json'), leaders: j('leaders.json'),
  actions: j('actions.json'), missions: j('missions.json'), objectives: j('objectives.json'),
  tactics: j('tactics.json'), probes: j('probes.json') };
let pass = 0, fail = 0;
const check = (n, ok, e = '') => { console.log(`  ${ok ? '✓' : '✗'} ${n}${ok ? '' : ' — ' + e}`); ok ? pass++ : fail++; };

if (process.env.SWR_EMPIRE_CARDS === undefined || process.env.SWR_EMPIRE_CARDS === '1') {
  // The lever is read once at load, so the "off" arm runs in its own process.
  const out = execFileSync(process.execPath, [fileURLToPath(import.meta.url)], { env: { ...process.env, SWR_EMPIRE_CARDS: '0' }, encoding: 'utf8' });
  check('SWR_EMPIRE_CARDS=0 plays nothing', out.includes('OFF OK'), out);
}

const IMPERIAL = ['corellia', 'mustafar', 'rodia', 'mandalore', 'sullust'];
const fresh = (base = 'dantooine') => {
  const G = createGame(data, { seed: 77, forcedBaseSystem: base,
    forcedRebelLoyalty: ['naboo', 'kashyyyk', 'mon-calamari'], forcedImperialLoyalty: IMPERIAL });
  G.phase = 'Assignment'; G.currentPlayer = 'Empire'; G.timeMarker = 4;
  G.pendingChoice = undefined; G.empire.actionHand = []; G.empire.missionHand = [];
  for (const l of ['general-veers', 'admiral-piett']) if (!G.empire.leaderPool.includes(l)) G.empire.leaderPool.push(l); // recruited by round 4
  for (const s of IMPERIAL) if (!G.map.systems[s].units.some((u) => u.side === 'Empire')) M.deployUnit(G, 'Empire', 'stormtrooper', s);
  return G;
};
const give = (G, card) => {
  G.empire.actionHand.push(card);
  const lid = G.catalog.actions[card].leaderRequirement[0];
  if (!G.empire.leaderPool.includes(lid)) G.empire.leaderPool.push(lid);
};
const leave = (G, live) => { // rule out everything but these systems
  G.empireSearchedRuledOut = Object.keys(G.map.systems).filter((s) => !live.includes(s));
};
const played = (G) => G.turnLog.filter((e) => e.kind === 'action-card-play').map((e) => e.payload);
const run = (G) => { AI.stepOnce(G, 'Empire'); for (let i = 0; i < 40 && G.pendingChoice; i++) if (!AI.stepOnce(G, G.pendingChoice.side ?? 'Empire') && !AI.stepOnce(G, 'Rebel')) break; };

if (process.env.SWR_EMPIRE_CARDS === '0') {
  const G = fresh(); give(G, 'brilliant-administrator'); give(G, 'local-rumors'); leave(G, ['dantooine', 'endor']);
  run(G);
  console.log(played(G).length === 0 && chooseEmpireCard(G) === null ? 'OFF OK' : 'OFF PLAYED ' + JSON.stringify(played(G)));
  process.exit(0);
}

console.log('[ Brilliant Administrator ]');
{
  const G = fresh(); give(G, 'brilliant-administrator'); run(G);
  check('Tarkin builds at Corellia, the world with a capital-ship icon', played(G)[0]?.systemId === 'corellia', JSON.stringify(played(G)));
  const q = [1, 2, 3].flatMap((s) => G.empire.buildQueue[s]);
  check('a Star Destroyer joins the build queue', q.includes('star-destroyer'), JSON.stringify(q));
  check('nothing is left pending', !G.pendingChoice, G.pendingChoice?.kind);
  const R1 = fresh(); give(R1, 'brilliant-administrator'); R1.empire.leaderPool = ['darth-vader', 'emperor-palpatine', 'general-tagge', 'grand-moff-tarkin'];
  check('waits when it would leave nobody for a mission', R1.empire.leaderPool.includes('grand-moff-tarkin') && chooseEmpireCard(R1) === null, JSON.stringify(R1.empire.leaderPool));
}

console.log('[ Local Rumors ]');
{
  // Endor and Hoth share a region with neither Dantooine nor Ilum's.
  const region = (G, s) => G.catalog.systems[s].region;
  const G0 = fresh();
  const own = IMPERIAL.concat('coruscant');
  const askable = Object.keys(G0.map.systems).filter((s) => own.some((o) => region(G0, o) === region(G0, s)) && !own.includes(s));
  const inside = askable[0];
  const outside = Object.keys(G0.map.systems).find((s) => region(G0, s) !== region(G0, inside) && !own.includes(s));
  for (const [base, yes] of [[inside, true], [outside, false]]) {
    const G = fresh(base); give(G, 'local-rumors'); leave(G, [inside, outside]); run(G);
    const p = played(G)[0];
    check(`asks about one of the two regions in play (base ${yes ? 'there' : 'elsewhere'})`, !!p && [region(G, inside), region(G, outside)].includes(region(G, p.systemId)), JSON.stringify(p));
    const left = AI.empireLiveBaseCandidates(G);
    check(`…and the answer leaves only the right system`, left.length === 1 && left[0] === base, `${left} vs ${base}`);
  }
  const G = fresh(inside); give(G, 'local-rumors'); G.empireSearchedRuledOut = [];
  check('is kept back while the base could be nearly anywhere', chooseEmpireCard(G) === null, JSON.stringify(chooseEmpireCard(G)));
}

console.log('[ Catch Them By Surprise ]');
{
  const near = 'mygeeto'; // borders Dantooine
  const army = (G, n) => { M.deployUnit(G, 'Empire', 'star-destroyer', near); for (let i = 0; i < n; i++) M.deployUnit(G, 'Empire', 'at-st', near); };
  const G = fresh(); give(G, 'catch-them-by-surprise'); leave(G, ['dantooine']); G.map.rebelBaseSpace.units = []; army(G, 4);
  check('attacks the last possible base when it can reach it in strength', chooseEmpireCard(G)?.systemId === 'dantooine', JSON.stringify(chooseEmpireCard(G)));
  run(G);
  check('the landing takes the empty base', G.isGameOver && G.winner === 'Empire', `${G.winner} ${G.pendingChoice?.kind}`);
  const W = fresh(); give(W, 'catch-them-by-surprise'); leave(W, ['dantooine', 'endor', 'hoth']); army(W, 1);
  for (let i = 0; i < 10; i++) W.map.rebelBaseSpace.units.push({ instanceId: `t${i}`, typeId: 'rebel-trooper', side: 'Rebel', damage: 0 });
  check('is kept when the landing would be too weak', chooseEmpireCard(W) === null, JSON.stringify(chooseEmpireCard(W)));
}

console.log('[ Public Support, Proceeding As Planned ]');
{
  const G = fresh(); G.timeMarker = 5; give(G, 'public-support'); leave(G, ['dantooine', 'endor']); M.deployUnit(G, 'Empire', 'star-destroyer', 'mandalore');
  const n = (sid) => G.map.systems[sid].units.filter((u) => u.typeId === 'stormtrooper').length;
  const before = Object.fromEntries(IMPERIAL.map((s) => [s, n(s)]));
  run(G);
  const at = played(G)[0]?.systemId;
  check('three Stormtroopers arrive where a ship can carry them', !!at && n(at) === before[at] + 3 && G.map.systems[at].units.some((u) => (G.catalog.unitTypes[u.typeId].transport.capacity ?? 0) > 0), `${at}`);
  const P = fresh(); give(P, 'proceeding-as-planned'); run(P);
  const am = P.empire.leadersOnMissions.find((m) => m.viaCard === 'proceeding-as-planned');
  check('a project is assigned to the leader', !!am && P.catalog.missions[am.missionId].isProject && am.leaderIds.length >= 1, JSON.stringify(P.empire.leadersOnMissions));
  check('nothing is left pending', !P.pendingChoice, P.pendingChoice?.kind);
}

console.log('[ Fairness ]');
{
  const live = ['dantooine', 'endor', 'hoth', 'ilum', 'kessel'];
  for (const card of ['local-rumors', 'public-support', 'catch-them-by-surprise', 'proceeding-as-planned', 'brilliant-administrator']) {
    const choices = live.map((base) => {
      const G = fresh(base); G.timeMarker = 5; leave(G, live); give(G, card);
      M.deployUnit(G, 'Empire', 'star-destroyer', 'mandalore'); M.deployUnit(G, 'Empire', 'star-destroyer', 'mygeeto');
      for (let i = 0; i < 4; i++) M.deployUnit(G, 'Empire', 'at-st', 'mygeeto');
      G.map.rebelBaseSpace.units = [];
      AI.seedAI(5); return JSON.stringify(chooseEmpireCard(G));
    });
    check(`${card}: same choice wherever the base really is`, new Set(choices).size === 1 && choices[0] !== 'null', choices.join(' '));
  }
  const G = fresh(); give(G, 'brilliant-administrator'); G.ephemeralSearchClone = true; G.searchSide = 'Rebel';
  check("a Rebel search does not play its opponent's real cards", chooseEmpireCard(G) === null);
  G.searchSide = 'Empire';
  check('the Empire plays them in its own search', chooseEmpireCard(G)?.cardId === 'brilliant-administrator');
}

console.log(fail === 0 ? `\nALL PASS — ${pass} passed, 0 failed` : `\nFAILURES — ${pass} passed, ${fail} failed`);
process.exit(fail === 0 ? 0 : 1);
