/**
 * =============================================================================
 * useSnapDrill — the snap session's state machine
 * =============================================================================
 *
 * One card is a loop through four phases:
 *
 *      gate ──Space (or auto)──▶ arming ──jitter──▶ live ──answer/deadline──▶
 *        ▲                                                                  │
 *        └──────────────────────── feedback ◀───────────────────────────────┘
 *
 *   gate      blank screen. Nothing to read, nothing to pre-scan. This is the
 *             "look away" half of the drill and it is why the sticker always
 *             arrives cold.
 *   arming    still blank, for a randomised 220–620ms, with a fixation dot in
 *             the middle. The jitter is load-bearing: a fixed delay is a
 *             metronome you can answer to without looking.
 *   live      the sticker is up and the clock is running.
 *   feedback  the verdict, then straight back to the gate.
 *
 * WHERE THE CLOCK STARTS
 * ----------------------
 * `t0` is stamped in an effect that runs after the `live` commit, so it never
 * includes React's work. The cube itself is NOT unmounted between cards — the
 * trainer keeps it mounted and merely hides it, and this hook hands it the next
 * card at `arm()`, while the screen is still blank. By the time `live` lands,
 * the only thing left to do is flip a visibility class, so what `t0` measures
 * is the sticker appearing rather than a cube being built.
 *
 * ONE RESPONSE PER CARD
 * ---------------------
 * `answer()` closes the card. A second call before the next `live` is dropped,
 * which is what makes the "R… no, A!" case score as `R` whether it arrived from
 * the keyboard or from the microphone.
 *
 * TIMERS
 * ------
 * Every phase's timer is a `useEffect` with a cleanup rather than a loose
 * `setTimeout`, so a `StrictMode` double-mount, an early answer and an exit
 * all cancel cleanly instead of firing into a dead session.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { SpeffzLetter } from '../../cube';
import { mulberry32 } from '../../cube';
import type { AnswerInput } from '../../storage';
import { appendRecognitionLog } from '../../storage';
import type { CardItem, WeakSets } from '../StickerRecognition/shared';
import {
  DEFAULT_CONFIG,
  applyWeakOnly,
  buildCardPool,
  cardWeights,
  configLetters,
  isWeakCard,
  pickNextCard,
  sessionRecordFrom,
} from '../StickerRecognition/shared';
import { useDrillSession } from '../StickerRecognition/useDrillSession';
import type { SnapConfig, SnapOutcome, SnapRep } from './snap';
import { armDelayMs, autoGateDelayMs, feedbackMs, snapOutcome, storedOutcome } from './snap';

/** Where the current card is in the loop. */
export type SnapPhase = 'gate' | 'arming' | 'live' | 'feedback' | 'done';

/** The verdict on the card just answered. */
export interface SnapVerdict {
  card: CardItem;
  /** The letter that would have been correct. */
  correctLetter: SpeffzLetter;
  /** What was answered. `null` on a timeout. */
  answerLetter: string | null;
  latencyMs: number;
  outcome: SnapOutcome;
  input: AnswerInput;
}

export interface SnapDrill {
  phase: SnapPhase;
  /**
   * The card for THIS round. Set at `arm()`, so it is already in the DOM (and
   * hidden) through `arming` — do not render it before `phase === 'live'`.
   */
  card: CardItem | null;
  pool: readonly CardItem[];
  backfilled: boolean;
  weakCount: number;
  reps: readonly SnapRep[];
  verdict: SnapVerdict | null;
  /** Set when a letter was pressed before the sticker was up. Clears on `arm`. */
  falseStart: boolean;
  /** How many false starts this session — worth knowing, never logged as a rep. */
  falseStarts: number;
  /** Release the next card. Ignored unless the screen is blank. */
  arm: () => void;
  /**
   * Answer the card on screen. `atMs` is when the response happened on the
   * `performance.now()` clock — a keystroke's `event.timeStamp` or a voice
   * onset. Defaults to now. Responses that predate the card are ignored.
   */
  answer: (letter: string, input: AnswerInput, atMs?: number) => void;
  /** Note a letter pressed while the screen was blank. */
  noteFalseStart: () => void;
  /** Skip the rest of the verdict and go back to the gate. */
  skipFeedback: () => void;
  restart: () => void;
  finish: () => void;
}

export interface UseSnapDrillOptions {
  config: SnapConfig;
  /** The answer letter for the card on screen; `null` when there is no card. */
  answerLetterFor: (card: CardItem) => SpeffzLetter;
  /** Weak letters, snapshotted at session start. */
  weak: WeakSets;
  /** Deterministic sequence, for debugging. Defaults to `Math.random`. */
  seed?: number;
}

const MODE = 'snap';

export function useSnapDrill({
  config,
  answerLetterFor,
  weak,
  seed,
}: UseSnapDrillOptions): SnapDrill {
  // Bumping this rebuilds the pool and resets everything (see `restart`).
  const [session, setSession] = useState(0);

  const rngRef = useRef(seed === undefined ? Math.random : mulberry32(seed));
  const weakRef = useRef(weak);
  weakRef.current = weak;
  const answerLetterRef = useRef(answerLetterFor);
  answerLetterRef.current = answerLetterFor;

  const { pieceType, preset, custom, weakOnly, weighted, count, snapMs, deadlineMs, gate } = config;

  // The deck is frozen for the whole session: the weak sets are read once, or a
  // session would reshuffle itself out of the logs it is writing.
  const built = useMemo(() => {
    const letters = configLetters({ ...DEFAULT_CONFIG, preset, custom });
    const base = buildCardPool(pieceType, letters);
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

  // The thresholds go in alongside the config: a `snap` at a 400ms bar and one
  // at 1000ms are not the same result, and the rep alone cannot tell you which.
  const sessionId = useDrillSession(
    () =>
      sessionRecordFrom(MODE, config, {
        snapMs: config.snapMs,
        deadlineMs: config.deadlineMs,
        gate: config.gate,
        input: config.input,
      }),
    built,
  );

  const [phase, setPhase] = useState<SnapPhase>('gate');
  const [card, setCard] = useState<CardItem | null>(null);
  const [reps, setReps] = useState<SnapRep[]>([]);
  const [verdict, setVerdict] = useState<SnapVerdict | null>(null);
  const [falseStart, setFalseStart] = useState(false);
  const [falseStarts, setFalseStarts] = useState(0);

  const phaseRef = useRef(phase);
  phaseRef.current = phase;
  const cardRef = useRef(card);
  cardRef.current = card;
  const verdictRef = useRef(verdict);
  verdictRef.current = verdict;
  const repCountRef = useRef(0);
  /** `performance.now()` at the moment the sticker went up. */
  const t0 = useRef(0);
  /** Guards a card against a second response (a late voice result, a mash). */
  const answeredRef = useRef(false);

  // Reset for a new session. Skipped on the first build, whose state is already
  // the starting state.
  const firstBuild = useRef(true);
  useEffect(() => {
    if (firstBuild.current) {
      firstBuild.current = false;
      return;
    }
    repCountRef.current = 0;
    answeredRef.current = false;
    setPhase('gate');
    setCard(null);
    setReps([]);
    setVerdict(null);
    setFalseStart(false);
    setFalseStarts(0);
  }, [built]);

  const arm = useCallback(() => {
    if (phaseRef.current !== 'gate' || poolRef.current.length === 0) return;
    setFalseStart(false);
    answeredRef.current = false;
    // Chosen now, while the screen is blank, so the reveal is a class flip.
    setCard(pickNextCard(poolRef.current, cardRef.current, weightsRef.current, rngRef.current));
    setPhase('arming');
  }, []);

  /** File a finished card and move to its verdict. */
  const settle = useCallback(
    (
      current: CardItem,
      correctLetter: SpeffzLetter,
      answerLetter: string | null,
      latencyMs: number,
      outcome: SnapOutcome,
      input: AnswerInput,
    ) => {
      const rep: SnapRep = {
        letter: correctLetter,
        pieceType: current.pieceType,
        latencyMs,
        correct: outcome === 'snap' || outcome === 'hesitant',
        outcome,
        input,
        ...(answerLetter ? { answerLetter } : {}),
      };

      appendRecognitionLog({
        mode: MODE,
        pieceType: current.pieceType,
        letter: correctLetter,
        latencyMs,
        correct: rep.correct,
        // `correct` alone folds a snap and a hesitant answer together, which is
        // the distinction this whole drill exists to draw. See `storedOutcome`.
        outcome: storedOutcome(outcome),
        input,
        sessionId: sessionId(),
        ...(answerLetter ? { answerLetter } : {}),
      });

      setReps((previous) => [...previous, rep]);
      setVerdict({ card: current, correctLetter, answerLetter, latencyMs, outcome, input });
      repCountRef.current += 1;
      setPhase('feedback');
    },
    [sessionId],
  );

  const answer = useCallback(
    (letter: string, input: AnswerInput, atMs?: number) => {
      const current = cardRef.current;
      if (!current || phaseRef.current !== 'live' || answeredRef.current) return;

      const at = atMs === undefined || !Number.isFinite(atMs) ? performance.now() : atMs;
      // A response that started before the sticker did belongs to the previous
      // card (a trailing voice result) or to nothing at all — never to this one.
      if (at < t0.current) return;

      answeredRef.current = true;
      const correctLetter = answerLetterRef.current(current);
      const latencyMs = Math.max(0, Math.round(at - t0.current));
      const given = letter.toUpperCase();
      settle(
        current,
        correctLetter,
        given,
        latencyMs,
        snapOutcome({ correct: given === correctLetter, latencyMs, snapMs }),
        input,
      );
    },
    [settle, snapMs],
  );

  const noteFalseStart = useCallback(() => {
    if (phaseRef.current !== 'gate' && phaseRef.current !== 'arming') return;
    setFalseStart(true);
    setFalseStarts((n) => n + 1);
    // Back to the blank gate: a card you started answering before seeing it is
    // not a card, so it is neither shown nor scored.
    setPhase('gate');
  }, []);

  const skipFeedback = useCallback(() => {
    if (phaseRef.current !== 'feedback') return;
    setVerdict(null);
    setPhase(count !== null && repCountRef.current >= count ? 'done' : 'gate');
  }, [count]);

  const restart = useCallback(() => setSession((n) => n + 1), []);

  const finish = useCallback(() => {
    setVerdict(null);
    setPhase('done');
  }, []);

  // ---------------------------------------------------------------------------
  // Phase timers
  // ---------------------------------------------------------------------------

  // `gate` in auto mode: release the next card by itself.
  useEffect(() => {
    if (phase !== 'gate' || gate !== 'auto' || built.pool.length === 0) return;
    const timer = setTimeout(arm, autoGateDelayMs(rngRef.current));
    return () => clearTimeout(timer);
  }, [arm, built.pool.length, gate, phase]);

  // `arming`: the blank jitter before the reveal.
  useEffect(() => {
    if (phase !== 'arming') return;
    const timer = setTimeout(() => setPhase('live'), armDelayMs(rngRef.current));
    return () => clearTimeout(timer);
  }, [phase]);

  // `live`: start the clock (after the commit, so React's work is excluded) and
  // arm the deadline from the same instant.
  useEffect(() => {
    if (phase !== 'live') return;
    t0.current = performance.now();
    if (deadlineMs === null) return;
    const timer = setTimeout(() => {
      const current = cardRef.current;
      if (!current || answeredRef.current) return;
      answeredRef.current = true;
      settle(
        current,
        answerLetterRef.current(current),
        null,
        deadlineMs,
        'timeout',
        config.input,
      );
    }, deadlineMs);
    return () => clearTimeout(timer);
  }, [config.input, deadlineMs, phase, settle]);

  // `feedback`: hold the verdict, then back to the gate (or end the session).
  useEffect(() => {
    if (phase !== 'feedback') return;
    const outcome = verdictRef.current?.outcome ?? 'snap';
    const timer = setTimeout(() => {
      setVerdict(null);
      setPhase(count !== null && repCountRef.current >= count ? 'done' : 'gate');
    }, feedbackMs(outcome));
    return () => clearTimeout(timer);
  }, [count, phase]);

  return {
    phase,
    card,
    pool: built.pool,
    backfilled: built.backfilled,
    weakCount: built.weakCount,
    reps,
    verdict,
    falseStart,
    falseStarts,
    arm,
    answer,
    noteFalseStart,
    skipFeedback,
    restart,
    finish,
  };
}
