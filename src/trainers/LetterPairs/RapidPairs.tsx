/**
 * Mode C — Rapid pairs.
 *
 * Pure retrieval speed. A pair appears; the instant the association surfaces,
 * the user hits Space and the next pair is already there. The number that
 * matters most is how long it took.
 *
 * `S` is the other half of that claim: **I do not have it.** Without it the
 * only way past a pair you have gone blank on is to press Space and lie, which
 * both loses the signal and files a slow "success". A skip stops the clock,
 * files the rep as a miss, drops the pair into the weak queue and shows you the
 * word — the answer is worth more at the moment you have just failed to find it
 * than at any other time.
 *
 * Both halves are graded, and they must be: Space is `correct: true`, `S` is
 * `correct: false`, and together they are a recall rate — how often the word
 * was there. Grading only the skip made every accuracy this drill produced a
 * count of misses over misses, so the stat bar read 0% for a session that went
 * well and the dictionary held a pair at 0% forever for one blank in fifty.
 * The claim is self-reported either way; what it may not be is one-sided.
 *
 * With "all pairs" on, the pool opens to all 552 memo pairs, so pairs the
 * dictionary has never seen turn up. That is the point: meeting one is what
 * grows the dictionary. Those cards are **never clocked** — there is no
 * association to retrieve, so the add form opens immediately with the pair
 * prefilled (Escape skips it in one key) and what is logged is an *encounter*:
 * zero latency, ungraded, `hadAssociation: false`. Timing them used to mean the
 * seconds spent realising you had no word became the pair's recorded latency,
 * so writing a word for it instantly flagged it weak for being slow.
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
  { keys: ['S', '2'], label: "Don't have it — show me the word" },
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
  /**
   * Why the add form is open.
   *
   * - `'define'` — the pair had no word, so the card was never clocked. Closing
   *   files the encounter and deals the next pair.
   * - `'edit'`   — the user pressed `A` mid-card. That stops the clock, and the
   *   card is abandoned rather than logged: they broke off to write, which is
   *   not a retrieval time and not a miss either.
   */
  const [formMode, setFormMode] = useState<'define' | 'edit' | null>(null);
  /** Set by a skip: the word is on screen and the next key moves on. */
  const [missed, setMissed] = useState(false);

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
  // Read through a ref when dealing, so a save from the add form does not
  // change `show`'s identity and re-run the deal effect.
  const dictionaryRef = useRef(dictionary);
  dictionaryRef.current = dictionary;

  const show = useCallback(
    (drawn: string | null) => {
      setPair(drawn);
      setMissed(false);
      // A pair with no word is not a retrieval card: it opens the form
      // straight away and the clock never starts. See the file note.
      const unencoded = drawn !== null && wordFor(dictionaryRef.current, drawn) === '';
      setFormMode(unencoded ? 'define' : null);
      if (!drawn || unencoded) timer.reset();
      else timer.start();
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
   * File the encounter with a pair that had no word. Untimed and ungraded, and
   * flagged `hadAssociation: false` even when the user has just written the
   * word in the form — the rep happened before the word existed, so no latency
   * average may claim it.
   */
  const recordEncounter = useCallback(
    (target: string) => {
      appendPairLog({
        pair: target,
        direction: 'rapid',
        latencyMs: 0,
        correct: null,
        hadAssociation: false,
      });
      session.add({ pair: target, latencyMs: 0, correct: null, hadAssociation: false });
    },
    [session],
  );

  /**
   * The add form closed (saved or skipped). A `'define'` card files its
   * encounter; an `'edit'` card was already filed or abandoned. Either way the
   * next pair is dealt — the current one has been looked at.
   */
  const closeForm = useCallback(() => {
    if (formMode === 'define' && pair) recordEncounter(pair);
    next();
  }, [formMode, next, pair, recordEncounter]);

  /** "I had it." Files the rep as a hit with the time it took, then moves on. */
  const acknowledge = useCallback(() => {
    if (!pair || formMode !== null || missed) return;
    const latencyMs = timer.stop();
    appendPairLog({
      pair,
      direction: 'rapid',
      latencyMs,
      correct: true,
      hadAssociation: true,
    });
    session.add({ pair, latencyMs, correct: true, hadAssociation: true });
    next();
  }, [pair, formMode, missed, timer, session, next]);

  /**
   * "I don't have it." Files the rep as a miss, queues the pair and reveals the
   * word. The next Space deals.
   */
  const skip = useCallback(() => {
    if (!pair || formMode !== null || missed) return;
    const latencyMs = timer.stop();
    appendPairLog({
      pair,
      direction: 'rapid',
      latencyMs,
      correct: false,
      hadAssociation: true,
    });
    session.add({ pair, latencyMs, correct: false, hadAssociation: true });
    addWeakPair(pair, 'failed');
    setMissed(true);
  }, [pair, formMode, missed, timer, session]);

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
        // Breaking off to write stops the clock: whatever the card was going
        // to measure, it is not measuring it now.
        if (pair) {
          timer.stop();
          setFormMode('edit');
        }
        return;
      }
      if (key === 't' || key === 'T') {
        event.preventDefault();
        setIncludeUnsaved((v) => !v);
        return;
      }
      if (key === 's' || key === 'S' || key === '2') {
        event.preventDefault();
        skip();
        return;
      }
      if (key === ' ' || key === 'Enter') {
        event.preventDefault();
        // After a skip the word is on screen and the rep is already filed;
        // Space is only there to deal the next pair.
        if (missed) next();
        else acknowledge();
      }
    },
    [restart, session.finished, flagWeak, pair, timer, skip, missed, next, acknowledge],
  );

  useDrillKeys({ onKey, enabled: formMode === null });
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

  const word = pair ? wordFor(dictionary, pair) : '';
  const suggestions = useMemo(
    () => (pair ? suggestedWords(pair, dictionary) : []),
    [pair, dictionary],
  );

  return (
    <DrillShell
      title="Rapid pairs"
      subtitle={
        includeUnsaved
          ? 'all 552 memo pairs — unencoded ones open the add form, untimed'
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
            label={
              formMode === 'define'
                ? 'no word yet — not clocked'
                : formMode === 'edit'
                  ? 'writing the word — clock stopped'
                  : missed
                    ? 'the word was'
                    : 'the instant you have it'
            }
            sub={
              formMode !== null ? (
                <span className="tone-warn">write one, or Esc to skip</span>
              ) : missed ? (
                <span className="pairdrill__word">{word}</span>
              ) : (
                <span className="dim">
                  <Keycap small>Space</Keycap> had it · <Keycap small>S</Keycap> didn&rsquo;t
                </span>
              )
            }
            tone={formMode !== null || missed ? 'muted' : 'default'}
          >
            {pair}
          </BigPrompt>

          {formMode !== null ? (
            <InlineAddForm
              pair={pair}
              initialWord={word}
              initialNote={dictionary[pair]?.note ?? ''}
              suggestions={suggestions}
              withNote
              onSaved={closeForm}
              onSkip={closeForm}
            />
          ) : (
            <div className="pairdrill__grade">
              {missed ? (
                <button type="button" className="btn btn--primary" onClick={next}>
                  Next pair <Keycap small>Space</Keycap>
                </button>
              ) : (
                <>
                  <button type="button" className="btn btn--primary" onClick={acknowledge}>
                    Got it <Keycap small>Space</Keycap>
                  </button>
                  <button type="button" className="btn" onClick={skip}>
                    Don&rsquo;t have it <Keycap small>S</Keycap>
                  </button>
                </>
              )}
            </div>
          )}

          <div className="pairdrill__meter">
            <span className={summary.onTarget ? 'tone-good' : 'tone-bad'}>
              {summary.timed === 0 ? '–' : formatMs(summary.meanMs)}
            </span>
            <span className="dim"> mean vs {formatMs(targetMs)} target</span>
          </div>

          <div className="pairdrill__badges">
            {weakQueueSet.has(pair) ? <span className="badge badge--warn">weak queue</span> : null}
            {missed ? <span className="badge badge--bad">missed · queued</span> : null}
            {summary.unsaved > 0 ? (
              <span className="dim">{summary.unsaved} unencoded met this session</span>
            ) : null}
          </div>
        </div>
      )}
    </DrillShell>
  );
}

export default RapidPairs;
