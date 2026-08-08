/**
 * =============================================================================
 * Drill keyboard handling
 * =============================================================================
 *
 * One window-level `keydown` listener per drill, with the rules every drill in
 * this app must share:
 *
 * - **Escape exits.** Always, no confirmation.
 * - **`?` opens help.** Not `h` — see the handler below.
 * - **Typing never triggers shortcuts.** While an `<input>`, `<textarea>`,
 *   `<select>` or `contenteditable` element has focus, no key reaches the
 *   drill handler. This is critical: pair drills have free-text answers and a
 *   stray `r` must type an `r`, not restart the rep. (Escape blurs the field
 *   instead of exiting, so one press gets you out of the box and the next
 *   press leaves the drill.)
 * - **No autorepeat.** Holding a key fires once. Set `allowRepeat` to opt out.
 *
 * ```tsx
 * useDrillKeys({
 *   onKey: (e) => { if (e.key === ' ') { e.preventDefault(); next(); } },
 *   onExit: () => navigate('/'),
 * });
 * ```
 */

import { useEffect, useRef } from 'react';
import type { RefObject } from 'react';

/** True when the event target is a field the user is typing into. */
export function isTextEntryTarget(target: EventTarget | null): boolean {
  if (!target || !(target instanceof HTMLElement)) return false;
  if (target.isContentEditable) return true;
  const tag = target.tagName;
  if (tag === 'TEXTAREA' || tag === 'SELECT') return true;
  if (tag === 'INPUT') {
    const type = (target as HTMLInputElement).type;
    // Buttons and checkboxes are not text entry — space/enter should still work.
    return !['button', 'submit', 'reset', 'checkbox', 'radio', 'range', 'file'].includes(type);
  }
  return false;
}

/** Options for {@link useDrillKeys}. */
export interface DrillKeyOptions {
  /**
   * Called for every key the hook did not consume itself. Call
   * `event.preventDefault()` for anything you handle (notably Space, which
   * would otherwise scroll).
   */
  onKey?: (event: KeyboardEvent) => void;
  /** Escape. Defaults to a no-op; `DrillShell` wires this to "back to home". */
  onExit?: () => void;
  /** `?`. Defaults to a no-op; `DrillShell` wires this to its help modal. */
  onHelp?: () => void;
  /** Turn the listener off entirely (e.g. while a modal is open). Default true. */
  enabled?: boolean;
  /** Let keys through while a text field is focused. Default false. */
  allowInInput?: boolean;
  /** Let held keys fire repeatedly. Default false. */
  allowRepeat?: boolean;
  /**
   * Let the hook handle Escape / `?` itself. Default true. Set false when the
   * drill wants those keys raw (rare).
   */
  handleReserved?: boolean;
}

/**
 * Register the drill's keyboard handling for as long as the component is
 * mounted. Safe to use in several components at once; each gets its own
 * listener.
 */
export function useDrillKeys(options: DrillKeyOptions): void {
  const {
    onKey,
    onExit,
    onHelp,
    enabled = true,
    allowInInput = false,
    allowRepeat = false,
    handleReserved = true,
  } = options;

  // Keep the callbacks in a ref so changing them does not re-bind the listener
  // (which would otherwise churn on every render of a drill).
  const handlers = useRef({ onKey, onExit, onHelp });
  handlers.current = { onKey, onExit, onHelp };

  const flags = useRef({ allowInInput, allowRepeat, handleReserved });
  flags.current = { allowInInput, allowRepeat, handleReserved };

  useEffect(() => {
    if (!enabled || typeof window === 'undefined') return;

    const onKeyDown = (event: KeyboardEvent) => {
      const { allowInInput: inInput, allowRepeat: repeat, handleReserved: reserved } =
        flags.current;

      if (event.repeat && !repeat) return;

      const typing = isTextEntryTarget(event.target);
      if (typing && !inInput) {
        // One escape hatch: Escape leaves the field so the next press can exit.
        if (event.key === 'Escape' && event.target instanceof HTMLElement) {
          event.target.blur();
          event.preventDefault();
        }
        return;
      }

      // Never steal browser/OS chords (⌘R, ctrl+T, …).
      if (event.metaKey || event.ctrlKey || event.altKey) return;

      if (reserved) {
        if (event.key === 'Escape') {
          event.preventDefault();
          handlers.current.onExit?.();
          return;
        }
        // `?` ONLY. `h` is a Speffz letter, and in a 3BLD app every drill that
        // takes an answer takes it as a letter — binding `h` to help means the
        // one letter of the alphabet you can never answer with. A drill can opt
        // out of this handler entirely (`handleReserved: false`), but that only
        // silences its own listener: `DrillShell` binds one too, so the letter
        // has to be free here or it is not free anywhere.
        if (event.key === '?') {
          event.preventDefault();
          handlers.current.onHelp?.();
          return;
        }
      }

      handlers.current.onKey?.(event);
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [enabled]);
}

/**
 * Focus an element on mount (and blur whatever had focus), so window-level key
 * handling works without the user clicking first. `DrillShell` does this for
 * you; use it directly only in custom chrome.
 */
export function useAutoFocus<T extends HTMLElement>(
  ref: RefObject<T | null>,
  enabled = true,
): void {
  useEffect(() => {
    if (!enabled) return;
    const active = document.activeElement;
    if (active instanceof HTMLElement && isTextEntryTarget(active)) return;
    ref.current?.focus({ preventScroll: true });
  }, [ref, enabled]);
}
