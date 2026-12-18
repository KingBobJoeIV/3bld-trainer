/**
 * =============================================================================
 * Generic localStorage layer
 * =============================================================================
 *
 * Every store lives under the namespaced key `3bld:v1:<name>` and holds plain
 * JSON. On top of that this module adds three things the trainers rely on:
 *
 * 1. **Resilience** — every read/write is wrapped in try/catch. A corrupt or
 *    unavailable store degrades to the fallback value instead of throwing, so a
 *    bad record can never take a drill down mid-session.
 * 2. **A stable in-memory cache** — reads are memoised per store, so
 *    `getStore()` returns a referentially stable value between writes. That is
 *    what makes `useSyncExternalStore` (and therefore every `use*` hook here)
 *    safe.
 * 3. **Pub/sub** — every write notifies subscribers of that store, so all
 *    mounted components see the new value immediately. `storage` events from
 *    other tabs invalidate the cache and notify too.
 *
 * Treat the cached value as IMMUTABLE. Never mutate an array or object handed
 * back by `getStore` / a `use*` hook; build a new value and write that.
 */

import { useCallback, useSyncExternalStore } from 'react';

/** Key namespace. Bump the version segment if a breaking migration is needed. */
export const STORAGE_PREFIX = '3bld:v1:';

/** Every store in the app. */
export type StoreName =
  | 'settings'
  | 'recognitionLogs'
  | 'recognitionSessions'
  | 'pairLogs'
  | 'traceLogs'
  | 'memoLogs'
  | 'floorLogs'
  | 'pairDictionary'
  | 'weakPairs';

/** All store names, in the order the settings page lists them. */
export const ALL_STORES: readonly StoreName[] = [
  'settings',
  'recognitionLogs',
  'recognitionSessions',
  'pairLogs',
  'traceLogs',
  'memoLogs',
  'floorLogs',
  'pairDictionary',
  'weakPairs',
];

/** Human labels for the settings / danger-zone UI. */
export const STORE_LABELS: Record<StoreName, string> = {
  settings: 'Settings',
  recognitionLogs: 'Recognition logs',
  recognitionSessions: 'Recognition sessions',
  pairLogs: 'Pair logs',
  traceLogs: 'Tracing logs',
  memoLogs: 'Memo logs',
  floorLogs: 'Keyboard floor logs',
  pairDictionary: 'Pair dictionary',
  weakPairs: 'Weak pair queue',
};

/** Maximum number of records kept in any log store; oldest are dropped first. */
export const LOG_CAP = 20000;

/** Full localStorage key of a store. */
export function storageKey(name: StoreName): string {
  return STORAGE_PREFIX + name;
}

// ---------------------------------------------------------------------------
// Environment guards
// ---------------------------------------------------------------------------

function backend(): Storage | null {
  try {
    if (typeof localStorage === 'undefined') return null;
    return localStorage;
  } catch {
    return null;
  }
}

/** True when persistence is actually available (false under SSR / tests / blocked storage). */
export function storageAvailable(): boolean {
  return backend() !== null;
}

// ---------------------------------------------------------------------------
// Cache + pub/sub
// ---------------------------------------------------------------------------

const cache = new Map<StoreName, unknown>();
const listeners = new Map<StoreName, Set<() => void>>();

function emit(name: StoreName): void {
  const set = listeners.get(name);
  if (!set) return;
  for (const listener of [...set]) {
    try {
      listener();
    } catch {
      /* a broken subscriber must not break the write */
    }
  }
}

/**
 * Subscribe to writes on a store. Returns an unsubscribe function.
 * Fires after the value has already been persisted and cached.
 */
export function subscribeToStore(name: StoreName, listener: () => void): () => void {
  let set = listeners.get(name);
  if (!set) {
    set = new Set();
    listeners.set(name, set);
  }
  set.add(listener);
  return () => {
    set.delete(listener);
  };
}

/** Drop the memoised value for a store (or all stores) and notify subscribers. */
export function invalidateStore(name?: StoreName): void {
  if (name) {
    cache.delete(name);
    emit(name);
    return;
  }
  cache.clear();
  for (const store of ALL_STORES) emit(store);
}

// Cross-tab / cross-window sync.
if (typeof window !== 'undefined') {
  window.addEventListener('storage', (event) => {
    if (!event.key) {
      invalidateStore();
      return;
    }
    if (!event.key.startsWith(STORAGE_PREFIX)) return;
    const name = event.key.slice(STORAGE_PREFIX.length) as StoreName;
    if (ALL_STORES.includes(name)) invalidateStore(name);
  });
}

// ---------------------------------------------------------------------------
// Read / write
// ---------------------------------------------------------------------------

/** Cached in place of a store that is absent or unparseable. */
const MISSING = Symbol('missing');

function readBackend(name: StoreName): unknown {
  const store = backend();
  if (!store) return MISSING;
  try {
    const raw = store.getItem(storageKey(name));
    if (raw === null) return MISSING;
    const parsed: unknown = JSON.parse(raw);
    return parsed === null || parsed === undefined ? MISSING : parsed;
  } catch {
    return MISSING;
  }
}

/**
 * Read a store, falling back to `fallback` when it is missing or unparseable.
 *
 * The returned value is cached, so repeated calls give the *same reference*
 * until the next write. Do not mutate it. A missing store caches as missing,
 * never as one caller's fallback: `storeSize` reads with `null`, and that must
 * not leak to a hook that expects `[]`. Pass a stable fallback (a module
 * constant) to `useStore`, or the snapshot changes on every render.
 */
export function getStore<T>(name: StoreName, fallback: T): T {
  if (!cache.has(name)) cache.set(name, readBackend(name));
  const value = cache.get(name);
  return value === MISSING ? fallback : (value as T);
}

/**
 * Overwrite a store and notify subscribers.
 * Returns false when persistence failed (quota, private mode, …); the in-memory
 * cache is updated either way so the current session stays consistent.
 */
export function setStore<T>(name: StoreName, value: T): boolean {
  cache.set(name, value);
  let ok = false;
  const store = backend();
  if (store) {
    try {
      store.setItem(storageKey(name), JSON.stringify(value));
      ok = true;
    } catch {
      ok = false;
    }
  }
  emit(name);
  return ok;
}

/** Read-modify-write in one step. Returns the new value. */
export function updateStore<T>(name: StoreName, fallback: T, fn: (current: T) => T): T {
  const next = fn(getStore(name, fallback));
  setStore(name, next);
  return next;
}

/**
 * Append a record to an array store, dropping the oldest entries once the cap
 * is exceeded. Returns the new array (newest last).
 */
export function appendToStore<T>(name: StoreName, record: T, cap: number = LOG_CAP): T[] {
  return updateStore<T[]>(name, [], (current) => {
    const list = Array.isArray(current) ? current : [];
    const next = [...list, record];
    return next.length > cap ? next.slice(next.length - cap) : next;
  });
}

/** Remove a store entirely (it will read back as its fallback). */
export function clearStore(name: StoreName): void {
  cache.delete(name);
  const store = backend();
  if (store) {
    try {
      store.removeItem(storageKey(name));
    } catch {
      /* ignore */
    }
  }
  emit(name);
}

/** Remove every store this app owns. */
export function clearAllStores(): void {
  for (const name of ALL_STORES) clearStore(name);
}

/** Number of records in a store (array length, object key count, or 1). */
export function storeSize(name: StoreName): number {
  const value = getStore<unknown>(name, null);
  if (value === null || value === undefined) return 0;
  if (Array.isArray(value)) return value.length;
  if (typeof value === 'object') return Object.keys(value as object).length;
  return 1;
}

/** Everything this app has persisted, as a plain object (for export/backup). */
export function exportAll(): Record<string, unknown> {
  const out: Record<string, unknown> = { __version: STORAGE_PREFIX };
  for (const name of ALL_STORES) out[name] = getStore<unknown>(name, null);
  return out;
}

/**
 * Write a backup produced by {@link exportAll} back into localStorage.
 *
 * Each store present in the backup with a non-null value REPLACES the current
 * one; stores the backup does not mention are left alone. Unknown keys (and the
 * `__version` marker) are ignored, so a hand-trimmed backup still restores.
 *
 * Throws when the input is not an object — callers should surface that to the
 * user rather than silently wiping anything.
 */
export function importAll(backup: unknown): StoreName[] {
  if (backup === null || typeof backup !== 'object' || Array.isArray(backup)) {
    throw new Error('Backup must be a JSON object.');
  }
  const source = backup as Record<string, unknown>;
  const restored: StoreName[] = [];
  for (const name of ALL_STORES) {
    const value = source[name];
    if (value === undefined || value === null) continue;
    setStore(name, value);
    restored.push(name);
  }
  if (restored.length === 0) {
    throw new Error('No recognisable 3BLD stores in that backup.');
  }
  return restored;
}

// ---------------------------------------------------------------------------
// React binding
// ---------------------------------------------------------------------------

/**
 * Subscribe a component to a store. Re-renders on every write to that store,
 * from anywhere in the app (or another tab).
 *
 * `fallback` is returned whenever the store is missing; keep it a stable reference.
 */
export function useStore<T>(name: StoreName, fallback: T): T {
  const subscribe = useCallback(
    (onChange: () => void) => subscribeToStore(name, onChange),
    [name],
  );
  const getSnapshot = useCallback(() => getStore(name, fallback), [name, fallback]);
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}

// ---------------------------------------------------------------------------
// Record helpers
// ---------------------------------------------------------------------------

/** A fresh record id. Uses `crypto.randomUUID()` where available. */
export function newId(): string {
  try {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
      return crypto.randomUUID();
    }
  } catch {
    /* fall through */
  }
  return `id-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

/** Current time as an ISO 8601 string. */
export function nowIso(): string {
  return new Date().toISOString();
}

/**
 * Attach `id` and `timestamp` to a record that does not have them yet.
 * Anything the caller already supplied wins.
 */
export function stamp<T extends object>(
  record: T & { id?: string; timestamp?: string },
): T & { id: string; timestamp: string } {
  return {
    ...record,
    id: record.id ?? newId(),
    timestamp: record.timestamp ?? nowIso(),
  };
}
