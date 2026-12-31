// Forward planning for the Rebel: how far along is it on the objectives it
// holds, and on those it can still draw? Used by the search's position score
// (so four-round playouts credit half-finished plans) and by the rules that
// choose missions and targets.
//
// Hidden information: call only from the Rebel's own decisions. The deck is read
// as a SET (which cards remain is known to the Rebel); its order is never used.
import type { GameState, SystemId } from '../engine/types';
import { objectiveProgress } from '../engine/objectives';

const stageOf = (id: string): number => Number(id.slice(-1)) || 1;

/** Objectives worth working towards, with how much each counts: 1 for a held
 *  card, less for one still in the deck (and less again for later stages). */
export function plannedObjectives(G: GameState): Array<{ id: string; weight: number }> {
  const hand = G.rebel.objectiveHand ?? [];
  const deck = (G.rebel.objectiveDeck ?? []).filter((id) => !hand.includes(id));
  const out = hand.map((id) => ({ id, weight: 1 }));
  if (!deck.length) return out;
  const current = Math.min(...deck.map(stageOf));
  for (const id of new Set(deck)) {
    const ahead = stageOf(id) - current;
    if (ahead <= 1) out.push({ id, weight: ahead === 0 ? 0.3 : 0.2 });
  }
  return out;
}

const REP: Record<string, number> = { 'inspire-sympathy-3': 0, 'show-no-fear-3': 0 };
function reputationOf(G: GameState, id: string): number {
  return REP[id] ?? G.catalog.objectives[id]?.reputation ?? 1;
}

/** Best share of any one region's populous systems that is Rebel-loyal. */
function regionShare(G: GameState): number {
  const tally = new Map<number | string, { loyal: number; all: number }>();
  for (const [sid, ss] of Object.entries(G.map.systems)) {
    const def = G.catalog.systems[sid];
    if (!def || def.isRemote || def.region === undefined) continue;
    const t = tally.get(def.region) ?? { loyal: 0, all: 0 };
    t.all++;
    if (ss.loyalty === 'rebel') t.loyal++;
    tally.set(def.region, t);
  }
  let best = 0;
  for (const t of tally.values()) best = Math.max(best, t.loyal / t.all);
  return best;
}

/** Progress in [0,1] on objectives that are won by board position. */
function positionalProgress(G: GameState, id: string): number | null {
  if (id === 'regional-support-1') return regionShare(G);
  const p = objectiveProgress(G, id);
  return p && p.need > 0 ? Math.min(1, p.have / p.need) : null;
}

/** Progress on objectives that need a battle: how ready is the Rebel to win one
 *  that counts? Capped below 1, because the battle is still to come. */
function battleProgress(G: GameState, id: string): number {
  const READY = 0.6;
  const fam = id.slice(0, -2);
  const wants = new Set(['crippling-blow', 'rebel-assault', 'major-victory', 'liberation',
    'heart-of-the-empire', 'death-star-plans']);
  if (!wants.has(fam)) return 0;
  let best = 0;
  for (const [sid, ss] of Object.entries(G.map.systems)) {
    let imp = 0, groundHp = 0, shipHp = 0, sd = false, ds = false;
    for (const u of ss.units) {
      if (u.side !== 'Empire') continue;
      const t = G.catalog.unitTypes[u.typeId];
      if (!t) continue;
      const hp = t.health?.value ?? 0;
      imp += hp + (t.attack.red ?? 0) + (t.attack.black ?? 0) + (t.attack.green ?? 0);
      if (t.theater === 'ground') groundHp += hp; else shipHp += hp;
      if (u.typeId === 'star-destroyer' || u.typeId === 'super-star-destroyer') sd = true;
      if (u.typeId === 'death-star') ds = true;
    }
    const counts = fam === 'crippling-blow' ? groundHp >= 3
      : fam === 'rebel-assault' ? sd
        : fam === 'major-victory' ? shipHp >= 3
          : fam === 'liberation' ? !!ss.subjugated && groundHp > 0
            : fam === 'heart-of-the-empire' ? sid === 'coruscant'
              : ds;
    if (!counts) continue;
    let mine = 0, fighters = 0;
    for (const from of [sid, ...(G.catalog.adjacency[sid] ?? [])]) {
      for (const u of G.map.systems[from as SystemId]?.units ?? []) {
        if (u.side !== 'Rebel') continue;
        const t = G.catalog.unitTypes[u.typeId];
        if (!t || t.class === 'structure') continue;
        mine += (t.health?.value ?? 0) + (t.attack.red ?? 0) + (t.attack.black ?? 0) + (t.attack.green ?? 0);
        if (t.class === 'fighter') fighters++;
      }
    }
    const ready = fam === 'death-star-plans'
      ? Math.min(1, fighters / 4)
      : Math.min(1, mine / Math.max(1, imp * 1.2));
    best = Math.max(best, ready * READY);
  }
  return best;
}

/** Value of the Rebel's plans, in reputation points. Squared, so finishing one
 *  objective beats starting two. */
export function rebelPlanValue(G: GameState): number {
  let v = 0;
  for (const { id, weight } of plannedObjectives(G)) {
    const p = positionalProgress(G, id) ?? battleProgress(G, id);
    v += weight * reputationOf(G, id) * p * p;
  }
  return v;
}

/** Change in plan value from making `sid` loyal, sabotaged or garrisoned. Only
 *  the position objectives: this runs for every candidate target. */
export function planGain(G: GameState, sid: SystemId, change: 'loyalty' | 'sabotage'): number {
  const ss = G.map.systems[sid];
  if (!ss) return 0;
  // A sabotage marker moves only Cut Supply Lines; skip the rest.
  const list = plannedObjectives(G).filter((o) => (change === 'sabotage') === o.id.startsWith('cut-supply-lines'));
  if (!list.length) return 0;
  const total = () => {
    let v = 0;
    for (const { id, weight } of list) {
      const p = positionalProgress(G, id);
      if (p !== null) v += weight * reputationOf(G, id) * p * p;
    }
    return v;
  };
  const before = total();
  const loyalty = ss.loyalty, sabotage = ss.sabotage;
  if (change === 'loyalty') ss.loyalty = 'rebel'; else ss.sabotage = true;
  const after = total();
  ss.loyalty = loyalty; ss.sabotage = sabotage;
  return after - before;
}
