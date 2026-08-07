/**
 * =============================================================================
 * Hash router
 * =============================================================================
 *
 * A ~100-line dependency-free router. URLs look like:
 *
 *     #/sticker-recognition?type=corner&weak=1
 *     #/pair-recall?letters=A-L&count=30
 *     #/settings
 *
 * The path segment is the trainer id from `src/trainers/registry.ts`
 * (`'/'` = home, `'/settings'` = settings page).
 *
 * -----------------------------------------------------------------------------
 * QUERY PARAMETER CONTRACT — trainers must read these names, and deep links
 * from the analytics/weakness views will produce them:
 *
 *   type    'corner' | 'edge' | 'mixed'   which pieces to drill
 *   letters 'A-L' | 'ANQS' | 'A,N,Q'      restrict the letter pool
 *   weak    '1'                           weak-weighted / weak-only session
 *   count   number                        how many reps in the session
 *
 * Use the `param*` helpers below rather than parsing by hand, so every trainer
 * interprets a link the same way.
 */

import { useCallback, useSyncExternalStore } from 'react';
import type { SpeffzLetter } from '../cube';
import { ALL_LETTERS, isSpeffzLetter } from '../cube';

/** Home route path. */
export const HOME_PATH = '/';
/** Settings route path. */
export const SETTINGS_PATH = '/settings';

/** A parsed location. */
export interface Route {
  /** Always starts with `/` and has no trailing slash (except the bare `/`). */
  path: string;
  /** Query parameters after `?`. Empty when there are none. */
  params: URLSearchParams;
  /** The raw hash this was parsed from, without the leading `#`. */
  raw: string;
}

/** Anything acceptable as query input for {@link navigate}. */
export type ParamsInit =
  | URLSearchParams
  | Record<string, string | number | boolean | null | undefined>
  | undefined;

// ---------------------------------------------------------------------------
// Parsing / building
// ---------------------------------------------------------------------------

function normalizePath(path: string): string {
  let p = path.trim();
  if (!p.startsWith('/')) p = `/${p}`;
  if (p.length > 1 && p.endsWith('/')) p = p.slice(0, -1);
  return p;
}

/**
 * Parse a `location.hash` (with or without the leading `#`) into a route.
 * Anything unparseable degrades to the home route rather than throwing.
 */
export function parseHash(hash: string): Route {
  const raw = (hash ?? '').replace(/^#/, '');
  if (raw === '') return { path: HOME_PATH, params: new URLSearchParams(), raw };
  const qIndex = raw.indexOf('?');
  const pathPart = qIndex === -1 ? raw : raw.slice(0, qIndex);
  const queryPart = qIndex === -1 ? '' : raw.slice(qIndex + 1);
  let params: URLSearchParams;
  try {
    params = new URLSearchParams(queryPart);
  } catch {
    params = new URLSearchParams();
  }
  return { path: normalizePath(decodeURIComponent(pathPart)), params, raw };
}

function toSearchParams(init: ParamsInit): URLSearchParams {
  if (!init) return new URLSearchParams();
  if (init instanceof URLSearchParams) return init;
  const out = new URLSearchParams();
  for (const [key, value] of Object.entries(init)) {
    if (value === null || value === undefined || value === false) continue;
    out.set(key, value === true ? '1' : String(value));
  }
  return out;
}

/** Build the hash string (including `#`) for a path + params. */
export function buildHash(path: string, params?: ParamsInit): string {
  const query = toSearchParams(params).toString();
  return `#${normalizePath(path)}${query ? `?${query}` : ''}`;
}

/** The route path for a trainer id. */
export function trainerPath(id: string): string {
  return normalizePath(id);
}

// ---------------------------------------------------------------------------
// Navigation
// ---------------------------------------------------------------------------

/**
 * Go to a route.
 *
 * ```ts
 * navigate('/sticker-recognition', { type: 'corner', weak: true });
 * navigate('/');                                  // home
 * navigate('/settings', undefined, { replace: true });
 * ```
 */
export function navigate(
  path: string,
  params?: ParamsInit,
  options: { replace?: boolean } = {},
): void {
  const hash = buildHash(path, params);
  if (typeof window === 'undefined') return;
  if (options.replace) {
    const url = `${window.location.pathname}${window.location.search}${hash}`;
    window.history.replaceState(null, '', url);
    window.dispatchEvent(new HashChangeEvent('hashchange'));
    return;
  }
  if (window.location.hash === hash) {
    // Same hash: no `hashchange` would fire, so notify manually.
    window.dispatchEvent(new HashChangeEvent('hashchange'));
    return;
  }
  window.location.hash = hash;
}

/** Shorthand for `navigate('/')`. */
export function navigateHome(): void {
  navigate(HOME_PATH);
}

// ---------------------------------------------------------------------------
// React binding
// ---------------------------------------------------------------------------

function subscribe(onChange: () => void): () => void {
  if (typeof window === 'undefined') return () => {};
  window.addEventListener('hashchange', onChange);
  window.addEventListener('popstate', onChange);
  return () => {
    window.removeEventListener('hashchange', onChange);
    window.removeEventListener('popstate', onChange);
  };
}

let cachedRaw: string | null = null;
let cachedRoute: Route = { path: HOME_PATH, params: new URLSearchParams(), raw: '' };

function currentRoute(): Route {
  const raw = typeof window === 'undefined' ? '' : window.location.hash.replace(/^#/, '');
  if (raw !== cachedRaw) {
    cachedRaw = raw;
    cachedRoute = parseHash(raw);
  }
  return cachedRoute;
}

/**
 * The current route. Re-renders on every navigation.
 * The returned object is stable while the hash is unchanged.
 */
export function useRoute(): Route {
  return useSyncExternalStore(subscribe, currentRoute, currentRoute);
}

/** A single query parameter of the current route (`null` when absent). */
export function useRouteParam(name: string): string | null {
  const route = useRoute();
  return route.params.get(name);
}

/** A `navigate` bound with `useCallback`, for use in event handlers. */
export function useNavigate(): typeof navigate {
  return useCallback(navigate, []);
}

// ---------------------------------------------------------------------------
// Query parameter helpers — the shared interpretation of the contract above
// ---------------------------------------------------------------------------

/** What a trainer should drill. `'mixed'` means corners and edges together. */
export type DrillPieceType = 'corner' | 'edge' | 'mixed';

/**
 * `?type=corner|edge|mixed`. Anything else (including absent) yields `fallback`.
 */
export function paramPieceType(
  params: URLSearchParams,
  fallback: DrillPieceType = 'corner',
): DrillPieceType {
  const raw = (params.get('type') ?? '').toLowerCase();
  if (raw === 'corner' || raw === 'corners') return 'corner';
  if (raw === 'edge' || raw === 'edges') return 'edge';
  if (raw === 'mixed' || raw === 'both' || raw === 'all') return 'mixed';
  return fallback;
}

/**
 * `?letters=...` — the letter pool for a session.
 *
 * Accepts, in any combination, separated by commas/spaces or run together:
 * - ranges:   `A-L`  (inclusive, in Speffz order)
 * - lists:    `A,N,Q` or `A N Q`
 * - runs:     `ANQS`
 *
 * Returns the letters in Speffz order with duplicates removed, or `null` when
 * the parameter is absent or contains nothing usable (meaning "all 24").
 */
export function parseLetterPool(raw: string | null | undefined): SpeffzLetter[] | null {
  if (!raw) return null;
  const text = raw.toUpperCase();
  const picked = new Set<SpeffzLetter>();

  // Ranges first, then whatever single letters remain.
  const rangeRe = /([A-X])\s*-\s*([A-X])/g;
  let match: RegExpExecArray | null;
  let rest = text;
  while ((match = rangeRe.exec(text)) !== null) {
    const from = ALL_LETTERS.indexOf(match[1] as SpeffzLetter);
    const to = ALL_LETTERS.indexOf(match[2] as SpeffzLetter);
    const [lo, hi] = from <= to ? [from, to] : [to, from];
    for (let i = lo; i <= hi; i++) picked.add(ALL_LETTERS[i]);
    rest = rest.replace(match[0], ' ');
  }
  for (const ch of rest) {
    if (isSpeffzLetter(ch)) picked.add(ch);
  }

  if (picked.size === 0) return null;
  return ALL_LETTERS.filter((l) => picked.has(l));
}

/** `?letters=...` from a route's params. `null` means "no restriction". */
export function paramLetters(params: URLSearchParams): SpeffzLetter[] | null {
  return parseLetterPool(params.get('letters'));
}

/** A boolean flag such as `?weak=1`. True for `1`, `true`, `yes`, `on`, or a bare `?weak`. */
export function paramFlag(params: URLSearchParams, name: string): boolean {
  if (!params.has(name)) return false;
  const raw = (params.get(name) ?? '').toLowerCase();
  return raw === '' || raw === '1' || raw === 'true' || raw === 'yes' || raw === 'on';
}

/** `?weak=1` — run a weak-weighted session. */
export function paramWeak(params: URLSearchParams): boolean {
  return paramFlag(params, 'weak');
}

/** `?count=N`, clamped to a positive integer. Falls back when absent or junk. */
export function paramCount(params: URLSearchParams, fallback: number): number {
  const raw = params.get('count');
  if (raw === null) return fallback;
  const n = Number.parseInt(raw, 10);
  if (!Number.isFinite(n) || n <= 0) return fallback;
  return n;
}

/** Any numeric parameter, with a fallback. */
export function paramNumber(
  params: URLSearchParams,
  name: string,
  fallback: number,
): number {
  const raw = params.get(name);
  if (raw === null) return fallback;
  const n = Number(raw);
  return Number.isFinite(n) ? n : fallback;
}
