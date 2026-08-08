/**
 * =============================================================================
 * Tracing drill
 * =============================================================================
 *
 * Scramble in, target sequence out. No memo, no recall delay — just the raw
 * cycle-following skill, timed.
 *
 * TWO INPUT STYLES
 * ----------------
 * - BATCH: type the whole sequence and press Enter. One time for the section.
 * - ONE AT A TIME: every A–X keydown is a target, recorded the instant it
 *   lands. This is the interesting one — the per-target gaps show exactly which
 *   stickers you hesitate on.
 *
 * KEYS ARE LETTERS, AND ONLY LETTERS, DURING ENTRY
 * ------------------------------------------------
 * In one-at-a-time entry every A–X key means its target and nothing else. `R`
 * is a target, not "retry"; `H` is a target, not "help". Because `DrillShell`
 * binds `h`/`?` itself, its key handling is switched OFF for the duration of an
 * entry phase and Escape/`?` are re-implemented here — `?` is not a letter, so
 * it stays safe, and Escape still exits. Retry, next round and every other
 * command live only on screens where nothing is being typed.
 *
 * GRADING CONVENTION
 * ------------------
 * The drill grades against the app's canonical trace, which breaks into the
 * lowest unsolved Speffz letter. That is a legitimate convention rather than
 * the only one, and the result screen says so.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { KeyboardEvent as ReactKeyboardEvent } from 'react';
import {
  Cube3D,
  DrillShell,
  Keycap,
  StatBar,
  TimerDisplay,
  useDrillKeys,
  useHelp,
  useTimer,
} from '../../components';
import { formatMs, formatPercent, secPerTarget, traceBand } from '../../analytics';
import { isSpeffzLetter } from '../../cube';
import type { PieceType, SpeffzLetter } from '../../cube';
import { appendTraceLog, useSettings } from '../../storage';
import type { TraceScope } from '../../storage';
import { navigateHome, paramCount, paramPieceType, useRoute } from '../../app/router';
import type { AttemptGrade, PreparedAttempt, Section } from '../Memo/engine';
import {
  bufferWarning,
  formatCycles,
  formatPairs,
  gradeAttempt,
  prepareAttempt,
  scopeLabel,
  sectionsOf,
  traceOf,
} from '../Memo/engine';
import { sectionFieldLabel } from '../Memo/MemoAttempt';
import { SequenceDiff } from '../Memo/SequenceDiff';
import { CYCLE_BREAK_HINT } from '../Memo/ReviewPanel';
import '../Memo/memo.css';
import './tracing.css';
import type { TargetSample, TraceRoundStat, TypedSequence } from './traceInput';
import {
  appendLetter,
  backspace,
  perTargetMs,
  samplesOf,
  sequenceText,
  slowestTargets,
  startSequence,
  summarizeTraceSession,
} from './traceInput';

type InputStyle = 'batch' | 'stream';
type Phase = 'config' | 'round' | 'result' | 'summary';

const SCOPES: TraceScope[] = ['corner', 'edge', 'full'];

/** A round that has been graded. */
interface RoundResult {
  attempt: PreparedAttempt;
  grade: AttemptGrade;
  totalTimeMs: number;
  perTargetMs: number[] | null;
  samples: TargetSample[];
  answerText: string;
  cycleBreaks: number;
  targetCount: number;
}

export function Tracing() {
  const route = useRoute();
  const settings = useSettings();
  const help = useHelp();
  const timer = useTimer();

  const [scope, setScope] = useState<TraceScope>(() => {
    const t = paramPieceType(route.params, 'mixed');
    return t === 'mixed' ? 'full' : t;
  });
  const [inputStyle, setInputStyle] = useState<InputStyle>('stream');
  const [roundCount, setRoundCount] = useState(() => paramCount(route.params, 5));
  const [reveal, setReveal] = useState(settings.revealTraceAfter);

  const [phase, setPhase] = useState<Phase>('config');
  const [attempt, setAttempt] = useState<PreparedAttempt | null>(null);
  const [section, setSection] = useState<Section>('corner');
  const [cornerText, setCornerText] = useState('');
  const [edgeText, setEdgeText] = useState('');
  const [cornerSeq, setCornerSeq] = useState<TypedSequence>(() => startSequence(0));
  const [edgeSeq, setEdgeSeq] = useState<TypedSequence>(() => startSequence(0));
  const [result, setResult] = useState<RoundResult | null>(null);
  const [history, setHistory] = useState<RoundResult[]>([]);

  const cornerRef = useRef<HTMLInputElement>(null);
  const edgeRef = useRef<HTMLInputElement>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const guardRef = useRef(0);

  const sections = useMemo(
    () => sectionsOf(scope === 'full' ? 'full' : scope),
    [scope],
  );
  const isStreamEntry = phase === 'round' && inputStyle === 'stream';

  // --- round lifecycle -----------------------------------------------------

  const beginRound = useCallback(
    (reuse?: PreparedAttempt) => {
      const next =
        reuse ??
        prepareAttempt({
          scope,
          cornerBuffer: settings.cornerBuffer,
          edgeBuffer: settings.edgeBuffer,
        });
      const first = sections[0];
      setAttempt(next);
      setSection(first);
      setCornerText('');
      setEdgeText('');
      setResult(null);
      timer.start();
      const now = performance.now();
      setCornerSeq(startSequence(now));
      setEdgeSeq(startSequence(now));
      guardRef.current = now;
      setPhase('round');
    },
    [scope, settings.cornerBuffer, settings.edgeBuffer, sections, timer],
  );

  const start = useCallback(() => {
    setHistory([]);
    beginRound();
  }, [beginRound]);

  const grade = useCallback(
    (corner: string, edge: string, seqs: { corner: TypedSequence; edge: TypedSequence } | null) => {
      if (!attempt) return;
      const totalTimeMs = timer.stop();
      const graded = gradeAttempt(attempt, { corner, edge });

      const samples: TargetSample[] = seqs
        ? [
            ...(sections.includes('corner') ? samplesOf(seqs.corner, 'corner') : []),
            ...(sections.includes('edge') ? samplesOf(seqs.edge, 'edge') : []),
          ]
        : [];

      const perTarget = seqs
        ? [
            ...(sections.includes('corner') ? perTargetMs(seqs.corner) : []),
            ...(sections.includes('edge') ? perTargetMs(seqs.edge) : []),
          ]
        : null;

      const cycleBreaks =
        (attempt.corner?.cycleBreaks ?? 0) + (attempt.edge?.cycleBreaks ?? 0);
      const answerText = graded.sections.map((s) => s.answer.join('')).join('');

      const round: RoundResult = {
        attempt,
        grade: graded,
        totalTimeMs,
        perTargetMs: perTarget,
        samples,
        answerText,
        cycleBreaks,
        targetCount: attempt.targetCount,
      };

      appendTraceLog({
        scramble: attempt.scramble,
        pieceType: scope,
        targets: attempt.cornerTargets.join('') + attempt.edgeTargets.join(''),
        cornerTargets: attempt.cornerTargets.join(''),
        edgeTargets: attempt.edgeTargets.join(''),
        answer: answerText,
        correct: graded.perfect,
        accuracy: graded.accuracy,
        totalTimeMs,
        ...(perTarget ? { perTargetMs: perTarget } : {}),
        targetCount: attempt.targetCount,
        cycleBreaks,
      });

      setResult(round);
      setHistory((h) => [...h, round]);
      guardRef.current = performance.now();
      setPhase('result');
    },
    [attempt, timer, sections, scope],
  );

  const nextRound = useCallback(() => {
    if (history.length >= roundCount) {
      guardRef.current = performance.now();
      setPhase('summary');
      return;
    }
    beginRound();
  }, [history.length, roundCount, beginRound]);

  const retrySame = useCallback(() => {
    if (result) beginRound(result.attempt);
  }, [result, beginRound]);

  // Keep window-level keys alive without a click, and put the caret where the
  // current section expects it.
  useEffect(() => {
    if (phase === 'round' && inputStyle === 'batch') {
      const field = section === 'corner' ? cornerRef.current : edgeRef.current;
      field?.focus();
      return;
    }
    const active = document.activeElement;
    if (active instanceof HTMLElement) active.blur();
    rootRef.current?.focus({ preventScroll: true });
  }, [phase, inputStyle, section]);

  // --- keyboard ------------------------------------------------------------

  const guarded = useCallback(() => performance.now() - guardRef.current >= 150, []);

  const finishSection = useCallback(() => {
    const last = sections[sections.length - 1];
    if (section !== last) {
      setSection('edge');
      return;
    }
    grade(sequenceText(cornerSeq), sequenceText(edgeSeq), { corner: cornerSeq, edge: edgeSeq });
  }, [sections, section, cornerSeq, edgeSeq, grade]);

  const onKey = useCallback(
    (event: KeyboardEvent) => {
      // ------------------------------------------------------------------
      // ONE-AT-A-TIME ENTRY: letters are targets and nothing else.
      // ------------------------------------------------------------------
      if (isStreamEntry) {
        const key = event.key;
        if (key === 'Escape') {
          event.preventDefault();
          navigateHome();
          return;
        }
        if (key === '?') {
          event.preventDefault();
          help.setOpen(true);
          return;
        }
        if (key === 'Backspace') {
          event.preventDefault();
          if (section === 'corner') setCornerSeq((s) => backspace(s));
          else setEdgeSeq((s) => backspace(s));
          return;
        }
        if (key === 'Enter') {
          event.preventDefault();
          finishSection();
          return;
        }
        if (key.length === 1) {
          const letter = key.toUpperCase();
          if (isSpeffzLetter(letter)) {
            event.preventDefault();
            const at = performance.now();
            if (section === 'corner') setCornerSeq((s) => appendLetter(s, letter, at));
            else setEdgeSeq((s) => appendLetter(s, letter, at));
          }
        }
        return; // nothing else is a command while letters are being typed
      }

      if (phase === 'config') {
        if (event.key === ' ' || event.key === 'Enter') {
          event.preventDefault();
          start();
          return;
        }
        if (event.key === '1' || event.key === '2' || event.key === '3') {
          event.preventDefault();
          setScope(SCOPES[Number(event.key) - 1]);
          return;
        }
        if (event.key === 'i' || event.key === 'I') {
          event.preventDefault();
          setInputStyle((s) => (s === 'batch' ? 'stream' : 'batch'));
          return;
        }
        if (event.key === 'v' || event.key === 'V') {
          event.preventDefault();
          setReveal((v) => !v);
          return;
        }
        if (event.key === '[') {
          event.preventDefault();
          setRoundCount((n) => Math.max(1, n - 1));
          return;
        }
        if (event.key === ']') {
          event.preventDefault();
          setRoundCount((n) => Math.min(50, n + 1));
        }
        return;
      }

      if (phase === 'result') {
        if (event.key === ' ') {
          event.preventDefault();
          if (guarded()) nextRound();
          return;
        }
        if (event.key === 'r' || event.key === 'R') {
          event.preventDefault();
          if (guarded()) retrySame();
        }
        return;
      }

      if (phase === 'summary') {
        if (event.key === ' ' || event.key === 'r' || event.key === 'R') {
          event.preventDefault();
          if (guarded()) start();
        }
      }
      // phase === 'round' with batch input: every key belongs to the text field,
      // so this is only reached if the user clicked away from it. Put the caret
      // back rather than treating the keystroke as a command.
      if (phase === 'round') {
        event.preventDefault();
        if (event.key === 'Enter' && section === sections[sections.length - 1]) {
          grade(cornerText, edgeText, null);
        } else if (event.key === 'Enter') {
          setSection('edge');
          edgeRef.current?.focus();
        } else if (event.key.length === 1) {
          (section === 'corner' ? cornerRef.current : edgeRef.current)?.focus();
        }
      }
    },
    [
      isStreamEntry,
      phase,
      section,
      sections,
      finishSection,
      help,
      start,
      guarded,
      nextRound,
      retrySame,
      grade,
      cornerText,
      edgeText,
    ],
  );

  useDrillKeys({ onKey, handleReserved: false });

  const onFieldKeyDown = useCallback(
    (event: ReactKeyboardEvent<HTMLInputElement>, field: Section) => {
      if (event.key !== 'Enter') return;
      event.preventDefault();
      const last = sections[sections.length - 1];
      if (field !== last) {
        setSection('edge');
        edgeRef.current?.focus();
        return;
      }
      grade(cornerText, edgeText, null);
    },
    [sections, cornerText, edgeText, grade],
  );

  // --- derived -------------------------------------------------------------

  const roundStats: TraceRoundStat[] = useMemo(
    () =>
      history.map((r) => ({
        correct: r.grade.perfect,
        accuracy: r.grade.accuracy,
        targetCount: r.targetCount,
        totalTimeMs: r.totalTimeMs,
      })),
    [history],
  );
  const session = useMemo(() => summarizeTraceSession(roundStats), [roundStats]);
  const allSamples = useMemo(() => history.flatMap((r) => r.samples), [history]);

  const statBar = (
    <StatBar
      align="right"
      items={[
        { label: 'round', value: `${Math.min(history.length + (phase === 'summary' ? 0 : 1), roundCount)}/${roundCount}` },
        { label: 'perfect', value: `${session.perfect}/${session.rounds}` },
        {
          label: 'accuracy',
          value: session.rounds ? formatPercent(session.accuracy) : '–',
          tone: session.rounds && session.accuracy >= 0.9 ? 'good' : 'default',
        },
        {
          // Seconds PER TARGET, not targets per second: it is the number the
          // benchmark is written in, and the one that compares against a
          // single sticker rep. 10 targets in 8s = 0.80.
          label: 's/target',
          value: session.meanTargetsPerSec
            ? `${(1 / session.meanTargetsPerSec).toFixed(2)}`
            : '–',
        },
      ]}
    >
      {phase === 'round' ? <TimerDisplay timer={timer} size="md" decimals={1} /> : null}
    </StatBar>
  );

  const shortcuts =
    phase === 'config'
      ? [
          { keys: ['1', '2', '3'], label: 'scope' },
          { keys: 'I', label: 'input style' },
          { keys: 'V', label: 'reveal after' },
          { keys: ['[', ']'], label: 'rounds' },
          { keys: 'Space', label: 'start' },
        ]
      : phase === 'round'
        ? inputStyle === 'stream'
          ? [
              { keys: 'A–X', label: 'type a target' },
              { keys: 'Backspace', label: 'undo last' },
              { keys: 'Enter', label: 'finish section' },
            ]
          : [{ keys: 'Enter', label: 'next field / submit' }]
        : phase === 'result'
          ? [
              { keys: 'Space', label: 'next round' },
              { keys: 'R', label: 'retry this scramble' },
            ]
          : [{ keys: ['Space', 'R'], label: 'new session' }];

  return (
    <DrillShell
      title="Tracing"
      subtitle={
        phase === 'config'
          ? 'Scramble in, target sequence out.'
          : `${scopeLabel(scope)} · ${inputStyle === 'stream' ? 'one at a time' : 'batch'} · corners from ${settings.cornerBuffer}, edges from ${settings.edgeBuffer}`
      }
      stats={phase === 'config' ? undefined : statBar}
      shortcuts={shortcuts}
      // Letters must reach the drill untouched during one-at-a-time entry, so
      // the shell's own `h`/`?`/Escape handling steps aside; `onKey` above
      // re-implements Escape and `?`.
      keysEnabled={!isStreamEntry}
    >
      <div className="tr" ref={rootRef} tabIndex={-1}>
        {phase === 'config' ? (
          <ConfigPanel
            scope={scope}
            setScope={setScope}
            inputStyle={inputStyle}
            setInputStyle={setInputStyle}
            roundCount={roundCount}
            setRoundCount={setRoundCount}
            reveal={reveal}
            setReveal={setReveal}
            onStart={start}
          />
        ) : null}

        {phase === 'round' && attempt ? (
          <>
            <div className="tr__scramble">{attempt.scramble}</div>
            {/* Arrow keys are deliberately unbound during a round — letters are
                targets, arrows are nothing — so the cube can own them. Tracing a
                piece that straddles the two views needs a different angle. */}
            <Cube3D facelets={attempt.facelets} size={168} label="Scrambled cube" keyboardRotate />

            {inputStyle === 'batch' ? (
              <div className="tr__fields">
                {sections.map((s) => (
                  <label className="tr__field" key={s}>
                    <span className="tr__fieldlabel">
                      {sectionFieldLabel(
                        s,
                        s === 'corner' ? attempt.cornerBuffer : attempt.edgeBuffer,
                      )}
                    </span>
                    <input
                      ref={s === 'corner' ? cornerRef : edgeRef}
                      className="input tr__input"
                      value={s === 'corner' ? cornerText : edgeText}
                      onChange={(e) =>
                        s === 'corner' ? setCornerText(e.target.value) : setEdgeText(e.target.value)
                      }
                      onFocus={() => setSection(s)}
                      onKeyDown={(e) => onFieldKeyDown(e, s)}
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
            ) : (
              <div className="tr__stream">
                <span className="tr__streamlabel">
                  {sectionFieldLabel(
                    section,
                    section === 'corner' ? attempt.cornerBuffer : attempt.edgeBuffer,
                  )}
                </span>
                <StreamView seq={section === 'corner' ? cornerSeq : edgeSeq} />
                <div className="ma__hint">
                  <Keycap small>A–X</Keycap> target
                  <Keycap small>Backspace</Keycap> undo
                  <Keycap small>Enter</Keycap>
                  {section === sections[sections.length - 1] ? 'grade' : 'switch to edges'}
                </div>
              </div>
            )}
          </>
        ) : null}

        {phase === 'result' && result ? (
          <RoundResultView result={result} reveal={reveal} />
        ) : null}

        {phase === 'summary' ? (
          <SessionSummary
            session={session}
            slow={slowestTargets(allSamples, 6)}
            hadStream={inputStyle === 'stream'}
          />
        ) : null}
      </div>
    </DrillShell>
  );
}

// ---------------------------------------------------------------------------
// Sub-views
// ---------------------------------------------------------------------------

function StreamView({ seq }: { seq: TypedSequence }) {
  if (seq.letters.length === 0) {
    return (
      <div className="tr__typed tr__typed--empty">
        Type each target as you trace it — every key lands immediately.
      </div>
    );
  }
  return (
    <div className="tr__typed">
      {seq.letters.join('')}
      <span className="tr__caret">▌</span>
    </div>
  );
}

function LatencyList({
  letters,
  deltas,
  pieceType,
}: {
  letters: readonly SpeffzLetter[];
  deltas: readonly number[];
  pieceType: PieceType;
}) {
  if (letters.length === 0) return null;
  const max = Math.max(...deltas, 1);
  // "Slow" is relative to this section: anything half again the median.
  const sorted = [...deltas].sort((a, b) => a - b);
  const median = sorted[Math.floor(sorted.length / 2)] || 1;
  const slowAt = median * 1.5;

  return (
    <div className="tr__lat">
      {letters.map((letter, i) => (
        <div
          className={['tr__latrow', deltas[i] >= slowAt ? 'is-slow' : ''].filter(Boolean).join(' ')}
          key={i}
          title={`${pieceType} ${letter}: ${formatMs(deltas[i])}`}
        >
          <span className="tr__latletter">{letter}</span>
          <span className="dim">{formatMs(deltas[i])}</span>
          <span className="tr__latbar" style={{ width: `${(deltas[i] / max) * 100}%` }} />
        </div>
      ))}
    </div>
  );
}

function RoundResultView({ result, reveal }: { result: RoundResult; reveal: boolean }) {
  const { attempt, grade } = result;
  // The pace that matters is per target and covers the whole trace: finding
  // the next piece, reading it, recognising the letter, moving your eyes on.
  const pace = secPerTarget(result.targetCount, result.totalTimeMs);
  const parity = Boolean(attempt.corner?.parity || attempt.edge?.parity);

  // Per-target times are stored corner-first; split them back for display.
  const cornerCount = attempt.cornerTargets.length;
  const typedCornerCount = grade.sections.find((s) => s.section === 'corner')?.answer.length ?? 0;

  return (
    <div className="tr__result">
      <div className={`ma__banner ma__banner--${grade.perfect ? 'good' : 'bad'}`}>
        {grade.perfect
          ? `Correct — ${result.targetCount} targets in ${formatMs(result.totalTimeMs, 1)}`
          : `${formatPercent(grade.accuracy)} — ${result.grade.errors.length} mistake${result.grade.errors.length === 1 ? '' : 's'}`}
      </div>

      <div className="ma__meta" style={{ justifyContent: 'center' }}>
        <span>
          time <b>{formatMs(result.totalTimeMs, 1)}</b>
        </span>
        <span>
          targets <b>{result.targetCount}</b>
        </span>
        <span title={pace ? traceBand(pace).blurb : undefined}>
          s/target <b>{pace ? pace.toFixed(2) : '–'}</b>
          {pace ? (
            <span className={`tr__band tr__band--${traceBand(pace).id}`}>
              {traceBand(pace).label}
            </span>
          ) : null}
        </span>
        <span>
          cycle breaks <b>{result.cycleBreaks}</b>
        </span>
        {parity ? <span className="tone-warn">parity</span> : null}
      </div>

      {grade.sections.map((s) => {
        const trace = traceOf(attempt, s.section);
        const warning = bufferWarning(s.section, trace);
        return (
          <section className="ma__section" key={s.section}>
            <header className="ma__sectionhead">
              <span className="ma__sectiontitle">
                {sectionFieldLabel(
                  s.section,
                  s.section === 'corner' ? attempt.cornerBuffer : attempt.edgeBuffer,
                )}
              </span>
              <span className={`mono tone-${s.grade.perfect ? 'good' : 'bad'}`}>
                {formatPercent(s.grade.accuracy)} · {s.grade.correctCount}/{s.grade.totalCount}
              </span>
            </header>

            <SequenceDiff
              cells={s.cells}
              emptyNote="Nothing to trace — every piece of this type was already solved."
            />

            {reveal ? (
              <div className="ma__meta">
                <span>
                  correct <b className="ma__pairs">{formatPairs(s.correct) || '—'}</b>
                </span>
                {trace ? (
                  <span>
                    cycles <b className="ma__pairs">{formatCycles(trace) || '—'}</b>
                  </span>
                ) : null}
                {trace && trace.cycles.length > 1 ? (
                  <span className="faint">· = new cycle</span>
                ) : null}
              </div>
            ) : null}

            {warning ? <p className="ma__warn">{warning}</p> : null}

            {result.perTargetMs ? (
              <LatencyList
                letters={s.answer}
                deltas={
                  s.section === 'corner'
                    ? result.perTargetMs.slice(0, typedCornerCount)
                    : result.perTargetMs.slice(typedCornerCount)
                }
                pieceType={s.section}
              />
            ) : null}
          </section>
        );
      })}

      {grade.errors.length > 0 ? (
        <ul className="ma__errors">
          {grade.errors.map((e, i) => (
            <li key={i}>{e}</li>
          ))}
        </ul>
      ) : null}

      {reveal ? (
        <p className="faint" style={{ fontSize: '0.82rem' }}>
          {CYCLE_BREAK_HINT}
        </p>
      ) : null}

      <div className="ma__hint">
        <Keycap small>Space</Keycap> next round
        <Keycap small>R</Keycap> retry this scramble
      </div>
      <p className="faint mono" style={{ fontSize: '0.78rem', textAlign: 'center' }}>
        {attempt.scramble}
        {cornerCount === 0 && attempt.scope !== 'edge' ? ' · corners already solved' : ''}
      </p>
    </div>
  );
}

function SessionSummary({
  session,
  slow,
  hadStream,
}: {
  session: ReturnType<typeof summarizeTraceSession>;
  slow: ReturnType<typeof slowestTargets>;
  hadStream: boolean;
}) {
  return (
    <div className="tr__summary">
      <h2 className="panel__title">Session</h2>
      <div className="tr__grid">
        <Tile value={String(session.rounds)} label="rounds" />
        <Tile
          value={`${session.perfect}/${session.rounds}`}
          label="perfect"
          tone={session.perfect === session.rounds ? 'tone-good' : undefined}
        />
        <Tile value={formatPercent(session.accuracy)} label="accuracy" />
        <Tile
          value={session.meanTargetsPerSec ? (1 / session.meanTargetsPerSec).toFixed(2) : '–'}
          label="mean s/target"
          tone={
            session.meanTargetsPerSec && 1 / session.meanTargetsPerSec <= 1
              ? 'tone-good'
              : undefined
          }
        />
        <Tile value={formatMs(session.meanTimeMs, 1)} label="mean time" />
        <Tile value={String(session.totalTargets)} label="targets traced" />
      </div>

      {hadStream && slow.length > 0 ? (
        <section className="ma__section" style={{ width: '100%' }}>
          <span className="ma__sectiontitle">Slowest targets</span>
          <div className="tr__lat">
            {slow.map((t) => (
              <div className="tr__latrow is-slow" key={`${t.pieceType}:${t.letter}`}>
                <span className="tr__latletter">{t.letter}</span>
                <span className="dim">{formatMs(t.meanMs)}</span>
                <span className="dim">
                  {t.pieceType} · {t.count} time{t.count === 1 ? '' : 's'} · worst{' '}
                  {formatMs(t.maxMs)}
                </span>
              </div>
            ))}
          </div>
          <p className="faint" style={{ fontSize: '0.82rem' }}>
            The same letter is a different sticker for corners and edges, so the two are counted
            separately.
          </p>
        </section>
      ) : null}

      <div className="ma__hint">
        <Keycap small>Space</Keycap> new session
        <Keycap small>Esc</Keycap> menu
      </div>
    </div>
  );
}

function Tile({ value, label, tone }: { value: string; label: string; tone?: string }) {
  return (
    <div className="tr__tile">
      <span className={['tr__tilevalue', tone].filter(Boolean).join(' ')}>{value}</span>
      <span className="tr__tilelabel">{label}</span>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Config
// ---------------------------------------------------------------------------

interface ConfigProps {
  scope: TraceScope;
  setScope: (s: TraceScope) => void;
  inputStyle: InputStyle;
  setInputStyle: (s: InputStyle) => void;
  roundCount: number;
  setRoundCount: (n: number) => void;
  reveal: boolean;
  setReveal: (b: boolean) => void;
  onStart: () => void;
}

function ConfigPanel({
  scope,
  setScope,
  inputStyle,
  setInputStyle,
  roundCount,
  setRoundCount,
  reveal,
  setReveal,
  onStart,
}: ConfigProps) {
  return (
    <div className="panel" style={{ width: 'min(660px, 100%)' }}>
      <h2 className="panel__title">Session</h2>

      <div className="field">
        <span className="field__label">Pieces</span>
        <div className="tr__row" style={{ justifyContent: 'flex-start' }}>
          {SCOPES.map((s, i) => (
            <button
              type="button"
              key={s}
              className={`btn ${scope === s ? 'btn--primary' : ''}`}
              onClick={() => setScope(s)}
            >
              <Keycap small>{String(i + 1)}</Keycap>
              {scopeLabel(s)}
            </button>
          ))}
        </div>
      </div>

      <div className="field">
        <span className="field__label">Input</span>
        <div className="tr__row" style={{ justifyContent: 'flex-start' }}>
          <button
            type="button"
            className={`btn ${inputStyle === 'batch' ? 'btn--primary' : ''}`}
            onClick={() => setInputStyle('batch')}
          >
            Batch — type it all, then Enter
          </button>
          <button
            type="button"
            className={`btn ${inputStyle === 'stream' ? 'btn--primary' : ''}`}
            onClick={() => setInputStyle('stream')}
          >
            One at a time — per-target timing
          </button>
        </div>
        <span className="field__hint">
          One-at-a-time records the gap before every letter, which is what shows you the stickers
          you hesitate on. While it is running, A–X are targets only — no other letter does
          anything.
        </span>
      </div>

      <div className="field">
        <span className="field__label">Rounds</span>
        <div className="tr__row" style={{ justifyContent: 'flex-start' }}>
          <input
            className="input"
            style={{ width: 90 }}
            type="number"
            min={1}
            max={50}
            value={roundCount}
            onChange={(e) =>
              setRoundCount(Math.max(1, Math.min(50, Math.round(Number(e.target.value) || 1))))
            }
          />
          <span className="field__hint">
            <Keycap small>[</Keycap> <Keycap small>]</Keycap> to adjust
          </span>
        </div>
      </div>

      <label className="field field--toggle">
        <input type="checkbox" checked={reveal} onChange={(e) => setReveal(e.target.checked)} />
        <span>Reveal the correct trace and its cycle structure after each round</span>
      </label>

      <p className="panel__note">{CYCLE_BREAK_HINT}</p>

      <div className="tr__row" style={{ justifyContent: 'flex-start', marginTop: 8 }}>
        <button type="button" className="btn btn--primary" onClick={onStart}>
          Start
        </button>
        <span className="field__hint">
          or press <Keycap small>Space</Keycap>
        </span>
      </div>
    </div>
  );
}

export default Tracing;
