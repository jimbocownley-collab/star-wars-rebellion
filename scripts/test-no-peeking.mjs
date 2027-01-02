// The computer must not use anything it could not see across the table.
//
// Plays whole AI games. At its decisions, every secret of the board is swapped:
// the other side's hands, face-down missions, probe and action cards, the order of
// every deck and, for the Empire, where the base is. The view an online player
// would be sent (redact.ts) confirms nobody could tell the two boards apart. Then
// the instant rules and the search must do exactly the same on both.
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
Object.assign(process.env, { SWR_EMPIRE_PLANNER: '1', SWR_HUNT_OCCUPY: '1', SWR_MCTS_BELIEF: '1', SWR_RANKER: '1' }); // as in the browser
const { register } = await import('tsx/esm/api'); register();
const { createGame } = await import('../src/engine/setup.ts');
const AI = await import('../src/play/randomAI.ts');
const M = await import('../src/play/mctsAI.ts');
const { publicRuledOut } = await import('../src/engine/mechanics.ts');
const { redactStateForViewer } = await import('../src/adapter/redact.ts');
const { hideCards } = await import('../src/play/hiddenCards.ts');
const { pendingChoiceOwner } = await import('../src/engine/choiceOwner.ts');
const j = (p) => JSON.parse(readFileSync(join(ROOT, 'assets', p), 'utf8'));
const data = { systems: j('systems.json'), adjacency: j('adjacency.json'), leaders: j('leaders.json'), actions: j('actions.json'), missions: j('missions.json'), objectives: j('objectives.json'), tactics: j('tactics.json'), probes: j('probes.json') };
let pass = 0, fail = 0;
const check = (name, ok, extra = '') => { ok ? pass++ : fail++; console.log(`  ${ok ? '\u2713' : '\u2717'} ${name}${ok ? '' : ` — ${extra}`}`); };
const copy = (G) => { const { catalog, ...rest } = G; const c = structuredClone(rest); c.catalog = catalog; return c; };
const other = (s) => (s === 'Rebel' ? 'Empire' : 'Rebel');

/** The same board to `viewer`, with other secrets. Deliberately does not use
 *  hiddenCards.ts. Returns the swaps it made. */
function disguise(G, viewer, seed) {
  let s = (seed * 2654435761) >>> 0;
  const rnd = (n) => { s = (Math.imul(s, 1103515245) + 12345) >>> 0; return Math.floor((s / 4294967296) * n); };
  const mix = (lists, ok) => { // trade cards at random between places
    const at = lists.flatMap((l) => l.map((_, i) => [l, i])).filter(([l, i]) => ok(l[i]));
    for (let i = at.length - 1; i > 0; i--) { const k = rnd(i + 1), [a, x] = at[i], [b, y] = at[k]; [a[x], b[y]] = [b[y], a[x]]; }
  };
  const made = new Set(), note = (k, a, b) => { if (JSON.stringify(a) !== JSON.stringify(b)) made.add(k); };
  const me = viewer === 'Rebel' ? G.rebel : G.empire, opp = viewer === 'Rebel' ? G.empire : G.rebel, mis = G.catalog.missions, act = G.catalog.actions;
  const before = structuredClone({ h: opp.missionHand, l: opp.leadersOnMissions, a: opp.actionHand, o: G.rebel.objectiveHand, p: G.empire.probeHand, d: [me.missionDeck, me.actionDeck, me.projectDeck], pd: G.probeDeck, od: G.rebel.objectiveDeck });
  const back = new Set(G.turnLog.filter((e) => e.kind === 'mission-return-to-hand').map((e) => e.payload.missionId));
  const down = opp.leadersOnMissions.map((m) => m.missionId);
  const starting = (c) => !!mis[c]?.isStarting, project = (c) => !!mis[c]?.isProject;
  const ok = (c) => !back.has(c);
  mix([opp.missionHand, down], (c) => ok(c));
  mix([opp.missionHand, down, opp.missionDeck], (c) => ok(c) && !starting(c) && !project(c));
  if (opp.projectDeck) mix([opp.missionHand, down, opp.projectDeck], (c) => ok(c) && project(c));
  opp.leadersOnMissions.forEach((m, i) => { m.missionId = down[i]; });
  mix([opp.actionHand, opp.actionDeck], (c) => !act[c]?.isStarting);
  mix([opp.actionHand, opp.startingActionDeck ?? []], (c) => !!act[c]?.isStarting);
  for (const l of [me.missionDeck, me.actionDeck, me.projectDeck ?? [], me.startingActionDeck ?? []]) mix([l], () => true);
  const od = G.rebel.objectiveDeck ?? [], peek = G.turnLog.filter((e) => e.kind === 'objective-peek').pop()?.payload;
  const knows = (c) => viewer === 'Rebel' && (c === peek?.kept || c === peek?.bottomed);
  for (const st of ['1', '2', '3']) mix(viewer === 'Empire' ? [G.rebel.objectiveHand ?? [], od] : [od], (c) => c.endsWith(st) && !knows(c));
  if (viewer === 'Empire') {
    const where = G.rebelBaseRevealed ? [] : M.baseCandidates(G).filter((x) => x !== G.rebelBaseSystemId && x !== G.empireBaseConfirmed);
    if (where.length > 0 && !G.empireBaseConfirmed) {
      const old = G.rebelBaseSystemId, now = where[rnd(where.length)], card = (sid) => Object.keys(G.catalog.probes).find((p) => G.catalog.probes[p].systemId === sid);
      const i = G.probeDeck.indexOf(card(now));
      if (i >= 0 && !G.probeDeck.includes(card(old))) { G.probeDeck[i] = card(old); G.rebelBaseSystemId = now; made.add('base'); }
    }
    mix([G.probeDeck], () => true);
  } else {
    const known = publicRuledOut(G);
    mix([G.empire.probeHand, G.probeDeck], () => true);
    G.empireSearchedRuledOut = [...new Set([...known, ...G.empire.probeHand.map((p) => G.catalog.probes[p].systemId)])];
    G.empireRuledOutPublicly = [...known];
  }
  note('hand', before.h, opp.missionHand); note('face down', before.l, opp.leadersOnMissions); note('action cards', before.a, opp.actionHand);
  note('probe cards', before.p, G.empire.probeHand); note('own decks', before.d, [me.missionDeck, me.actionDeck, me.projectDeck]);
  note('probe deck', before.pd, G.probeDeck); note('objective hand', before.o, G.rebel.objectiveHand); note('objective deck', before.od, G.rebel.objectiveDeck);
  return made;
}
/** What `viewer` would be sent online. The ruled-out map is left out: the game
 *  sends it whole, though part of it is the Empire's own. */
const view = (G, viewer) => { const { catalog, empireSearchedRuledOut, ...v } = redactStateForViewer(G, viewer); return JSON.stringify(viewer === 'Empire' ? { v, empireSearchedRuledOut } : v); };

const seen = { Rebel: new Map(), Empire: new Map() }, bad = { view: [], rules: [], search: [] };
const n = { view: 0, rules: 0, search: 0, searched: { Rebel: 0, Empire: 0 }, choice: 0, deal: 0 };
const dealt = { Rebel: new Set(), Empire: new Set() };
/** What `side` decides: its first entry in the log, without what the cards then
 *  turned out to be. Opposing a mission: whether, and with whom. */
function firstMove(G, side, seed) {
  const at = G.turnLog.length, opposing = G.pendingChoice?.kind === 'OpposeMission';
  AI.seedAI(seed);
  const went = AI.stepOnce(G, side), log = G.turnLog.slice(at);
  const e = opposing ? log.find((x) => x.kind === 'place-leader' || x.kind === 'mission-roll' || x.kind === 'mission-unopposed') : log.find((x) => x.side === side && x.kind !== 'state');
  const said = e && (e.kind === 'choice-request' ? [e.kind, e.payload?.kind] : opposing ? [e.kind, e.payload?.leaderId] : e);
  return JSON.stringify([went, said]).replace(/u1\d{6}/g, 'unit'); // new units are numbered by one running count
}

function compare(G, side, seed, deep) {
  const H = copy(G);
  for (const k of disguise(H, side, seed)) seen[side].set(k, (seen[side].get(k) ?? 0) + 1);
  n.view++;
  if (view(G, side) !== view(H, side)) bad.view.push(`${side} round ${G.timeMarker} ${G.phase}`);
  AI.seedAI(seed); const a = JSON.stringify(G.phase === 'Command' && !G.pendingChoice ? AI.bestCommandAction(G, side) : G.phase === 'Assignment' ? AI.__testPlanAssignment(G, side) : 0);
  AI.seedAI(seed); const b = JSON.stringify(H.phase === 'Command' && !H.pendingChoice ? AI.bestCommandAction(H, side) : H.phase === 'Assignment' ? AI.__testPlanAssignment(H, side) : 0);
  const x = firstMove(copy(G), side, seed), y = firstMove(copy(H), side, seed);
  n.rules++; if (G.pendingChoice) n.choice++;
  if (a !== b || x !== y) bad.rules.push(`${side} round ${G.timeMarker} ${G.phase} ${G.pendingChoice?.kind ?? ''} ${a !== b ? 'plan' : `${x.slice(0, 160)} | ${y.slice(0, 160)}`}`);
  if (!deep) return;
  const think = (g) => { AI.seedAI(seed); M.seedMCTS(seed); const r = M.searchMctsCommand(g, side, { budget: 12, msCap: 1e9, horizonRounds: 1, keepValues: true }); return r?.arms && JSON.stringify([r.chosen, r.arms.map((z) => [z.n, z.mean])]); };
  const p = think(G), q = think(H);
  if (!p) return;
  n.search++; n.searched[side]++;
  if (p !== q) bad.search.push(`${side} round ${G.timeMarker}\n      ${p.slice(0, 300)}\n      ${q?.slice(0, 300)}`);
  // and the re-deal itself: two boards that look alike become the same board
  const secrets = (g) => { const { catalog, turnLog, rng, rebelBaseSystemId, ...rest } = g; if (side === 'Empire') { delete rest.probeDeck; rest.rebel = { ...rest.rebel, heldProbe: 0 }; } return JSON.stringify(rest); }; // the base's own card is determinize's job
  const c = copy(G), d = copy(H); hideCards(c, side, 3, 99); hideCards(d, side, 3, 99); n.deal++;
  const u = secrets(c), v = secrets(d);
  dealt[side].add(u === v);
  if (u !== v && process.env.DEBUG) { const C = JSON.parse(u), D = JSON.parse(v); const diff = (x, y, at) => { if (JSON.stringify(x) === JSON.stringify(y)) return; if (x && y && typeof x === 'object' && !Array.isArray(x)) { for (const kk of new Set([...Object.keys(x), ...Object.keys(y)])) diff(x[kk], y[kk], `${at}.${kk}`); } else console.log(side, at, JSON.stringify(x)?.slice(0, 200), '|', JSON.stringify(y)?.slice(0, 200)); }; diff(C, D, ''); }
}

for (const [seed, roe] of [[1, 0], [2, 0], [3, 0], [4, 0], [5, 1], [6, 1]]) {
  AI.seedAI(seed);
  const G = createGame(data, { seed, autoSetupUnits: false, expansion: roe ? { enabled: true, roeUnits: true, roeMissions: true, cinematicCombat: false } : undefined });
  let k = 0, t = 0;
  while (!G.isGameOver && k++ < 20000) {
    if (G.phase !== 'Setup') {
      const side = G.pendingChoice ? (pendingChoiceOwner(G, 'Rebel') ? 'Rebel' : 'Empire') : G.currentPlayer;
      const open = G.phase === 'Command' && !G.pendingChoice && !G.pendingMission && !G.pendingCombat;
      if (!G.pendingCombat && (open || G.phase === 'Assignment' || k % 3 === 0)) compare(G, side, seed * 1000 + k, open && ++t % 5 === 0);
    }
    AI.seedAI(seed * 77 + k);
    if (!AI.stepOnce(G, G.currentPlayer) && !AI.stepOnce(G, other(G.currentPlayer))) break;
  }
}
console.log('[ the swapped boards ]');
check('a player could not tell them from the real ones', bad.view.length === 0, `${bad.view.length} of ${n.view}: ${bad.view.slice(0, 3).join('; ')}`);
for (const [side, kinds] of [['Empire', ['base', 'hand', 'face down', 'action cards', 'objective hand', 'own decks', 'probe deck']], ['Rebel', ['probe cards', 'hand', 'face down', 'action cards', 'own decks', 'objective deck']]]) {
  check(`for the ${side}, every kind of secret was swapped often`, kinds.every((k) => (seen[side].get(k) ?? 0) >= 20), JSON.stringify([...seen[side]]));
}
console.log('[ the same decisions ]');
check(`the instant rules (${n.rules} decisions, ${n.choice} of them card choices)`, bad.rules.length === 0 && n.rules > 400, `${bad.rules.length} differ: ${bad.rules.slice(0, 6).join('\n    ')}`);
check(`the search (${n.searched.Empire} Empire, ${n.searched.Rebel} Rebel)`, bad.search.length === 0 && n.searched.Empire >= 15 && n.searched.Rebel >= 15, `${bad.search.length} differ: ${bad.search.slice(0, 3).join('\n    ')}`);
check('every re-deal hides everything', !dealt.Rebel.has(false) && !dealt.Empire.has(false) && n.deal > 0);
console.log(`\n${fail === 0 ? 'ALL PASS' : 'FAILURES'} — ${pass} passed, ${fail} failed`);
process.exit(fail === 0 ? 0 : 1);
