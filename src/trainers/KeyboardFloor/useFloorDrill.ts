/**
 * =============================================================================
 * useFloorDrill — the calibration set's state machine
 * =============================================================================
 *
 * One card is a two-phase loop:
 *
 *     gap ──jitter──▶ live ──key / timeout──▶ gap ──▶ …
 *
 *   gap   blank, 150–450ms, randomised. A key pressed here is a false start:
 *         the card is discarded, not scored, so the set cannot be typed to a
 *         rhythm. (Discarded, not penalised — a false start is a measurement
 *         failure, not a mistake by the user.)
 *   live  the letter is up and the clock is running.
 *
 * There is no feedback phase. A floor set is a hundred cards and a verdict
 * flash between each would triple its length and add nothing: the only feedback
 * that matters is the median at the end. A wrong key still ends the card.
 *
 * WHERE THE CLOCK STARTS
 * ----------------------
 * `t0` is stamped in an effect that runs after the `live` commit, so React's
 * render work is never inside the measurement. The answer is timed from the
 * keystroke's `event.timeStamp` where the browser gives us one, which is the
 * hardware timestamp rather than the moment our handler happened to run.
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import type { SpeffzLetter } from '../../cube';
import { mulberry32 } from '../../cube';
import { appendFloorLog } from '../../storage';
import type { FloorConfig, FloorRep } from './keyboardFloor';
import { FLOOR_TIMEOUT_MS, gapMs, nextLetter } from './keyboardFloor';

/** Where the current card is in the loop. */
export type FloorPhase = 'gap' | 'live' | 'done';

export interface FloorDrill {
  phase: FloorPhase;
  /** The letter to press. Only rendered while `phase === 'live'`. */
  letter: SpeffzLetter | null;
  reps: readonly FloorRep[];
  /** Set when a key was pressed during the blank. Clears on the next card. */
  falseStart: boolean;
  /** How many false starts this set — worth knowing, never scored. */
  falseStarts: number;
  /** Answer the card on screen. `atMs` is on the `performance.now()` clock. */
  answer: (key: string, atMs?: number) => void;
  /** Note a key pressed while the screen was blank. */
  noteFalseStart: () => void;
  /** End the set early, keeping the reps so far. */
  finish: () => void;
}

export interface UseFloorDrillOptions {
  config: FloorConfig;
  onFinished: (reps: readonly FloorRep[], falseStarts: number) => void;
  /** Deterministic sequence, for debugging. Defaults to `Math.random`. */
  seed?: number;
}

export function useFloorDrill({ config, onFinished, seed }: UseFloorDrillOptions): FloorDrill {
  const rngRef = useRef(seed === undefined ? Math.random : mulberry32(seed));

  const [phase, setPhase] = useState<FloorPhase>('gap');
  const [letter, setLetter] = useState<SpeffzLetter | null>(null);
  const [reps, setReps] = useState<FloorRep[]>([]);
  const [falseStart, setFalseStart] = useState(false);
  const [falseStarts, setFalseStarts] = useState(0);
  const falseStartsRef = useRef(0);

  const phaseRef = useRef(phase);
  phaseRef.current = phase;
  const letterRef = useRef(letter);
  letterRef.current = letter;
  const repsRef = useRef(reps);
  repsRef.current = reps;
  const previousRef = useRef<SpeffzLetter | null>(null);
  /** `performance.now()` when the letter went up. */
  const t0 = useRef(0);
  /** Guards a card against a second key (a mash, a held chord). */
  const answeredRef = useRef(false);
  const finishedRef = useRef(false);

  const onFinishedRef = useRef(onFinished);
  onFinishedRef.current = onFinished;

  const now = useCallback(
    () => (typeof performance === 'undefined' ? Date.now() : performance.now()),
    [],
  );

  const end = useCallback(() => {
    if (finishedRef.current) return;
    finishedRef.current = true;
    setPhase('done');
    onFinishedRef.current(repsRef.current, falseStartsRef.current);
  }, []);

  // The blank between cards. A cleanup-bound timer rather than a loose
  // setTimeout, so a StrictMode double-mount or an early exit cancels cleanly.
  useEffect(() => {
    if (phase !== 'gap') return;
    const id = setTimeout(() => {
      const next = nextLetter(previousRef.current, rngRef.current);
      previousRef.current = next;
      answeredRef.current = false;
      setFalseStart(false);
      setLetter(next);
      setPhase('live');
    }, gapMs(rngRef.current));
    return () => clearTimeout(id);
  }, [phase, reps.length]);

  // Start the clock only once the letter is actually committed to the DOM.
  useEffect(() => {
    if (phase !== 'live') return;
    t0.current = now();
  }, [phase, letter, now]);

  // An abandoned card. Not scored — a two-second floor rep is inattention, and
  // averaging it in would inflate the one number the whole app subtracts.
  useEffect(() => {
    if (phase !== 'live') return;
    const id = setTimeout(() => {
      if (answeredRef.current) return;
      answeredRef.current = true;
      setPhase('gap');
    }, FLOOR_TIMEOUT_MS);
    return () => clearTimeout(id);
  }, [phase, letter]);

  const answer = useCallback(
    (key: string, atMs?: number) => {
      if (phaseRef.current !== 'live' || answeredRef.current) return;
      const shown = letterRef.current;
      if (!shown) return;
      answeredRef.current = true;

      const pressed = key.toUpperCase();
      const at = atMs ?? now();
      // A stale timestamp (a key that predates the reveal) is treated as now.
      const latencyMs = Math.max(0, Math.round((at >= t0.current ? at : now()) - t0.current));
      const correct = pressed === shown;
      const rep: FloorRep = {
        letter: shown,
        latencyMs,
        correct,
        ...(correct ? {} : { answerLetter: pressed }),
      };

      appendFloorLog({
        letter: shown,
        latencyMs,
        correct,
        ...(correct ? {} : { answerLetter: pressed }),
      });

      const next = [...repsRef.current, rep];
      repsRef.current = next;
      setReps(next);

      if (next.length >= config.count) {
        setPhase('done');
        if (!finishedRef.current) {
          finishedRef.current = true;
          onFinishedRef.current(next, falseStartsRef.current);
        }
        return;
      }
      setPhase('gap');
    },
    [config.count, now],
  );

  const noteFalseStart = useCallback(() => {
    if (phaseRef.current !== 'gap') return;
    falseStartsRef.current += 1;
    setFalseStart(true);
    setFalseStarts(falseStartsRef.current);
  }, []);

  return {
    phase,
    letter,
    reps,
    falseStart,
    falseStarts,
    answer,
    noteFalseStart,
    finish: end,
  };
}

export default useFloorDrill;
