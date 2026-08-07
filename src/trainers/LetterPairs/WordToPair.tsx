/**
 * Mode B — Word → Pair.
 *
 * The reverse lookup, and the only pair drill that can be graded objectively:
 * the word is shown, the user types the two letters, and the second keystroke
 * submits. No Enter — the answer is always exactly two characters, so waiting
 * for a confirmation key would only add latency to every rep.
 *
 * A wrong answer parks on the correct pair for {@link WRONG_MS} before moving
 * on, which is the only chance the user gets to actually see it.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { KeyboardEvent as ReactKeyboardEvent } from 'react';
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
  appendPairLog,
  usePairDictionary,
  usePairLogs,
  useSettings,
  useWeakPairs,
} from '../../storage';
import { buildPairPool, drawPair, sanitizePairInput, wordFor } from './pairLogic';
import {
  EmptyPool,
  PairSessionSummary,
  sessionStatItems,
  usePairSession,
  useStopTimerWhenFinished,
} from './session';
import type { ModeProps } from './session';

/** How long a wrong answer stays on screen with the correct pair. */
export const WRONG_MS = 800;
/** How long a correct answer flashes before the next word. */
export const RIGHT_MS = 300;

const SHORTCUTS: ShortcutHint[] = [
  { keys: 'A–X', label: 'Type the two letters (submits on the 2nd)' },
  { keys: ',', label: 'Flag this pair weak — any time' },
  { keys: 'W', label: 'Flag weak — after the answer only (W is a letter)' },
  { keys: 'R', label: 'Restart — after the answer only' },
];

export function WordToPair({ onExit, weakOnly, count }: ModeProps) {
  const dictionary = usePairDictionary();
  const logs = usePairLogs();
  const weakEntries = useWeakPairs();
  const settings = useSettings();
  const timer = useTimer();

  const targetMs = settings.pairTargetMs;
  const session = usePairSession(targetMs, count);

  const weakQueue = useMemo(() => weakEntries.map((e) => e.pair), [weakEntries]);
  const weakQueueSet = useMemo(() => new Set(weakQueue), [weakQueue]);

  // Word → pair needs a word to show, so unsaved pairs are never in the pool.
  const pool = useMemo(
    () =>
      buildPairPool({
        dictionary,
        weakQueue,
        logs,
        criteria: settings.weakCriteria,
        weakOnly,
      }),
    [dictionary, weakQueue, logs, settings.weakCriteria, weakOnly],
  );
  const poolRef = useRef(pool);
  poolRef.current = pool;

  const [pair, setPair] = useState<string | null>(null);
  const [typed, setTyped] = useState('');
  const [feedback, setFeedback] = useState<null | { correct: boolean; answer: string }>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const advanceRef = useRef<number | null>(null);

  const clearAdvance = useCallback(() => {
    if (advanceRef.current !== null) {
      window.clearTimeout(advanceRef.current);
      advanceRef.current = null;
    }
  }, []);

  useEffect(() => clearAdvance, [clearAdvance]);

  const show = useCallback(
    (drawn: string | null) => {
      clearAdvance();
      setPair(drawn);
      setTyped('');
      setFeedback(null);
      if (drawn) {
        timer.start();
        inputRef.current?.focus({ preventScroll: true });
      }
    },
    [timer, clearAdvance],
  );

  useEffect(() => {
    if (pair !== null || session.finished) return;
    show(drawPair(poolRef.current, Math.random, null));
  }, [pair, session.finished, show]);

  const next = useCallback(() => {
    show(drawPair(poolRef.current, Math.random, pair));
  }, [show, pair]);

  const submit = useCallback(
    (answer: string) => {
      if (!pair || feedback) return;
      const latencyMs = timer.stop();
      const correct = answer === pair;
      appendPairLog({
        pair,
        direction: 'word-to-pair',
        latencyMs,
        correct,
        hadAssociation: true,
      });
      session.add({ pair, latencyMs, correct, hadAssociation: true });
      setFeedback({ correct, answer });
      clearAdvance();
      advanceRef.current = window.setTimeout(next, correct ? RIGHT_MS : WRONG_MS);
    },
    [pair, feedback, timer, session, next, clearAdvance],
  );

  const onChange = useCallback(
    (raw: string) => {
      if (feedback) return;
      const value = sanitizePairInput(raw);
      setTyped(value);
      if (value.length === 2) submit(value);
    },
    [feedback, submit],
  );

  const flagWeak = useCallback(() => {
    if (pair) addWeakPair(pair, 'manual');
  }, [pair]);

  const restart = useCallback(() => {
    session.restart();
    setPair(null);
  }, [session]);

  const exit = useCallback(() => {
    if (!session.finished && session.reps.length > 0) session.finish();
    else onExit();
  }, [session, onExit]);

  /**
   * The answer box holds focus for the whole drill, so `useDrillKeys` (which
   * deliberately ignores keys typed into inputs) never sees the drill keys.
   * Handle them here — with one hard rule:
   *
   * **W is a Speffz letter.** While the user is entering the answer, `w` must
   * mean "the letter W" and nothing else, or half the pairs in the alphabet
   * become untypeable. The weak-flag shortcut is therefore live only once the
   * answer is in (the feedback phase). `,` is bound in both phases as the
   * non-letter alternative, since it can never be part of a pair.
   */
  const onInputKeyDown = useCallback(
    (event: ReactKeyboardEvent<HTMLInputElement>) => {
      // Escape must be handled here. The shared hook only *blurs* a focused
      // field, and this drill puts focus straight back — which would trap the
      // user in the answer box forever.
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        exit();
        return;
      }
      if (event.key === ',') {
        event.preventDefault();
        event.stopPropagation();
        flagWeak();
        return;
      }
      if (!feedback) return; // letter-entry phase: every letter key is an answer
      if (event.key === 'w' || event.key === 'W') {
        event.preventDefault();
        event.stopPropagation();
        flagWeak();
        return;
      }
      if (event.key === ' ' || event.key === 'Enter') {
        event.preventDefault();
        event.stopPropagation();
        next();
      }
    },
    [feedback, flagWeak, next, exit],
  );

  /**
   * Fallback for when focus has wandered off the answer box (a stray click).
   * Letter keys are never treated as shortcuts here either — they are pulled
   * back into the input instead.
   */
  const onKey = useCallback(
    (event: KeyboardEvent) => {
      if (event.key === ',') {
        event.preventDefault();
        flagWeak();
        return;
      }
      if (feedback !== null || session.finished) {
        if (event.key === 'r' || event.key === 'R') {
          event.preventDefault();
          restart();
          return;
        }
        if (event.key === 'w' || event.key === 'W') {
          event.preventDefault();
          flagWeak();
          return;
        }
      }
      inputRef.current?.focus({ preventScroll: true });
    },
    [restart, flagWeak, feedback, session.finished],
  );

  useDrillKeys({ onKey });
  useStopTimerWhenFinished(timer, session.finished);

  const stats = (
    <StatBar align="right" items={sessionStatItems(session.summary, targetMs)}>
      <TimerDisplay timer={timer} size="sm" />
    </StatBar>
  );

  const word = pair ? wordFor(dictionary, pair) : '';
  const tone = feedback ? (feedback.correct ? 'correct' : 'wrong') : 'default';

  return (
    <DrillShell
      title="Word → pair"
      subtitle={
        weakOnly && !pool.weakFallback
          ? `weak queue · ${pool.pairs.length} pair${pool.pairs.length === 1 ? '' : 's'}`
          : `${pool.pairs.length} saved pair${pool.pairs.length === 1 ? '' : 's'}`
      }
      stats={stats}
      shortcuts={SHORTCUTS}
      onExit={exit}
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
      ) : pair === null ? (
        <EmptyPool weakOnly={weakOnly} />
      ) : (
        <div className="pairdrill">
          <BigPrompt
            label="which pair is this?"
            size="md"
            tone={tone}
            sub={
              feedback ? (
                feedback.correct ? (
                  <span className="tone-good mono">{pair}</span>
                ) : (
                  <span className="tone-bad">
                    <span className="mono">{feedback.answer || '––'}</span> → it was{' '}
                    <span className="mono">{pair}</span>
                  </span>
                )
              ) : (
                <span className="dim">type two letters</span>
              )
            }
          >
            {word}
          </BigPrompt>

          <input
            ref={inputRef}
            className="input mono pairinput"
            type="text"
            inputMode="text"
            autoComplete="off"
            spellCheck={false}
            aria-label="Answer with two Speffz letters"
            value={feedback ? feedback.answer : typed}
            readOnly={feedback !== null}
            maxLength={2}
            placeholder="··"
            onChange={(e) => onChange(e.target.value)}
            onKeyDown={onInputKeyDown}
            onBlur={() => {
              if (!session.finished) inputRef.current?.focus({ preventScroll: true });
            }}
          />

          <div className="pairdrill__badges">
            {weakQueueSet.has(pair) ? <span className="badge badge--warn">weak queue</span> : null}
            <span className="dim">
              <Keycap small>,</Keycap> flags weak any time · <Keycap small>W</Keycap> only once the
              answer is in — while typing, W is the letter W
            </span>
          </div>
        </div>
      )}
    </DrillShell>
  );
}

export default WordToPair;
