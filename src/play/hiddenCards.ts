// What a side cannot see, taken out of an imagined game.
//
// The search plays copies of the real board forward, and a copy holds every
// secret: the other side's hand, its face-down missions, the order of the decks.
// Each imagined game re-deals all of it at random, keeping what that side does
// know: how many cards there are, which leaders stand on which face-down card,
// the starting missions, and cards it has watched come back to hand.
//
// Cards are sorted before they are shuffled, so the real ones cannot colour the
// result: two boards that look the same to `viewer` give the same imagined game.
// test-no-peeking checks that. The hidden base is mctsAI's `determinize`.
import * as phases from '../engine/phases';
import { publicRuledOut } from '../engine/mechanics';
import type { FactionState, GameState, LeaderId, Side } from '../engine/types';

type Shuffle = <T extends string>(cards: T[]) => T[];

/** Sort, then shuffle by a sequence of its own. */
function dealer(seed: number): { next: (n: number) => number; shuffle: Shuffle } {
  let s = seed >>> 0;
  const next = (n: number): number => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return Math.floor((s / 4294967296) * n);
  };
  const shuffle: Shuffle = (cards) => {
    const a = [...cards].sort();
    for (let i = a.length - 1; i > 0; i--) { const j = next(i + 1); [a[i], a[j]] = [a[j], a[i]]; }
    return a;
  };
  return { next, shuffle };
}

/** Take one copy of each of `cards` out of `from`. */
function take(from: string[], cards: readonly string[]): string[] {
  const left = [...from], got: string[] = [];
  for (const c of cards) { const i = left.indexOf(c); if (i >= 0) { left.splice(i, 1); got.push(c); } }
  from.splice(0, from.length, ...left);
  return got;
}

/** Cards `side` holds that the whole table has seen come back to its hand, and
 *  which of them came back this round (so they are not face down now). */
function shownCards(G: GameState, side: Side): { held: string[]; thisRound: Set<string> } {
  const held = new Set<string>(), thisRound = new Set<string>();
  for (const e of G.turnLog) {
    if (e.kind === 'phase' && (e.payload as { phase?: string })?.phase === 'Assignment') thisRound.clear();
    const id = (e.payload as { missionId?: string })?.missionId;
    if (e.side !== side || !id) continue;
    if (e.kind === 'mission-return-to-hand') { held.add(id); thisRound.add(id); }
    else if (e.kind === 'mission-hand-trim' || e.kind === 'mission-discard') { held.delete(id); thisRound.delete(id); }
  }
  return { held: [...held].sort(), thisRound };
}

function hideMissions(c: GameState, f: FactionState, { next, shuffle }: ReturnType<typeof dealer>): void {
  const slots = f.leadersOnMissions ?? [], cat = c.catalog.missions;
  const held = [...f.missionHand, ...slots.map((m) => m.missionId)];
  const { held: shown, thisRound } = shownCards(c, f.side);
  const known = take(held, [...held].filter((m) => cat[m]?.isStarting).sort());
  known.push(...take(held, shown.filter((m) => !cat[m]?.isStarting)));
  // Projects have a deck of their own, so how many are held is no secret.
  const projects = held.filter((m) => cat[m]?.isProject), plain = held.filter((m) => !cat[m]?.isProject);
  const pool = shuffle([...plain, ...f.missionDeck]), projectPool = shuffle([...projects, ...(f.projectDeck ?? [])]);
  const dealt = [...pool.splice(0, plain.length), ...projectPool.splice(0, projects.length)];
  f.missionDeck = pool;
  if (f.projectDeck) f.projectDeck = projectPool;
  const inHand = known.filter((m) => thisRound.has(m));
  const unseen = [...known.filter((m) => !thisRound.has(m)), ...dealt];
  for (const m of slots) {
    const can = unseen.filter((id) => {
      const card = cat[id];
      if (!card?.skill) return false;
      const sk = phases.totalSkill(c, m.leaderIds, card.skill);
      return sk.major + sk.minor >= card.skillCost;
    });
    const from = can.length > 0 ? can : unseen.length > 0 ? unseen : inHand;
    m.missionId = from[next(from.length)];
    take(from === inHand ? inHand : unseen, [m.missionId]);
  }
  f.missionHand = [...inHand, ...unseen];
}

/** Action cards come with a leader, and leaders are public: deal only cards that
 *  could have brought one of this side's leaders. */
function hideActionCards(c: GameState, f: FactionState, { shuffle }: ReturnType<typeof dealer>): void {
  const cat = c.catalog.actions, leaders = new Set<LeaderId>();
  for (const s of [c.rebel, c.empire]) {
    for (const l of [...s.leaderPool, ...Object.values(s.leadersOnBoard).flat(), ...(s.leadersOnMissions ?? []).flatMap((m) => m.leaderIds), ...s.eliminatedLeaders, ...(s.capturedLeaders ?? []).map((x) => x.leaderId)]) leaders.add(l as LeaderId);
  }
  const starting = f.actionHand.filter((a) => cat[a]?.isStarting), later = f.actionHand.filter((a) => !cat[a]?.isStarting);
  const first = shuffle([...starting, ...(f.startingActionDeck ?? [])]), deck = shuffle([...later, ...f.actionDeck]);
  const could = deck.filter((a) => cat[a]?.timing !== 'Immediate' && (cat[a]?.leaderRequirement ?? []).some((l) => leaders.has(l as LeaderId)));
  const dealt = take(deck, [...could, ...deck.filter((a) => !could.includes(a))].slice(0, later.length));
  f.actionHand = [...first.splice(0, starting.length), ...dealt];
  f.actionDeck = deck;
  if (f.startingActionDeck) f.startingActionDeck = first;
}

const stage = (id: string): string => id.slice(-1);

/** Objectives stay in stage order. The Rebel remembers what Infiltration showed. */
function hideObjectives(c: GameState, viewer: Side, { shuffle }: ReturnType<typeof dealer>): void {
  const deck = c.rebel.objectiveDeck ?? [], hand = c.rebel.objectiveHand ?? [];
  const lists = viewer === 'Empire' ? [hand, deck] : [deck];
  const top = deck[0], bottom = deck[deck.length - 1];
  for (const st of new Set(lists.flat().map(stage))) {
    const cards = shuffle(lists.flat().filter((id) => stage(id) === st));
    for (const l of lists) l.forEach((id, i) => { if (stage(id) === st) l[i] = cards.pop()!; });
  }
  if (viewer !== 'Rebel') return;
  const peek = c.turnLog.filter((e) => e.kind === 'objective-peek').pop()?.payload as { kept?: string; bottomed?: string } | undefined;
  const pin = (id: string, at: number) => { const i = deck.indexOf(id); [deck[i], deck[at]] = [deck[at], deck[i]]; };
  if (peek?.kept && peek.kept === top) pin(top, 0);
  if (peek?.bottomed && peek.bottomed === bottom && deck.length > 1) pin(bottom, deck.length - 1);
}

function hideProbes(c: GameState, viewer: Side, { shuffle }: ReturnType<typeof dealer>): void {
  const e = c.empire, probes = c.catalog.probes;
  if (viewer === 'Empire') {
    const held = c.rebel.heldProbe, pool = shuffle([...c.probeDeck, ...(held ? [held] : [])]);
    if (held) c.rebel.heldProbe = pool.pop();
    c.probeDeck = pool;
    return;
  }
  const armed = e.armedActionCards ?? [], hand = e.probeHand ?? [];
  const cardOf = new Map(Object.entries(probes).map(([pid, p]) => [p?.systemId, pid]));
  const pool = shuffle([...hand, ...c.probeDeck, ...armed.map((a) => cardOf.get(a.probeSystemId)).filter((p): p is string => !!p)]);
  for (const a of armed) a.probeSystemId = probes[pool.pop() ?? '']?.systemId ?? a.probeSystemId;
  e.probeHand = pool.splice(0, hand.length);
  c.probeDeck = pool;
  const out = publicRuledOut(c);
  c.empireRuledOutPublicly = [...out].sort();
  for (const pid of e.probeHand) { const sid = probes[pid]?.systemId; if (sid && sid !== c.rebelBaseSystemId) out.add(sid); }
  c.empireSearchedRuledOut = [...out].sort();
}

/** Re-deal everything `viewer` cannot see in the clone `c`. The k-th game of every
 *  option gets the same deal, so options are compared like for like. */
export function hideCards(c: GameState, viewer: Side, k: number, seed: number): void {
  const d = dealer(Math.imul(seed ^ 0x3c6ef372, 2654435761) + Math.imul(k + 1, 0x9e3779b1));
  const own = viewer === 'Rebel' ? c.rebel : c.empire, other = viewer === 'Rebel' ? c.empire : c.rebel;
  hideMissions(c, other, d);
  hideActionCards(c, other, d);
  // Your own decks are face down to you as well.
  own.missionDeck = d.shuffle(own.missionDeck);
  own.actionDeck = d.shuffle(own.actionDeck);
  if (own.startingActionDeck) own.startingActionDeck = d.shuffle(own.startingActionDeck);
  if (own.projectDeck) own.projectDeck = d.shuffle(own.projectDeck);
  hideObjectives(c, viewer, d);
  hideProbes(c, viewer, d);
}

/** The board as `viewer` may judge it before any imagined game: for the Rebel,
 *  without the Empire's probe cards. */
export function publicBoard(G: GameState, viewer: Side): GameState {
  if (viewer === 'Empire') return G;
  return { ...G, empireSearchedRuledOut: [...publicRuledOut(G)], empire: { ...G.empire, probeHand: [] } };
}
