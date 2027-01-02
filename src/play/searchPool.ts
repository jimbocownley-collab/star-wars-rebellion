// Shares one Command search between several web workers.
//
// The page sets the search up (mctsAI prepareSearch) and keeps the running
// scores. Helpers only play imagined games: each gets a copy of the board once,
// then jobs ("option 3, its 7th game"), and answers with a score. So several
// cores make the SAME search as one, only sooner, and it can stop the moment the
// pick is settled. A helper that fails is dropped and its jobs go to the others;
// when none is left the search answers null and the rules play the move.
import type { CommandSearch, JobResult, MctsSearchResult, SearchJob, SearchSetup } from './mctsAI';
import type { AssignmentPlan } from './randomAI';
import type { Side } from '../engine/types';

export interface SearchFlags { ranker?: boolean; rankerFinal?: number | 'visits'; postReveal?: boolean }
export interface Board { codec: string; side: Side; flags?: SearchFlags }
export type ToHelper =
  | ({ id: number; kind: 'board'; setup: SearchSetup } & Board)
  | { id: number; kind: 'jobs'; jobs: SearchJob[] }
  | ({ id: number; kind: 'assignment' } & Board);
export type FromHelper =
  | { id: number; kind: 'ready' }
  | { id: number; kind: 'results'; results: JobResult[] }
  | { id: number; kind: 'assignment'; plan: AssignmentPlan | null }
  | { id: number; kind: 'error'; error: string };

/** The part of a Worker the pool uses (a plain object in tests). */
export interface Helper {
  postMessage(m: ToHelper): void;
  terminate(): void;
  onmessage: ((ev: MessageEvent<FromHelper>) => void) | null;
  onerror: ((ev: ErrorEvent) => void) | null;
}

/** Up to four helpers, leaving a core for the page. */
export function helperCount(): number {
  const cores = (globalThis as { navigator?: { hardwareConcurrency?: number } }).navigator?.hardwareConcurrency ?? 2;
  return Math.max(1, Math.min(4, cores - 1));
}

/** Jobs a helper holds at once: one in play and one waiting, so it never idles
 *  while the page is busy drawing. */
const HELD = 2;

interface Slot { w: Helper; out: SearchJob[] }
type Done<T> = (result: T | null, error?: string) => void;

export class SearchPool {
  private slots: Slot[] = [];
  private id = 0;
  private current: { id: number; search: CommandSearch; done: Done<MctsSearchResult> } | null = null;
  private asked: { id: number; slot: Slot; done: Done<AssignmentPlan> } | null = null;

  constructor(make: () => unknown, size: number) {
    for (let i = 0; i < size; i++) {
      let w: Helper;
      try { w = make() as Helper; } catch { break; }
      const slot: Slot = { w, out: [] };
      w.onmessage = (ev) => this.receive(slot, ev.data);
      w.onerror = (ev) => this.drop(slot, ev?.message ?? 'worker error');
      this.slots.push(slot);
    }
  }

  get size(): number { return this.slots.length; }
  get usable(): boolean { return this.slots.length > 0; }

  /** Think about a Command decision. `done` is called once, unless a newer
   *  request or dispose() comes first. */
  search(search: CommandSearch, board: Board, done: Done<MctsSearchResult>): void {
    const id = ++this.id;
    this.asked = null;
    this.current = { id, search, done };
    search.cores = this.slots.length;
    for (const s of [...this.slots]) {
      s.out = [];
      this.post(s, { id, kind: 'board', setup: search.setup, ...board });
    }
    if (this.slots.length === 0) this.finish('no helpers');
  }

  /** The round's leader line-up, on one helper. */
  assignment(board: Board, done: Done<AssignmentPlan>): void {
    const id = ++this.id, slot = this.slots[0];
    this.current = null;
    if (!slot) { done(null, 'no helpers'); return; }
    this.asked = { id, slot, done };
    this.post(slot, { id, kind: 'assignment', ...board });
  }

  dispose(): void {
    this.current = null;
    this.asked = null;
    for (const s of this.slots) { try { s.w.terminate(); } catch { /* gone already */ } }
    this.slots = [];
  }

  private post(s: Slot, m: ToHelper): void {
    try { s.w.postMessage(m); } catch (e) { this.drop(s, String(e)); }
  }

  private receive(slot: Slot, m: FromHelper): void {
    if (m.id !== this.id) return; // an answer to a search already decided
    if (m.kind === 'error') { this.drop(slot, m.error); return; }
    if (m.kind === 'assignment') {
      const a = this.asked; this.asked = null;
      a?.done(m.plan);
      return;
    }
    if (!this.current) return;
    if (m.kind === 'results') {
      for (const r of m.results) {
        slot.out = slot.out.filter((j) => j.arm !== r.job.arm || j.k !== r.job.k);
        this.current.search.add(r);
      }
    }
    this.feed(slot);
  }

  /** Top a helper up; when there is nothing left to hand out, answer. */
  private feed(slot: Slot): void {
    const cur = this.current;
    if (!cur) return;
    const jobs: SearchJob[] = [];
    while (slot.out.length < HELD) {
      const job = cur.search.next();
      if (!job) break;
      slot.out.push(job);
      jobs.push(job);
    }
    if (jobs.length > 0) this.post(slot, { id: cur.id, kind: 'jobs', jobs });
    // Out of time or settled: games still in play would not change the answer.
    // Out of budget: wait for the last ones.
    else if (cur.search.over || this.slots.every((s) => s.out.length === 0)) this.finish();
  }

  private finish(error?: string): void {
    const cur = this.current;
    if (!cur) return;
    this.current = null;
    cur.done(error ? null : cur.search.pick(), error);
  }

  private drop(slot: Slot, why: string): void {
    if (!this.slots.includes(slot)) return;
    this.slots = this.slots.filter((s) => s !== slot);
    try { slot.w.terminate(); } catch { /* gone already */ }
    if (this.asked?.slot === slot) {
      const a = this.asked; this.asked = null;
      a.done(null, why);
      return;
    }
    const cur = this.current;
    if (!cur) return;
    for (const job of slot.out) cur.search.lost(job);
    slot.out = [];
    if (this.slots.length === 0) this.finish(why);
    else for (const s of [...this.slots]) this.feed(s);
  }
}
