/**
 * =============================================================================
 * useRecognitionDrill — the session engine behind both recognition trainers
 * =============================================================================
 *
 * Owns everything that is identical between "sticker → letter" and
 * "letter → sticker":
 *
 *   card scheduling · latency measurement · logging · session bookkeeping ·
 *   wrong-answer hold · pause · restart
 *
 * The trainers keep only what actually differs: how the prompt is drawn and how
 * an answer arrives (a keystroke vs a click).
 *
 * LATENCY
 * -------
 * `t0` is stamped in an effect that runs after the card is committed to the
 * DOM, so it measures from "the sticker is on screen" to the answer — never
 * including React's render work. It is re-stamped after a resume and after a
 * wrong answer's hold expires.
 *
 * SNAPSHOTTING
 * ------------
 * The pool is computed once per session (and again on `restart`). Weak letters
 * come from the logs, which this drill is actively appending to; recomputing
 * mid-session would quietly reshuffle the deck under the user.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { PieceType, SpeffzLetter } from '../../cube';
import { mulberry32 } from '../../cube';
import type { RecognitionMode } from '../../storage';
import { appendRecognitionLog } from '../../storage';
import type { CardItem, DrillConfig, SessionRep, WeakSets } from './shared';
import {
  DEFAULT_CONFIG,
  applyWeakOnly,
  buildCardPool,
  cardWeights,
  configLetters,
  isWeakCard,
  pickNextCard,
  sessionRecordFrom,
} from './shared';
import { useDrillSession } from './useDrillSession';

/** How the user answered a card. */
export interface DrillAnswer {
  correct: boolean;
  /** The letter the user gave, when the answer maps onto one. */
  answerLetter?: string;
  /** Reverse recognition: the piece type of the sticker that was clicked. */
  answerPieceType?: PieceType;
  /** Reverse recognition: the facelet that was clicked (for the wrong marker). */
  answerFacelet?: number;
  /**
   * The letter this rep is *filed under*, when it differs from the card's own.
   *
   * Cards are scheduled by the highlighted position (that is what the pool, the
   * weak weighting and the no-repeat rule key on), but the stat that matters is
   * always the letter the user had to produce. In sticker recognition's
   * scrambled + target mode those differ: the card is position `C`, the answer
   * is wherever that sticker belongs. Defaults to the card's letter.
   */
  recordLetter?: SpeffzLetter;
}

/** What is shown while a wrong answer is held on screen. */
export interface WrongFeedback {
  card: CardItem;
  /** The letter that would have been correct (see `DrillAnswer.recordLetter`). */
  correctLetter: SpeffzLetter;
  answerLetter: string | null;
  answerPieceType: PieceType | null;
  answerFacelet: number | null;
  latencyMs: number;
}

/** Everything a recognition trainer needs to render and drive a session. */
export interface RecognitionDrill {
  /** The card on screen. `null` only when the pool is empty. */
  card: CardItem | null;
  /** The cards this session draws from (after weak filtering). */
  pool: readonly CardItem[];
  /** True when "weak only" could not be honoured and the full pool is in use. */
  backfilled: boolean;
  /** How many cards were weak when the session started. */
  weakCount: number;
  reps: readonly SessionRep[];
  /** `true` once the configured card count is reached (or `finish()` is called). */
  done: boolean;
  paused: boolean;
  /** Set while a wrong answer is held on screen; input is ignored meanwhile. */
  wrong: WrongFeedback | null;
  /** Bumped on every correct answer — use as a `key` for the pass flash. */
  correctFlashes: number;
  /** Latency of the last answered card, `null` before the first. */
  lastLatencyMs: number | null;
  /** Answer the current card. Ignored while paused, holding or finished. */
  submit: (answer: DrillAnswer) => void;
  togglePause: () => void;
  /** Start over with the same config (re-snapshots the weak letters). */
  restart: () => void;
  /** End the session now and go to the summary. */
  finish: () => void;
}

export interface UseRecognitionDrillOptions {
  mode: RecognitionMode;
  config: DrillConfig;
  /** Weak letters, snapshotted at session start. */
  weak: WeakSets;
  /** How long a wrong answer stays on screen, in ms. */
  wrongHoldMs: number;
  /** Deterministic sequence, for debugging. Defaults to `Math.random`. */
  seed?: number;
}

export function useRecognitionDrill({
  mode,
  config,
  weak,
  wrongHoldMs,
  seed,
}: UseRecognitionDrillOptions): RecognitionDrill {
  // A session generation counter: bumping it rebuilds the pool and resets state.
  const [session, setSession] = useState(0);

  const rngRef = useRef(seed === undefined ? Math.random : mulberry32(seed));
  const weakRef = useRef(weak);
  weakRef.current = weak;

  const { pieceType, preset, custom, weakOnly, weighted, count } = config;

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
    const weights = weighted ? cardWeights(narrowed.pool, snapshot) : null;
    return { ...narrowed, weights };
  }, [pieceType, preset, custom, weakOnly, weighted, session]);

  const poolRef = useRef(built.pool);
  poolRef.current = built.pool;
  const weightsRef = useRef(built.weights);
  weightsRef.current = built.weights;

  // Keyed on `built`, which is the session: it is rebuilt by `restart` and by
  // any config change that would reshuffle the deck.
  const sessionId = useDrillSession(() => sessionRecordFrom(mode, config), built);

  const [card, setCard] = useState<CardItem | null>(() =>
    built.pool.length > 0 ? pickNextCard(built.pool, null, built.weights, rngRef.current) : null,
  );
  const cardRef = useRef(card);
  cardRef.current = card;

  const [reps, setReps] = useState<SessionRep[]>([]);
  const repCountRef = useRef(0);
  const [wrong, setWrong] = useState<WrongFeedback | null>(null);
  const [correctFlashes, setCorrectFlashes] = useState(0);
  const [paused, setPaused] = useState(false);
  const [done, setDone] = useState(false);
  const [lastLatencyMs, setLastLatencyMs] = useState<number | null>(null);

  const holdingRef = useRef(false);
  const pausedRef = useRef(false);
  pausedRef.current = paused;
  const doneRef = useRef(false);
  doneRef.current = done;
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const t0 = useRef(0);

  const clearHold = useCallback(() => {
    if (timerRef.current !== null) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    holdingRef.current = false;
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
    repCountRef.current = 0;
    setReps([]);
    setWrong(null);
    setPaused(false);
    setDone(false);
    setLastLatencyMs(null);
    setCard(
      built.pool.length > 0 ? pickNextCard(built.pool, null, built.weights, rngRef.current) : null,
    );
  }, [built, clearHold]);

  // Stamp the clock once the card (and its highlight) is on screen.
  useEffect(() => {
    if (!card || paused || done || wrong) return;
    t0.current = performance.now();
  }, [card, paused, done, wrong]);

  const advance = useCallback(() => {
    const pool = poolRef.current;
    if (pool.length === 0) return;
    setCard(pickNextCard(pool, cardRef.current, weightsRef.current, rngRef.current));
  }, []);

  const submit = useCallback(
    (answer: DrillAnswer) => {
      const current = cardRef.current;
      if (!current || holdingRef.current || pausedRef.current || doneRef.current) return;

      const latencyMs = Math.max(0, Math.round(performance.now() - t0.current));
      // The rep and the log are filed under the letter the user had to produce,
      // which is the card's own letter unless the trainer says otherwise.
      const letter = answer.recordLetter ?? current.letter;
      const rep: SessionRep = {
        letter,
        pieceType: current.pieceType,
        latencyMs,
        correct: answer.correct,
        ...(answer.answerLetter ? { answerLetter: answer.answerLetter } : {}),
        ...(answer.answerPieceType ? { answerPieceType: answer.answerPieceType } : {}),
      };

      appendRecognitionLog({
        mode,
        pieceType: current.pieceType,
        letter,
        latencyMs,
        correct: answer.correct,
        sessionId: sessionId(),
        ...(answer.answerLetter ? { answerLetter: answer.answerLetter } : {}),
      });

      setReps((previous) => [...previous, rep]);
      setLastLatencyMs(latencyMs);
      repCountRef.current += 1;
      const finished = count !== null && repCountRef.current >= count;

      if (answer.correct) {
        // Instant next card. The flash is a sibling overlay, so it never blocks.
        setCorrectFlashes((n) => n + 1);
        if (finished) setDone(true);
        else advance();
        return;
      }

      setWrong({
        card: current,
        correctLetter: letter,
        answerLetter: answer.answerLetter ?? null,
        answerPieceType: answer.answerPieceType ?? null,
        answerFacelet: answer.answerFacelet ?? null,
        latencyMs,
      });
      holdingRef.current = true;
      timerRef.current = setTimeout(() => {
        timerRef.current = null;
        holdingRef.current = false;
        setWrong(null);
        if (finished) setDone(true);
        else advance();
      }, wrongHoldMs);
    },
    [advance, count, mode, sessionId, wrongHoldMs],
  );

  const togglePause = useCallback(() => {
    if (doneRef.current || holdingRef.current) return;
    setPaused((p) => !p);
  }, []);

  const restart = useCallback(() => {
    clearHold();
    setSession((n) => n + 1);
  }, [clearHold]);

  const finish = useCallback(() => {
    clearHold();
    setWrong(null);
    setDone(true);
  }, [clearHold]);

  return {
    // The last card stays on screen after `done` — the trainer swaps to the
    // summary on the next commit, and a blank frame in between would flicker.
    card,
    pool: built.pool,
    backfilled: built.backfilled,
    weakCount: built.weakCount,
    reps,
    done,
    paused,
    wrong,
    correctFlashes,
    lastLatencyMs,
    submit,
    togglePause,
    restart,
    finish,
  };
}
