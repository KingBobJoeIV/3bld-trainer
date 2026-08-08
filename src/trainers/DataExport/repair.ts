/**
 * Log repair — pair reps filed under a rule the app has since fixed.
 *
 * Two of them, both pure: {@link findPredatedPairLogs} finds reps to *remove*,
 * {@link findUngradedRapidHits} finds reps to *regrade*. Neither touches
 * storage; the screen does that, after showing you what it is about to do.
 *
 * ---------------------------------------------------------------------------
 * 1. Reps that were never really retrievals
 * ---------------------------------------------------------------------------
 *
 * The drills grow the dictionary out of practice: an unencoded pair comes up,
 * you write a word for it, and it becomes a normal card from then on. What that
 * leaves behind is a rep logged on a pair *before it had a word* — and for a
 * while those reps carried the seconds spent realising there was nothing to
 * recall. A freshly written pair therefore arrived pre-loaded with the worst
 * time in your history, which is exactly backwards: the one thing you can say
 * about a pair you have just encoded is that you have not practised it yet.
 *
 * The drills no longer clock those cards (see `RapidPairs` / `PairToWord`) and
 * no latency aggregate counts them (see `isTimedPairRep`), so this is not
 * needed to get honest numbers. It is here to get them out of the *data*, for
 * the reps written before any of that was true.
 *
 * WHAT IS AND IS NOT REMOVED
 * --------------------------
 * Removed: reps on a pair that **now has a word**, logged before that word
 * existed — either flagged `hadAssociation: false`, or stamped earlier than the
 * association's `createdAt` (which catches the sequence drills, where words
 * could be written during the reveal and the block time was then attributed to
 * a pair that had nothing to recall while the clock ran).
 *
 * Kept: everything on a pair that still has no word. Those reps are the record
 * of having *met* the pair, which is what puts it on the dictionary's to-do
 * list — see `coverageReport`. Deleting them would quietly shorten that list.
 *
 * ---------------------------------------------------------------------------
 * 2. Rapid hits that were never graded
 * ---------------------------------------------------------------------------
 *
 * Rapid pairs used to log its Space — "I had it" — ungraded, on the grounds
 * that a self-report is not a marked answer. Then `S` ("I don't have it")
 * arrived and was filed `correct: false`. That left the drill grading only its
 * misses, so every accuracy computed from it was misses over misses: the stat
 * bar read 0% for a session that went well, and one blank in fifty pinned a
 * pair at 0% in the dictionary. `RapidPairs` now grades both halves.
 *
 * {@link findUngradedRapidHits} is for the reps written before it did. An
 * ungraded rapid rep *on a pair that had a word* can only be one thing — a
 * Space, since skips have always been graded and encounters always carry
 * `hadAssociation: false` — so it is a hit, and this hands it back to be
 * stamped as one. Nothing else in the app has ever written that combination.
 */

import type { PairAssociation, PairLog } from '../../storage';

/** One pair's worth of removable reps, for the confirmation summary. */
export interface RepairGroup {
  pair: string;
  /** The word that now exists for it. */
  word: string;
  count: number;
  /** Mean latency of the reps being removed — what they were dragging in by. */
  meanMs: number;
}

/** What {@link findPredatedPairLogs} found. */
export interface PairLogRepair {
  /** The reps that can go, oldest first. */
  stale: PairLog[];
  /** Grouped by pair, heaviest drag first. */
  groups: RepairGroup[];
  /** Reps left alone because their pair still has no word. */
  keptEncounters: number;
}

/** Epoch ms for an ISO stamp, or `null` when it cannot be read. */
function msOf(iso: string | undefined): number | null {
  if (!iso) return null;
  const ms = Date.parse(iso);
  return Number.isNaN(ms) ? null : ms;
}

/**
 * Find pair reps that predate their pair's association.
 *
 * Pure: hands back the records to remove, and never touches storage. See the
 * file note for exactly what qualifies.
 */
export function findPredatedPairLogs(
  logs: readonly PairLog[],
  dictionary: Readonly<Record<string, PairAssociation>>,
): PairLogRepair {
  const stale: PairLog[] = [];
  let keptEncounters = 0;

  for (const log of logs) {
    const entry = dictionary[log.pair];
    const word = entry?.word?.trim() ?? '';
    if (word === '') {
      // No word yet: this rep is the pair's to-do entry. Leave it.
      if (!log.hadAssociation) keptEncounters += 1;
      continue;
    }
    const createdAt = msOf(entry?.createdAt);
    const loggedAt = msOf(log.timestamp);
    const predates = createdAt !== null && loggedAt !== null && loggedAt < createdAt;
    if (!log.hadAssociation || predates) stale.push(log);
  }

  const grouped = new Map<string, PairLog[]>();
  for (const log of stale) {
    const list = grouped.get(log.pair);
    if (list) list.push(log);
    else grouped.set(log.pair, [log]);
  }

  const groups: RepairGroup[] = [...grouped.entries()]
    .map(([pair, reps]) => ({
      pair,
      word: dictionary[pair]?.word?.trim() ?? '',
      count: reps.length,
      meanMs: reps.reduce((sum, r) => sum + r.latencyMs, 0) / reps.length,
    }))
    .sort((a, b) => b.meanMs - a.meanMs || b.count - a.count || a.pair.localeCompare(b.pair));

  return { stale, groups, keptEncounters };
}

// ---------------------------------------------------------------------------
// Regrading old Rapid hits
// ---------------------------------------------------------------------------

/** What {@link findUngradedRapidHits} found. */
export interface RapidRegrade {
  /** Reps to stamp `correct: true`, oldest first. */
  hits: PairLog[];
  /** How many distinct pairs they cover. */
  pairs: number;
  /**
   * Pairs reading 0% today purely because of this: they have an ungraded hit
   * to reclaim and not one graded success anywhere, so every miss they have
   * ever logged is the whole of their accuracy.
   */
  zeroed: string[];
}

/** True for a rep that is an old Rapid "I had it" — see the file note. */
export function isUngradedRapidHit(log: PairLog): boolean {
  return log.direction === 'rapid' && log.correct === null && log.hadAssociation;
}

/**
 * Find Rapid reps that were logged ungraded but were hits.
 *
 * Pure: hands back the records to regrade and never touches storage.
 */
export function findUngradedRapidHits(logs: readonly PairLog[]): RapidRegrade {
  const hits: PairLog[] = [];
  const withHit = new Set<string>();
  const withMiss = new Set<string>();
  const withSuccess = new Set<string>();

  for (const log of logs) {
    if (isUngradedRapidHit(log)) {
      hits.push(log);
      withHit.add(log.pair);
    } else if (log.correct === false) {
      withMiss.add(log.pair);
    } else if (log.correct === true) {
      withSuccess.add(log.pair);
    }
  }

  const zeroed = [...withHit]
    .filter((pair) => withMiss.has(pair) && !withSuccess.has(pair))
    .sort();
  return { hits, pairs: withHit.size, zeroed };
}
