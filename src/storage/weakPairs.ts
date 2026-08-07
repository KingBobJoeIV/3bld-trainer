/**
 * The weak-pair queue: pairs the user (or a drill) has flagged for extra work.
 *
 * The store keeps the full history, including resolved entries, so a pair that
 * keeps coming back is visible. "Active" means `resolvedAt` is null/absent.
 */

import { useMemo } from 'react';
import type { WeakPairEntry, WeakPairReason } from './types';
import { clearStore, getStore, nowIso, setStore, useStore } from './storage';
import { normalizePair } from './pairDictionary';

const EMPTY: readonly WeakPairEntry[] = Object.freeze([]);

function allEntries(): WeakPairEntry[] {
  return getStore<WeakPairEntry[]>('weakPairs', EMPTY as WeakPairEntry[]);
}

function isActive(entry: WeakPairEntry): boolean {
  return entry.resolvedAt === null || entry.resolvedAt === undefined;
}

/**
 * Flag a pair as weak. Re-flagging an already-active pair is a no-op (the
 * original `addedAt`/`reason` are kept); re-flagging a resolved pair reopens it
 * as a new entry.
 */
export function addWeakPair(pair: string, reason: WeakPairReason = 'manual'): WeakPairEntry {
  const key = normalizePair(pair);
  const entries = allEntries();
  const existing = entries.find((e) => e.pair === key && isActive(e));
  if (existing) return existing;
  const entry: WeakPairEntry = { pair: key, addedAt: nowIso(), reason, resolvedAt: null };
  setStore('weakPairs', [...entries, entry]);
  return entry;
}

/** Active (unresolved) weak pairs, newest first. */
export function getWeakPairs(): WeakPairEntry[] {
  return allEntries()
    .filter(isActive)
    .sort((a, b) => b.addedAt.localeCompare(a.addedAt));
}

/** Every entry ever recorded, including resolved ones, oldest first. */
export function getWeakPairHistory(): WeakPairEntry[] {
  return allEntries();
}

/** Just the pair strings of the active queue, newest first. */
export function getWeakPairKeys(): string[] {
  return getWeakPairs().map((e) => e.pair);
}

/** True when the pair is currently in the active queue. */
export function isWeakPair(pair: string): boolean {
  const key = normalizePair(pair);
  return allEntries().some((e) => e.pair === key && isActive(e));
}

/** Clear a pair from the queue (stamps `resolvedAt`). Returns true if it was active. */
export function resolveWeakPair(pair: string): boolean {
  const key = normalizePair(pair);
  const entries = allEntries();
  let changed = false;
  const next = entries.map((e) => {
    if (e.pair === key && isActive(e)) {
      changed = true;
      return { ...e, resolvedAt: nowIso() };
    }
    return e;
  });
  if (changed) setStore('weakPairs', next);
  return changed;
}

/** Add if absent, resolve if present. Convenient for a "W" toggle key. */
export function toggleWeakPair(pair: string, reason: WeakPairReason = 'manual'): boolean {
  if (isWeakPair(pair)) {
    resolveWeakPair(pair);
    return false;
  }
  addWeakPair(pair, reason);
  return true;
}

/** Delete the whole queue, history included. */
export function clearWeakPairs(): void {
  clearStore('weakPairs');
}

/** Live active weak pairs, newest first. */
export function useWeakPairs(): WeakPairEntry[] {
  const entries = useStore<WeakPairEntry[]>('weakPairs', EMPTY as WeakPairEntry[]);
  return useMemo(
    () => entries.filter(isActive).sort((a, b) => b.addedAt.localeCompare(a.addedAt)),
    [entries],
  );
}

/** Live full history, oldest first. */
export function useWeakPairHistory(): WeakPairEntry[] {
  return useStore<WeakPairEntry[]>('weakPairs', EMPTY as WeakPairEntry[]);
}
