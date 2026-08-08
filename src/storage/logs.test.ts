/**
 * The log stores are append-only apart from one deliberate exception:
 * `update`, which rewrites records that were filed under a rule the app has
 * since fixed. These pin down what it may and may not do to a store.
 *
 * There is no localStorage under vitest; `storage.ts` falls back to its
 * in-memory cache, which is enough to exercise every path here.
 */

import { beforeEach, describe, expect, it } from 'vitest';
import type { PairLog } from './types';
import { appendPairLogs, clearPairLogs, getPairLogs, updatePairLogs } from './logs';
import { subscribeToStore } from './storage';

function rep(pair: string, correct: boolean | null): Omit<PairLog, 'id' | 'timestamp'> {
  return { pair, direction: 'rapid', latencyMs: 1200, correct, hadAssociation: true };
}

describe('updatePairLogs', () => {
  beforeEach(() => {
    clearPairLogs();
  });

  it('rewrites only the records the mapper replaces', () => {
    appendPairLogs([rep('KR', null), rep('BT', false), rep('SN', null)]);

    const changed = updatePairLogs((log) =>
      log.correct === null ? { ...log, correct: true } : log,
    );

    expect(changed).toBe(2);
    expect(getPairLogs().map((l) => [l.pair, l.correct])).toEqual([
      ['KR', true],
      ['BT', false],
      ['SN', true],
    ]);
  });

  it('keeps ids, timestamps and order intact', () => {
    appendPairLogs([rep('KR', null), rep('BT', null)]);
    const before = getPairLogs();

    updatePairLogs((log) => ({ ...log, correct: true }));

    expect(getPairLogs().map((l) => l.id)).toEqual(before.map((l) => l.id));
    expect(getPairLogs().map((l) => l.timestamp)).toEqual(before.map((l) => l.timestamp));
  });

  it('does not write when the mapper changes nothing', () => {
    appendPairLogs([rep('KR', true)]);
    const before = getPairLogs();

    let writes = 0;
    const unsubscribe = subscribeToStore('pairLogs', () => {
      writes += 1;
    });
    const changed = updatePairLogs((log) => log);
    unsubscribe();

    expect(changed).toBe(0);
    expect(writes).toBe(0);
    // Referentially untouched, so no hook re-renders on a no-op repair.
    expect(getPairLogs()).toBe(before);
  });

  it('tolerates an empty store', () => {
    expect(updatePairLogs((log) => ({ ...log, correct: true }))).toBe(0);
  });
});
