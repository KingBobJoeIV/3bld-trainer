/**
 * Mode C — Rapid pairs.
 *
 * Pure retrieval speed. A pair appears; the instant the association surfaces,
 * the user hits Space and the next pair is already there. Nothing is graded —
 * these reps log `correct: null`, because the only claim being made is "I had
 * it", and the number that matters is how long that took.
 *
 * With "all pairs" on, the pool opens to all 552 memo pairs, so pairs the
 * dictionary has never seen turn up. That is the point: meeting one pops the
 * inline add form with the pair prefilled, and Escape skips it in one key. The
 * dictionary grows out of practice instead of being built up front.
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
  usePairDictionary,
  usePairLogs,
  useSettings,
  useWeakPairs,
} from '../../storage';
import { formatMs } from '../../analytics';
import { buildPairPool, drawPair, wordFor } from './pairLogic';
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
  { keys: ['Space', 'Enter'], label: 'Got it — next pair' },
  { keys: ['W', ','], label: 'Flag this pair weak' },
  { keys: 'A', label: 'Add / edit the word for this pair' },
  { keys: 'T', label: 'Toggle the all-pairs pool' },
  { keys: 'R', label: 'Restart the session' },
];

export function RapidPairs({ onExit, weakOnly, count }: ModeProps) {
  const dictionary = usePairDictionary();
  const logs = usePairLogs();
  const weakEntries = useWeakPairs();
  const settings = useSettings();
  const timer = useTimer();

  const targetMs = settings.pairTargetMs;
  const session = usePairSession(targetMs, count);

  const [includeUnsaved, setIncludeUnsaved] = useState(false);
  const [pair, setPair] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);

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
        includeUnsaved,
      }),
    [dictionary, weakQueue, logs, settings.weakCriteria, weakOnly, includeUnsaved],
  );
  const poolRef = useRef(pool);
  poolRef.current = pool;

  const show = useCallback(
    (drawn: string | null) => {
      setPair(drawn);
      setAdding(false);
      if (drawn) timer.start();
    },
    [timer],
  );

  useEffect(() => {
    if (pair !== null || session.finished) return;
    show(drawPair(poolRef.current, Math.random, null));
  }, [pair, session.finished, show]);

  const next = useCallback(() => {
    show(drawPair(poolRef.current, Math.random, pair));
  }, [show, pair]);

  /**
   * Acknowledge the current pair. Logs an ungraded rep, then either moves
   * straight on or — when there is no word yet — parks on the add form.
   */
  const acknowledge = useCallback(() => {
    if (!pair || adding) return;
    const latencyMs = timer.stop();
    const hadAssociation = wordFor(dictionary, pair) !== '';
    appendPairLog({ pair, direction: 'rapid', latencyMs, correct: null, hadAssociation });
    session.add({ pair, latencyMs, correct: null, hadAssociation });
    if (!hadAssociation) setAdding(true);
    else next();
  }, [pair, adding, timer, dictionary, session, next]);

  const flagWeak = useCallback(() => {
    if (pair) addWeakPair(pair, 'manual');
  }, [pair]);

  const restart = useCallback(() => {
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
      // No letters are ever typed while a pair is on screen, so letter
      // shortcuts are unambiguous here. (The add form owns the keyboard
      // whenever it is open — see `enabled` below.)
      if (key === 'w' || key === 'W' || key === ',') {
        event.preventDefault();
        flagWeak();
        return;
      }
      if (key === 'a' || key === 'A') {
        event.preventDefault();
        if (pair) setAdding(true);
        return;
      }
      if (key === 't' || key === 'T') {
        event.preventDefault();
        setIncludeUnsaved((v) => !v);
        return;
      }
      if (key === ' ' || key === 'Enter') {
        event.preventDefault();
        acknowledge();
      }
    },
    [restart, session.finished, flagWeak, pair, acknowledge],
  );

  useDrillKeys({ onKey, enabled: !adding });
  useStopTimerWhenFinished(timer, session.finished);

  const exit = useCallback(() => {
    if (!session.finished && session.reps.length > 0) session.finish();
    else onExit();
  }, [session, onExit]);

  const { summary } = session;
  const rateItems = sessionStatItems(summary, targetMs, [
    { label: 'pool', value: pool.pairs.length, tone: 'muted' },
  ]);

  const stats = (
    <StatBar align="right" items={rateItems}>
      <TimerDisplay timer={timer} size="sm" />
    </StatBar>
  );

  const hasWordNow = pair ? wordFor(dictionary, pair) !== '' : false;
  const suggestions = useMemo(
    () => (pair ? suggestedWords(pair, dictionary) : []),
    [pair, dictionary],
  );

  return (
    <DrillShell
      title="Rapid pairs"
      subtitle={
        includeUnsaved
          ? 'all 552 memo pairs — unsaved ones open the add form'
          : `${pool.pairs.length} saved pair${pool.pairs.length === 1 ? '' : 's'}`
      }
      stats={stats}
      shortcuts={SHORTCUTS}
      onExit={exit}
      footer={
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
            label="the instant you have it"
            sub={
              adding ? (
                <span className="tone-warn">no word yet — write one, or Esc to skip</span>
              ) : (
                <span className="dim">
                  <Keycap small>Space</Keycap>
                </span>
              )
            }
            tone={adding ? 'muted' : 'default'}
          >
            {pair}
          </BigPrompt>

          {adding ? (
            <InlineAddForm
              pair={pair}
              initialWord={wordFor(dictionary, pair)}
              initialNote={dictionary[pair]?.note ?? ''}
              suggestions={suggestions}
              withNote
              onSaved={next}
              onSkip={next}
            />
          ) : null}

          <div className="pairdrill__meter">
            <span className={summary.onTarget ? 'tone-good' : 'tone-bad'}>
              {summary.reps === 0 ? '–' : formatMs(summary.meanMs)}
            </span>
            <span className="dim"> mean vs {formatMs(targetMs)} target</span>
          </div>

          <div className="pairdrill__badges">
            {weakQueueSet.has(pair) ? <span className="badge badge--warn">weak queue</span> : null}
            {!hasWordNow && !adding ? (
              <span className="badge badge--bad">no association</span>
            ) : null}
            {summary.unsaved > 0 ? (
              <span className="dim">{summary.unsaved} unsaved met this session</span>
            ) : null}
          </div>
        </div>
      )}
    </DrillShell>
  );
}

export default RapidPairs;
