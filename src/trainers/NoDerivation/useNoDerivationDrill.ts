/**
 * =============================================================================
 * useNoDerivationDrill — the no-derivation session's state machine
 * =============================================================================
 *
 * One card is a short loop:
 *
 *      live ──correct──────────────────────────────▶ live (next card)
 *        │
 *        ├──pass / wrong / deadline──▶ reveal ──▶ live (next card)
 *        │
 *        └──backtick───────────────▶ void the last rep and carry on
 *
 * There is no gate between cards and no animation: a correct answer puts the
 * next sticker up in the same frame. A set of 50 is meant to take about two
 * minutes, because the drill only works if you actually run it often.
 *
 * WHERE THE CLOCK STARTS
 * ----------------------
 * `t0` is stamped in an effect that runs after the card is committed to the
 * DOM, so it measures "sticker on screen → key", never React's render work. The
 * deadline is armed from the same instant, in the same effect, so the two can
 * never disagree. Pausing clears both; resuming re-stamps and gives a full
 * deadline back.
 *
 * VOIDING A TYPO
 * --------------
 * `voidLast()` removes the last rep from the session AND deletes the log record
 * it wrote. This is the only place in the app that deletes a rep it just made,
 * and it is deliberate: a `K` where you meant `L` is a finger error, and filing
 * it as a wrong association corrupts exactly the statistic the drill exists to
 * produce. The prompt counter (`step`) is NOT rewound — review scheduling keys
 * on it, and rewinding would shift entries already in the queue. The voided
 * card is re-queued for a near-term retry instead.
 *
 * SNAPSHOTTING
 * ------------
 * The pool is built once per session (and again on `restart`). Weak letters
 * come out of the logs this drill is actively appending to, so recomputing
 * mid-session would reshuffle the deck under the user.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { SpeffzLetter } from '../../cube';
import { mulberry32 } from '../../cube';
import { appendRecognitionLog, removeRecognitionLogs } from '../../storage';
import type { CardItem, WeakSets } from '../StickerRecognition/shared';
import {
  DEFAULT_CONFIG,
  applyWeakOnly,
  buildCardPool,
  cardWeights,
  configLetters,
  isWeakCard,
  sessionRecordFrom,
} from '../StickerRecognition/shared';
import { useDrillSession } from '../StickerRecognition/useDrillSession';
import type { NoDerivationConfig, RecallOutcome, RecallRep, ReviewEntry } from './noDerivation';
import {
  dropReviewsFrom,
  gradeAnswer,
  isDirectRecall,
  nextPrompt,
  repPrompt,
  revealMsFor,
  scheduleRetry,
  scheduleReviews,
} from './noDerivation';

const MODE = 'no-derivation';

/** What is shown while a failed card's answer is held on screen. */
export interface RecallReveal {
  card: CardItem;
  /** The letter that would have been correct. */
  correctLetter: SpeffzLetter;
  /** What was pressed. `null` on a pass and on a timeout. */
  answerLetter: string | null;
  outcome: RecallOutcome;
  latencyMs: number;
}

/** Everything the drill screen needs to render and drive a session. */
export interface NoDerivationDrill {
  /** The card on screen. `null` only when the pool is empty. */
  card: CardItem | null;
  /** True when this card came off the review queue rather than the pool. */
  fromReview: boolean;
  pool: readonly CardItem[];
  /** True when "weak only" could not be honoured and the full pool is in use. */
  backfilled: boolean;
  weakCount: number;
  reps: readonly RecallRep[];
  /** Set while a failed card's answer is on screen; input is ignored meanwhile. */
  reveal: RecallReveal | null;
  done: boolean;
  paused: boolean;
  /** How many reps were discarded as typos this session. */
  typos: number;
  /** True from a discard until the next card. Drives the transient note. */
  justVoided: boolean;
  /** Bumped on every direct recall — use as a `key` for the pass flash. */
  hits: number;
  /** Latency of the last scored card, `null` before the first. */
  lastLatencyMs: number | null;
  /** How many reviews are waiting to come back around. */
  queued: number;
  /** Prompts shown so far. Monotonic — voiding a typo does not rewind it. */
  prompts: number;
  /**
   * Answer the card on screen. `atMs` is when the key landed on the
   * `performance.now()` clock (a `KeyboardEvent.timeStamp`); it defaults to now.
   */
  answer: (letter: string, atMs?: number) => void;
  /** "I could derive this, but it did not come to me." No penalty. */
  pass: () => void;
  /** Discard the most recent rep as a keyboard error. */
  voidLast: () => void;
  togglePause: () => void;
  /** Start over with the same config (re-snapshots the weak letters). */
  restart: () => void;
  /** End the session now and go to the summary. */
  finish: () => void;
}

export interface UseNoDerivationDrillOptions {
  config: NoDerivationConfig;
  /** The answer letter for a card — the target letter in scrambled+target mode. */
  answerLetterFor: (card: CardItem) => SpeffzLetter;
  /** Weak letters, snapshotted at session start. */
  weak: WeakSets;
  /** Deterministic sequence, for debugging. Defaults to `Math.random`. */
  seed?: number;
}

export function useNoDerivationDrill({
  config,
  answerLetterFor,
  weak,
  seed,
}: UseNoDerivationDrillOptions): NoDerivationDrill {
  // A session generation counter: bumping it rebuilds the pool and resets state.
  const [session, setSession] = useState(0);

  const rngRef = useRef(seed === undefined ? Math.random : mulberry32(seed));
  const weakRef = useRef(weak);
  weakRef.current = weak;
  const answerLetterRef = useRef(answerLetterFor);
  answerLetterRef.current = answerLetterFor;

  const { pieceType, preset, custom, weakOnly, weighted, count, instantMs, deadlineMs, revealMs } =
    config;

  const built = useMemo(() => {
    const letters = configLetters({ ...DEFAULT_CONFIG, preset, custom });
    const base = buildCardPool(pieceType, letters);
    // Read once, on purpose: the deck is frozen for the whole session.
    const snapshot = weakRef.current;
    const narrowed = weakOnly
      ? applyWeakOnly(base, snapshot)
      : {
          pool: base,
          backfilled: false,
          weakCount: base.filter((c) => isWeakCard(c, snapshot)).length,
        };
    return { ...narrowed, weights: weighted ? cardWeights(narrowed.pool, snapshot) : null };
  }, [pieceType, preset, custom, weakOnly, weighted, session]);

  const poolRef = useRef(built.pool);
  poolRef.current = built.pool;
  const weightsRef = useRef(built.weights);
  weightsRef.current = built.weights;

  // The thresholds matter as much as the pool here: `instant` vs `direct` is a
  // verdict against `instantMs`, and every `timeout` is one against `deadlineMs`.
  const sessionId = useDrillSession(
    () =>
      sessionRecordFrom(MODE, config, {
        instantMs: config.instantMs,
        deadlineMs: config.deadlineMs,
        revealMs: config.revealMs,
      }),
    built,
  );

  const [card, setCard] = useState<CardItem | null>(() =>
    built.pool.length > 0
      ? nextPrompt(built.pool, built.weights, [], 0, null, rngRef.current).card
      : null,
  );
  const [fromReview, setFromReview] = useState(false);
  const [reps, setReps] = useState<RecallRep[]>([]);
  const [reveal, setReveal] = useState<RecallReveal | null>(null);
  const [paused, setPaused] = useState(false);
  const [done, setDone] = useState(false);
  const [typos, setTypos] = useState(0);
  const [justVoided, setJustVoided] = useState(false);
  const [hits, setHits] = useState(0);
  const [lastLatencyMs, setLastLatencyMs] = useState<number | null>(null);
  const [queued, setQueued] = useState(0);
  const [prompts, setPrompts] = useState(0);

  const cardRef = useRef(card);
  cardRef.current = card;
  const repsRef = useRef<RecallRep[]>(reps);
  repsRef.current = reps;
  const pausedRef = useRef(paused);
  pausedRef.current = paused;
  const doneRef = useRef(done);
  doneRef.current = done;

  /** Pending reviews. A ref, because a card is chosen inside a callback. */
  const queueRef = useRef<ReviewEntry[]>([]);
  /** Prompts shown. Monotonic — see the note on voiding at the top of the file. */
  const stepRef = useRef(0);
  /** Reps kept. Not `reps.length`: this is read synchronously inside callbacks. */
  const repCountRef = useRef(0);
  /** True while a reveal is up; every key except the typo key is ignored. */
  const revealingRef = useRef(false);
  /** Guards a card against a second response (a mash, a key during a reveal). */
  const closedRef = useRef(false);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  /** `performance.now()` at the moment the sticker went up. */
  const t0 = useRef(0);

  const setQueue = useCallback((next: ReviewEntry[]) => {
    queueRef.current = next;
    setQueued(next.length);
  }, []);

  const clearHold = useCallback(() => {
    if (timerRef.current !== null) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    revealingRef.current = false;
  }, []);

  useEffect(() => clearHold, [clearHold]);

  // Reset for a new session (restart, or a config change while mounted). The
  // first run is skipped: the initial state above is already correct.
  const firstBuild = useRef(true);
  useEffect(() => {
    if (firstBuild.current) {
      firstBuild.current = false;
      return;
    }
    clearHold();
    queueRef.current = [];
    stepRef.current = 0;
    repCountRef.current = 0;
    closedRef.current = false;
    setQueued(0);
    setPrompts(0);
    setReps([]);
    setReveal(null);
    setPaused(false);
    setDone(false);
    setTypos(0);
    setJustVoided(false);
    setHits(0);
    setLastLatencyMs(null);
    setFromReview(false);
    setCard(
      built.pool.length > 0
        ? nextPrompt(built.pool, built.weights, [], 0, null, rngRef.current).card
        : null,
    );
  }, [built, clearHold]);

  /** Put the next prompt up. Advances the prompt counter first. */
  const advance = useCallback(() => {
    const pool = poolRef.current;
    if (pool.length === 0) return;
    stepRef.current += 1;
    const next = nextPrompt(
      pool,
      weightsRef.current,
      queueRef.current,
      stepRef.current,
      cardRef.current,
      rngRef.current,
    );
    setQueue(next.queue);
    setFromReview(next.fromReview);
    setCard(next.card);
    setPrompts(stepRef.current);
    setJustVoided(false);
  }, [setQueue]);

  /**
   * File a finished card: record it, log it, queue its reviews if it failed,
   * then either hold the answer on screen or go straight to the next card.
   */
  const settle = useCallback(
    (
      current: CardItem,
      correctLetter: SpeffzLetter,
      answerLetter: string | null,
      latencyMs: number,
      outcome: RecallOutcome,
    ) => {
      const correct = isDirectRecall(outcome);
      const step = stepRef.current;

      const log = appendRecognitionLog({
        mode: MODE,
        pieceType: current.pieceType,
        letter: correctLetter,
        latencyMs,
        correct,
        outcome,
        sessionId: sessionId(),
        ...(answerLetter ? { answerLetter } : {}),
      });

      const rep: RecallRep = {
        // Filed under the letter that had to be produced, so per-letter stats
        // stay meaningful in target mode.
        letter: correctLetter,
        pieceType: current.pieceType,
        latencyMs,
        correct,
        outcome,
        step,
        logId: log.id,
        ...(answerLetter ? { answerLetter } : {}),
        ...(correctLetter === current.letter ? {} : { prompt: { ...current } }),
      };

      setReps((previous) => [...previous, rep]);
      setLastLatencyMs(latencyMs);
      repCountRef.current += 1;

      // A card you did not simply know comes back twice — see `scheduleReviews`.
      if (!correct) setQueue(scheduleReviews(queueRef.current, current, step, rngRef.current));

      const finished = count !== null && repCountRef.current >= count;
      const hold = revealMsFor(outcome, revealMs);

      if (hold === 0) {
        // Instant next card. The flash is a sibling overlay, so it never blocks.
        setHits((n) => n + 1);
        if (finished) setDone(true);
        else advance();
        return;
      }

      setReveal({ card: current, correctLetter, answerLetter, outcome, latencyMs });
      revealingRef.current = true;
      timerRef.current = setTimeout(() => {
        timerRef.current = null;
        revealingRef.current = false;
        setReveal(null);
        if (repCountRef.current >= (count ?? Infinity)) setDone(true);
        else advance();
      }, hold);
    },
    [advance, count, revealMs, sessionId, setQueue],
  );

  /** True when a response should be ignored: no card, held, paused or over. */
  const blocked = useCallback(
    () =>
      cardRef.current === null || closedRef.current || revealingRef.current || pausedRef.current || doneRef.current,
    [],
  );

  const answer = useCallback(
    (letter: string, atMs?: number) => {
      if (blocked()) return;
      const current = cardRef.current;
      if (!current) return;

      const at = atMs === undefined || !Number.isFinite(atMs) ? performance.now() : atMs;
      // A key that predates the card belongs to nothing; never to this one.
      if (at < t0.current) return;

      closedRef.current = true;
      const correctLetter = answerLetterRef.current(current);
      const latencyMs = Math.max(0, Math.round(at - t0.current));
      const given = letter.toUpperCase();
      settle(
        current,
        correctLetter,
        given,
        latencyMs,
        gradeAnswer(given === correctLetter, latencyMs, instantMs),
      );
    },
    [blocked, instantMs, settle],
  );

  const pass = useCallback(() => {
    if (blocked()) return;
    const current = cardRef.current;
    if (!current) return;
    closedRef.current = true;
    settle(
      current,
      answerLetterRef.current(current),
      null,
      Math.max(0, Math.round(performance.now() - t0.current)),
      'pass',
    );
  }, [blocked, settle]);

  const voidLast = useCallback(() => {
    if (doneRef.current) return;
    const last = repsRef.current[repsRef.current.length - 1];
    if (!last) return;

    // The record and the rep both go. This is the one deletion in the app, and
    // it is what keeps a fat-fingered key out of the confusion statistics.
    if (last.logId) removeRecognitionLogs((record) => record.id === last.logId);
    setReps((previous) => previous.slice(0, -1));
    repCountRef.current = Math.max(0, repCountRef.current - 1);
    setTypos((n) => n + 1);

    // Withdraw the reviews that rep scheduled and queue one near-term retry:
    // the card was never really answered, so it should come back soon.
    const prompt = repPrompt(last);
    setQueue(
      scheduleRetry(
        dropReviewsFrom(queueRef.current, last.step),
        prompt,
        stepRef.current,
        rngRef.current,
      ),
    );

    // Voiding during that rep's own reveal means the answer no longer needs
    // studying — drop it and move on rather than sitting out the hold.
    if (revealingRef.current) {
      clearHold();
      setReveal(null);
      advance();
    }
    // After `advance`, which clears it: the note belongs to the card you are
    // about to see, not to the one you just discarded.
    setJustVoided(true);
  }, [advance, clearHold, setQueue]);

  const togglePause = useCallback(() => {
    if (doneRef.current || revealingRef.current) return;
    setPaused((p) => !p);
  }, []);

  const restart = useCallback(() => {
    clearHold();
    setSession((n) => n + 1);
  }, [clearHold]);

  const finish = useCallback(() => {
    clearHold();
    setReveal(null);
    setDone(true);
  }, [clearHold]);

  // Start the clock once the card is on screen, and arm the deadline from the
  // same instant. Both are cleared by a pause, a reveal or the end of the
  // session, so a stale deadline can never fire into the next card.
  //
  // The card is also re-opened to input HERE rather than in `advance`, so that a
  // key landing in the frame between "next card chosen" and "next card
  // committed" cannot be timed against the previous card's `t0`.
  useEffect(() => {
    if (!card || paused || done || reveal) return;
    t0.current = performance.now();
    closedRef.current = false;
    const timer = setTimeout(() => {
      if (blocked()) return;
      const current = cardRef.current;
      if (!current) return;
      closedRef.current = true;
      settle(current, answerLetterRef.current(current), null, deadlineMs, 'timeout');
    }, deadlineMs);
    return () => clearTimeout(timer);
  }, [blocked, card, deadlineMs, done, paused, reveal, settle]);

  return {
    // The last card stays on screen after `done` — the trainer swaps to the
    // summary on the next commit, and a blank frame between would flicker.
    card,
    fromReview,
    pool: built.pool,
    backfilled: built.backfilled,
    weakCount: built.weakCount,
    reps,
    reveal,
    done,
    paused,
    typos,
    justVoided,
    hits,
    lastLatencyMs,
    queued,
    prompts,
    answer,
    pass,
    voidLast,
    togglePause,
    restart,
    finish,
  };
}
