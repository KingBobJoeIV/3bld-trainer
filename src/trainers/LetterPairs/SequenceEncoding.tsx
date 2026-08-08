/**
 * Mode D — Sequence encoding.
 *
 * A whole memo's worth of pairs at once ("KR BT LF SN DG PC"), because chaining
 * six images is a different skill from recalling one. The clock runs from the
 * moment the sequence appears until Space, then every pair is revealed with its
 * word so gaps are obvious.
 *
 * Grading is deliberately coarse — 1 for a clean run, 2 for a struggle — with
 * per-pair "missed" marks for when the user knows exactly which link broke.
 * The block time is split evenly across the pairs when logging, since there is
 * no honest way to attribute it more finely.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  BigPrompt,
  DrillShell,
  Keycap,
  StatBar,
  TimerDisplay,
  useDrillKeys,
  useTimer,
} from '../../components';
import type { ShortcutHint } from '../../components';
import {
  addWeakPair,
  appendPairLogs,
  toggleWeakPair,
  usePairDictionary,
  usePairLogs,
  useSettings,
  useWeakPairs,
} from '../../storage';
import { formatMs } from '../../analytics';
import {
  DEFAULT_SEQUENCE_LENGTH,
  buildPairPool,
  drawPairSequence,
  formatPairSequence,
  perPairLatency,
  wordFor,
} from './pairLogic';
import { PairReveal } from './PairReveal';
import type { RevealGroup } from './PairReveal';
import {
  EmptyPool,
  PairSessionSummary,
  sessionStatItems,
  usePairSession,
  useStopTimerWhenFinished,
} from './session';
import type { ModeProps } from './session';

const SHORTCUTS: ShortcutHint[] = [
  { keys: 'Space', label: 'Encoded — reveal the words' },
  { keys: '1', label: 'All of it came back' },
  { keys: '2', label: 'Struggled' },
  { keys: ['←', '→'], label: 'Select a pair (after the reveal)' },
  { keys: 'Shift+1–9', label: 'Select the nth pair' },
  { keys: ['W', ','], label: 'Flag the selected pair weak' },
  { keys: 'X', label: 'Mark the selected pair missed' },
  { keys: 'A', label: 'Add a word for the selected pair' },
  { keys: 'R', label: 'New sequence' },
];

export function SequenceEncoding({ onExit, weakOnly, count }: ModeProps) {
  const dictionary = usePairDictionary();
  const logs = usePairLogs();
  const weakEntries = useWeakPairs();
  const settings = useSettings();
  const timer = useTimer();

  const targetMs = settings.pairTargetMs;
  const session = usePairSession(targetMs, 0);
  const length = count > 0 ? count : DEFAULT_SEQUENCE_LENGTH;

  const [dictionaryOnly, setDictionaryOnly] = useState(false);
  const [sequence, setSequence] = useState<string[]>([]);
  const [revealed, setRevealed] = useState(false);
  const [totalMs, setTotalMs] = useState(0);
  const [failed, setFailed] = useState<ReadonlySet<number>>(new Set());
  const [selected, setSelected] = useState<number | null>(null);
  const [addingIndex, setAddingIndex] = useState<number | null>(null);

  const weakQueue = useMemo(() => weakEntries.map((e) => e.pair), [weakEntries]);
  const weakSetQueue = useMemo(() => new Set(weakQueue), [weakQueue]);

  const pool = useMemo(
    () =>
      buildPairPool({
        dictionary,
        weakQueue,
        logs,
        criteria: settings.weakCriteria,
        weakOnly,
        includeUnsaved: !dictionaryOnly,
      }),
    [dictionary, weakQueue, logs, settings.weakCriteria, weakOnly, dictionaryOnly],
  );
  const poolRef = useRef(pool);
  poolRef.current = pool;
  const dictionaryRef = useRef(dictionary);
  dictionaryRef.current = dictionary;
  /**
   * Which pairs of the current sequence had a word when it was dealt.
   *
   * Snapshotted here rather than read at grading time because the reveal step
   * lets the user write words for the gaps: by then the dictionary says yes for
   * a pair that had nothing to recall while the clock was running. Logging that
   * as a timed rep is what makes a freshly written pair look slow the moment it
   * is born — the block time it inherits is the time spent *not* knowing it.
   */
  const encodedAtDeal = useRef<ReadonlySet<string>>(new Set());

  const deal = useCallback(() => {
    const drawn = drawPairSequence(poolRef.current, length);
    encodedAtDeal.current = new Set(
      drawn.filter((pair) => wordFor(dictionaryRef.current, pair) !== ''),
    );
    setSequence(drawn);
    setRevealed(false);
    setTotalMs(0);
    setFailed(new Set());
    setSelected(null);
    setAddingIndex(null);
    if (drawn.length > 0) timer.start();
  }, [length, timer]);

  useEffect(() => {
    if (sequence.length > 0 || session.finished) return;
    deal();
  }, [sequence.length, session.finished, deal]);

  const reveal = useCallback(() => {
    if (revealed || sequence.length === 0) return;
    setTotalMs(timer.stop());
    setRevealed(true);
    setSelected(0);
  }, [revealed, sequence.length, timer]);

  /**
   * Log one rep per pair and deal the next sequence.
   *
   * `allRecalled` is the whole-sequence verdict; any pair the user explicitly
   * marked is counted wrong regardless, because a specific admission beats a
   * general one.
   */
  const grade = useCallback(
    (allRecalled: boolean) => {
      if (!revealed || sequence.length === 0) return;
      const latencyMs = perPairLatency(totalMs, sequence.length);
      const reps = sequence.map((pair, index) => ({
        pair,
        latencyMs,
        correct: failed.has(index) ? false : allRecalled,
        hadAssociation: encodedAtDeal.current.has(pair),
      }));
      appendPairLogs(reps.map((rep) => ({ ...rep, direction: 'sequence' as const })));
      for (const rep of reps) session.add(rep);
      deal();
    },
    [revealed, sequence, totalMs, failed, session, deal],
  );

  const toggleFailed = useCallback((index: number) => {
    setFailed((prev) => {
      const next = new Set(prev);
      if (next.has(index)) next.delete(index);
      else next.add(index);
      return next;
    });
  }, []);

  const flagWeakAt = useCallback(
    (index: number | null) => {
      const at = index ?? (sequence.length === 1 ? 0 : null);
      if (at === null) return;
      const pair = sequence[at];
      if (pair) addWeakPair(pair, 'manual');
    },
    [sequence],
  );

  /** The clickable badge toggles, unlike the W key which only ever adds. */
  const toggleWeakAt = useCallback(
    (index: number) => {
      const pair = sequence[index];
      if (pair) toggleWeakPair(pair, 'manual');
    },
    [sequence],
  );

  const restart = useCallback(() => {
    session.restart();
    setSequence([]);
  }, [session]);

  const move = useCallback(
    (delta: number) => {
      if (sequence.length === 0) return;
      setSelected((prev) => {
        if (prev === null) return delta >= 0 ? 0 : sequence.length - 1;
        return (prev + delta + sequence.length) % sequence.length;
      });
    },
    [sequence.length],
  );

  const onKey = useCallback(
    (event: KeyboardEvent) => {
      const key = event.key;
      if (key === 'r' || key === 'R') {
        event.preventDefault();
        restart();
        return;
      }
      if (session.finished) return;

      if (!revealed) {
        if (key === ' ' || key === 'Enter') {
          event.preventDefault();
          reveal();
        }
        return;
      }

      // Reveal phase: no free text is entered here, so letter keys are free.
      if (key === 'ArrowRight' || key === 'ArrowDown') {
        event.preventDefault();
        move(1);
        return;
      }
      if (key === 'ArrowLeft' || key === 'ArrowUp') {
        event.preventDefault();
        move(-1);
        return;
      }
      if (key === 'w' || key === 'W' || key === ',') {
        event.preventDefault();
        flagWeakAt(selected);
        return;
      }
      if (key === 'x' || key === 'X') {
        event.preventDefault();
        if (selected !== null) toggleFailed(selected);
        return;
      }
      if (key === 'a' || key === 'A') {
        event.preventDefault();
        if (selected !== null) setAddingIndex(selected);
        return;
      }
      // Shift+digit selects the nth pair; a bare 1 / 2 grades the sequence.
      if (event.shiftKey && key >= '!' && sequence.length > 0) {
        const digits = ')!@#$%^&*(';
        const digit = digits.indexOf(key);
        if (digit > 0 && digit <= sequence.length) {
          event.preventDefault();
          setSelected(digit - 1);
          return;
        }
      }
      if (key === '1') {
        event.preventDefault();
        grade(true);
        return;
      }
      if (key === '2') {
        event.preventDefault();
        grade(false);
      }
    },
    [restart, session.finished, revealed, reveal, move, flagWeakAt, selected, toggleFailed, grade, sequence.length],
  );

  useDrillKeys({ onKey, enabled: addingIndex === null });
  useStopTimerWhenFinished(timer, session.finished);

  const exit = useCallback(() => {
    if (!session.finished && session.reps.length > 0) session.finish();
    else onExit();
  }, [session, onExit]);

  const groups: RevealGroup[] = useMemo(
    () => [{ key: 'seq', items: sequence.map((token, index) => ({ index, token })) }],
    [sequence],
  );

  const missingCount = sequence.filter((p) => wordFor(dictionary, p) === '').length;

  const stats = (
    <StatBar align="right" items={sessionStatItems(session.summary, targetMs)}>
      <TimerDisplay timer={timer} size="sm" />
    </StatBar>
  );

  return (
    <DrillShell
      title="Sequence encoding"
      subtitle={`${length} pairs${dictionaryOnly ? ' · dictionary only' : ''}${
        weakOnly && !pool.weakFallback ? ' · weak-weighted' : ''
      }`}
      stats={stats}
      shortcuts={SHORTCUTS}
      onExit={exit}
      footer={
        <label className="pairtoggle">
          <input
            type="checkbox"
            checked={dictionaryOnly}
            onChange={(e) => setDictionaryOnly(e.target.checked)}
          />
          <span>only pairs I have words for</span>
        </label>
      }
    >
      {session.finished ? (
        <PairSessionSummary
          session={session}
          targetMs={targetMs}
          dictionary={dictionary}
          weak={pool.weak}
          onRestart={restart}
          onExit={onExit}
        />
      ) : sequence.length === 0 ? (
        <EmptyPool weakOnly={weakOnly} />
      ) : (
        <div className="pairdrill">
          <BigPrompt
            size="md"
            label={revealed ? 'the sequence was' : 'encode this'}
            tone={revealed ? 'muted' : 'default'}
            sub={
              revealed ? (
                <span className="dim">
                  {formatMs(totalMs)} total · {formatMs(perPairLatency(totalMs, sequence.length))}{' '}
                  per pair
                </span>
              ) : (
                <span className="dim">
                  <Keycap small>Space</Keycap> when it is encoded
                </span>
              )
            }
          >
            <span className="pairseq">{formatPairSequence(sequence)}</span>
          </BigPrompt>

          {revealed ? (
            <>
              <PairReveal
                groups={groups}
                dictionary={dictionary}
                weak={weakSetQueue}
                failed={failed}
                selected={selected}
                addingIndex={addingIndex}
                onSelect={setSelected}
                onToggleFailed={toggleFailed}
                onToggleWeak={toggleWeakAt}
                onStartAdd={setAddingIndex}
                onAddDone={() => setAddingIndex(null)}
              />
              <div className="pairdrill__grade">
                <button type="button" className="btn btn--primary" onClick={() => grade(true)}>
                  All of it <Keycap small>1</Keycap>
                </button>
                <button type="button" className="btn" onClick={() => grade(false)}>
                  Struggled <Keycap small>2</Keycap>
                </button>
                {failed.size > 0 ? (
                  <span className="dim">
                    {failed.size} pair{failed.size === 1 ? '' : 's'} marked missed
                  </span>
                ) : null}
              </div>
            </>
          ) : (
            <p className="dim pairdrill__note">
              {missingCount > 0
                ? `${missingCount} of these have no word yet — you can add them after the reveal.`
                : 'Every pair here has a word saved.'}
            </p>
          )}
        </div>
      )}
    </DrillShell>
  );
}

export default SequenceEncoding;
