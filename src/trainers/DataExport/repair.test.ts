import { describe, expect, it } from 'vitest';
import type { PairAssociation, PairLog } from '../../storage';
import { findPredatedPairLogs } from './repair';

function at(minutes: number): string {
  return new Date(Date.UTC(2026, 0, 1, 0, minutes, 0)).toISOString();
}

function log(
  id: string,
  pair: string,
  minutes: number,
  latencyMs: number,
  hadAssociation: boolean,
): PairLog {
  return {
    id,
    timestamp: at(minutes),
    pair,
    direction: 'rapid',
    latencyMs,
    correct: null,
    hadAssociation,
  };
}

function entry(pair: string, word: string, minutes: number): PairAssociation {
  return { pair, word, createdAt: at(minutes), updatedAt: at(minutes) };
}

describe('findPredatedPairLogs', () => {
  it('removes reps logged before the pair had a word', () => {
    const logs = [
      log('a', 'KR', 10, 4200, false), // met it, no word yet
      log('b', 'KR', 30, 900, true), // a real rep, after the word
    ];
    const found = findPredatedPairLogs(logs, { KR: entry('KR', 'kangaroo', 20) });
    expect(found.stale.map((l) => l.id)).toEqual(['a']);
    expect(found.groups).toEqual([{ pair: 'KR', word: 'kangaroo', count: 1, meanMs: 4200 }]);
  });

  it('catches a rep that claims an association it could not have had', () => {
    // The sequence drills used to read the dictionary at grading time, after
    // the reveal let the user write the word — so `hadAssociation` said true
    // for a block that was timed while the pair was still blank.
    const logs = [log('a', 'BT', 10, 3000, true)];
    const found = findPredatedPairLogs(logs, { BT: entry('BT', 'boat', 20) });
    expect(found.stale.map((l) => l.id)).toEqual(['a']);
  });

  it('keeps encounters with pairs that still have no word', () => {
    const logs = [log('a', 'SN', 10, 0, false), log('b', 'SN', 12, 0, false)];
    const found = findPredatedPairLogs(logs, {});
    expect(found.stale).toEqual([]);
    expect(found.keptEncounters).toBe(2);
  });

  it('keeps a blank-worded dictionary entry on the to-do list', () => {
    const found = findPredatedPairLogs([log('a', 'DG', 10, 0, false)], {
      DG: entry('DG', '   ', 5),
    });
    expect(found.stale).toEqual([]);
    expect(found.keptEncounters).toBe(1);
  });

  it('leaves reps alone when the timestamps cannot be compared', () => {
    const broken = { ...log('a', 'KR', 10, 1500, true), timestamp: 'not a date' };
    const found = findPredatedPairLogs([broken], { KR: entry('KR', 'kangaroo', 20) });
    expect(found.stale).toEqual([]);
  });

  it('ranks the heaviest drag first', () => {
    const logs = [
      log('a', 'KR', 1, 1000, false),
      log('b', 'BT', 1, 5000, false),
      log('c', 'BT', 2, 3000, false),
    ];
    const found = findPredatedPairLogs(logs, {
      KR: entry('KR', 'kangaroo', 20),
      BT: entry('BT', 'boat', 20),
    });
    expect(found.groups.map((g) => g.pair)).toEqual(['BT', 'KR']);
    expect(found.groups[0]).toMatchObject({ count: 2, meanMs: 4000 });
  });

  it('finds nothing in an empty store', () => {
    expect(findPredatedPairLogs([], {})).toEqual({ stale: [], groups: [], keptEncounters: 0 });
  });
});
