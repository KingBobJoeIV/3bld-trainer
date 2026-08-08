import { describe, expect, it } from 'vitest';
import {
  ASSUMED_FLOOR_MS,
  DERIVATION_MS,
  MIN_BENCHMARK_SAMPLES,
  RECOGNITION_GOAL_MS,
  bandForMental,
  derivationShare,
  instantThresholdMs,
  isPlausibleFloor,
  keyboardFloor,
  meetsRecognitionGoal,
  mentalMs,
  recognitionBand,
  secPerTarget,
  splitSentence,
  traceBand,
  typedMs,
} from './benchmarks';

describe('keyboardFloor', () => {
  it('falls back to the assumption, and says so', () => {
    expect(keyboardFloor({})).toEqual({ ms: ASSUMED_FLOOR_MS, measured: false, at: null });
    expect(keyboardFloor({ keyboardFloorMs: null })).toMatchObject({ measured: false });
  });

  it('uses a measured floor', () => {
    const floor = keyboardFloor({ keyboardFloorMs: 312, keyboardFloorAt: '2026-08-08T10:00:00Z' });
    expect(floor).toEqual({ ms: 312, measured: true, at: '2026-08-08T10:00:00Z' });
  });

  it('ignores junk', () => {
    expect(keyboardFloor({ keyboardFloorMs: 0 }).measured).toBe(false);
    expect(keyboardFloor({ keyboardFloorMs: Number.NaN }).measured).toBe(false);
    expect(keyboardFloor({ keyboardFloorMs: -50 }).measured).toBe(false);
  });

  it('rejects implausible floors', () => {
    expect(isPlausibleFloor(300)).toBe(true);
    expect(isPlausibleFloor(60)).toBe(false); // faster than a human reaction
    expect(isPlausibleFloor(2000)).toBe(false); // that was not a floor set
  });
});

describe('mental / typed', () => {
  it('subtracts the floor', () => {
    expect(mentalMs(850, 350)).toBe(500);
    expect(typedMs(500, 350)).toBe(850);
  });

  it('never goes negative when the floor is stale', () => {
    expect(mentalMs(300, 350)).toBe(0);
  });
});

describe('recognitionBand', () => {
  it('bands typed medians the way the targets are written', () => {
    expect(recognitionBand(420).id).toBe('reflex');
    expect(recognitionBand(500).id).toBe('reflex');
    expect(recognitionBand(650).id).toBe('excellent');
    expect(recognitionBand(1000).id).toBe('on-target');
    expect(recognitionBand(1200).id).toBe('developing');
    expect(recognitionBand(3000).id).toBe('deriving');
  });

  it('puts 0.85s typed on target, but 0.85s of *mental* time nowhere near it', () => {
    expect(recognitionBand(850).id).toBe('on-target');
    expect(bandForMental(850, 350).id).toBe('developing');
  });

  it('reads a 0.4s mental recognition as on target once typed', () => {
    // 0.40s of recognition + a 0.35s floor is 0.75s typed — on target, and it
    // would look like a failure against a sub-0.5s bar.
    expect(bandForMental(400, ASSUMED_FLOOR_MS).id).toBe('on-target');
    expect(bandForMental(300, ASSUMED_FLOOR_MS).id).toBe('excellent');
  });
});

describe('derivationShare', () => {
  it('counts reps past the derivation line', () => {
    expect(derivationShare([400, 500, 600, 1600])).toBeCloseTo(0.25);
    expect(derivationShare([DERIVATION_MS, DERIVATION_MS])).toBe(0);
    expect(derivationShare([])).toBe(0);
  });
});

describe('meetsRecognitionGoal', () => {
  const floor = keyboardFloor({ keyboardFloorMs: 350 });
  const many = (ms: number, n = MIN_BENCHMARK_SAMPLES) => Array.from({ length: n }, () => ms);

  it('needs enough reps before it will judge anything', () => {
    const v = meetsRecognitionGoal(many(600, 5), floor);
    expect(v.enoughData).toBe(false);
    expect(v.met).toBe(false);
    expect(v.verdict).toContain('5 of 20');
  });

  it('passes a set that is under the goal with no derivations', () => {
    const v = meetsRecognitionGoal(many(850), floor);
    expect(v.met).toBe(true);
    expect(v.medianMs).toBe(850);
    expect(v.mentalMs).toBe(500);
    expect(v.band.id).toBe('on-target');
  });

  it('fails a fast median that hides a stalling slice', () => {
    // 16 quick reps and 4 two-second stalls: median 600, derivations 20%.
    const v = meetsRecognitionGoal([...many(600, 16), ...many(2000, 4)], floor);
    expect(v.medianMs).toBe(600);
    expect(v.met).toBe(false);
    expect(v.derivations).toBeCloseTo(0.2);
    expect(v.verdict).toContain('derived');
  });

  it('fails a uniformly slow set and says it is not a derivation problem', () => {
    const v = meetsRecognitionGoal(many(1300), floor);
    expect(v.met).toBe(false);
    expect(v.derivations).toBe(0);
    expect(v.verdict).toContain('uniformly slow');
  });

  it('does not demand sub-0.5s', () => {
    expect(meetsRecognitionGoal(many(RECOGNITION_GOAL_MS), floor).met).toBe(true);
    expect(meetsRecognitionGoal(many(RECOGNITION_GOAL_MS + 1), floor).met).toBe(false);
  });
});

describe('instantThresholdMs', () => {
  it('scales the instant bar with the measured keyboard tax', () => {
    expect(instantThresholdMs(350)).toBe(700);
    expect(instantThresholdMs(250)).toBe(600);
    expect(instantThresholdMs(500)).toBe(850);
  });

  it('clamps at both ends', () => {
    expect(instantThresholdMs(0)).toBe(400);
    expect(instantThresholdMs(5000)).toBe(1000);
  });
});

describe('tracing', () => {
  it('reduces a trace to seconds per target', () => {
    expect(secPerTarget(10, 8000)).toBeCloseTo(0.8);
    expect(secPerTarget(0, 8000)).toBe(0);
    expect(secPerTarget(10, 0)).toBe(0);
  });

  it('bands the pace', () => {
    expect(traceBand(0.8).id).toBe('flowing');
    expect(traceBand(1.0).id).toBe('good');
    expect(traceBand(1.6).id).toBe('workable');
    expect(traceBand(3).id).toBe('slow');
    expect(traceBand(0).id).toBe('slow');
  });
});

describe('splitSentence', () => {
  it('writes the split, and flags an assumed floor', () => {
    expect(splitSentence(850, keyboardFloor({ keyboardFloorMs: 350 }))).toBe(
      '0.85s typed ≈ 0.50s recognition + 0.35s keyboard',
    );
    expect(splitSentence(850, keyboardFloor({}))).toContain('assumed keyboard');
  });
});
