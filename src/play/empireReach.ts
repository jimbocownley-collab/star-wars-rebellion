// Where the hidden base probably is, and how much of that the Empire's army
// covers. Two levers, both from public information only:
//
// SWR_BASE_ODDS: how likely each possible base is. Fitted to where people hid
//   their bases in archived games. Features only, no system names, so it is not
//   one player's habit. On games it was not fitted to, the real base is in the
//   top quarter of suspects 78% of the time at round 4 (old belief 63%).
// SWR_ARMY_COVER: what a move or a new unit does for the share of likely bases
//   the Empire could land on next, in enough strength to beat the garrison.
//   With 3-4 possible bases left the AI could reach 46% of them, people 73%,
//   though the AI's army was the larger.

import type { GameState, SystemId, UnitInstance } from '../engine/types';
import type { MoveOrder } from '../engine/phases';
import { LASER_COVER, laserHeld, laserReady, stationsAt } from './empireChoices';

function envNum(name: string, d: number): number {
  try {
    const v = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env?.[name];
    if (v !== undefined && v !== '' && Number.isFinite(Number(v))) return Number(v);
  } catch { /* browser */ }
  return d;
}

export const BASE_ODDS: boolean = envNum('SWR_BASE_ODDS', 0) === 1;
/** Weight of a full unit of cover in the Command scorer; 0 = off. */
export const ARMY_COVER: number = envNum('SWR_ARMY_COVER', 100);
/** The same for where new units are placed. */
export const ARMY_COVER_DEPLOY: number = envNum('SWR_ARMY_COVER_DEPLOY', 3 * ARMY_COVER);
/** Only while at most this many possible bases are left. */
const ARMY_COVER_MAX: number = envNum('SWR_ARMY_COVER_MAX', 33);
/** Credit for troops two jumps away, against one. */
const ARMY_COVER_HOP2: number = envNum('SWR_ARMY_COVER_HOP2', 0.2);
/** …and from this round on. */
const ARMY_COVER_FROM: number = envNum('SWR_ARMY_COVER_FROM', 3);
/** What landing on the base in full strength is worth against being ready to. */
const ARMY_COVER_STRIKE: number = envNum('SWR_ARMY_COVER_STRIKE', 3);

/** 0 = treat every possible base as equally likely (to measure the odds). */
const ARMY_COVER_ODDS: boolean = envNum('SWR_ARMY_COVER_ODDS', 1) === 1;

/** SWR_CHASE: after the base has moved, size a landing on a suspect to the
 *  garrison the base would have there, instead of sending the whole army. The
 *  new base starts empty: in recorded games it held 1 strength of ground a round
 *  later, 7.5 after two and 12 after three, and people searched 1.8 suspects a
 *  round with 4 units each where the AI sent 9 units to 1.2. */
export const CHASE: boolean = envNum('SWR_CHASE', 1) === 1;
/** Leaders kept for moves, beyond the usual, while suspects are in reach. */
export const CHASE_LEADERS: number = envNum('SWR_CHASE_LEADERS', 1);
/** SWR_KNOWN_EMPTY: the Empire's own starting worlds cannot hold the base; their
 *  probe cards left the game at setup. */
const KNOWN_EMPTY: boolean = envNum('SWR_KNOWN_EMPTY', 1) === 1;
const startMemo = new WeakMap<object, ReadonlySet<string>>();
const NONE: ReadonlySet<string> = new Set();
export function neverTheBase(G: GameState): ReadonlySet<string> {
  if (!KNOWN_EMPTY) return NONE;
  const first = G.turnLog.find((e) => e.kind === 'setup');
  if (!first) return NONE;
  let out = startMemo.get(first);
  if (!out) startMemo.set(first, out = new Set((first.payload as { imperialLoyalty?: string[] } | undefined)?.imperialLoyalty ?? []));
  return out;
}

const typeOf = (G: GameState, u: { typeId: string }) => G.catalog.unitTypes[u.typeId];
const strength = (G: GameState, u: { typeId: string }): number => {
  const t = typeOf(G, u);
  return t ? (t.attack.red ?? 0) + (t.attack.black ?? 0) + (t.attack.green ?? 0) + (t.health?.value ?? 0) : 0;
};
const mobileGround = (G: GameState, u: UnitInstance): boolean => {
  const t = typeOf(G, u);
  return u.side === 'Empire' && !!t && t.theater === 'ground' && t.class !== 'structure' && !t.transport.immobile;
};

/** The Empire sees a move happen, though not where to. */
const movedMemo = new WeakMap<GameState, { len: number; moved: boolean }>();
export function baseHasMoved(G: GameState): boolean {
  const m = movedMemo.get(G);
  let moved = m?.moved ?? false;
  for (let i = m && m.len <= G.turnLog.length ? m.len : 0; !moved && i < G.turnLog.length; i++) {
    if (G.turnLog[i].kind === 'rapid-mobilization-base-established') moved = true;
  }
  movedMemo.set(G, { len: G.turnLog.length, moved });
  return moved;
}

/** How good a hiding place each candidate is. Not summed to 1: a search compares
 *  the total left at different leaves. */
export function baseWeights(G: GameState, candidates: readonly SystemId[]): Map<SystemId, number> {
  const held = new Set<string>();
  const dist = new Map<string, number>();
  for (const [sid, ss] of Object.entries(G.map.systems)) if (ss.units.some((u) => u.side === 'Empire')) { held.add(sid); dist.set(sid, 0); }
  let frontier = [...held];
  for (let d = 1; frontier.length > 0 && d <= 4; d++) {
    const next: string[] = [];
    for (const s of frontier) for (const a of G.catalog.adjacency[s] ?? []) if (!dist.has(a)) { dist.set(a, d); next.push(a); }
    frontier = next;
  }
  // After a move the Rebel chose from four random cards: same signs, half the pull.
  const scale = baseHasMoved(G) ? 0.5 : 1;
  return new Map(candidates.map((sid) => {
    const ss = G.map.systems[sid];
    const adj = G.catalog.adjacency[sid] ?? [];
    const rebels = Math.min(4, (ss?.units ?? []).filter((u) => u.side === 'Rebel').length);
    const u = 0.87 * Math.min(4, dist.get(sid) ?? 4) // far from the Empire
      - 0.47 * adj.filter((a) => held.has(a)).length // few Imperial neighbours
      - 0.52 * (adj.length - 4)                      // the edge of the map
      + 0.33 * rebels                                // Rebel units in the open there
      - 0.25 * (G.catalog.systems[sid]?.resources?.length ?? 0) // builds little
      + (ss?.loyalty === 'rebel' ? 0.12 : 0);
    return [sid, Math.exp(scale * u)] as const;
  }));
}

const oddsMemo = new WeakMap<GameState, { key: string; odds: Map<SystemId, number> }>();
/** Chance of each candidate being the base, summing to 1. */
export function baseOdds(G: GameState, candidates: readonly SystemId[]): Map<SystemId, number> {
  const key = `${G.timeMarker}:${G.turnLog.length}:${candidates.join()}`;
  const hit = oddsMemo.get(G);
  if (hit && hit.key === key) return hit.odds;
  const w = baseWeights(G, candidates);
  let sum = 0; for (const x of w.values()) sum += x;
  const odds = new Map([...w].map(([sid, x]) => [sid, x / (sum || 1)]));
  oddsMemo.set(G, { key, odds });
  return odds;
}

/** Ground strength a system's own transports can lift out of it: units gone in
 *  `minus`, arrivals in `plus`. */
function liftAt(G: GameState, sid: SystemId, minus: ReadonlySet<string> | null, plus: readonly { typeId: string }[]): number {
  let cap = 0;
  const ground: number[] = [];
  const add = (u: { typeId: string }, isGround: boolean) => {
    if (isGround) ground.push(strength(G, u));
    else { const t = typeOf(G, u); if (t && !t.transport.immobile) cap += t.transport.capacity ?? 0; }
  };
  for (const u of G.map.systems[sid]?.units ?? []) if (u.side === 'Empire' && !minus?.has(u.instanceId)) add(u, mobileGround(G, u));
  for (const u of plus) { const t = typeOf(G, u); add(u, t?.theater === 'ground' && t.class !== 'structure' && !t.transport.immobile); }
  if (cap <= 0 || ground.length === 0) return 0;
  ground.sort((a, b) => b - a);
  let s = 0; for (let i = 0; i < Math.min(cap, ground.length); i++) s += ground[i];
  return s;
}

/** The army's reach over the likely bases, fixed for one decision. */
export interface Cover {
  odds: Map<SystemId, number>;
  need: Map<SystemId, number>;
  lift: Map<SystemId, number>;
  now: number;
  /** SWR_LASER_PLAN: where the finished Death Stars are while Superlaser Online is held. */
  laser: readonly SystemId[];
}
const twoJumpMemo = new WeakMap<object, Map<SystemId, SystemId[]>>();
function twoJumps(G: GameState, sid: SystemId): SystemId[] {
  let m = twoJumpMemo.get(G.catalog.adjacency);
  if (!m) twoJumpMemo.set(G.catalog.adjacency, m = new Map());
  let out = m.get(sid);
  if (!out) {
    const near = G.catalog.adjacency[sid] ?? [];
    out = [...new Set(near.flatMap((a) => G.catalog.adjacency[a] ?? []))].filter((a) => a !== sid && !near.includes(a));
    m.set(sid, out);
  }
  return out;
}
/** Strength to aim for, in garrisons. A landing that only matches it is a coin
 *  flip, and a base found by a weak one mostly gets away. */
const ARMY_COVER_NEED: number = envNum('SWR_ARMY_COVER_NEED', 1.5);
const share = (near: number, need: number) => Math.min(1, near / (need * ARMY_COVER_NEED));

function total(G: GameState, c: Cover, changed: ReadonlyMap<SystemId, number> | null, without: SystemId | null, laser = c.laser): number {
  let v = 0, mass = 0;
  for (const [sid, p] of c.odds) {
    if (sid === without) continue;
    let near = 0;
    for (const a of G.catalog.adjacency[sid] ?? []) near += changed?.get(a) ?? c.lift.get(a) ?? 0;
    if (ARMY_COVER_HOP2 > 0) for (const a of twoJumps(G, sid)) near += ARMY_COVER_HOP2 * (changed?.get(a) ?? c.lift.get(a) ?? 0);
    // One jump from a Death Star that can fire, any landing will do.
    const fire = near > 0 && laser.some((d) => d === sid || (G.catalog.adjacency[sid] ?? []).includes(d)) ? LASER_COVER : 0;
    v += p * Math.max(fire, share(near, c.need.get(sid) ?? 1)); mass += p;
  }
  return without && mass > 0 ? v / mass : v;
}

export function armyCover(G: GameState, live: readonly SystemId[], garrison: (sid: SystemId) => number): Cover | null {
  if (G.rebelBaseRevealed || live.length === 0 || live.length > ARMY_COVER_MAX || G.timeMarker < ARMY_COVER_FROM) return null;
  const c: Cover = { odds: ARMY_COVER_ODDS ? baseOdds(G, live) : new Map(live.map((s) => [s, 1 / live.length])), need: new Map(live.map((s) => [s, Math.max(1, garrison(s))])), lift: new Map(), now: 0, laser: laserHeld(G) ? stationsAt(G) : [] };
  for (const sid of Object.keys(G.map.systems)) { const l = liftAt(G, sid, null, []); if (l > 0) c.lift.set(sid, l); }
  c.now = total(G, c, null, null);
  return c;
}

/** What activating `target` with these orders does for the cover. Landing on a
 *  suspect counts its chance of being the base at the strength that lands, and
 *  otherwise the reach over the suspects that would be left. `positioning`
 *  scales the reach part, so an emergency elsewhere can outrank it. */
export function coverGain(G: GameState, c: Cover, target: SystemId, orders: readonly MoveOrder[], positioning = 1): number {
  const arriving: UnitInstance[] = [];
  const changed = new Map<SystemId, number>();
  for (const o of orders) {
    const gone = new Set(o.unitInstanceIds);
    for (const u of G.map.systems[o.fromSystemId]?.units ?? []) if (gone.has(u.instanceId)) arriving.push(u);
    changed.set(o.fromSystemId, liftAt(G, o.fromSystemId, gone, []));
  }
  changed.set(target, liftAt(G, target, null, arriving));
  const station = c.laser.length > 0 && arriving.some((u) => u.typeId === 'death-star');
  const laser = !station ? c.laser
    : [target, ...c.laser.filter((d) => !orders.some((o) => o.fromSystemId === d && (G.map.systems[d]?.units ?? []).some((u) => u.typeId === 'death-star' && o.unitInstanceIds.includes(u.instanceId))))];
  const p = c.odds.get(target);
  const landed = arriving.filter((u) => mobileGround(G, u)).reduce((n, u) => n + strength(G, u), 0);
  if (p === undefined || landed === 0) return positioning * (total(G, c, changed, null, laser) - c.now);
  const fires = laser.includes(target) && laserReady(G);
  return p * ARMY_COVER_STRIKE * (fires ? 1 : share(landed, c.need.get(target) ?? 1))
    + positioning * ((1 - p) * total(G, c, changed, target, laser) - c.now);
}

/** What placing one new unit at `sid` does for the cover. */
export function coverDeployGain(G: GameState, c: Cover, sid: SystemId, typeId: string): number {
  return total(G, c, new Map([[sid, liftAt(G, sid, null, [{ typeId }])]]), null) - c.now;
}
