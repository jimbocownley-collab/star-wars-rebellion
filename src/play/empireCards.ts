// The AI Empire's Assignment-phase action cards (SWR_EMPIRE_CARDS).
//
// The AI never opened the "play an action card" prompt, so it finished games
// still holding them: 0 plays in 578 archived human-Rebel games, against 865 in
// the 693 games a person played as the Empire. This picks a card, and the
// system to play it in, from what the Empire knows. It never reads the hidden
// base's location: possible bases come from empireLiveBaseCandidates.
//
// Boba Fett? Where? is left out on purpose: Fett is worth more on a capture.

import type { GameState, SystemId, UnitInstance } from '../engine/types';
import * as phases from '../engine/phases';
import {
  bestCommandAction, bestRevealTarget, empireLiveBaseCandidates, empireReserveLeaders, plannedMoveOrders,
  rebelGarrisonIfBase, unitStrength,
} from './randomAI';
import { BASE_ODDS, baseOdds } from './empireReach';

function env(name: string): string | undefined {
  try {
    return (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env?.[name];
  } catch { return undefined; }
}

const ALL = ['local-rumors', 'brilliant-administrator', 'public-support',
  'catch-them-by-surprise', 'proceeding-as-planned', 'scouting-mission'] as const;
type CardId = typeof ALL[number];

/** Scouting Mission stays off: 600 real boards, bases taken 140 -> 139. */
const OFF = new Set<string>(['scouting-mission']);

/** SWR_EMPIRE_CARDS: unset or 1 = every card above except OFF; 0 = none (the old
 *  AI); or a comma-separated list of card ids, to measure one at a time. */
const ENABLED: ReadonlySet<string> = (() => {
  const v = env('SWR_EMPIRE_CARDS');
  if (v === '0') return new Set<string>();
  if (!v || v === '1') return new Set<string>(ALL.filter((c) => !OFF.has(c)));
  return new Set(v.split(','));
})();

export type EmpireCardPlay = { cardId: CardId; systemId: SystemId | null };

const typeOf = (G: GameState, u: UnitInstance) => G.catalog.unitTypes[u.typeId];
const mine = (G: GameState, sid: SystemId) => (G.map.systems[sid]?.units ?? []).filter((u) => u.side === 'Empire');
const imperial = (G: GameState, sid: SystemId) => {
  const ss = G.map.systems[sid];
  return !!ss && !ss.destroyed && (ss.loyalty === 'imperial' || !!ss.subjugated);
};

/** What a leader standing here would pin: a system holding a leader cannot send
 *  units out this round. */
function pinned(G: GameState, sid: SystemId): number {
  if ((G.empire.leadersOnBoard[sid] ?? []).length > 0) return 0; // already pinned
  const us = mine(G, sid);
  if (!us.some((u) => (typeOf(G, u)?.transport.capacity ?? 0) > 0)) return 0; // nothing could leave anyway
  return us.filter((u) => typeOf(G, u)?.class !== 'structure').reduce((n, u) => n + unitStrength(G, u), 0);
}

const best = <T>(xs: T[], score: (x: T) => number): { x: T; s: number } | null => {
  let out: { x: T; s: number } | null = null;
  for (const x of xs) { const s = score(x); if (!out || s > out.s) out = { x, s }; }
  return out;
};

/** Local Rumors: ask about the region that comes closest to halving the
 *  possible bases. Early on it can only rule out a few, so wait. */
function localRumors(G: GameState, legal: SystemId[]): SystemId | null {
  const live = empireLiveBaseCandidates(G);
  const n = live.length;
  if (n < 2 || n > 12) return null;
  // Interrogation Droid narrows it to three and wants the same leader.
  if ((G.empire.capturedLeaders ?? []).length > 0 && G.empire.missionHand.includes('interrogation-droid') && n > 3) return null;
  const region = (sid: SystemId) => G.catalog.systems[sid]?.region;
  const odds = BASE_ODDS ? baseOdds(G, live) : null;
  const removed = (sid: SystemId) => {
    const inside = live.filter((x) => region(x) === region(sid));
    // Worlds ruled out on average: a yes clears the rest, a no clears these.
    const yes = odds ? inside.reduce((a, x) => a + (odds.get(x) ?? 0), 0) : inside.length / n;
    return yes * (n - inside.length) + (1 - yes) * inside.length;
  };
  const pick = best(legal, (sid) => removed(sid) * 100 - pinned(G, sid));
  if (!pick) return null;
  const share = removed(pick.x) / n;
  return share >= 0.35 || (G.timeMarker >= 6 && share > 0) ? pick.x : null;
}

/** Brilliant Administrator: a free build with all of a system's icons. */
function brilliantAdministrator(G: GameState, legal: SystemId[]): SystemId | null {
  if (G.timeMarker > 7) return null; // too late for the queue to matter
  // Round 1 has four leaders: wait rather than leave nobody for a mission.
  const pool = G.empire.leaderPool.length;
  if (pool - 1 <= empireReserveLeaders(pool)) return null;
  const icon = (r: { type: string; shape: string }) => (r.shape === 'square' ? (r.type === 'space' ? 10 : 8) : r.shape === 'circle' ? 5 : 2);
  const value = (sid: SystemId) => {
    const s = G.catalog.systems[sid];
    if (!s?.buildSlot || !s.resources?.length) return -Infinity;
    return s.resources.reduce((a, r) => a + icon(r), 0) - (s.buildSlot - 1);
  };
  const pick = best(legal, (sid) => value(sid) - 0.1 * pinned(G, sid));
  if (!pick || !Number.isFinite(pick.s)) return null;
  return value(pick.x) >= (G.timeMarker <= 2 ? 9 : 6) ? pick.x : null;
}

/** Public Support: three Stormtroopers where ships can carry them towards the
 *  base, or towards the places it might be. The leader does not pin them. */
function publicSupport(G: GameState, legal: SystemId[]): SystemId | null {
  const ok = legal.filter((sid) => !(G.map.systems[sid]?.units ?? []).some((u) => u.side === 'Rebel' && typeOf(G, u)?.theater === 'ground'));
  const live = new Set<string>(G.rebelBaseRevealed ? [G.rebelBaseSystemId] : empireLiveBaseCandidates(G));
  const spare = (sid: SystemId) => {
    const us = mine(G, sid);
    const cap = us.reduce((n, u) => n + (typeOf(G, u)?.transport.capacity ?? 0), 0);
    const riders = us.filter((u) => { const t = typeOf(G, u); return !!t && !t.transport.immobile && (t.theater === 'ground' || t.transport.restriction) && t.class !== 'structure'; }).length;
    return Math.max(0, Math.min(3, cap - riders));
  };
  const near = (sid: SystemId) => {
    const adj = (G.catalog.adjacency[sid] ?? []).filter((n) => live.has(n)).length;
    return G.rebelBaseRevealed ? (live.has(sid) ? 8 : adj * 6) : Math.min(3, adj) * 2;
  };
  const pick = best(ok, (sid) => spare(sid) * 2 + near(sid));
  if (!pick) return null;
  return pick.s >= 7 || (G.timeMarker >= 5 && pick.s >= 4) ? pick.x : null;
}

/** Catch Them By Surprise: an extra attack before the Rebel can answer. Save it
 *  for the base, or for landing in strength on one of the last possible bases. */
function catchThem(G: GameState): SystemId | null {
  const live = empireLiveBaseCandidates(G);
  if (!G.rebelBaseRevealed && live.length > 6) return null;
  const strong = (sid: SystemId) => {
    const moving = new Set(plannedMoveOrders(G, 'Empire', sid).flatMap((o) => o.unitInstanceIds));
    let land = 0;
    for (const nb of G.catalog.adjacency[sid] ?? []) for (const u of mine(G, nb)) if (moving.has(u.instanceId) && typeOf(G, u)?.theater === 'ground') land += unitStrength(G, u);
    return land > 0 && land >= rebelGarrisonIfBase(G, sid);
  };
  if (G.rebelBaseRevealed) {
    const b = G.rebelBaseSystemId;
    return b && mine(G, b).every((u) => typeOf(G, u)?.theater !== 'ground') && strong(b) ? b : null;
  }
  // The rules' own ranking of moves decides which possible base comes first.
  const ranked = bestCommandAction(G, 'Empire').filter((a) => a.kind === 'activate').map((a) => (a as { targetSystemId: SystemId }).targetSystemId);
  return [...ranked, ...live].find((sid) => live.includes(sid) && strong(sid)) ?? null;
}

/** Proceeding As Planned: the project the AI would most like to resolve now. */
export function bestProject(G: GameState, ids: readonly string[]): string | null {
  const pick = best([...new Set(ids)], (id) => bestRevealTarget(G, 'Empire', id, null)?.revealScore ?? -Infinity);
  return pick && Number.isFinite(pick.s) && pick.s > 0 ? pick.x : null;
}

/** Scouting Mission: four TIEs against a small Rebel fleet, the one in the
 *  revealed base's system first. */
function scoutingMission(G: GameState, legal: SystemId[]): SystemId | null {
  const ships = (sid: SystemId) => (G.map.systems[sid]?.units ?? []).filter((u) => u.side === 'Rebel' && typeOf(G, u)?.theater === 'space');
  const ties = Object.keys(G.map.systems).reduce((n, sid) => n + mine(G, sid).filter((u) => u.typeId === 'tie-fighter').length, 0);
  if (ties < 4) return null;
  const weak = legal.filter((sid) => {
    const r = ships(sid);
    if (!r.length) return false;
    const health = r.reduce((n, u) => n + (typeOf(G, u)?.health?.value ?? 0), 0);
    // TIEs roll black dice, which only hurt black-health units.
    return health <= 3 && r.every((u) => typeOf(G, u)?.health?.color === 'black');
  });
  const pick = best(weak, (sid) => (G.rebelBaseRevealed && sid === G.rebelBaseSystemId ? 10 : 0) + ships(sid).length);
  return pick ? pick.x : null;
}

/** The TIEs to send: from the systems with most of them, never from the target. */
export function scoutingTies(G: GameState, ids: readonly string[], max: number): string[] {
  const at = new Map<string, number>();
  const where = new Map<string, string>();
  for (const sid of Object.keys(G.map.systems)) for (const u of mine(G, sid)) if (u.typeId === 'tie-fighter') { where.set(u.instanceId, sid); at.set(sid, (at.get(sid) ?? 0) + 1); }
  return [...ids].sort((a, b) => (at.get(where.get(b) ?? '') ?? 0) - (at.get(where.get(a) ?? '') ?? 0)).slice(0, max);
}

/** The card to play now, or null. In a search's imagined games only the
 *  searching Empire plays them: a Rebel search must not use the real cards in
 *  its opponent's hand. */
export function chooseEmpireCard(G: GameState): EmpireCardPlay | null {
  if (ENABLED.size === 0 || G.phase !== 'Assignment' || G.currentPlayer !== 'Empire' || G.pendingChoice) return null;
  if (G.ephemeralSearchClone && G.searchSide !== 'Empire') return null;
  const hand = phases.playableAssignmentActionCards(G, 'Empire').filter((c) => ENABLED.has(c));
  if (hand.length === 0) return null;
  const all = Object.keys(G.map.systems).filter((s) => s !== 'rebel-base-space' && !G.map.systems[s].destroyed) as SystemId[];
  const held = all.filter((s) => imperial(G, s));
  for (const cardId of ALL) {
    if (!hand.includes(cardId)) continue;
    let systemId: SystemId | null = null;
    if (cardId === 'local-rumors') systemId = localRumors(G, all.filter((s) => mine(G, s).length > 0));
    else if (cardId === 'brilliant-administrator') systemId = brilliantAdministrator(G, held);
    else if (cardId === 'public-support') systemId = publicSupport(G, held);
    else if (cardId === 'catch-them-by-surprise') systemId = catchThem(G);
    else if (cardId === 'scouting-mission') systemId = scoutingMission(G, all);
    else if (G.timeMarker >= 2 && bestProject(G, G.empire.projectDeck ?? [])) return { cardId, systemId: null };
    if (systemId) return { cardId, systemId };
  }
  return null;
}

/** Play it. The follow-up choice a card posts is answered by stepOnce. */
export function playEmpireCard(G: GameState): boolean {
  const play = chooseEmpireCard(G);
  if (!play) return false;
  if (!phases.requestAssignmentActionCardPlay(G, 'Empire').ok) return false;
  if (!phases.playAssignmentActionCard(G, play.cardId).ok) { phases.cancelAssignmentActionCardPlay(G); return false; }
  if (play.systemId && G.pendingChoice?.kind === 'ActionCardSystemPick') return phases.resolveActionCardSystemPick(G, play.systemId).ok;
  return true;
}
