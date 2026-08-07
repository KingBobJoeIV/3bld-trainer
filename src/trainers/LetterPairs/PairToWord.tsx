/**
 * Mode A — Pair → Word.
 *
 * A pair appears; the user recalls the word *in their head*, presses Space to
 * see whether it matches, then grades themselves. The latency that matters is
 * show → Space (the recall), not the grading, so the timer stops on reveal.
 *
 * Self-grading is the only honest option in this direction: the association is
 * an image or a sound, and "close enough" is a judgement only the memoriser can
 * make. Nothing is string-matched here.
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
  { keys: 'W', label: 'Flag this pair weak' },
  { keys: 'E', label: 'Edit the word for this pair' },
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
  const [revealed, setRevealed] = useState(false);
  const [latencyMs, setLatencyMs] = useState(0);
  const [resolvedNote, setResolvedNote] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const streaks = useRef<StreakMap>({});

  const show = useCallback(
    (drawn: string | null) => {
      setPair(drawn);
      setRevealed(false);
      setEditing(false);
      setLatencyMs(0);
      if (drawn) timer.start();
    },
    [timer],
  );

  // Deal the first card, and a fresh one whenever the session restarts.
  useEffect(() => {
    if (pair !== null || session.finished) return;
    show(drawPair(poolRef.current, Math.random, null));
  }, [pair, session.finished, show]);

  const reveal = useCallback(() => {
    if (revealed || !pair) return;
    setLatencyMs(timer.stop());
    setRevealed(true);
  }, [revealed, pair, timer]);

  const grade = useCallback(
    (correct: boolean) => {
      if (!pair || !revealed) return;
      const hadAssociation = wordFor(dictionary, pair) !== '';
      appendPairLog({ pair, direction: 'pair-to-word', latencyMs, correct, hadAssociation });
      session.add({ pair, latencyMs, correct, hadAssociation });

      // Three clean recalls in a row clears a pair out of the weak queue.
      const streak = recordStreak(streaks.current, pair, correct);
      streaks.current = streak.streaks;
      if (streak.resolved && weakQueueSet.has(pair) && resolveWeakPair(pair)) {
        setResolvedNote(pair);
      }
      show(drawPair(poolRef.current, Math.random, pair));
    },
    [pair, revealed, dictionary, latencyMs, session, weakQueueSet, show],
  );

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
      if (key === ' ' || key === 'Enter') {
        event.preventDefault();
        reveal();
        return;
      }
      if (!revealed) return;
      if (key === 'e' || key === 'E') {
        event.preventDefault();
        setEditing(true);
        return;
      }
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
    [restart, session.finished, flagWeak, reveal, revealed, grade],
  );

  // The inline editor owns the keyboard while it is open.
  useDrillKeys({ onKey, enabled: !editing });
  useStopTimerWhenFinished(timer, session.finished);

  const exit = useCallback(() => {
    if (!session.finished && session.reps.length > 0) session.finish();
    else onExit();
  }, [session, onExit]);

  const word = pair ? wordFor(dictionary, pair) : '';
  const stats = (
    <StatBar align="right" items={sessionStatItems(session.summary, targetMs)}>
      <TimerDisplay timer={timer} size="sm" />
    </StatBar>
  );

  const subtitle = weakOnly
    ? pool.weakFallback
      ? 'weak queue empty — drilling the whole dictionary'
      : `weak queue · ${pool.pairs.length} pair${pool.pairs.length === 1 ? '' : 's'}`
    : `${pool.pairs.length} saved pair${pool.pairs.length === 1 ? '' : 's'}`;

  return (
    <DrillShell
      title="Pair → word"
      subtitle={subtitle}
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
            label={revealed ? 'the word was' : 'recall the word'}
            sub={
              revealed ? (
                <span className="pairdrill__word">{word || '— no association saved'}</span>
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

          {revealed ? (
            <div className="pairdrill__grade">
              <button type="button" className="btn btn--primary" onClick={() => grade(true)}>
                Got it <Keycap small>1</Keycap>
              </button>
              <button type="button" className="btn" onClick={() => grade(false)}>
                Missed <Keycap small>2</Keycap>
              </button>
              <button type="button" className="btn btn--ghost" onClick={() => setEditing(true)}>
                Edit word <Keycap small>E</Keycap>
              </button>
            </div>
          ) : null}

          {editing ? (
            <InlineAddForm
              pair={pair}
              initialWord={word}
              initialNote={dictionary[pair]?.note ?? ''}
              withNote
              onSaved={() => setEditing(false)}
              onSkip={() => setEditing(false)}
            />
          ) : null}

          <div className="pairdrill__badges">
            {weakQueueSet.has(pair) ? <span className="badge badge--warn">weak queue</span> : null}
            {resolvedNote ? (
              <span className="badge badge--good">{resolvedNote} resolved · 3 in a row</span>
            ) : null}
          </div>
        </div>
      )}
    </DrillShell>
  );
}

export default PairToWord;
