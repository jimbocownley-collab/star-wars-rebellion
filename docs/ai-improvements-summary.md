# Computer opponent: what we found and changed

Branch `ai-improvements` of this fork, 31 December 2026 to 2 January 2027. Written
with Claude. Base game and mostly the Empire, because it was too easy to beat as
the Rebel.

Your README says you read outside code as a description and build it yourself, so
this is laid out to pick from. Each item has its commit and the switch that turns it
off. Every test, including the ones that failed, is in
[`ab-levers.md`](ab-levers.md), from "Strategy levers" down.

## Result

Empire wins against your original computer Rebel, same starting seeds:

| | Your Empire | This Empire |
|---|---|---|
| Thinking search, 80 base games | 24 (30%) | 42 (53%) |
| Quick rules, 1,000 base games | 350 (35%) | 750 (75%) |
| Quick rules, 1,000 expansion games | 423 (42%) | 736 (74%) |

- In the thinking games it found the base 61 times, up from 42. Luck alone would give
  a gap in wins that size about one time in 250.
- Those games used 24 rollouts a move, fewer than the browser. All of them are against
  a computer Rebel, not a person.

## Faults worth fixing whatever you think of the rest

1. **The search knows the dice.** Rollouts copy the live dice state, so it knew the
   result of 36 out of 36 opposed missions before choosing. `c667273`,
   `SWR_MCTS_HONEST`
2. **The search sees hidden cards.** Rollouts use the other side's real hand,
   face-down missions and objectives, and the real order of the decks. The Rebel's
   also use the Empire's probe cards. Swapping only those secrets changed its choice
   in 66 of 76 decisions. Now it never does, and `test-no-peeking` checks it.
   `9330f35`, `SWR_FAIR_CARDS`
3. **Two Rebel rules read the Empire's probe cards** through
   `empireSearchedRuledOut`: the Interrogation Droid decoys and the guards for a
   nearly found base. Same commit.
4. **Leaders wasted on missions they cannot do.** Lure of the Dark Side and
   Interrogation Droid went to leaders without the card's own skill (Boba Fett on
   Lure), and the engine refused them. `edcb14d`
5. **A Death Star moving alone leaves its troops behind**, so it arrives with nobody
   to search or take the base. `84809e4`, `SWR_STATION_TROOPS`
6. **Not fixed, your call:** the online view sends the Rebel player the whole
   `empireSearchedRuledOut` list. `recordEmpireSearched` adds the Empire's probe cards
   to it, so that player's browser receives secret information. The screen does not
   show it.

## What made the Empire stronger

"Captures" are from boards out of your recorded games where a person was the Rebel,
played on with the quick rules for both sides, on the half not used for tuning.

| Change | Evidence | Commit, switch |
|---|---|---|
| Plays its start-of-round action cards | It played none in 578 recorded games. People played 865 in 693. Captures 124 to 139 of 600 | `13e1986`, `SWR_EMPIRE_CARDS` |
| Keeps troops within reach of several likely bases | With 3-4 possible bases left it could reach 46% of them, now 64% (people 73%). Captures 157 to 284 of 600 | `84809e4`, `SWR_ARMY_COVER` |
| Lands in strength, and chases quickly once the base moves | Captures 289 to 319 of 600 | `9478ecd`, `SWR_STRONG_LANDING`, `SWR_CHASE` |
| Ranks recruits and projects, and plans the Superlaser | It kept the first recruit card that worked. Wins up 4 points in the base game, 2 in the expansion | `a02ce44`, `SWR_RECRUIT_RANK`, `SWR_PROJECT_RANK`, `SWR_LASER_PLAN` |
| Uses its prisoners | Prisoners used at least once: 33% to 64% (people 60%) | `edcb14d`, `SWR_PRISONERS` |
| Attacks a found base only in strength, or as a last chance | Captures 55 to 64 of 260 | `4c666cd`, `SWR_EMPIRE_FINISH` |

Positioning is the biggest single gain. The Empire already had the larger army, in
the wrong places.

## Thinking time

- Up to 240 rollouts in 10 seconds, shared between up to four web workers. It stops
  early once more thinking is unlikely to change the choice. `f335910`, `searchPool.ts`
- On a slow two-core machine the Empire averages about 6 seconds a move and the Rebel
  about 10. Four real cores have not been timed.

## The Rebel: smaller changes, smaller gain

- It plans towards objectives it holds or could draw: 3.8 to 4.4 a game over 40
  thinking games, but 32 wins against 31. `4c666cd`, `SWR_REBEL_PLAN`
- It picks a safer world after its base is found. `dfa4800`, `SWR_RELOCATE`
- Quick rules against your Empire, 1,000 games each: wins 650 to 684 in the base game,
  577 to 612 in the expansion. Likely a small gain, not certain.
- Without peeking it won 33 of 80 thinking games, against 40 with. That could be luck
  (about one time in three).

## Tried, no gain

- Thinking once a round about all the missions together, for either side.
- Keeping a bigger garrison at the base. It looked good with the quick rules and worse
  with the search.
- Moving the whole army as one swarm, cycling objective cards, and avoiding missions
  with long odds.

The main lesson: results from the quick rules often did not carry over to the search.

## Known gaps

- The computer Rebel never plays Ambush, An Old Friend, Independent Operation, Our Most
  Desperate Hour, Rebel Planning or Temporary Alliance: none in 589 recorded games.
  People play each in 20-32% of theirs.
- Online play has not been tested. The server uses the same `stepOnce`, so the rule
  changes would reach it.
- Only one person has played against it so far.

## Fit with your latest code

Merged as a trial with your `master` at `e3b476f` (1 January 2027): no conflicts, no
type errors, and all 407 test scripts pass. Saved games gain one optional field,
`empireRuledOutPublicly`.
