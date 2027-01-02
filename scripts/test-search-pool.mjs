// The AI's search shared between several cores (searchPool.ts), its time limit and
// its early stop (MctsConfig.settle).
// Run: node scripts/test-search-pool.mjs
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const { register } = await import('tsx/esm/api'); register();
const { createGame } = await import('../src/engine/setup.ts');
const AI = await import('../src/play/randomAI.ts');
const M = await import('../src/play/mctsAI.ts');
const P = await import('../src/play/searchPool.ts');
const j = (p) => JSON.parse(readFileSync(join(ROOT, 'assets', p), 'utf8'));
const data = { systems: j('systems.json'), adjacency: j('adjacency.json'), leaders: j('leaders.json'),
  actions: j('actions.json'), missions: j('missions.json'), objectives: j('objectives.json'),
  tactics: j('tactics.json'), probes: j('probes.json') };
let pass = 0, fail = 0;
const check = (n, ok, e = '') => { console.log(`  ${ok ? '✓' : '✗'} ${n}${ok ? '' : ' — ' + e}`); ok ? pass++ : fail++; };

// A real board: the Empire's first decision of round 2.
AI.seedAI(5);
const G = createGame(data, { seed: 5, autoSetupUnits: false });
for (let k = 0; k < 4000; k++) {
  if (G.timeMarker === 2 && G.phase === 'Command' && G.currentPlayer === 'Empire' && !G.pendingChoice && !G.pendingMission && !G.pendingCombat) break;
  if (!AI.stepOnce(G, G.currentPlayer)) AI.stepOnce(G, G.currentPlayer === 'Rebel' ? 'Empire' : 'Rebel');
}
const before = JSON.stringify(G);
const CFG = { horizonRounds: 1, budget: 40, msCap: 1e9 };

// Stand-in helpers: they answer later, one job at a time, in an order we choose.
class FakeHelper {
  static all = []; static queue = [];
  constructor(o = {}) { this.o = o; this.played = 0; this.dead = false; FakeHelper.all.push(this); }
  postMessage(m) { FakeHelper.queue.push([this, m]); }
  terminate() { this.dead = true; }
  handle(m) {
    if (this.dead) return;
    if (this.o.broken) { this.onerror({ message: 'could not start' }); return; }
    if (m.kind === 'board') { this.setup = m.setup; this.side = m.side; this.onmessage({ data: { id: m.id, kind: 'ready' } }); return; }
    for (const job of m.jobs ?? []) {
      if (this.o.diesAfter !== undefined && this.played >= this.o.diesAfter) { this.onerror({ message: 'crashed' }); return; }
      this.played++;
      this.onmessage({ data: { id: m.id, kind: 'results', results: [M.playSearchJob(G, this.side, this.setup, M.probeIdBySystem(G), job)] } });
    }
  }
  static run(rand) { while (FakeHelper.queue.length) { const i = Math.floor(rand() * FakeHelper.queue.length); const [h, m] = FakeHelper.queue.splice(i, 1)[0]; h.handle(m); } }
}
let s = 1; const rand = () => ((s = (s * 48271) % 2147483647) / 2147483647);
const think = (helpers, cfg = CFG) => {
  FakeHelper.all = []; FakeHelper.queue = [];
  const list = [...helpers];
  const pool = new P.SearchPool(() => new FakeHelper(list.shift()), helpers.length);
  M.seedMCTS(11);
  const answers = [];
  pool.search(M.prepareSearch(G, 'Empire', cfg), { codec: 'x', side: 'Empire' }, (r, e) => answers.push({ r, e }));
  FakeHelper.run(rand);
  return { answers, helpers: FakeHelper.all, pool };
};
const pulls = (r) => r.arms.reduce((n, a) => n + a.n, 0);

console.log('[ one core or four, the same search ]');
{
  M.seedMCTS(11);
  const one = M.searchMctsCommand(G, 'Empire', CFG);
  const four = think([{}, {}, {}, {}]);
  check('four helpers give exactly one answer', four.answers.length === 1 && !!four.answers[0].r, JSON.stringify(four.answers.map((a) => a.e)));
  check('…from the whole budget', pulls(four.answers[0].r) === CFG.budget && pulls(one) === CFG.budget, `${pulls(four.answers[0].r)} and ${pulls(one)}`);
  check('…and every helper took part', four.helpers.every((h) => h.played > 0), four.helpers.map((h) => h.played).join());
  const solo = think([{}]).answers[0].r;
  check('the same options are weighed', JSON.stringify(solo.arms.map((a) => a.action)) === JSON.stringify(one.arms.map((a) => a.action)));
  const J = { arm: 0, k: 3 }, S = (M.seedMCTS(11), M.prepareSearch(G, 'Empire', CFG));
  check('a job gives the same score wherever it is played', M.playSearchJob(G, 'Empire', S.setup, M.probeIdBySystem(G), J).value === M.playSearchJob(G, 'Empire', JSON.parse(JSON.stringify(S.setup)), M.probeIdBySystem(G), J).value);
  check('the real game is untouched', JSON.stringify(G) === before);
}
console.log('[ helpers that fail ]');
{
  const a = think([{}, { diesAfter: 3 }, {}]);
  check('one crashes: the others finish its games', a.answers.length === 1 && pulls(a.answers[0].r) === CFG.budget, JSON.stringify(a.answers.map((x) => x.e)));
  const b = think([{ broken: true }, { broken: true }]);
  check('all fail: no answer, so the rules play on', b.answers.length === 1 && b.answers[0].r === null && !!b.answers[0].e);
  const c = new P.SearchPool(() => { throw new Error('no workers here'); }, 4);
  check('no workers at all: the pool says so', !c.usable);
  // A search given up on must not answer over the next one.
  FakeHelper.all = []; FakeHelper.queue = [];
  const pool = new P.SearchPool(() => new FakeHelper(), 2), got = [];
  pool.search(M.prepareSearch(G, 'Empire', CFG), { codec: 'x', side: 'Empire' }, () => got.push('first'));
  pool.search(M.prepareSearch(G, 'Empire', CFG), { codec: 'x', side: 'Empire' }, () => got.push('second'));
  FakeHelper.run(rand);
  check('only the newest search answers', got.join() === 'second', got.join());
}
console.log('[ stopping ]');
{
  const arm = (n, mean, sd, kind = 'activate') => ({ a: { kind }, n, sum: n * mean, sumsq: n * (mean * mean + sd * sd), dead: false });
  check('the browser thinks for at most 10 seconds and stops when settled', M.BROWSER_SEARCH.msCap === 10_000 && M.BROWSER_SEARCH.settle > 0 && M.BROWSER_SEARCH.settle <= 0.012);
  check('a clear leader settles it', M.searchSettled([arm(40, 0.8, 0.1), arm(15, 0.5, 0.1)], 0.002, 180));
  check('a close call does not', !M.searchSettled([arm(40, 0.62, 0.2), arm(40, 0.6, 0.2)], 0.002, 160));
  check('nor do a few lucky games', !M.searchSettled([arm(5, 1, 0), arm(5, 0, 0)], 0.002, 200));
  check('passing always gets the full search', !M.searchSettled([arm(40, 0.9, 0.1, 'pass'), arm(15, 0.4, 0.1)], 0.002, 180));
  check('most-tried decides, and can no longer be caught', M.searchSettled([arm(100, 0.6, 0.2), arm(20, 0.6, 0.2), arm(2, 0.5, 0.2)], 0.002, 79, true));
  check('…but not while it still can', !M.searchSettled([arm(100, 0.6, 0.2), arm(20, 0.6, 0.2), arm(2, 0.5, 0.2)], 0.002, 81, true));
  const t = think([{}, {}], { ...CFG, budget: 1e6, msCap: 300 });
  check('the time limit answers with what it has', t.answers.length === 1 && t.answers[0].r.trace.search.stopped === 'time' && t.answers[0].r.trace.search.ms < 2000, JSON.stringify(t.answers[0]?.r?.trace?.search));
  check('the browser waits at most ten seconds', M.BROWSER_SEARCH.msCap === 10_000 && M.SEARCH_WATCHDOG_MS > M.BROWSER_SEARCH.msCap * 2);
}
console.log('[ how many cores ]');
{
  const n = (c) => { Object.defineProperty(globalThis, 'navigator', { value: { hardwareConcurrency: c }, configurable: true }); return P.helperCount(); };
  check('four at most, one left for the page, never none', [n(16), n(8), n(4), n(2), n(1), n(undefined)].join() === '4,4,3,1,1,1', [n(16), n(8), n(4), n(2), n(1), n(undefined)].join());
}
console.log(fail === 0 ? `\nALL PASS — ${pass} passed, 0 failed` : `\nFAILURES — ${pass} passed, ${fail} failed`);
process.exit(fail === 0 ? 0 : 1);
