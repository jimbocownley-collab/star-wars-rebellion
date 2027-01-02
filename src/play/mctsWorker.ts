/// <reference lib="webworker" />
// A helper for the AI's search (searchPool.ts). It gets a DECODED COPY of the
// board, plays the imagined games it is handed, and posts their scores back, so
// thinking doesn't freeze the page. It never mutates anything the page sees.
//
// The catalog is rebuilt here from the same runtime assets the app loads
// (workers share the origin, so loadAllForEngine's fetches hit the same
// dev-assets); loaded once, on start.
import { loadAllForEngine } from '../data/loadAssets';
import { buildCatalog } from '../engine/setup';
import { decode } from '../engine/codec';
import { BROWSER_SEARCH, playSearchJob, probeIdBySystem, searchAssignment, setPostRevealHeuristic, type SearchSetup } from './mctsAI';
import { setRankerEnabled, setRankerFinal } from './candidateRanker';
import type { Board, FromHelper, ToHelper } from './searchPool';
import type { GameCatalog, GameState, Side } from '../engine/types';

let catalogPromise: Promise<GameCatalog> | null = null;
const getCatalog = (): Promise<GameCatalog> =>
  (catalogPromise ??= loadAllForEngine().then((d) => buildCatalog(d)));
void getCatalog().catch(() => { catalogPromise = null; });

let board: { id: number; G: GameState; side: Side; setup: SearchSetup; pids: Map<string, string> } | null = null;
const post = (m: FromHelper): void => (self as unknown as Worker).postMessage(m);

async function load({ codec, flags }: Board): Promise<GameState> {
  setRankerEnabled(!!flags?.ranker); // main-thread flags the worker cannot read itself
  setRankerFinal(flags?.rankerFinal ?? 0);
  setPostRevealHeuristic(!!flags?.postReveal);
  return decode(codec, await getCatalog());
}

self.onmessage = async (ev: MessageEvent<ToHelper>) => {
  const m = ev.data;
  try {
    if (m.kind === 'board') {
      const G = await load(m);
      board = { id: m.id, G, side: m.side, setup: m.setup, pids: probeIdBySystem(G) };
      post({ id: m.id, kind: 'ready' });
    } else if (m.kind === 'jobs') {
      if (board?.id !== m.id) return; // a search already decided
      for (const job of m.jobs) post({ id: m.id, kind: 'results', results: [playSearchJob(board.G, board.side, board.setup, board.pids, job)] });
    } else {
      post({ id: m.id, kind: 'assignment', plan: searchAssignment(await load(m), m.side, BROWSER_SEARCH) });
    }
  } catch (e) {
    post({ id: m.id, kind: 'error', error: String(e) });
  }
};
