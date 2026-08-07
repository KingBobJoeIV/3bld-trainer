/**
 * =============================================================================
 * Drill chrome
 * =============================================================================
 *
 * Every trainer renders inside this. It supplies:
 *
 * - the title bar and a back button,
 * - a stats slot on the right (rep count, accuracy, average, timer),
 * - Escape-to-exit (no confirmation) and `?`-for-help, working immediately
 *   without the user clicking anything,
 * - the footer hint line listing the drill's own shortcuts,
 * - registration of those shortcuts with the global help modal.
 *
 * ```tsx
 * export default function StickerRecognition() {
 *   const [reps, setReps] = useState(0);
 *   useDrillKeys({ onKey: handleKey });          // your own keys
 *   return (
 *     <DrillShell
 *       title="Sticker recognition"
 *       stats={<StatBar items={[{ label: 'reps', value: reps }]} />}
 *       shortcuts={[{ keys: 'A–X', label: 'Answer' }, { keys: 'Space', label: 'Skip' }]}
 *     >
 *       <BigPrompt>{letter}</BigPrompt>
 *     </DrillShell>
 *   );
 * }
 * ```
 *
 * `DrillShell` does NOT handle your drill keys — use `useDrillKeys` for those.
 * It only guarantees Escape and `?`.
 */

import { useCallback, useEffect, useRef } from 'react';
import type { ReactNode } from 'react';
import { navigateHome } from '../app/router';
import { Keycap } from './Keycap';
import type { ShortcutHint } from './HelpModal';
import { useHelp, useRegisterShortcuts } from './HelpModal';
import { useAutoFocus, useDrillKeys } from './useDrillKeys';

export interface DrillShellProps {
  /** Drill name, shown in the title bar and used as the help section heading. */
  title: string;
  /** One line under the title (mode, letter pool, session length…). */
  subtitle?: ReactNode;
  /** The drill itself. */
  children: ReactNode;
  /** Top-bar right slot — usually a `<StatBar>` and/or `<TimerDisplay>`. */
  stats?: ReactNode;
  /**
   * Escape / back button. Defaults to returning to the home menu.
   * Exit is never confirmed — drills are cheap to restart.
   */
  onExit?: () => void;
  /** Shown in the footer hint line and in the help modal. */
  shortcuts?: ShortcutHint[];
  /** Extra footer content, right-aligned (e.g. a session progress bar). */
  footer?: ReactNode;
  /** Turn off the built-in Escape/`?` handling (very rare). */
  keysEnabled?: boolean;
  className?: string;
}

const NO_SHORTCUTS: ShortcutHint[] = [];

function HintLine({ shortcuts }: { shortcuts: ShortcutHint[] }) {
  return (
    <div className="drill__hints">
      {shortcuts.map((s, i) => {
        const keys = Array.isArray(s.keys) ? s.keys : [s.keys];
        return (
          <span className="drill__hint" key={i}>
            {keys.map((k, j) => (
              <Keycap small key={k + j}>
                {k}
              </Keycap>
            ))}
            <span className="drill__hintlabel">{s.label}</span>
          </span>
        );
      })}
      <span className="drill__hint">
        <Keycap small>Esc</Keycap>
        <span className="drill__hintlabel">exit</span>
      </span>
      <span className="drill__hint">
        <Keycap small>?</Keycap>
        <span className="drill__hintlabel">help</span>
      </span>
    </div>
  );
}

/** The chrome every drill runs inside. */
export function DrillShell({
  title,
  subtitle,
  children,
  stats,
  onExit,
  shortcuts = NO_SHORTCUTS,
  footer,
  keysEnabled = true,
  className,
}: DrillShellProps) {
  const rootRef = useRef<HTMLDivElement>(null);
  const help = useHelp();

  const exit = useCallback(() => {
    if (onExit) onExit();
    else navigateHome();
  }, [onExit]);

  const openHelp = useCallback(() => help.setOpen(true), [help]);

  // Escape + `?` only; the drill owns everything else via its own useDrillKeys.
  useDrillKeys({ onExit: exit, onHelp: openHelp, enabled: keysEnabled && !help.open });

  // Focus the shell so window-level key handling works without a click.
  useAutoFocus(rootRef);
  useRegisterShortcuts(title, shortcuts);

  // Keep the document title in step with the active drill.
  useEffect(() => {
    const previous = document.title;
    document.title = `${title} · 3BLD`;
    return () => {
      document.title = previous;
    };
  }, [title]);

  return (
    <div
      className={['drill', className].filter(Boolean).join(' ')}
      ref={rootRef}
      tabIndex={-1}
    >
      <header className="drill__bar">
        <div className="drill__id">
          <button type="button" className="btn btn--ghost drill__back" onClick={exit}>
            ← Menu
          </button>
          <div>
            <h1 className="drill__title">{title}</h1>
            {subtitle ? <p className="drill__subtitle">{subtitle}</p> : null}
          </div>
        </div>
        <div className="drill__stats">{stats}</div>
      </header>

      <main className="drill__body">{children}</main>

      <footer className="drill__foot">
        <HintLine shortcuts={shortcuts} />
        {footer ? <div className="drill__footextra">{footer}</div> : null}
      </footer>
    </div>
  );
}

export default DrillShell;
