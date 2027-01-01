// What the AI Empire keeps when it is offered a choice of cards, and how it uses
// Superlaser Online to finish a game.
//
// SWR_RECRUIT_RANK: which action card (and so which leader) to keep at a recruit.
//   It used to keep the first card drawn with a leader on it.
// SWR_PROJECT_RANK: which project to keep from Research and Development. It used
//   to keep the first of the two.
// SWR_LASER_PLAN: give Superlaser Online a leader while the Death Star can still
//   reach a likely base, land there with it, and fire. Destroying the base's
//   system wins whatever the garrison, and nobody can oppose the mission.

import type { GameState, LeaderId, SystemId } from '../engine/types';

function envNum(name: string, d: number): number {
  try {
    const v = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env?.[name];
    if (v !== undefined && v !== '' && Number.isFinite(Number(v))) return Number(v);
  } catch { /* browser */ }
  return d;
}

export const RECRUIT_RANK: boolean = envNum('SWR_RECRUIT_RANK', 1) === 1;
export const PROJECT_RANK: boolean = envNum('SWR_PROJECT_RANK', 1) === 1;
export const LASER_PLAN: boolean = envNum('SWR_LASER_PLAN', 1) === 1;
/** Chance of being the base a suspect needs before the mission gets a leader. */
export const LASER_ODDS: number = envNum('SWR_LASER_ODDS', 0.05);
/** Share of full cover a suspect beside the Death Star gets while the card is held. */
export const LASER_COVER: number = envNum('SWR_LASER_COVER', 0.8);

const LASER = 'superlaser-online';

/** A search by the Rebel must not plan around the Empire's hand. */
const mayLook = (G: GameState) => LASER_PLAN && !(G.ephemeralSearchClone && G.searchSide !== 'Empire');

/** Is the card in the Empire's hand or on a leader? */
export function laserHeld(G: GameState): boolean {
  return mayLook(G) && ((G.empire.missionHand ?? []).includes(LASER)
    || (G.empire.leadersOnMissions ?? []).some((m) => m.missionId === LASER));
}

/** Could it fire this round: assigned, or still assignable? */
export function laserReady(G: GameState): boolean {
  return mayLook(G) && ((G.empire.leadersOnMissions ?? []).some((m) => m.missionId === LASER)
    || (G.phase === 'Assignment' && (G.empire.missionHand ?? []).includes(LASER)));
}

/** Systems with a finished Death Star. */
export function stationsAt(G: GameState): SystemId[] {
  return Object.entries(G.map.systems)
    .filter(([, ss]) => ss.units.some((u) => u.side === 'Empire' && u.typeId === 'death-star')).map(([sid]) => sid as SystemId);
}

// ----- Recruiting -----

/** Worth of each recruit card, in points of win rate. Two sources, added: what
 *  keeping it did in 12,000 games where the pick was effectively random (shrunk
 *  by 0.7), and how often 552 people playing the Empire chose it over the card
 *  beside it. Unlisted = 0. */
const RECRUIT_VALUE: Record<string, number> = {
  'local-rumors': 3.8, 'ambitions-of-power': 3.8, 'catch-them-by-surprise': 1.8, 'proceeding-as-planned': 1.4,
  'ready-for-action': 0.6, 'secret-facility': 0.2, blindside: -0.1, 'lord-vader-s-orders': -0.3,
  'target-the-generator': -0.6, 'good-intel': -0.7, 'public-support': -0.8, 'sweep-the-area': -0.9,
  'fully-operational': -1.2, 'scouting-mission': -1.4, 'keep-them-from-escaping': -1.5, 'boba-fett-where': -1.7,
  'post-bounty': -2.9,
};
/** When a card offers two leaders, the order people take them in. */
const LEADER_ORDER = ['colonel-yularen', 'admiral-ozzel', 'admiral-piett', 'boba-fett', 'jabba', 'krennic',
  'general-veers', 'janus-greejatus', 'soontir-fel', 'motti', 'krennics-finest', 'moff-jerjerrod'];

/** The recruit card to keep, among those that give a leader. */
export function bestRecruitCard(cards: readonly string[]): string | undefined {
  return [...cards].sort((a, b) => (RECRUIT_VALUE[b] ?? 0) - (RECRUIT_VALUE[a] ?? 0))[0];
}
export function bestRecruitLeader(leaders: readonly LeaderId[]): LeaderId | undefined {
  const at = (l: string) => { const i = LEADER_ORDER.indexOf(l); return i < 0 ? 99 : i; };
  return [...leaders].sort((a, b) => at(a) - at(b))[0];
}

// ----- Projects -----

/** From the same games and people. Superlaser Online depends on the board. */
const PROJECT_VALUE: Record<string, number> = {
  'interdictor-development': 3, 'construct-super-star-destroyer': 2, 'construct-factory': 2,
  'single-reactor-ignition': -1, 'construct-death-star': -1, 'oversee-project': -2,
};

/** The project to keep: Superlaser Online only with a finished Death Star to fire
 *  it and no copy in hand already. */
export function bestProjectToKeep(G: GameState, cards: readonly string[]): string | undefined {
  const value = (id: string) => (id === LASER
    ? (stationsAt(G).length > 0 && !laserHeldRaw(G) ? 1.5 : -3) : PROJECT_VALUE[id] ?? 0);
  return [...cards].sort((a, b) => value(b) - value(a))[0];
}
const laserHeldRaw = (G: GameState) => (G.empire.missionHand ?? []).includes(LASER)
  || (G.empire.leadersOnMissions ?? []).some((m) => m.missionId === LASER);

/** SWR_DEATH_STAR_VALUE: priority of Construct Death Star against other missions. */
export const DEATH_STAR_VALUE: number = envNum('SWR_DEATH_STAR_VALUE', 5);
