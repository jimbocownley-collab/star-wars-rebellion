// The Rebel's forward planning (src/play/objectivePlan.ts): progress is worth
// something, more progress is worth more, held cards count above undrawn ones,
// and deck ORDER never matters. Run: node scripts/test-objective-plan.mjs
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const { register } = await import('tsx/esm/api'); register();
const { createGame } = await import('../src/engine/setup.ts');
const { rebelPlanValue, planGain, plannedObjectives } = await import('../src/play/objectivePlan.ts');
const data = Object.fromEntries(['systems', 'adjacency', 'leaders', 'actions', 'missions', 'objectives', 'tactics', 'probes']
  .map((k) => [k, JSON.parse(readFileSync(join(ROOT, 'assets', `${k}.json`), 'utf8'))]));
let fail = 0;
const check = (n, ok, e = '') => { console.log(`  ${ok ? '✓' : '✗'} ${n}${ok ? '' : ' — ' + e}`); if (!ok) fail++; };
const G = createGame(data, { seed: 5, autoSetupUnits: true });
G.rebel.objectiveHand = ['cut-supply-lines-1'];
G.rebel.objectiveDeck = ['popular-support-2', 'regional-support-1'];
const imp = Object.keys(G.map.systems).filter((s) => G.map.systems[s].loyalty === 'imperial' && s !== 'coruscant');
const v0 = rebelPlanValue(G);
const gain = planGain(G, imp[0], 'sabotage');
check('sabotaging an Imperial world advances Cut Supply Lines', gain > 0, String(gain));
check('planGain leaves the board as it found it', rebelPlanValue(G) === v0 && !G.map.systems[imp[0]].sabotage);
G.map.systems[imp[0]].sabotage = true;
check('the second marker is worth more than the first', planGain(G, imp[1], 'sabotage') > gain);
const w = Object.fromEntries(plannedObjectives(G).map((o) => [o.id, o.weight]));
check('a held card outweighs one still in the deck', w['cut-supply-lines-1'] > w['regional-support-1']);
check('the next stage is planned for, at less weight', w['popular-support-2'] > 0 && w['popular-support-2'] < w['regional-support-1']);
const v1 = rebelPlanValue(G);
G.rebel.objectiveDeck.reverse();
check('deck order makes no difference', Math.abs(rebelPlanValue(G) - v1) < 1e-9);
process.exit(fail ? 1 : 0);
