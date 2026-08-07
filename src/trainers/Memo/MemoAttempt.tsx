/**
 * =============================================================================
 * MemoAttempt — one memo attempt, start to result
 * =============================================================================
 *
 * The state machine every memo mode shares:
 *
 *   idle → memo → (retention delay) → recall → result
 *
 * Nothing about the cube is visible outside the memo phase: pressing Space to
 * finish memorising removes the scramble text and the cube in the same render,
 * before the delay screen appears.
 *
 * The parent owns the `DrillShell`, the scramble supply and the logging; this
 * component owns the clock, the phases and the result rendering. `Memo/`,
 * `Sub30/` and `AccuracySets/` differ only in what they put in `resultBanner`
 * and what they do in `onGraded` / `onNext`.
 *
 * ACCIDENTAL-KEYPRESS SAFETY
 * --------------------------
 * Every phase transition stamps a guard time; a Space arriving within 150ms of
 * a transition is ignored. Without it, one long Space press on the result
 * screen would start the next attempt AND immediately end its memo.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { KeyboardEvent as ReactKeyboardEvent, ReactNode } from 'react';
import { Cube3D, Keycap, TimerDisplay, useDrillKeys, useElapsed, useTimer } from '../../components';
import type { DrillTimer } from '../../components';
import { formatMs, formatPercent } from '../../analytics';
import { stickerToPieceName } from '../../cube';
import type { SpeffzLetter, TraceResult } from '../../cube';
import type { AttemptResult, PreparedAttempt, Section, SectionResult } from './engine';
import {
  bufferWarning,
  buildAttemptResult,
  formatAttemptLine,
  formatCycles,
  formatPairs,
  gradeAttempt,
  sectionsOf,
  targetsOf,
  traceOf,
} from './engine';
import { SequenceDiff } from './SequenceDiff';
import './memo.css';

/** How long after a phase change a Space press is ignored. */
export const PHASE_GUARD_MS = 150;

/** Where an attempt currently is. */
export type AttemptPhase = 'idle' | 'memo' | 'delay' | 'recall' | 'result';

/** `'A'` + corners -> `"UBL (A)"`. */
export function bufferName(letter: SpeffzLetter, section: Section): string {
  return `${stickerToPieceName(letter, section)} (${letter})`;
}

/** `"Corners from UBL (A)"`. */
export function sectionFieldLabel(section: Section, buffer: SpeffzLetter): string {
  const noun = section === 'corner' ? 'Corners' : 'Edges';
  return `${noun} from ${bufferName(buffer, section)}`;
}

export interface MemoAttemptProps {
  /** The scramble and its traces. A new object identity starts a fresh attempt. */
  attempt: PreparedAttempt;
  retentionDelaySec: number;
  /** Full scope only: let the user mark the corner→edge handover with E/Tab. */
  splitMarking?: boolean;
  /** Show the computed targets faintly during memo (settings.debugMode). */
  debugMode?: boolean;
  /** Goal time in seconds; the timer turns red past it. Never auto-stops. */
  targetTimeSec?: number | null;
  /** Fired exactly once per attempt, the moment it is graded. */
  onGraded: (result: AttemptResult) => void;
  /** Space on the result screen. */
  onNext: () => void;
  /** `R` on the result screen — usually toggles a review of the same scramble. */
  onReplay?: () => void;
  /** Hint shown next to `R` when `onReplay` is set. */
  replayLabel?: string;
  /** Extra keys for the parent while the result screen is showing (e.g. `D`). */
  onResultKey?: (event: KeyboardEvent) => void;
  /** Headline on the idle screen. Defaults to "Press Space to start". */
  idleTitle?: ReactNode;
  /** Sub-line on the idle screen (progress, running median…). */
  idleSub?: ReactNode;
  /** Banner at the top of the result screen. */
  resultBanner?: ReactNode;
  /** Extra content under the result stats (ladder progress, set progress…). */
  resultExtra?: ReactNode;
  /** Hint text for Space on the result screen. Default "next attempt". */
  nextLabel?: string;
  /** Told about every phase change, so the shell can adjust its stats. */
  onPhaseChange?: (phase: AttemptPhase) => void;
}

// ---------------------------------------------------------------------------
// Timer with a goal
// ---------------------------------------------------------------------------

function GoalTimer({ timer, targetSec }: { timer: DrillTimer; targetSec?: number | null }) {
  // Own subscription, own re-render: nothing else in the attempt redraws while
  // the clock runs.
  const elapsed = useElapsed(timer, 10);
  const over = typeof targetSec === 'number' && targetSec > 0 && elapsed > targetSec * 1000;
  return (
    <div className={['ma__timer', over ? 'is-over' : ''].filter(Boolean).join(' ')}>
      <TimerDisplay timer={timer} size="lg" decimals={1} />
      {typeof targetSec === 'number' && targetSec > 0 ? (
        <span className="ma__timertarget">target {targetSec}s</span>
      ) : null}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Result pieces
// ---------------------------------------------------------------------------

function SectionPanel({
  result,
  buffer,
  trace,
}: {
  result: SectionResult;
  buffer: SpeffzLetter;
  trace: TraceResult | null;
}) {
  const warning = bufferWarning(result.section, trace);
  return (
    <section className="ma__section">
      <header className="ma__sectionhead">
        <span className="ma__sectiontitle">{sectionFieldLabel(result.section, buffer)}</span>
        <span
          className={`mono tone-${result.grade.perfect ? 'good' : result.grade.accuracy >= 0.75 ? 'warn' : 'bad'}`}
        >
          {formatPercent(result.grade.accuracy)} · {result.grade.correctCount}/
          {result.grade.totalCount}
        </span>
      </header>

      <SequenceDiff
        cells={result.cells}
        emptyNote="Nothing to recall — every piece of this type was already solved."
      />

      <div className="ma__meta">
        <span>
          correct memo <b className="ma__pairs">{formatPairs(result.correct) || '—'}</b>
        </span>
        {trace ? (
          <span>
            cycles <b>{formatCycles(trace) || '—'}</b>
          </span>
        ) : null}
        {trace ? (
          <span>
            breaks <b>{trace.cycleBreaks}</b>
          </span>
        ) : null}
        {trace?.parity ? <span className="tone-warn">parity</span> : null}
      </div>

      {warning ? <p className="ma__warn">{warning}</p> : null}
    </section>
  );
}

// ---------------------------------------------------------------------------
// The attempt
// ---------------------------------------------------------------------------

export function MemoAttempt({
  attempt,
  retentionDelaySec,
  splitMarking = true,
  debugMode = false,
  targetTimeSec = null,
  onGraded,
  onNext,
  onReplay,
  replayLabel = 'review this scramble',
  onResultKey,
  idleTitle,
  idleSub,
  resultBanner,
  resultExtra,
  nextLabel = 'next attempt',
  onPhaseChange,
}: MemoAttemptProps) {
  const timer = useTimer();
  const [phase, setPhase] = useState<AttemptPhase>('idle');
  const [cornerLapMs, setCornerLapMs] = useState<number | null>(null);
  const [remaining, setRemaining] = useState(retentionDelaySec);
  const [cornerInput, setCornerInput] = useState('');
  const [edgeInput, setEdgeInput] = useState('');
  const [result, setResult] = useState<AttemptResult | null>(null);

  const guardRef = useRef(0);
  const rootRef = useRef<HTMLDivElement>(null);
  const cornerRef = useRef<HTMLInputElement>(null);
  const edgeRef = useRef<HTMLInputElement>(null);
  const totalRef = useRef(0);

  const sections = useMemo(() => sectionsOf(attempt.scope), [attempt.scope]);
  const isFull = attempt.scope === 'full';
  const canSplit = isFull && splitMarking;

  const go = useCallback(
    (next: AttemptPhase) => {
      guardRef.current = performance.now();
      setPhase(next);
      onPhaseChange?.(next);
    },
    [onPhaseChange],
  );

  const guarded = useCallback(() => performance.now() - guardRef.current >= PHASE_GUARD_MS, []);

  // A new attempt object means a fresh run.
  useEffect(() => {
    timer.reset();
    setCornerLapMs(null);
    setCornerInput('');
    setEdgeInput('');
    setResult(null);
    setRemaining(retentionDelaySec);
    totalRef.current = 0;
    guardRef.current = performance.now();
    setPhase('idle');
    onPhaseChange?.('idle');
    // `timer` methods are stable; only a new attempt should re-run this.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [attempt]);

  // Keep the window-level keys working without a click, and get focus out of
  // the recall field the moment the result appears.
  useEffect(() => {
    if (phase === 'recall') {
      const first = sections[0] === 'corner' ? cornerRef.current : edgeRef.current;
      first?.focus();
      first?.select();
      return;
    }
    const active = document.activeElement;
    if (active instanceof HTMLElement) active.blur();
    rootRef.current?.focus({ preventScroll: true });
  }, [phase, sections]);

  // Retention countdown. One state write per second, on a blank screen.
  useEffect(() => {
    if (phase !== 'delay') return;
    if (retentionDelaySec <= 0) {
      go('recall');
      return;
    }
    const endsAt = performance.now() + retentionDelaySec * 1000;
    setRemaining(retentionDelaySec);
    const id = window.setInterval(() => {
      const left = Math.ceil((endsAt - performance.now()) / 1000);
      if (left <= 0) {
        window.clearInterval(id);
        go('recall');
        return;
      }
      setRemaining(left);
    }, 250);
    return () => window.clearInterval(id);
  }, [phase, retentionDelaySec, go]);

  const startMemo = useCallback(() => {
    setCornerLapMs(null);
    timer.start();
    go('memo');
  }, [timer, go]);

  const finishMemo = useCallback(() => {
    totalRef.current = timer.stop();
    go(retentionDelaySec > 0 ? 'delay' : 'recall');
  }, [timer, retentionDelaySec, go]);

  const markCorners = useCallback(() => {
    if (!canSplit || cornerLapMs !== null) return;
    setCornerLapMs(timer.getElapsedMs());
  }, [canSplit, cornerLapMs, timer]);

  const submit = useCallback(() => {
    const grade = gradeAttempt(attempt, { corner: cornerInput, edge: edgeInput });
    const built = buildAttemptResult(attempt, grade, {
      totalMemoTimeMs: totalRef.current,
      cornerLapMs,
      retentionDelaySec,
    });
    setResult(built);
    onGraded(built);
    go('result');
  }, [attempt, cornerInput, edgeInput, cornerLapMs, retentionDelaySec, onGraded, go]);

  // --- keyboard ------------------------------------------------------------

  const onKey = useCallback(
    (event: KeyboardEvent) => {
      const key = event.key;

      if (phase === 'idle') {
        if (key === ' ' || key === 'Enter') {
          event.preventDefault();
          if (guarded()) startMemo();
        }
        return;
      }

      if (phase === 'memo') {
        if (key === ' ' || key === 'Enter') {
          event.preventDefault();
          if (guarded()) finishMemo();
          return;
        }
        if (canSplit && (key === 'e' || key === 'E' || key === 'Tab')) {
          event.preventDefault();
          markCorners();
        }
        return;
      }

      if (phase === 'delay') {
        if (key === 's' || key === 'S') {
          event.preventDefault();
          go('recall');
        }
        return;
      }

      // Only reached if the user clicked away from the recall fields — while
      // one is focused, `useDrillKeys` never forwards anything here.
      if (phase === 'recall') {
        if (key === 'Enter') {
          event.preventDefault();
          submit();
        } else if (key.length === 1) {
          const first = sections[0] === 'corner' ? cornerRef.current : edgeRef.current;
          first?.focus();
        }
        return;
      }

      if (phase === 'result') {
        if (key === ' ') {
          event.preventDefault();
          if (guarded()) onNext();
          return;
        }
        if ((key === 'r' || key === 'R') && onReplay) {
          event.preventDefault();
          onReplay();
          return;
        }
        onResultKey?.(event);
      }
    },
    [
      phase,
      guarded,
      startMemo,
      finishMemo,
      canSplit,
      markCorners,
      go,
      onNext,
      onReplay,
      onResultKey,
      submit,
      sections,
    ],
  );

  useDrillKeys({ onKey, handleReserved: false });

  const onFieldKeyDown = useCallback(
    (event: ReactKeyboardEvent<HTMLInputElement>, section: Section) => {
      if (event.key !== 'Enter') return;
      event.preventDefault();
      const last = sections[sections.length - 1];
      if (section !== last) {
        edgeRef.current?.focus();
        edgeRef.current?.select();
        return;
      }
      submit();
    },
    [sections, submit],
  );

  // --- render --------------------------------------------------------------

  return (
    <div className="ma" ref={rootRef} tabIndex={-1}>
      {phase === 'idle' ? (
        <div className="ma__idle">
          <div className="ma__idletitle">{idleTitle ?? 'Press Space to start'}</div>
          {idleSub ? <div className="ma__idlesub">{idleSub}</div> : null}
          <div className="ma__hint">
            <Keycap small>Space</Keycap> reveal scramble and start the clock
          </div>
        </div>
      ) : null}

      {phase === 'memo' ? (
        <>
          <GoalTimer timer={timer} targetSec={targetTimeSec} />
          <div className="ma__scramble">{attempt.scramble}</div>
          {/* Arrow keys are deliberately unbound in this phase, so the cube can
              own them: a piece straddling the two views is hard to read at a
              fixed angle. */}
          <Cube3D facelets={attempt.facelets} size={168} label="Scrambled cube" keyboardRotate />
          {cornerLapMs !== null ? (
            <div className="ma__mark">corners marked: {formatMs(cornerLapMs, 1)}</div>
          ) : null}
          <div className="ma__hint">
            <Keycap small>Space</Keycap> memo complete
            {canSplit && cornerLapMs === null ? (
              <>
                <Keycap small>E</Keycap> mark corners → edges
              </>
            ) : null}
          </div>
          {debugMode ? (
            <div className="ma__debug">
              {sections.map((s) => (
                <div key={s}>
                  {s}: {formatPairs(targetsOf(attempt, s)) || '—'}
                </div>
              ))}
            </div>
          ) : null}
        </>
      ) : null}

      {phase === 'delay' ? (
        <div className="ma__delay">
          <div className="ma__count">{remaining}</div>
          <div className="ma__idlesub">recall in {remaining}s…</div>
          <div className="ma__hint">
            <Keycap small>S</Keycap> skip the wait
          </div>
        </div>
      ) : null}

      {phase === 'recall' ? (
        <div className="ma__fields">
          {sections.map((section) => (
            <label className="ma__field" key={section}>
              <span className="ma__fieldlabel">
                {sectionFieldLabel(
                  section,
                  section === 'corner' ? attempt.cornerBuffer : attempt.edgeBuffer,
                )}
              </span>
              <input
                ref={section === 'corner' ? cornerRef : edgeRef}
                className="input ma__input"
                value={section === 'corner' ? cornerInput : edgeInput}
                onChange={(e) =>
                  section === 'corner' ? setCornerInput(e.target.value) : setEdgeInput(e.target.value)
                }
                onKeyDown={(e) => onFieldKeyDown(e, section)}
                autoComplete="off"
                autoCorrect="off"
                spellCheck={false}
                placeholder="letters, spaces fine"
              />
            </label>
          ))}
          <div className="ma__hint">
            <Keycap small>Enter</Keycap>
            {sections.length > 1 ? 'next field, then submit' : 'submit'}
          </div>
        </div>
      ) : null}

      {phase === 'result' && result ? (
        <div className="ma__result">
          {resultBanner}
          <div className="ma__line">{formatAttemptLine(result)}</div>

          {result.grade.sections.map((s) => (
            <SectionPanel
              key={s.section}
              result={s}
              buffer={s.section === 'corner' ? attempt.cornerBuffer : attempt.edgeBuffer}
              trace={traceOf(attempt, s.section)}
            />
          ))}

          <div className="ma__meta">
            <span>
              memo <b>{formatMs(result.totalMemoTimeMs, 1)}</b>
            </span>
            {result.secondsPerTarget !== null ? (
              <span>
                per target <b>{result.secondsPerTarget.toFixed(2)}s</b>
              </span>
            ) : null}
            <span>
              targets <b>{result.targetCount}</b>
            </span>
            <span>
              delay <b>{result.retentionDelaySec}s</b>
            </span>
            {result.cornerMemoTimeMs === null && isFull ? (
              <span className="faint">split not marked</span>
            ) : null}
          </div>

          {result.errors.length > 0 ? (
            <ul className="ma__errors">
              {result.errors.map((e, i) => (
                <li key={i}>{e}</li>
              ))}
            </ul>
          ) : (
            <p className="tone-good">Perfect recall.</p>
          )}

          {resultExtra}

          <div className="ma__hint">
            <Keycap small>Space</Keycap> {nextLabel}
            {onReplay ? (
              <>
                <Keycap small>R</Keycap> {replayLabel}
              </>
            ) : null}
          </div>
          <div className="ma__debug">{result.scramble}</div>
        </div>
      ) : null}
    </div>
  );
}

export default MemoAttempt;
