/**
 * Grading a user's recalled memo against the correct target sequence.
 *
 * The alignment is deliberately simple and predictable rather than clever: a
 * left-to-right walk with one position of lookahead, which is enough to name
 * the four mistakes a blindsolver actually makes — a wrong letter, a dropped
 * letter, an inserted letter, and two adjacent letters swapped.
 */

import type { SpeffzLetter } from './types';
import { isSpeffzLetter } from './speffz';

/** A single graded mistake. */
export interface GradingError {
  /**
   * - `wrong`   — a letter was recalled in place of the expected one
   * - `missing` — an expected letter was not recalled
   * - `extra`   — a letter was recalled that does not belong
   * - `swapped` — two adjacent letters were recalled in the wrong order
   */
  type: 'wrong' | 'missing' | 'extra' | 'swapped';
  /** Index into the *correct* sequence where the mistake occurs. */
  index: number;
  /** The expected letter (absent for `extra`). */
  expected?: SpeffzLetter;
  /** What the user actually gave (absent for `missing`). */
  got?: SpeffzLetter;
}

/** Result of grading one sequence. */
export interface GradingResult {
  /** `correctCount / correct.length`, in [0, 1]. An empty expected sequence scores 1 iff the answer is empty too. */
  accuracy: number;
  /** How many targets were recalled correctly and in the right place. */
  correctCount: number;
  /** Total number of expected targets. */
  totalCount: number;
  /** The mistakes, in order of position. */
  errors: GradingError[];
  /** True when the answer matches the correct sequence exactly. */
  perfect: boolean;
}

/**
 * Grade a recalled sequence against the correct one.
 *
 * A `swapped` pair consumes two positions of each sequence and counts as one
 * error and zero correct targets.
 */
export function gradeSequence(
  correct: SpeffzLetter[],
  answer: SpeffzLetter[],
): GradingResult {
  const errors: GradingError[] = [];
  let correctCount = 0;

  let i = 0; // index into `correct`
  let j = 0; // index into `answer`

  while (i < correct.length && j < answer.length) {
    if (correct[i] === answer[j]) {
      correctCount++;
      i++;
      j++;
      continue;
    }

    // Adjacent transposition: correct[i, i+1] recalled as answer[j+1, j].
    if (
      i + 1 < correct.length &&
      j + 1 < answer.length &&
      correct[i] === answer[j + 1] &&
      correct[i + 1] === answer[j]
    ) {
      errors.push({ type: 'swapped', index: i, expected: correct[i], got: answer[j] });
      i += 2;
      j += 2;
      continue;
    }

    // A dropped letter: the next expected letter matches what we have.
    if (i + 1 < correct.length && correct[i + 1] === answer[j]) {
      errors.push({ type: 'missing', index: i, expected: correct[i] });
      i++;
      continue;
    }

    // An inserted letter: the expected letter turns up one later in the answer.
    if (j + 1 < answer.length && correct[i] === answer[j + 1]) {
      errors.push({ type: 'extra', index: i, got: answer[j] });
      j++;
      continue;
    }

    errors.push({ type: 'wrong', index: i, expected: correct[i], got: answer[j] });
    i++;
    j++;
  }

  // Anything left over is a plain missing/extra tail.
  for (; i < correct.length; i++) {
    errors.push({ type: 'missing', index: i, expected: correct[i] });
  }
  for (; j < answer.length; j++) {
    errors.push({ type: 'extra', index: correct.length, got: answer[j] });
  }

  const totalCount = correct.length;
  const accuracy =
    totalCount === 0 ? (answer.length === 0 ? 1 : 0) : correctCount / totalCount;

  return {
    accuracy,
    correctCount,
    totalCount,
    errors,
    perfect: errors.length === 0 && correctCount === totalCount && answer.length === totalCount,
  };
}

/**
 * Tolerant parser for typed memo input.
 *
 * Uppercases, drops whitespace, commas and any other character that is not a
 * valid Speffz letter (A–X). `"kr bt, nf"` -> `['K','R','B','T','N','F']`.
 * Note that Y and Z are silently ignored, since they are not Speffz letters.
 */
export function parseLetterInput(raw: string): SpeffzLetter[] {
  const out: SpeffzLetter[] = [];
  for (const ch of raw.toUpperCase()) {
    if (isSpeffzLetter(ch)) out.push(ch);
  }
  return out;
}
