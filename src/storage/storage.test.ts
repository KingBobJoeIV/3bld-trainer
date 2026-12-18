/**
 * The read cache must not hand one caller's fallback to another. Settings reads
 * every store through `storeSize` with a `null` fallback; when that `null` was
 * cached, opening Letter pairs next crashed on `null.filter`.
 */

import { beforeEach, describe, expect, it } from 'vitest';
import { clearStore, getStore, setStore, storeSize } from './storage';
import { getWeakPairs } from './weakPairs';

describe('getStore', () => {
  beforeEach(() => {
    clearStore('weakPairs');
  });

  it('gives each caller its own fallback for a missing store', () => {
    const first: string[] = [];
    const second: string[] = [];
    expect(getStore<string[] | null>('weakPairs', null)).toBeNull();
    expect(getStore('weakPairs', first)).toBe(first);
    expect(getStore('weakPairs', second)).toBe(second);
  });

  it('survives the Settings page reading an empty store first', () => {
    expect(storeSize('weakPairs')).toBe(0);
    expect(getWeakPairs()).toEqual([]);
  });

  it('returns the stored value once one is written', () => {
    const value = [{ pair: 'KR', addedAt: '2026-01-01T00:00:00.000Z', reason: 'manual' }];
    setStore('weakPairs', value);
    expect(getStore('weakPairs', null)).toBe(value);
  });
});
