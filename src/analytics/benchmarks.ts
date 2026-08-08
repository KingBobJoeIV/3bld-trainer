/**
 * =============================================================================
 * What a recognition latency is actually worth
 * =============================================================================
 *
 * Every typed rep in this app measures four things end to end:
 *
 *     see the sticker → recognise the letter → start the finger → press the key
 *     └──────────────── the skill ───────────┘└─── the keyboard tax ──────────┘
 *
 * Only the first half is memo. The second half is a constant you pay in the
 * trainer and never pay on the cube: during a solve the letter arrives and you
 * carry straight on tracing, with no key to find.
 *
 * That distinction is why this file exists. A single "target latency" quietly
 * asks for `skill + tax` and reports it as skill, which makes an honest 0.4s
 * recognition look like a failure because typing it took 0.85s.
 *
 * THE TARGETS
 * -----------
 *     mental recognition, eventually    ~0.3–0.5s
 *     typed in this app, on target      ≤ 1.0s      ← {@link RECOGNITION_GOAL_MS}
 *     typed, excellent                  ≤ 0.7s
 *     typed, reflex                     ≤ 0.5s      (nice; never required)
 *
 * The primary benchmark is therefore **median typed latency under 1.0s with
 * very few genuine derivations** — not sub-0.5s, which asks for a mental time
 * of ~0.15s and mostly measures typing.
 *
 * A median alone can hide the thing that matters, though: a set that is fast on
 * the twenty letters you know and stalls for two seconds on the other four has
 * a fine median and a derivation habit. So the goal is a pair — see
 * {@link meetsRecognitionGoal} — and the second half of it is
 * {@link derivationShare}.
 *
 * MEASURING THE TAX
 * -----------------
 * The tax is not a constant you can look up; it depends on the person and the
 * keyboard. `#/keyboard-floor` measures it directly: a giant letter with nothing
 * to recognise, pressed a hundred times. Its median is your visual + motor
 * floor, and {@link mentalMs} subtracts it to estimate the part that is actually
 * sticker association.
 *
 * That subtraction is an ESTIMATE, not an identity — the two stages overlap,
 * so the real mental time is a little larger than the difference. It is still
 * the right shape of answer: if the floor is 0.35s and recognition is 0.85s,
 * roughly 0.5s of the rep is memo and no amount of drilling stickers will move
 * the other 0.35s.
 *
 * AFTER RECOGNITION
 * -----------------
 * Once typed recognition is on target the useful measurement stops being
 * single stickers and becomes tracing: a 10-target trace in 8 seconds is 0.8s
 * per target *including* finding the next piece and moving your eyes, which is
 * far closer to the thing memo actually is. See {@link traceBand}.
 *
 * Everything here is pure and synchronous.
 */

// ---------------------------------------------------------------------------
// The keyboard floor
// ---------------------------------------------------------------------------

/**
 * The floor assumed before you have measured your own, in ms.
 *
 * Deliberately a rough middle for a competent touch-typist. Everything derived
 * from it is labelled as assumed until `#/keyboard-floor` replaces it.
 */
export const ASSUMED_FLOOR_MS = 350;

/** Correct reps a floor set needs before it is allowed to calibrate anything. */
export const MIN_FLOOR_SAMPLES = 30;

/** How many cards a floor set deals by default. 100 reps ≈ a stable median. */
export const FLOOR_SET_SIZE = 100;

/** A floor is nonsense outside this range; a set outside it is not saved. */
export const FLOOR_RANGE_MS: readonly [number, number] = [100, 1200];

/** A measured floor, or the assumption standing in for one. */
export interface KeyboardFloor {
  ms: number;
  /** False when {@link ASSUMED_FLOOR_MS} is standing in for a real measurement. */
  measured: boolean;
  /** When it was measured (ISO), or `null`. */
  at: string | null;
}

/** Read the floor out of settings, falling back to the assumption. */
export function keyboardFloor(settings: {
  keyboardFloorMs?: number | null;
  keyboardFloorAt?: string | null;
}): KeyboardFloor {
  const ms = settings.keyboardFloorMs;
  if (typeof ms === 'number' && Number.isFinite(ms) && ms > 0) {
    return { ms, measured: true, at: settings.keyboardFloorAt ?? null };
  }
  return { ms: ASSUMED_FLOOR_MS, measured: false, at: null };
}

/** True when a median is plausible as a floor (see {@link FLOOR_RANGE_MS}). */
export function isPlausibleFloor(ms: number): boolean {
  return Number.isFinite(ms) && ms >= FLOOR_RANGE_MS[0] && ms <= FLOOR_RANGE_MS[1];
}

/**
 * The part of a typed latency that is not keyboard, in ms.
 *
 * An estimate: the stages overlap, so the true mental time is somewhat larger
 * than this difference. Never negative — a typed median below the floor means
 * the floor is stale, not that recognition takes negative time.
 */
export function mentalMs(typedMs: number, floorMs: number): number {
  if (!Number.isFinite(typedMs) || !Number.isFinite(floorMs)) return 0;
  return Math.max(0, typedMs - floorMs);
}

/** The typed latency a given mental time implies, once the tax is added back. */
export function typedMs(mental: number, floorMs: number): number {
  return Math.max(0, mental) + Math.max(0, floorMs);
}

// ---------------------------------------------------------------------------
// Recognition bands
// ---------------------------------------------------------------------------

/** Where a typed median sits. */
export type RecognitionBandId = 'reflex' | 'excellent' | 'on-target' | 'developing' | 'deriving';

/** One band of typed median latency. */
export interface RecognitionBand {
  id: RecognitionBandId;
  /** Short name for a badge. */
  label: string;
  /** Upper bound in ms, inclusive. `Infinity` on the last band. */
  maxMs: number;
  /** One line on what this band means. */
  blurb: string;
}

/**
 * The bands, fastest first. Read them as bands of *typed* latency: each is
 * roughly its own name minus your keyboard floor once you get to the cube.
 */
export const RECOGNITION_BANDS: readonly RecognitionBand[] = [
  {
    id: 'reflex',
    label: 'reflex',
    maxMs: 500,
    blurb: 'Faster than the drill needs. Nothing here is worth optimising further.',
  },
  {
    id: 'excellent',
    label: 'excellent',
    maxMs: 700,
    blurb: 'Consistently under 0.7s typed. The association is doing all the work.',
  },
  {
    id: 'on-target',
    label: 'on target',
    maxMs: 1000,
    blurb: 'The benchmark: median under 1.0s typed. Move on to tracing speed.',
  },
  {
    id: 'developing',
    label: 'developing',
    maxMs: 1500,
    blurb: 'Recall is working but not yet automatic. Keep drilling stickers.',
  },
  {
    id: 'deriving',
    label: 'deriving',
    maxMs: Number.POSITIVE_INFINITY,
    blurb: 'At this speed the letter is being worked out, not recalled.',
  },
];

/** The primary typed benchmark, in ms. */
export const RECOGNITION_GOAL_MS = 1000;

/**
 * Past this, a correct answer was derived rather than recalled — the same
 * 1.5s the snap and no-derivation deadlines are drawn at.
 */
export const DERIVATION_MS = 1500;

/** How much of a set may be derivations and still pass the benchmark. */
export const MAX_DERIVATION_SHARE = 0.1;

/** Below this many reps a median is not worth banding. */
export const MIN_BENCHMARK_SAMPLES = 20;

/** Which band a typed median falls in. */
export function recognitionBand(medianMs: number): RecognitionBand {
  const last = RECOGNITION_BANDS[RECOGNITION_BANDS.length - 1];
  if (!Number.isFinite(medianMs)) return last;
  return RECOGNITION_BANDS.find((b) => medianMs <= b.maxMs) ?? last;
}

/** The band an assumed-or-measured mental time would produce once typed. */
export function bandForMental(mental: number, floorMs: number): RecognitionBand {
  return recognitionBand(typedMs(mental, floorMs));
}

/** Share of reps slower than {@link DERIVATION_MS}. `0` for an empty set. */
export function derivationShare(latencies: readonly number[]): number {
  if (latencies.length === 0) return 0;
  const slow = latencies.filter((ms) => ms > DERIVATION_MS).length;
  return slow / latencies.length;
}

/** The verdict on a set of typed recognition reps. */
export interface RecognitionVerdict {
  band: RecognitionBand;
  medianMs: number;
  /** Estimated sticker-association time, net of the keyboard floor. */
  mentalMs: number;
  floor: KeyboardFloor;
  /** Share of reps past {@link DERIVATION_MS}. */
  derivations: number;
  /** Median under the goal AND derivations under the cap. */
  met: boolean;
  /** False when there were too few reps to judge; `met` is then meaningless. */
  enoughData: boolean;
  /** One line naming what is left to fix. */
  verdict: string;
}

/**
 * Judge a set of typed recognition latencies against the benchmark.
 *
 * Two conditions, because either alone can be passed by the wrong habit: a
 * median under 1.0s says the common case is recalled, and a derivation share
 * under 10% says there is no small set of letters you are still reasoning out.
 */
export function meetsRecognitionGoal(
  latencies: readonly number[],
  floor: KeyboardFloor,
): RecognitionVerdict {
  const sorted = [...latencies].sort((a, b) => a - b);
  const n = sorted.length;
  const med =
    n === 0 ? 0 : n % 2 === 1 ? sorted[(n - 1) / 2] : (sorted[n / 2 - 1] + sorted[n / 2]) / 2;
  const derivations = derivationShare(latencies);
  const band = recognitionBand(med);
  const enoughData = n >= MIN_BENCHMARK_SAMPLES;
  const underGoal = med <= RECOGNITION_GOAL_MS;
  const underCap = derivations <= MAX_DERIVATION_SHARE;

  let verdict: string;
  if (!enoughData) {
    verdict = `${n} of ${MIN_BENCHMARK_SAMPLES} reps needed before this means anything.`;
  } else if (underGoal && underCap) {
    verdict = 'On target. Tracing speed is the more useful measurement from here.';
  } else if (underGoal) {
    verdict = 'Median is on target, but a slice of the alphabet is still being derived.';
  } else if (underCap) {
    verdict = 'No stalls, just uniformly slow — this is ordinary recognition practice.';
  } else {
    verdict = 'Slow overall, with genuine derivations in the mix.';
  }

  return {
    band,
    medianMs: med,
    mentalMs: mentalMs(med, floor.ms),
    floor,
    derivations,
    met: enoughData && underGoal && underCap,
    enoughData,
    verdict,
  };
}

// ---------------------------------------------------------------------------
// Snap / instant thresholds
// ---------------------------------------------------------------------------

/**
 * The mental time an "instant" answer is allowed, in ms — the strict end of
 * the 0.3–0.5s band, since the drills that use it exist to catch hesitation.
 *
 * The drills threshold on a TYPED latency, so what they actually compare
 * against is this plus your keyboard floor (see {@link instantThresholdMs}).
 * That is the whole point: a 500ms typed bar asks a 350ms-floor typist for
 * 150ms of recognition, which is not a target, it is a coin flip.
 */
export const INSTANT_MENTAL_MS = 350;

/** Instant thresholds are clamped into this range whatever the floor says. */
export const INSTANT_RANGE_MS: readonly [number, number] = [400, 1000];

/**
 * The typed threshold below which an answer counts as instant/snap, given a
 * floor. Uncalibrated this is 700ms; a 250ms floor tightens it to 600ms and a
 * 500ms floor loosens it to 850ms.
 */
export function instantThresholdMs(floorMs: number): number {
  const raw = typedMs(INSTANT_MENTAL_MS, floorMs);
  const [lo, hi] = INSTANT_RANGE_MS;
  return Math.round(Math.min(hi, Math.max(lo, raw)) / 50) * 50;
}

// ---------------------------------------------------------------------------
// Tracing
// ---------------------------------------------------------------------------

/** Where a tracing pace sits, in seconds per target. */
export type TraceBandId = 'flowing' | 'good' | 'workable' | 'slow';

/** One band of tracing pace. */
export interface TraceBand {
  id: TraceBandId;
  label: string;
  /** Upper bound in seconds per target, inclusive. `Infinity` on the last. */
  maxSec: number;
  blurb: string;
}

/**
 * The goal, in seconds per target. Unlike a recognition rep this covers
 * everything: finding the next piece, reading its sticker, recognising the
 * letter, and moving your eyes on.
 */
export const TRACE_GOAL_SEC_PER_TARGET = 1.0;

/** Tracing pace bands, fastest first. */
export const TRACE_BANDS: readonly TraceBand[] = [
  {
    id: 'flowing',
    label: 'flowing',
    maxSec: 0.8,
    blurb: 'A 10-target trace in 8s. Recognition is not interrupting the trace.',
  },
  {
    id: 'good',
    label: 'good',
    maxSec: 1.2,
    blurb: 'Continuous tracing with the occasional pause.',
  },
  {
    id: 'workable',
    label: 'workable',
    maxSec: 2.0,
    blurb: 'The trace still stops to think. Usually recognition, sometimes cycle breaks.',
  },
  {
    id: 'slow',
    label: 'slow',
    maxSec: Number.POSITIVE_INFINITY,
    blurb: 'Every target is being worked out. Fix recognition before chasing this.',
  },
];

/** Which band a seconds-per-target figure falls in. */
export function traceBand(secPerTarget: number): TraceBand {
  const last = TRACE_BANDS[TRACE_BANDS.length - 1];
  if (!Number.isFinite(secPerTarget) || secPerTarget <= 0) return last;
  return TRACE_BANDS.find((b) => secPerTarget <= b.maxSec) ?? last;
}

/** Seconds spent per target over a whole trace. `0` when there is nothing to divide. */
export function secPerTarget(targetCount: number, totalTimeMs: number): number {
  if (targetCount <= 0 || totalTimeMs <= 0) return 0;
  return totalTimeMs / 1000 / targetCount;
}

// ---------------------------------------------------------------------------
// Formatting
// ---------------------------------------------------------------------------

/**
 * `'0.85s typed ≈ 0.50s recognition + 0.35s keyboard'` — the sentence the whole
 * file exists to be able to write.
 */
export function splitSentence(typed: number, floor: KeyboardFloor): string {
  const mental = mentalMs(typed, floor.ms);
  const s = (ms: number) => `${(ms / 1000).toFixed(2)}s`;
  const tail = floor.measured ? 'keyboard' : 'assumed keyboard';
  return `${s(typed)} typed ≈ ${s(mental)} recognition + ${s(floor.ms)} ${tail}`;
}
