/**
 * =============================================================================
 * No derivation — pure logic
 * =============================================================================
 *
 * A recognition drill for someone who ALREADY knows the scheme declaratively.
 * If you can name every sticker given three seconds, the thing left to train is
 * not the scheme — it is the lookup:
 *
 *     sticker → work out the location → work out the letter        (slow memory)
 *     sticker → letter                                             (fast memory)
 *
 * A normal drill cannot tell those apart. Both produce a correct answer, and the
 * derived one arrives in about a second, which looks perfectly respectable. Left
 * alone, that is a habit you can practise for months without ever building the
 * association.
 *
 * THE FOUR RULES
 * --------------
 * 1. **A hard deadline.** Nothing past it can be banked as a success, so there
 *    is no reward for sitting on a card and reasoning it out.
 * 2. **A pass key.** If the letter does not come to you, you say so — you do NOT
 *    guess. A guess under time pressure writes a wrong association into exactly
 *    the memory the drill is trying to build.
 * 3. **No penalty for passing.** {@link RecallOutcome} separates "I did not know
 *    it" from "I believed the wrong thing", because they are different problems
 *    and want different fixes.
 * 4. **A typo key.** A rushed `K` where you meant `L` is keyboard noise, and
 *    counting it as a confusion makes the accuracy number a lie. Voided reps are
 *    deleted, not filed.
 *
 * WHAT IT MEASURES
 * ----------------
 * Not accuracy, and not mean latency — the headline is the DIRECT RECALL RATE:
 * the share of cards whose letter simply arrived, inside the deadline. Milestones
 * are 80% → 90% → 95%, and only then is it worth squeezing the latency down.
 *
 * SPACED RE-INJECTION
 * -------------------
 * Seeing a sticker once, deriving it for ten seconds and not seeing it again for
 * five minutes teaches nothing. A card you failed comes back twice: once within
 * the next few prompts, and once ten to twenty prompts later. See
 * {@link scheduleReviews}.
 *
 * Everything in this file is pure and synchronous — no React, no storage, no
 * DOM. That is what makes it testable (`noDerivation.test.ts`).
 */

import type { PieceType, RNG, SpeffzLetter } from '../../cube';
import { paramCount, paramFlag, paramNumber } from '../../app/router';
import { mean, median, percentile } from '../../analytics';
import type { RecognitionOutcome } from '../../storage';
import type { CardItem, DrillConfig } from '../StickerRecognition/shared';
import {
  cardKey,
  configFromParams,
  configLetters,
  cubeModeLabel,
  pickNextCard,
  sameCard,
} from '../StickerRecognition/shared';

// ---------------------------------------------------------------------------
// Outcomes
// ---------------------------------------------------------------------------

/**
 * What one card was worth. Shared with the log record, so a session can be
 * re-read from storage later without losing the distinction.
 *
 * - `instant` — correct inside the instant threshold. Fully associative.
 * - `direct`  — correct inside the deadline. Recall, still warming up.
 * - `pass`    — you pressed the pass key: it did not come to you, and you chose
 *               not to derive it. This is a SUCCESSFUL use of the drill.
 * - `timeout` — the deadline ran out with nothing pressed. Same category as a
 *               pass; you just did not say so.
 * - `wrong`   — a wrong letter. The only outcome that means a broken
 *               association rather than a missing one.
 */
export type RecallOutcome = RecognitionOutcome;

/** The two outcomes that mean the letter arrived on its own. */
export function isDirectRecall(outcome: RecallOutcome): boolean {
  return outcome === 'instant' || outcome === 'direct';
}

/** Pass and timeout: you knew you could derive it, and did not. */
export function isDerivation(outcome: RecallOutcome): boolean {
  return outcome === 'pass' || outcome === 'timeout';
}

/**
 * Grade an answered card. Only ever called with a real keystroke — `pass` and
 * `timeout` are decided by the drill, not by a latency.
 */
export function gradeAnswer(correct: boolean, latencyMs: number, instantMs: number): RecallOutcome {
  if (!correct) return 'wrong';
  return latencyMs <= instantMs ? 'instant' : 'direct';
}

/** Word for an outcome, as shown to the user. */
export function outcomeLabel(outcome: RecallOutcome): string {
  switch (outcome) {
    case 'instant':
      return 'automatic';
    case 'direct':
      return 'recalled';
    case 'pass':
      return 'passed';
    case 'timeout':
      return 'no answer';
    case 'wrong':
      return 'wrong';
  }
}

/**
 * Colour class for an outcome.
 *
 * A pass is deliberately NOT red. Passing is the behaviour the drill is asking
 * for; punishing it on screen is how you talk someone back into guessing.
 */
export function outcomeTone(outcome: RecallOutcome): 'tone-good' | 'tone-warn' | 'tone-bad' {
  if (isDirectRecall(outcome)) return 'tone-good';
  return outcome === 'wrong' ? 'tone-bad' : 'tone-warn';
}

// ---------------------------------------------------------------------------
// Config
// ---------------------------------------------------------------------------

/**
 * A no-derivation session's setup: everything a recognition session has, plus
 * the three timings that define the drill.
 */
export interface NoDerivationConfig extends DrillConfig {
  /** At or under this, a correct answer is `instant` rather than `direct`. */
  instantMs: number;
  /**
   * The hard deadline. Nothing arriving by now is a `timeout`.
   *
   * Not nullable, unlike snap's: a deadline you can switch off is a deadline you
   * will switch off on a bad day, and the drill is nothing without it.
   */
  deadlineMs: number;
  /** How long the answer is shown after a pass, timeout or wrong answer. */
  revealMs: number;
}

/** Instant thresholds offered on the config screen, in ms. */
export const INSTANT_MS_CHOICES: readonly number[] = [700, 1000, 1250, 1500];

/** Deadlines offered on the config screen, in ms. */
export const DEADLINE_CHOICES: readonly number[] = [1500, 2000, 2500, 3000];

/** Reveal durations offered on the config screen, in ms. */
export const REVEAL_MS_CHOICES: readonly number[] = [500, 750, 1000, 1500];

/** Long enough to be sure of the split, short enough not to invite reasoning. */
export const DEFAULT_INSTANT_MS = 1000;

/**
 * 2s: the point past which an answer was reconstructed rather than recalled,
 * with a little room for the hand.
 */
export const DEFAULT_DEADLINE_MS = 2000;

/** Long enough to read the letter and say it, short enough to stay a drill. */
export const DEFAULT_REVEAL_MS = 750;

/** A wrong answer holds longer than a pass — there are two letters to compare. */
export const WRONG_EXTRA_MS = 450;

/** Sets of 50: enough for a stable percentage, short enough to repeat. */
export const DEFAULT_SET = 50;

/** The snap-style defaults, layered over the shared recognition defaults. */
export const DEFAULT_RECALL_CONFIG: Omit<NoDerivationConfig, keyof DrillConfig> = {
  instantMs: DEFAULT_INSTANT_MS,
  deadlineMs: DEFAULT_DEADLINE_MS,
  revealMs: DEFAULT_REVEAL_MS,
};

/**
 * How long the answer stays up after a card. Correct answers do not stop at
 * all: the next sticker is on screen in the same frame, which is what keeps a
 * set of 50 down to a couple of minutes.
 */
export function revealMsFor(outcome: RecallOutcome, base: number): number {
  if (isDirectRecall(outcome)) return 0;
  return outcome === 'wrong' ? base + WRONG_EXTRA_MS : base;
}

// ---------------------------------------------------------------------------
// Spaced re-injection
// ---------------------------------------------------------------------------

/** Earliest a failed card comes back, in prompts. */
export const SHORT_REVIEW_MIN = 3;
/** @see SHORT_REVIEW_MIN */
export const SHORT_REVIEW_MAX = 6;
/** Where the confirming repeat lands, in prompts. */
export const LONG_REVIEW_MIN = 10;
/** @see LONG_REVIEW_MIN */
export const LONG_REVIEW_MAX = 20;

/**
 * A card queued to come back.
 *
 * `dueAt` and `fromStep` are both on the PROMPT counter, which only ever goes
 * up — it counts cards shown, not reps kept, so voiding a typo cannot shift the
 * schedule out from under the queue.
 */
export interface ReviewEntry {
  card: CardItem;
  /** The prompt index this review becomes eligible at. */
  dueAt: number;
  /** The prompt that scheduled it, so a voided rep can withdraw its own. */
  fromStep: number;
}

function between(min: number, max: number, rng: RNG): number {
  return min + Math.floor(rng() * (max - min + 1));
}

/**
 * Queue a failed card twice: once soon (did the reveal stick?) and once far
 * enough out that answering it is recall rather than echo.
 *
 * Any reviews the card already had are dropped first. Failing the same sticker
 * three times in a row should reset its schedule, not stack six copies of it
 * into the next twenty prompts.
 */
export function scheduleReviews(
  queue: readonly ReviewEntry[],
  card: CardItem,
  step: number,
  rng: RNG = Math.random,
): ReviewEntry[] {
  const kept = queue.filter((entry) => !sameCard(entry.card, card));
  const next: ReviewEntry[] = [
    { card: { ...card }, dueAt: step + between(SHORT_REVIEW_MIN, SHORT_REVIEW_MAX, rng), fromStep: step },
    { card: { ...card }, dueAt: step + between(LONG_REVIEW_MIN, LONG_REVIEW_MAX, rng), fromStep: step },
  ];
  return [...kept, ...next].sort((a, b) => a.dueAt - b.dueAt);
}

/**
 * Queue one near-term repeat and nothing else — what a voided typo leaves
 * behind. The card was not scored, but you should still see it again shortly.
 */
export function scheduleRetry(
  queue: readonly ReviewEntry[],
  card: CardItem,
  step: number,
  rng: RNG = Math.random,
): ReviewEntry[] {
  const kept = queue.filter((entry) => !sameCard(entry.card, card));
  return [
    ...kept,
    { card: { ...card }, dueAt: step + between(1, SHORT_REVIEW_MIN, rng), fromStep: step },
  ].sort((a, b) => a.dueAt - b.dueAt);
}

/** Withdraw every review a given prompt scheduled. Used when voiding a typo. */
export function dropReviewsFrom(queue: readonly ReviewEntry[], step: number): ReviewEntry[] {
  return queue.filter((entry) => entry.fromStep !== step);
}

/** The next prompt: a due review if there is one, otherwise a fresh draw. */
export interface NextPrompt {
  card: CardItem;
  queue: ReviewEntry[];
  /** True when the card came off the review queue rather than out of the pool. */
  fromReview: boolean;
}

/**
 * Pick what to show at `step`.
 *
 * A review that has come due wins over a random draw — that is the whole point
 * of the queue. The previous card is still excluded, since a back-to-back repeat
 * is answered out of short-term memory and would measure nothing; an entry
 * skipped that way stays queued and comes up next time.
 */
export function nextPrompt(
  pool: readonly CardItem[],
  weights: readonly number[] | null,
  queue: readonly ReviewEntry[],
  step: number,
  previous: CardItem | null,
  rng: RNG = Math.random,
): NextPrompt {
  const dueIndex = queue.findIndex(
    (entry) => entry.dueAt <= step && !sameCard(entry.card, previous),
  );
  if (dueIndex >= 0) {
    const entry = queue[dueIndex];
    return {
      card: { ...entry.card },
      queue: queue.filter((_, i) => i !== dueIndex),
      fromReview: true,
    };
  }
  return {
    card: pickNextCard(pool, previous, weights, rng),
    queue: [...queue],
    fromReview: false,
  };
}

// ---------------------------------------------------------------------------
// Session records
// ---------------------------------------------------------------------------

/** One scored card, kept in memory for the summary. */
export interface RecallRep {
  letter: SpeffzLetter;
  pieceType: PieceType;
  /**
   * Sticker on screen → the key that closed the card. On a `timeout` this is
   * the deadline, which is a bound rather than a measurement — every latency
   * figure below therefore excludes timeouts.
   */
  latencyMs: number;
  correct: boolean;
  outcome: RecallOutcome;
  /** What was pressed. Absent on a pass and on a timeout: nothing was. */
  answerLetter?: string;
  /**
   * The position that was lit, when it is not the letter this rep is filed
   * under. They differ in scrambled + target mode, where the card is scheduled
   * by the highlighted position but the stat belongs to the letter you had to
   * produce. The review queue always follows THIS.
   */
  prompt?: CardItem;
  /** The prompt this rep was shown at. Keys the review queue's bookkeeping. */
  step: number;
  /** True when this card came off the review queue. */
  review?: boolean;
  /** The recognition log this rep wrote, so voiding it can delete the record. */
  logId?: string;
}

/**
 * Headline numbers for one session.
 *
 * Only cards that were actually scored are counted — reps voided as typos are
 * gone by the time this runs, which is the point of the typo key.
 */
export interface RecallSummaryData {
  count: number;
  instant: number;
  direct: number;
  passes: number;
  timeouts: number;
  wrong: number;
  /** `instant + direct` — cards whose letter simply arrived. */
  recalled: number;
  /** `recalled / count`. THE number this drill exists to move. */
  directRate: number;
  /** `instant / count` — the share that were fully automatic. */
  instantRate: number;
  /** `(passes + timeouts) / count` — what is still on the slow path. */
  derivationRate: number;
  /** `wrong / count` — broken associations, not missing ones. */
  wrongRate: number;
  /** Median latency over direct recalls alone: how fast you are when you know it. */
  medianDirectMs: number;
  meanDirectMs: number;
  p90DirectMs: number;
  bestMs: number;
  /** Median over every card that got a keystroke, right or wrong. */
  medianAnsweredMs: number;
}

/** Aggregate a session. Safe on an empty list. */
export function summarizeRecall(reps: readonly RecallRep[]): RecallSummaryData {
  const count = reps.length;
  const of = (outcome: RecallOutcome) => reps.filter((r) => r.outcome === outcome).length;
  const instant = of('instant');
  const direct = of('direct');
  const recalled = instant + direct;
  const directLatencies = reps.filter((r) => isDirectRecall(r.outcome)).map((r) => r.latencyMs);
  // A pass and a wrong answer were both real responses; a timeout was not.
  const answered = reps.filter((r) => r.outcome !== 'timeout').map((r) => r.latencyMs);
  const rate = (n: number) => (count === 0 ? 0 : n / count);

  return {
    count,
    instant,
    direct,
    passes: of('pass'),
    timeouts: of('timeout'),
    wrong: of('wrong'),
    recalled,
    directRate: rate(recalled),
    instantRate: rate(instant),
    derivationRate: rate(of('pass') + of('timeout')),
    wrongRate: rate(of('wrong')),
    medianDirectMs: median(directLatencies),
    meanDirectMs: mean(directLatencies),
    p90DirectMs: percentile(directLatencies, 0.9),
    bestMs: directLatencies.length === 0 ? 0 : Math.min(...directLatencies),
    medianAnsweredMs: median(answered),
  };
}

// ---------------------------------------------------------------------------
// Milestones
// ---------------------------------------------------------------------------

/**
 * The ladder, in order. Latency is deliberately not on it: chasing 0.6s while a
 * quarter of the alphabet still has to be derived optimises the wrong half of
 * the problem.
 */
export const MILESTONES: readonly number[] = [0.8, 0.9, 0.95];

/** The next rung above `rate`, or `null` once the top one is cleared. */
export function nextMilestone(rate: number): number | null {
  return MILESTONES.find((m) => rate < m) ?? null;
}

// ---------------------------------------------------------------------------
// Per-sticker
// ---------------------------------------------------------------------------

/** Per-sticker aggregation of one session. */
export interface RecallCardStat {
  key: string;
  letter: SpeffzLetter;
  pieceType: PieceType;
  count: number;
  /** Cards of this sticker that were recalled directly. */
  recalled: number;
  directRate: number;
  passes: number;
  timeouts: number;
  wrong: number;
  medianDirectMs: number;
  worstMs: number;
}

/**
 * A sticker worth taking back to a slower drill. Deliberately blunt: at two or
 * three reps per letter in a set of 50, anything cleverer is reading noise.
 */
export const RECALL_WEAK_RATE = 0.75;

/** True when this session's row is one to work on. */
export function isWeakRecallRow(row: RecallCardStat): boolean {
  return row.directRate < RECALL_WEAK_RATE || row.wrong > 0;
}

/** One row per (letter, pieceType) seen this session, worst direct rate first. */
export function recallCardStats(reps: readonly RecallRep[]): RecallCardStat[] {
  const grouped = new Map<string, RecallRep[]>();
  for (const rep of reps) {
    const key = cardKey(rep);
    const list = grouped.get(key);
    if (list) list.push(rep);
    else grouped.set(key, [rep]);
  }

  const rows: RecallCardStat[] = [];
  for (const [key, group] of grouped) {
    const directLatencies = group.filter((r) => isDirectRecall(r.outcome)).map((r) => r.latencyMs);
    const answered = group.filter((r) => r.outcome !== 'timeout').map((r) => r.latencyMs);
    const recalled = directLatencies.length;
    rows.push({
      key,
      letter: group[0].letter,
      pieceType: group[0].pieceType,
      count: group.length,
      recalled,
      directRate: recalled / group.length,
      passes: group.filter((r) => r.outcome === 'pass').length,
      timeouts: group.filter((r) => r.outcome === 'timeout').length,
      wrong: group.filter((r) => r.outcome === 'wrong').length,
      medianDirectMs: median(directLatencies),
      worstMs: answered.length === 0 ? 0 : Math.max(...answered),
    });
  }
  rows.sort(
    (a, b) =>
      a.directRate - b.directRate ||
      b.medianDirectMs - a.medianDirectMs ||
      a.letter.localeCompare(b.letter),
  );
  return rows;
}

/** The stickers that are not in fast memory yet, worst first. */
export function worstRecallCards(reps: readonly RecallRep[], limit = 8): RecallCardStat[] {
  return recallCardStats(reps).filter(isWeakRecallRow).slice(0, limit);
}

/** The card a rep was prompted with — the position, not the filed letter. */
export function repPrompt(rep: RecallRep): CardItem {
  return rep.prompt ?? { letter: rep.letter, pieceType: rep.pieceType };
}

// ---------------------------------------------------------------------------
// Route parameters
// ---------------------------------------------------------------------------

function positive(params: URLSearchParams, name: string, fallback: number): number {
  const n = Math.round(paramNumber(params, name, fallback));
  return n > 0 ? n : fallback;
}

/**
 * Build a config from a route query string.
 *
 * The shared recognition parameters (`type`, `letters`, `weak`, `count`, `cube`,
 * `answer`) mean exactly what they mean everywhere else, so a weak-letter deep
 * link from any stats screen lands here unchanged. `instant`, `deadline` and
 * `reveal` are this drill's own.
 *
 * `count` is the one departure: absent, it is a set of {@link DEFAULT_SET}
 * rather than endless. The percentage only means something over a fixed set.
 */
export function configFromRecallParams(
  params: URLSearchParams,
  defaults: Partial<Pick<NoDerivationConfig, 'instantMs' | 'deadlineMs' | 'revealMs'>> = {},
): NoDerivationConfig {
  return {
    ...configFromParams(params),
    count: params.has('count') ? paramCount(params, DEFAULT_SET) : DEFAULT_SET,
    instantMs: positive(params, 'instant', defaults.instantMs ?? DEFAULT_INSTANT_MS),
    deadlineMs: positive(params, 'deadline', defaults.deadlineMs ?? DEFAULT_DEADLINE_MS),
    revealMs: positive(params, 'reveal', defaults.revealMs ?? DEFAULT_REVEAL_MS),
  };
}

/** True when a route carries any parameter this drill would act on. */
export function hasRecallParams(params: URLSearchParams): boolean {
  return (
    params.has('type') ||
    params.has('letters') ||
    params.has('weak') ||
    params.has('count') ||
    params.has('cube') ||
    params.has('answer') ||
    params.has('instant') ||
    params.has('deadline') ||
    params.has('reveal') ||
    paramFlag(params, 'start')
  );
}

// ---------------------------------------------------------------------------
// Labels
// ---------------------------------------------------------------------------

function seconds(ms: number): string {
  // Two decimals at most, and no trailing zero: 0.5s, 1.5s, 1.25s.
  return `${Number((ms / 1000).toFixed(2))}s`;
}

/** One line describing a session, for the drill subtitle. */
export function recallSubtitle(config: NoDerivationConfig, poolSize: number): string {
  const parts: string[] = [];
  parts.push(config.pieceType === 'mixed' ? 'corners + edges' : `${config.pieceType}s`);
  const cube = cubeModeLabel(config);
  if (cube) parts.push(cube);
  parts.push(
    config.preset === 'all'
      ? 'A–X'
      : config.preset === 'custom'
        ? configLetters(config).join('')
        : config.preset.toUpperCase(),
  );
  if (config.weakOnly) parts.push('weak only');
  parts.push(`instant ≤ ${seconds(config.instantMs)}`);
  parts.push(`deadline ${seconds(config.deadlineMs)}`);
  parts.push(config.count === null ? 'endless' : `set of ${config.count}`);
  parts.push(`${poolSize} in pool`);
  return parts.join(' · ');
}
