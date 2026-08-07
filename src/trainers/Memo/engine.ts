/**
 * =============================================================================
 * Memo attempt engine
 * =============================================================================
 *
 * The pure half of a memo attempt: build one (scramble -> traced targets),
 * grade what the user recalled, turn the mistakes into sentences a human can
 * act on, and shape the whole thing into a `MemoLog`.
 *
 * `MemoAttempt.tsx` drives the UI state machine on top of this; `Memo/`,
 * `Sub30/` and `AccuracySets/` all share both.
 *
 * Everything here is deterministic and side-effect free (except the default
 * scramble RNG), which is why it is the part that carries the unit tests.
 *
 * CONVENTIONS THIS FILE IS CAREFUL ABOUT
 * --------------------------------------
 * - Buffers are always passed in from settings. Nothing is hard-coded.
 * - A buffer twisted/flipped in place emits ZERO targets. It is preserved on
 *   the attempt (`corner.bufferTwistedInPlace`) so the UI can warn about it,
 *   and it never affects grading.
 * - `cycles[0]` is not necessarily the buffer's cycle — read `isBreak`.
 * - The same letter means different stickers for corners and edges, so every
 *   error string names its section.
 */

import type { Face, GradingResult, SpeffzLetter, TraceResult } from '../../cube';
import {
  gradeSequence,
  groupIntoPairs,
  parseLetterInput,
  randomScramble,
  scrambleToState,
  stateToFacelets,
  traceWithDetails,
} from '../../cube';
import type { MemoLog, MemoMode, MemoScope } from '../../storage';
import type { NewLog } from '../../storage';
import { formatMs, formatPercent } from '../../analytics';

// ---------------------------------------------------------------------------
// Scope
// ---------------------------------------------------------------------------

/** One graded half of an attempt. */
export type Section = 'corner' | 'edge';

/** The sections a scope covers, in memo order (corners first). */
export function sectionsOf(scope: MemoScope): Section[] {
  if (scope === 'corner') return ['corner'];
  if (scope === 'edge') return ['edge'];
  return ['corner', 'edge'];
}

/** Human label for a scope. */
export function scopeLabel(scope: MemoScope): string {
  return scope === 'corner' ? 'Corners' : scope === 'edge' ? 'Edges' : 'Full cube';
}

// ---------------------------------------------------------------------------
// Building an attempt
// ---------------------------------------------------------------------------

/** A scramble plus everything traced from it. Generated before it is shown. */
export interface PreparedAttempt {
  scope: MemoScope;
  scramble: string;
  /** `stateToFacelets` of the scrambled state, ready for `<Cube3D>`. */
  facelets: Face[];
  cornerBuffer: SpeffzLetter;
  edgeBuffer: SpeffzLetter;
  /** Full trace detail, or `null` when the section is out of scope. */
  corner: TraceResult | null;
  edge: TraceResult | null;
  /** Flat target sequences. Empty when out of scope. */
  cornerTargets: SpeffzLetter[];
  edgeTargets: SpeffzLetter[];
  /** In-scope targets only. */
  targetCount: number;
}

/** Options for {@link prepareAttempt}. */
export interface PrepareOptions {
  scope: MemoScope;
  cornerBuffer: SpeffzLetter;
  edgeBuffer: SpeffzLetter;
  /** Use this scramble instead of generating one (for replays/tests). */
  scramble?: string;
  /** Deterministic RNG for tests. */
  rng?: () => number;
  scrambleLength?: number;
}

/**
 * Generate (or re-use) a scramble and trace it.
 *
 * Both piece types are traced whatever the scope, because the cube display and
 * the debug readout want them; only the in-scope ones are graded.
 */
export function prepareAttempt(options: PrepareOptions): PreparedAttempt {
  const { scope, cornerBuffer, edgeBuffer, rng, scrambleLength } = options;
  const scramble = options.scramble ?? randomScramble(scrambleLength ?? 20, rng);
  const state = scrambleToState(scramble);
  const sections = sectionsOf(scope);

  const corner = sections.includes('corner')
    ? traceWithDetails(state, 'corner', cornerBuffer)
    : null;
  const edge = sections.includes('edge') ? traceWithDetails(state, 'edge', edgeBuffer) : null;

  const cornerTargets = corner ? corner.targets : [];
  const edgeTargets = edge ? edge.targets : [];

  return {
    scope,
    scramble,
    facelets: stateToFacelets(state) as Face[],
    cornerBuffer,
    edgeBuffer,
    corner,
    edge,
    cornerTargets,
    edgeTargets,
    targetCount: cornerTargets.length + edgeTargets.length,
  };
}

/** The trace of one section of a prepared attempt. */
export function traceOf(attempt: PreparedAttempt, section: Section): TraceResult | null {
  return section === 'corner' ? attempt.corner : attempt.edge;
}

/** The correct targets of one section. */
export function targetsOf(attempt: PreparedAttempt, section: Section): SpeffzLetter[] {
  return section === 'corner' ? attempt.cornerTargets : attempt.edgeTargets;
}

// ---------------------------------------------------------------------------
// Diffing
// ---------------------------------------------------------------------------

/** One aligned position of the "your letters vs correct" table. */
export interface DiffCell {
  /** Index into the correct sequence (extras carry the index they precede). */
  index: number;
  expected?: SpeffzLetter;
  got?: SpeffzLetter;
  status: 'ok' | 'wrong' | 'missing' | 'extra' | 'swapped';
}

/**
 * Turn a {@link GradingResult} back into a positional diff.
 *
 * Derived from the grader's own errors rather than re-aligning, so the table
 * can never disagree with the accuracy shown next to it.
 */
export function diffCells(
  correct: readonly SpeffzLetter[],
  grade: GradingResult,
): DiffCell[] {
  const byIndex = new Map<number, typeof grade.errors>();
  for (const error of grade.errors) {
    const list = byIndex.get(error.index);
    if (list) list.push(error);
    else byIndex.set(error.index, [error]);
  }

  const cells: DiffCell[] = [];
  let i = 0;
  while (i <= correct.length) {
    const here = byIndex.get(i) ?? [];
    for (const error of here) {
      if (error.type === 'extra') cells.push({ index: i, got: error.got, status: 'extra' });
    }
    if (i === correct.length) break;

    const error = here.find((e) => e.type !== 'extra');
    if (!error) {
      cells.push({ index: i, expected: correct[i], got: correct[i], status: 'ok' });
      i += 1;
    } else if (error.type === 'wrong') {
      cells.push({ index: i, expected: correct[i], got: error.got, status: 'wrong' });
      i += 1;
    } else if (error.type === 'missing') {
      cells.push({ index: i, expected: correct[i], status: 'missing' });
      i += 1;
    } else {
      // swapped consumes this position and the next one
      cells.push({ index: i, expected: correct[i], got: correct[i + 1], status: 'swapped' });
      cells.push({ index: i + 1, expected: correct[i + 1], got: correct[i], status: 'swapped' });
      i += 2;
    }
  }
  return cells;
}

// ---------------------------------------------------------------------------
// Human-readable mistakes
// ---------------------------------------------------------------------------

function ordinal(index: number): number {
  return index + 1;
}

/**
 * Letter-level fallback sentences, one per grading error.
 *
 * `"edge position 5: expected G, got B"`.
 */
export function letterLevelErrors(
  section: Section,
  correct: readonly SpeffzLetter[],
  grade: GradingResult,
): string[] {
  return grade.errors.map((error) => {
    switch (error.type) {
      case 'wrong':
        return `${section} position ${ordinal(error.index)}: expected ${error.expected}, got ${error.got}`;
      case 'missing':
        return `${section} position ${ordinal(error.index)}: missing ${error.expected}`;
      case 'extra':
        return `${section} position ${ordinal(error.index)}: extra ${error.got}`;
      case 'swapped': {
        const a = error.expected ?? correct[error.index];
        const b = error.got ?? correct[error.index + 1];
        return `${section} positions ${ordinal(error.index)}–${ordinal(error.index + 1)}: ${a}${b} recalled as ${b}${a}`;
      }
    }
  });
}

/**
 * Pair-level sentences, used whenever the recall has the same length as the
 * correct memo so the pairs line up.
 *
 * `"edge pair DG recalled as DB"`.
 */
export function pairLevelErrors(
  section: Section,
  correct: readonly SpeffzLetter[],
  answer: readonly SpeffzLetter[],
): string[] {
  const correctPairs = groupIntoPairs(correct as SpeffzLetter[]);
  const answerPairs = groupIntoPairs(answer as SpeffzLetter[]);
  const out: string[] = [];
  for (let i = 0; i < correctPairs.length; i++) {
    if (correctPairs[i] !== answerPairs[i]) {
      out.push(`${section} pair ${correctPairs[i]} recalled as ${answerPairs[i]}`);
    }
  }
  return out;
}

/**
 * The mistakes of one section, as sentences.
 *
 * Pair-level when the lengths line up (that is how the memo was actually
 * stored, so "pair DG recalled as DB" is the useful unit), letter-level when
 * something was dropped or inserted and the pairs no longer correspond.
 */
export function describeSectionErrors(
  section: Section,
  correct: readonly SpeffzLetter[],
  answer: readonly SpeffzLetter[],
  grade: GradingResult,
): string[] {
  if (grade.errors.length === 0) return [];
  if (correct.length > 0 && correct.length === answer.length) {
    return pairLevelErrors(section, correct, answer);
  }
  return letterLevelErrors(section, correct, grade);
}

// ---------------------------------------------------------------------------
// Grading an attempt
// ---------------------------------------------------------------------------

/** One graded section. */
export interface SectionResult {
  section: Section;
  correct: SpeffzLetter[];
  answer: SpeffzLetter[];
  grade: GradingResult;
  cells: DiffCell[];
  errors: string[];
}

/** The graded attempt, before timings are attached. */
export interface AttemptGrade {
  sections: SectionResult[];
  /** Correct targets / total in-scope targets. */
  accuracy: number;
  perfect: boolean;
  /** Every section's sentences, corners first. */
  errors: string[];
}

/** Raw recall input, per section. Either may be absent for a single-scope run. */
export interface RecallInput {
  corner?: string;
  edge?: string;
}

/** Grade a recall against a prepared attempt. Input is parsed leniently. */
export function gradeAttempt(attempt: PreparedAttempt, input: RecallInput): AttemptGrade {
  const sections: SectionResult[] = [];

  for (const section of sectionsOf(attempt.scope)) {
    const correct = targetsOf(attempt, section);
    const answer = parseLetterInput(section === 'corner' ? (input.corner ?? '') : (input.edge ?? ''));
    const grade = gradeSequence(correct, answer);
    sections.push({
      section,
      correct,
      answer,
      grade,
      cells: diffCells(correct, grade),
      errors: describeSectionErrors(section, correct, answer, grade),
    });
  }

  let correctCount = 0;
  let totalCount = 0;
  let extra = 0;
  for (const s of sections) {
    correctCount += s.grade.correctCount;
    totalCount += s.grade.totalCount;
    extra += s.answer.length;
  }

  const accuracy = totalCount === 0 ? (extra === 0 ? 1 : 0) : correctCount / totalCount;

  return {
    sections,
    accuracy,
    perfect: sections.every((s) => s.grade.perfect),
    errors: sections.flatMap((s) => s.errors),
  };
}

// ---------------------------------------------------------------------------
// The finished attempt
// ---------------------------------------------------------------------------

/** How long the memo phase took, split if the user marked the handover. */
export interface AttemptTiming {
  totalMemoTimeMs: number;
  /** Elapsed at the moment the user pressed the corner/edge marker, or `null`. */
  cornerLapMs: number | null;
  retentionDelaySec: number;
}

/** A completed attempt: everything the result screen and the log both need. */
export interface AttemptResult {
  scope: MemoScope;
  scramble: string;
  attempt: PreparedAttempt;
  grade: AttemptGrade;
  cornerTargets: string;
  edgeTargets: string;
  cornerTargetCount: number;
  edgeTargetCount: number;
  targetCount: number;
  cornerMemoTimeMs: number | null;
  edgeMemoTimeMs: number | null;
  totalMemoTimeMs: number;
  retentionDelaySec: number;
  recallAnswer: string;
  recallAccuracy: number;
  perfectRecall: boolean;
  errors: string[];
  /** Seconds of memo per in-scope target. `null` with no targets. */
  secondsPerTarget: number | null;
  /** True when either in-scope buffer is twisted/flipped in place. */
  bufferAnomaly: boolean;
}

/**
 * Split the memo time into corners and edges.
 *
 * - single scope: the whole time belongs to that section,
 * - full scope with a marker: corners = the lap, edges = the remainder,
 * - full scope without one: both `null` (we genuinely do not know).
 */
export function splitMemoTime(
  scope: MemoScope,
  totalMs: number,
  cornerLapMs: number | null,
): { cornerMemoTimeMs: number | null; edgeMemoTimeMs: number | null } {
  if (scope === 'corner') return { cornerMemoTimeMs: totalMs, edgeMemoTimeMs: null };
  if (scope === 'edge') return { cornerMemoTimeMs: null, edgeMemoTimeMs: totalMs };
  if (cornerLapMs === null) return { cornerMemoTimeMs: null, edgeMemoTimeMs: null };
  const corners = Math.max(0, Math.min(cornerLapMs, totalMs));
  return { cornerMemoTimeMs: corners, edgeMemoTimeMs: Math.max(0, totalMs - corners) };
}

/** Join the recall halves the way the log stores them. */
export function joinAnswer(scope: MemoScope, corner: string, edge: string): string {
  if (scope === 'corner') return corner;
  if (scope === 'edge') return edge;
  return `${corner} | ${edge}`;
}

/** Assemble the finished attempt from its parts. */
export function buildAttemptResult(
  attempt: PreparedAttempt,
  grade: AttemptGrade,
  timing: AttemptTiming,
): AttemptResult {
  const cornerSection = grade.sections.find((s) => s.section === 'corner');
  const edgeSection = grade.sections.find((s) => s.section === 'edge');
  const { cornerMemoTimeMs, edgeMemoTimeMs } = splitMemoTime(
    attempt.scope,
    timing.totalMemoTimeMs,
    timing.cornerLapMs,
  );

  const targetCount = attempt.targetCount;

  return {
    scope: attempt.scope,
    scramble: attempt.scramble,
    attempt,
    grade,
    cornerTargets: attempt.cornerTargets.join(''),
    edgeTargets: attempt.edgeTargets.join(''),
    cornerTargetCount: attempt.cornerTargets.length,
    edgeTargetCount: attempt.edgeTargets.length,
    targetCount,
    cornerMemoTimeMs,
    edgeMemoTimeMs,
    totalMemoTimeMs: timing.totalMemoTimeMs,
    retentionDelaySec: timing.retentionDelaySec,
    recallAnswer: joinAnswer(
      attempt.scope,
      (cornerSection?.answer ?? []).join(''),
      (edgeSection?.answer ?? []).join(''),
    ),
    recallAccuracy: grade.accuracy,
    perfectRecall: grade.perfect,
    errors: grade.errors,
    secondsPerTarget: targetCount === 0 ? null : timing.totalMemoTimeMs / 1000 / targetCount,
    bufferAnomaly: Boolean(
      attempt.corner?.bufferTwistedInPlace || attempt.edge?.bufferFlippedInPlace,
    ),
  };
}

/** Shape a finished attempt into the record the storage layer wants. */
export function toMemoLog(
  result: AttemptResult,
  extra: {
    mode: MemoMode;
    targetTimeSec?: number | null;
    metTarget?: boolean | null;
    sessionId?: string;
  },
): NewLog<MemoLog> {
  return {
    mode: extra.mode,
    scope: result.scope,
    scramble: result.scramble,
    cornerTargets: result.cornerTargets,
    edgeTargets: result.edgeTargets,
    cornerTargetCount: result.cornerTargetCount,
    edgeTargetCount: result.edgeTargetCount,
    cornerMemoTimeMs: result.cornerMemoTimeMs,
    edgeMemoTimeMs: result.edgeMemoTimeMs,
    totalMemoTimeMs: result.totalMemoTimeMs,
    retentionDelaySec: result.retentionDelaySec,
    recallAnswer: result.recallAnswer,
    recallAccuracy: result.recallAccuracy,
    perfectRecall: result.perfectRecall,
    errors: result.errors,
    targetTimeSec: extra.targetTimeSec ?? null,
    metTarget: extra.metTarget ?? null,
    ...(extra.sessionId ? { sessionId: extra.sessionId } : {}),
  };
}

// ---------------------------------------------------------------------------
// Display
// ---------------------------------------------------------------------------

/**
 * The one-line summary the user asked for:
 *
 * `Memo: 27.8s · Targets: 18 · Accuracy: 88% · Corners: 11.2s · Edges: 16.6s`
 *
 * The corner/edge halves are dropped when the split was never marked.
 */
export function formatAttemptLine(result: AttemptResult): string {
  const parts = [
    `Memo: ${formatMs(result.totalMemoTimeMs, 1)}`,
    `Targets: ${result.targetCount}`,
    `Accuracy: ${formatPercent(result.recallAccuracy)}`,
  ];
  if (result.cornerMemoTimeMs !== null) {
    parts.push(`Corners: ${formatMs(result.cornerMemoTimeMs, 1)}`);
  }
  if (result.edgeMemoTimeMs !== null) {
    parts.push(`Edges: ${formatMs(result.edgeMemoTimeMs, 1)}`);
  }
  return parts.join(' · ');
}

/** `['K','R','B','T','N']` -> `"KR BT N"`. */
export function formatPairs(targets: readonly SpeffzLetter[]): string {
  return groupIntoPairs(targets as SpeffzLetter[]).join(' ');
}

/**
 * A cycle-structure string: pairs within a cycle, `·` where a cycle break
 * happens. `"KR BT · NF D"`. Note the pairs here follow the CYCLES, not the
 * flat memo — `formatPairs` is the one that matches how the memo is grouped
 * (pairing straddles cycle breaks).
 */
export function formatCycles(trace: TraceResult): string {
  return trace.cycles.map((c) => formatPairs(c.letters)).join(' · ');
}

/**
 * The buffer warning for a section, or `null`.
 *
 * A buffer twisted (corners) or flipped (edges) in place contributes NO
 * targets, so it never appears in the memo and must be called out separately.
 */
export function bufferWarning(section: Section, trace: TraceResult | null): string | null {
  if (!trace) return null;
  if (!trace.bufferTwistedInPlace) return null;
  return section === 'corner'
    ? '⚠ corner buffer twisted in place — not part of the letter memo'
    : '⚠ edge buffer flipped in place — not part of the letter memo';
}
