/**
 * Session-scoped persistence for the weakness plan.
 *
 * The plan must survive leaving this screen to run a drill and coming back —
 * but it must NOT survive closing the tab, because tomorrow's weaknesses are
 * not today's. That is exactly `sessionStorage`, which is separate from the
 * app's `localStorage` stores (`src/storage`) and is never touched by them.
 *
 * Everything here degrades to "no saved plan" rather than throwing: private
 * mode, a quota error or a hand-mangled value all just mean a fresh plan.
 */

import type { PlanItemKind, SessionPlan } from './plan';

/** Where an item is in its lifecycle. */
export type ItemState = 'pending' | 'started' | 'done';

/** A plan plus its per-item progress. */
export interface StoredSession {
  plan: SessionPlan;
  state: Partial<Record<PlanItemKind, ItemState>>;
}

const KEY = '3bld:weakness-plan:v1';

function backend(): Storage | null {
  try {
    if (typeof sessionStorage === 'undefined') return null;
    return sessionStorage;
  } catch {
    return null;
  }
}

function looksLikeSession(value: unknown): value is StoredSession {
  if (typeof value !== 'object' || value === null) return false;
  const s = value as Partial<StoredSession>;
  if (typeof s.plan !== 'object' || s.plan === null) return false;
  if (!Array.isArray(s.plan.items)) return false;
  return typeof s.state === 'object' && s.state !== null;
}

/** The saved session, or `null` when there is none (or it is unusable). */
export function loadSession(): StoredSession | null {
  const store = backend();
  if (!store) return null;
  try {
    const raw = store.getItem(KEY);
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    return looksLikeSession(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

/** Persist the session. Failures are silent — the in-memory plan still works. */
export function saveSession(session: StoredSession): void {
  const store = backend();
  if (!store) return;
  try {
    store.setItem(KEY, JSON.stringify(session));
  } catch {
    /* out of quota / blocked: the session simply will not survive a reload */
  }
}

/** Forget the saved session. */
export function clearSession(): void {
  const store = backend();
  if (!store) return;
  try {
    store.removeItem(KEY);
  } catch {
    /* ignore */
  }
}

/** A brand-new session with every item pending. */
export function freshSession(plan: SessionPlan): StoredSession {
  return { plan, state: {} };
}

/** The state of one item, defaulting to `'pending'`. */
export function stateOf(session: StoredSession, kind: PlanItemKind): ItemState {
  return session.state[kind] ?? 'pending';
}

/**
 * Anything the user launched is finished once they are back here.
 *
 * This is the whole "mark done on return" mechanism: clicking Start stamps
 * `'started'` and navigates away, which unmounts the screen; coming back
 * remounts it and this promotes those items to `'done'`. Returns the same
 * object when nothing changed, so callers can skip a write.
 */
export function promoteStarted(session: StoredSession): StoredSession {
  const started = Object.entries(session.state).filter(([, v]) => v === 'started');
  if (started.length === 0) return session;
  const next = { ...session.state };
  for (const [kind] of started) next[kind as PlanItemKind] = 'done';
  return { ...session, state: next };
}

/** Set one item's state. */
export function withItemState(
  session: StoredSession,
  kind: PlanItemKind,
  state: ItemState,
): StoredSession {
  return { ...session, state: { ...session.state, [kind]: state } };
}

/** How many items are finished. */
export function doneCount(session: StoredSession): number {
  return session.plan.items.filter((i) => stateOf(session, i.kind) === 'done').length;
}
