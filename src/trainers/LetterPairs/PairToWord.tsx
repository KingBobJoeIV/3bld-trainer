/**
 * Mode A — Pair → Word. The flashcard drill.
 *
 * A pair appears; the user recalls the word *in their head*, presses Space to
 * see whether it matches, then grades themselves. The latency that matters is
 * show → Space (the recall), not the grading, so the timer stops on reveal.
 *
 * Self-grading is the only honest option in this direction: the association is
 * an image or a sound, and "close enough" is a judgement only the memoriser can
 * make. Nothing is string-matched here.
 *
 * THE SEQUENCE IS RANDOM OVER ALL 552 PAIRS BY DEFAULT
 * ----------------------------------------------------
 * Not just the ones already written down. Restricting the deck to saved pairs
 * makes the drill a closed loop — you can only ever revise what you have
 * already authored, and the 552-pair dictionary never gets built. So an
 * unencoded pair is a normal card here, and meeting one is the *event that
 * creates the encoding*.
 *
 * AN UNENCODED CARD IS NEVER CLOCKED
 * ----------------------------------
 * There is nothing to retrieve, so there is nothing to time: the card names
 * itself as unencoded the moment it is dealt, the timer stays at zero, and the
 * add form is already open with the pair prefilled. Type the word, Enter, next
 * card. Escape skips it.
 *
 * What gets logged is an *encounter* — zero latency, ungraded,
 * `hadAssociation: false` — which is what puts the pair on the dictionary's
 * to-do list without inventing a retrieval time for it. Clocking these was
 * actively harmful: the seconds spent realising you had no word became that
 * pair's recorded latency, and the moment you wrote one it was already flagged
 * weak for being slow.
 *
 * `T` narrows the deck back to saved pairs when you want pure revision.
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
  appendPairLog,
  resolveWeakPair,
  usePairDictionary,
  usePairLogs,
  useSettings,
  useWeakPairs,
} from '../../storage';
import { buildPairPool, drawPair, recordStreak, wordFor } from './pairLogic';
import type { StreakMap } from './pairLogic';
import { suggestedWords } from './pairSuggestions';
import { InlineAddForm } from './InlineAddForm';
import {
  EmptyPool,
  PairSessionSummary,
  sessionStatItems,
  usePairSession,
  useStopTimerWhenFinished,
} from './session';
import type { ModeProps } from './session';

const SHORTCUTS: ShortcutHint[] = [
  { keys: 'Space', label: 'Reveal the word' },
  { keys: ['1', 'J'], label: 'Got it' },
  { keys: ['2', 'K'], label: 'Missed it' },
  { keys: ['W', ','], label: 'Flag this pair weak' },
  { keys: 'E', label: 'Write / edit the word for this pair' },
  { keys: 'T', label: 'Toggle: all 552 pairs vs saved only' },
  { keys: 'R', label: 'Restart the session' },
];

export function PairToWord({ onExit, weakOnly, count }: ModeProps) {
  const dictionary = usePairDictionary();
  const logs = usePairLogs();
  const weakEntries = useWeakPairs();
  const settings = useSettings();
  const timer = useTimer();

  const targetMs = settings.pairTargetMs;
  const session = usePairSession(targetMs, count);

  const weakQueue = useMemo(() => weakEntries.map((e) => e.pair), [weakEntries]);
  const weakQueueSet = useMemo(() => new Set(weakQueue), [weakQueue]);

  // The deck is every memo pair by default — see the note at the top of the
  // file. `weakOnly` still narrows it, since a weak-queue link means the queue.
  const [includeUnsaved, setIncludeUnsaved] = useState(!weakOnly);

  const pool = useMemo(
    () =>
      buildPairPool({
        dictionary,
        weakQueue,
        logs,
        criteria: settings.weakCriteria,
        weakOnly,
        includeUnsaved,
      }),
    [dictionary, weakQueue, logs, settings.weakCriteria, weakOnly, includeUnsaved],
  );
  const poolRef = useRef(pool);
  poolRef.current = pool;
  // Read through a ref in `show`, so dealing a card does not depend on the
  // dictionary's identity — every save would otherwise re-run the deal effect.
  const dictionaryRef = useRef(dictionary);
  dictionaryRef.current = dictionary;

  const [pair, setPair] = useState<string | null>(null);
  const [revealed, setRevealed] = useState(false);
  const [latencyMs, setLatencyMs] = useState(0);
  const [resolvedNote, setResolvedNote] = useState<string | null>(null);
  /**
   * Why the add form is open.
   *
   * - `'define'` — the card has no word, so it was never a recall card at all.
   *   It opens straight into the form, untimed; saving or skipping files the
   *   encounter and deals the next card.
   * - `'edit'`   — the user pressed `E` on a card that did have one. Closing
   *   returns to grading; nothing is logged by the form itself.
   */
  const [formMode, setFormMode] = useState<'define' | 'edit' | null>(null);
  const streaks = useRef<StreakMap>({});

  const show = useCallback(
    (drawn: string | null) => {
      setPair(drawn);
      setLatencyMs(0);
      // An unencoded card skips the recall phase entirely — see the file note.
      const unencoded = drawn !== null && wordFor(dictionaryRef.current, drawn) === '';
      setRevealed(unencoded);
      setFormMode(unencoded ? 'define' : null);
      if (!drawn || unencoded) timer.reset();
      else timer.start();
    },
    [timer],
  );

  // Deal the first card, and a fresh one whenever the session restarts.
  useEffect(() => {
    if (pair !== null || session.finished) return;
    show(drawPair(poolRef.current, Math.random, null));
  }, [pair, session.finished, show]);

  /**
   * File the encounter with a card that had no word: untimed, ungraded, and
   * flagged `hadAssociation: false` even if the user has just written one in
   * the form — the rep happened before the word existed, so no latency
   * aggregate may claim it. See the file note.
   */
  const recordEncounter = useCallback(
    (target: string) => {
      appendPairLog({
        pair: target,
        direction: 'pair-to-word',
        latencyMs: 0,
        correct: null,
        hadAssociation: false,
      });
      session.add({ pair: target, latencyMs: 0, correct: null, hadAssociation: false });
    },
    [session],
  );

  /** File one graded rep. `ms` is passed in because `latencyMs` is set in the same tick. */
  const record = useCallback(
    (target: string, correct: boolean, ms: number) => {
      const hadAssociation = wordFor(dictionary, target) !== '';
      appendPairLog({
        pair: target,
        direction: 'pair-to-word',
        latencyMs: ms,
        correct,
        hadAssociation,
      });
      session.add({ pair: target, latencyMs: ms, correct, hadAssociation });

      // Three clean recalls in a row clears a pair out of the weak queue.
      const streak = recordStreak(streaks.current, target, correct);
      streaks.current = streak.streaks;
      if (streak.resolved && weakQueueSet.has(target) && resolveWeakPair(target)) {
        setResolvedNote(target);
      }
    },
    [dictionary, session, weakQueueSet],
  );

  const next = useCallback(() => {
    show(drawPair(poolRef.current, Math.random, pair));
  }, [pair, show]);

  const reveal = useCallback(() => {
    if (revealed || !pair) return;
    const ms = timer.stop();
    setLatencyMs(ms);
    setRevealed(true);
  }, [pair, revealed, timer]);

  const grade = useCallback(
    (correct: boolean) => {
      if (!pair || !revealed || formMode === 'define') return;
      record(pair, correct, latencyMs);
      next();
    },
    [formMode, latencyMs, next, pair, record, revealed],
  );

  /** The add form closed. A `'define'` card files its encounter and moves on. */
  const closeForm = useCallback(() => {
    if (formMode !== 'define') {
      setFormMode(null);
      return;
    }
    if (pair) recordEncounter(pair);
    next();
  }, [formMode, next, pair, recordEncounter]);

  const flagWeak = useCallback(() => {
    if (pair) addWeakPair(pair, 'manual');
  }, [pair]);

  const restart = useCallback(() => {
    streaks.current = {};
    setResolvedNote(null);
    session.restart();
    setPair(null);
  }, [session]);

  const onKey = useCallback(
    (event: KeyboardEvent) => {
      const key = event.key;
      if (key === 'r' || key === 'R') {
        event.preventDefault();
        restart();
        return;
      }
      if (session.finished) return;
      // No letter is ever typed in this mode, so W is safe here; `,` is bound
      // too so the weak key is the same everywhere.
      if (key === 'w' || key === 'W' || key === ',') {
        event.preventDefault();
        flagWeak();
        return;
      }
      if (key === 't' || key === 'T') {
        event.preventDefault();
        setIncludeUnsaved((v) => !v);
        return;
      }
      if (key === ' ' || key === 'Enter') {
        event.preventDefault();
        reveal();
        return;
      }
      if (key === 'e' || key === 'E') {
        event.preventDefault();
        // Writing a word is worth reaching for before the reveal too — you can
        // see the pair, and that is all the form needs.
        if (pair) setFormMode('edit');
        return;
      }
      if (!revealed) return;
      if (key === '1' || key === 'j' || key === 'J') {
        event.preventDefault();
        grade(true);
        return;
      }
      if (key === '2' || key === 'k' || key === 'K') {
        event.preventDefault();
        grade(false);
      }
    },
    [restart, session.finished, flagWeak, reveal, pair, revealed, grade],
  );

  // The inline editor owns the keyboard while it is open.
  useDrillKeys({ onKey, enabled: formMode === null });
  useStopTimerWhenFinished(timer, session.finished);

  const exit = useCallback(() => {
    if (!session.finished && session.reps.length > 0) session.finish();
    else onExit();
  }, [session, onExit]);

  const word = pair ? wordFor(dictionary, pair) : '';
  // Recomputed per pair, and per dictionary write: taking a suggestion must
  // remove it from the next pair's options (one word, one pair).
  const suggestions = useMemo(
    () => (pair ? suggestedWords(pair, dictionary) : []),
    [pair, dictionary],
  );
  const stats = (
    <StatBar align="right" items={sessionStatItems(session.summary, targetMs)}>
      <TimerDisplay timer={timer} size="sm" />
    </StatBar>
  );

  const subtitle = weakOnly
    ? pool.weakFallback
      ? 'weak queue empty — drilling the whole dictionary'
      : `weak queue · ${pool.pairs.length} pair${pool.pairs.length === 1 ? '' : 's'}`
    : includeUnsaved
      ? `all ${pool.pairs.length} memo pairs — unencoded ones open the add form`
      : `${pool.pairs.length} saved pair${pool.pairs.length === 1 ? '' : 's'}`;

  return (
    <DrillShell
      title="Pair → word"
      subtitle={subtitle}
      stats={stats}
      shortcuts={SHORTCUTS}
      onExit={exit}
      footer={
        weakOnly ? undefined : (
          <label className="pairtoggle">
            <input
              type="checkbox"
              checked={includeUnsaved}
              onChange={(e) => setIncludeUnsaved(e.target.checked)}
            />
            <span>
              all possible pairs <Keycap small>T</Keycap>
            </span>
          </label>
        )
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
      ) : pair === null ? (
        <EmptyPool weakOnly={weakOnly} />
      ) : (
        <div className="pairdrill">
          <BigPrompt
            label={
              formMode === 'define'
                ? 'no encoding yet — write one'
                : revealed
                  ? 'the word was'
                  : 'recall the word'
            }
            sub={
              formMode === 'define' ? (
                <span className="dim">not clocked — there is nothing to retrieve yet</span>
              ) : revealed ? (
                <span className="pairdrill__word">{word || '— nothing saved for this pair'}</span>
              ) : (
                <span className="dim">
                  <Keycap small>Space</Keycap> to reveal
                </span>
              )
            }
            tone={revealed ? 'muted' : 'default'}
          >
            {pair}
          </BigPrompt>

          {/* A `'define'` card has already been filed and has nothing to grade:
              the only thing left to do with it is write the word. */}
          {revealed && formMode !== 'define' ? (
            <div className="pairdrill__grade">
              <button type="button" className="btn btn--primary" onClick={() => grade(true)}>
                Got it <Keycap small>1</Keycap>
              </button>
              <button type="button" className="btn" onClick={() => grade(false)}>
                Missed <Keycap small>2</Keycap>
              </button>
              <button type="button" className="btn btn--ghost" onClick={() => setFormMode('edit')}>
                Edit word <Keycap small>E</Keycap>
              </button>
            </div>
          ) : null}

          {formMode !== null ? (
            <InlineAddForm
              pair={pair}
              initialWord={word}
              initialNote={dictionary[pair]?.note ?? ''}
              suggestions={suggestions}
              withNote
              hint={
                formMode === 'define'
                  ? 'Phonetic, not spelling — whatever this pair sounds like to you. Esc skips it.'
                  : undefined
              }
              onSaved={closeForm}
              onSkip={closeForm}
            />
          ) : null}

          <div className="pairdrill__badges">
            {weakQueueSet.has(pair) ? <span className="badge badge--warn">weak queue</span> : null}
            {formMode === null && revealed && word === '' ? (
              <span className="badge badge--bad">no association</span>
            ) : null}
            {resolvedNote ? (
              <span className="badge badge--good">{resolvedNote} resolved · 3 in a row</span>
            ) : null}
            {session.summary.unsaved > 0 ? (
              <span className="dim">{session.summary.unsaved} unencoded met this session</span>
            ) : null}
          </div>
        </div>
      )}
    </DrillShell>
  );
}

export default PairToWord;
