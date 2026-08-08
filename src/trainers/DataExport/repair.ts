/**
 * Log repair — finding pair reps that were never really retrievals.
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
