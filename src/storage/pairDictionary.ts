/**
 * The user's letter-pair dictionary: `"KR" -> { word: "kangaroo", note? }`.
 *
 * Keys are always normalised to two uppercase Speffz letters via
 * {@link normalizePair}. Use it on anything that came from user input or a URL.
 */

import type { PairAssociation } from './types';
import { clearStore, getStore, nowIso, setStore, useStore } from './storage';

/** The store shape: pair -> association. */
export type PairDictionary = Record<string, PairAssociation>;

const EMPTY_DICTIONARY: PairDictionary = Object.freeze({}) as PairDictionary;

/**
 * Canonical form of a pair key: uppercase, non-letters stripped.
 * `normalizePair(' k r ') === 'KR'`. Returns `''` for junk input.
 */
export function normalizePair(pair: string): string {
  return (pair ?? '').toUpperCase().replace(/[^A-X]/g, '');
}

/** The whole dictionary. Do not mutate the returned object. */
export function getPairDictionary(): PairDictionary {
  return getStore<PairDictionary>('pairDictionary', EMPTY_DICTIONARY);
}

/** One association, or `undefined` when the pair has no word yet. */
export function getPairAssociation(pair: string): PairAssociation | undefined {
  return getPairDictionary()[normalizePair(pair)];
}

/** True when the pair has a non-empty word. */
export function hasPairAssociation(pair: string): boolean {
  const entry = getPairAssociation(pair);
  return Boolean(entry && entry.word.trim().length > 0);
}

/**
 * Create or update an association. `createdAt` is preserved on update.
 * Returns the stored record.
 */
export function setPairAssociation(
  pair: string,
  word: string,
  note?: string,
): PairAssociation {
  const key = normalizePair(pair);
  const dict = getPairDictionary();
  const existing = dict[key];
  const now = nowIso();
  const record: PairAssociation = {
    pair: key,
    word,
    ...(note !== undefined ? { note } : existing?.note !== undefined ? { note: existing.note } : {}),
    createdAt: existing?.createdAt ?? now,
    updatedAt: now,
  };
  setStore('pairDictionary', { ...dict, [key]: record });
  return record;
}

/** Remove an association. Returns true when something was removed. */
export function deletePairAssociation(pair: string): boolean {
  const key = normalizePair(pair);
  const dict = getPairDictionary();
  if (!(key in dict)) return false;
  const next = { ...dict };
  delete next[key];
  setStore('pairDictionary', next);
  return true;
}

/** Bulk replace (import). Keys are normalised. */
export function setPairDictionary(dictionary: PairDictionary): void {
  const next: PairDictionary = {};
  for (const [key, value] of Object.entries(dictionary)) {
    const norm = normalizePair(key);
    if (norm) next[norm] = { ...value, pair: norm };
  }
  setStore('pairDictionary', next);
}

/** Delete the whole dictionary. */
export function clearPairDictionary(): void {
  clearStore('pairDictionary');
}

/**
 * Live dictionary; re-renders whenever an association is added, edited or
 * deleted anywhere in the app.
 */
export function usePairDictionary(): PairDictionary {
  return useStore<PairDictionary>('pairDictionary', EMPTY_DICTIONARY);
}
