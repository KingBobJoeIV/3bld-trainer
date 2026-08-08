/**
 * =============================================================================
 * Help
 * =============================================================================
 *
 * One global modal, opened with `?` from anywhere. It always lists the
 * app-wide shortcuts, and appends whatever the active drill has registered.
 *
 * A trainer publishes its own shortcut list with {@link useRegisterShortcuts}:
 *
 * ```tsx
 * useRegisterShortcuts('Sticker recognition', [
 *   { keys: 'A–X',   label: 'Answer with that letter' },
 *   { keys: 'Space', label: 'Skip this sticker' },
 * ]);
 * ```
 *
 * `DrillShell` does this for you when you pass it a `shortcuts` prop, so most
 * trainers never touch the hook directly.
 */

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import type { ReactNode } from 'react';
import { Keycap } from './Keycap';

/** One line of the shortcut reference. */
export interface ShortcutHint {
  /** One key or a list of alternatives: `'Space'`, `['R', 'Enter']`, `'A–X'`. */
  keys: string | string[];
  /** What it does. */
  label: ReactNode;
}

/** The shortcuts every screen honours. */
export const GLOBAL_SHORTCUTS: ShortcutHint[] = [
  { keys: 'Space', label: 'Start / stop the current rep' },
  { keys: 'Enter', label: 'Submit an answer' },
  { keys: 'Escape', label: 'Exit the drill, back to the menu' },
  { keys: 'R', label: 'Retry / new rep' },
  { keys: 'W', label: 'Mark the current item weak' },
  { keys: '?', label: 'Show this help' },
];

interface HelpContextValue {
  open: boolean;
  setOpen: (open: boolean) => void;
  toggle: () => void;
  sections: HelpSection[];
  register: (section: HelpSection) => () => void;
}

/** A titled block of shortcuts contributed by the active screen. */
export interface HelpSection {
  id: string;
  title: string;
  shortcuts: ShortcutHint[];
}

const HelpContext = createContext<HelpContextValue | null>(null);

/**
 * Wrap the app once. Provides the open/close state and collects the shortcut
 * sections that mounted screens register.
 */
export function HelpProvider({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const [sections, setSections] = useState<HelpSection[]>([]);

  const register = useCallback((section: HelpSection) => {
    setSections((prev) => [...prev.filter((s) => s.id !== section.id), section]);
    return () => setSections((prev) => prev.filter((s) => s.id !== section.id));
  }, []);

  const value = useMemo<HelpContextValue>(
    () => ({ open, setOpen, toggle: () => setOpen((o) => !o), sections, register }),
    [open, sections, register],
  );

  return <HelpContext.Provider value={value}>{children}</HelpContext.Provider>;
}

/**
 * Control the global help modal from anywhere inside {@link HelpProvider}.
 * Returns a no-op shim outside a provider so components stay testable.
 */
export function useHelp(): Omit<HelpContextValue, 'register'> {
  const ctx = useContext(HelpContext);
  const fallback = useMemo(
    () => ({ open: false, setOpen: () => {}, toggle: () => {}, sections: [] as HelpSection[] }),
    [],
  );
  return ctx ?? fallback;
}

/**
 * Publish a shortcut list for as long as the calling component is mounted.
 * `title` names the section in the modal.
 */
export function useRegisterShortcuts(title: string, shortcuts: ShortcutHint[]): void {
  const ctx = useContext(HelpContext);
  const register = ctx?.register;
  const latest = useRef(shortcuts);
  latest.current = shortcuts;
  // Fingerprint the keys so a fresh array literal each render does not
  // re-register (labels may be arbitrary nodes and are not compared).
  const fingerprint = shortcuts
    .map((s) => (Array.isArray(s.keys) ? s.keys.join('/') : s.keys))
    .join('|');

  useEffect(() => {
    if (!register) return;
    return register({ id: title, title, shortcuts: latest.current });
  }, [register, title, fingerprint]);
}

// ---------------------------------------------------------------------------
// Presentation
// ---------------------------------------------------------------------------

function KeyList({ keys }: { keys: string | string[] }) {
  const list = Array.isArray(keys) ? keys : [keys];
  return (
    <span className="help__keys">
      {list.map((k, i) => (
        <span key={k + i}>
          {i > 0 ? <span className="help__or">or</span> : null}
          <Keycap>{k}</Keycap>
        </span>
      ))}
    </span>
  );
}

function ShortcutList({ shortcuts }: { shortcuts: ShortcutHint[] }) {
  return (
    <dl className="help__list">
      {shortcuts.map((s, i) => (
        <div className="help__row" key={i}>
          <dt>
            <KeyList keys={s.keys} />
          </dt>
          <dd>{s.label}</dd>
        </div>
      ))}
    </dl>
  );
}

export interface HelpModalProps {
  /** Controlled open state. Omit to follow the {@link HelpProvider} state. */
  open?: boolean;
  /** Called on Escape, backdrop click or the close button. */
  onClose?: () => void;
  title?: string;
  /** Extra shortcuts to show above the registered sections. */
  shortcuts?: ShortcutHint[];
  /** Heading for `shortcuts`. */
  sectionTitle?: string;
  /** Free-form content appended at the bottom. */
  children?: ReactNode;
}

/**
 * The shortcut reference. Render once near the app root; it shows itself when
 * the help state is open.
 */
export function HelpModal({
  open: openProp,
  onClose,
  title = 'Keyboard shortcuts',
  shortcuts,
  sectionTitle = 'This drill',
  children,
}: HelpModalProps) {
  const help = useHelp();
  const open = openProp ?? help.open;
  const close = useCallback(() => {
    onClose?.();
    help.setOpen(false);
  }, [onClose, help]);

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      // Escape and `?` close it; `h` is a Speffz letter and is never a command.
      if (event.key === 'Escape' || event.key === '?') {
        event.preventDefault();
        event.stopPropagation();
        close();
      }
    };
    // Capture phase so this wins over any drill-level handler.
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [open, close]);

  if (!open) return null;

  return (
    <div className="modal" role="dialog" aria-modal="true" aria-label={title}>
      <div className="modal__backdrop" onClick={close} />
      <div className="modal__panel">
        <div className="modal__head">
          <h2>{title}</h2>
          <button type="button" className="btn btn--ghost" onClick={close}>
            Close <Keycap small>Esc</Keycap>
          </button>
        </div>

        <h3 className="help__section">Everywhere</h3>
        <ShortcutList shortcuts={GLOBAL_SHORTCUTS} />

        {shortcuts && shortcuts.length > 0 ? (
          <>
            <h3 className="help__section">{sectionTitle}</h3>
            <ShortcutList shortcuts={shortcuts} />
          </>
        ) : null}

        {help.sections.map((section) => (
          <div key={section.id}>
            <h3 className="help__section">{section.title}</h3>
            <ShortcutList shortcuts={section.shortcuts} />
          </div>
        ))}

        {children}
      </div>
    </div>
  );
}

export default HelpModal;
