import { describe, expect, it } from 'vitest';
import { parseBundle, validateBundle } from './importBundle';

const goodRecognition = {
  id: 'r1',
  timestamp: '2026-08-07T10:00:00.000Z',
  mode: 'sticker-recognition',
  pieceType: 'edge',
  letter: 'N',
  latencyMs: 1240,
  correct: false,
};

const goodMemo = {
  id: 'm1',
  timestamp: '2026-08-07T10:00:00.000Z',
  mode: 'memo',
  scope: 'full',
  scramble: "R U R'",
  cornerTargets: 'KRBT',
  edgeTargets: 'DGJW',
  cornerTargetCount: 4,
  edgeTargetCount: 4,
  cornerMemoTimeMs: 10_000,
  edgeMemoTimeMs: 15_000,
  totalMemoTimeMs: 25_000,
  retentionDelaySec: 20,
  recallAnswer: 'KRBT DGJW',
  recallAccuracy: 1,
  perfectRecall: true,
  errors: [],
};

describe('validateBundle', () => {
  it('rejects things that are not objects', () => {
    for (const junk of [null, 42, 'hello', [1, 2, 3], true]) {
      const result = validateBundle(junk);
      expect(result.ok).toBe(false);
    }
  });

  it('rejects an object with no known stores', () => {
    const result = validateBundle({ hello: 'world', exportedAt: 'now' });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.errors[0]).toContain('No 3BLD stores found');
  });

  it('rejects a well-shaped file that carries nothing usable', () => {
    const result = validateBundle({ recognitionLogs: [], memoLogs: [] });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.errors[0]).toContain('no usable records');
  });

  it('accepts a real bundle and keeps its records', () => {
    const result = validateBundle({
      exportedAt: '2026-08-07T12:00:00.000Z',
      recognitionLogs: [goodRecognition],
      memoLogs: [goodMemo],
      pairDictionary: {
        kr: {
          pair: 'KR',
          word: 'kangaroo',
          createdAt: '2026-08-01T00:00:00.000Z',
          updatedAt: '2026-08-01T00:00:00.000Z',
        },
      },
      weakPairs: [{ pair: 'DG', addedAt: '2026-08-06T00:00:00.000Z', reason: 'slow' }],
    });

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.bundle.exportedAt).toBe('2026-08-07T12:00:00.000Z');
    expect(result.bundle.recognitionLogs).toHaveLength(1);
    expect(result.bundle.memoLogs).toHaveLength(1);
    expect(result.bundle.weakPairs).toHaveLength(1);
    // Dictionary keys are normalised on the way in.
    expect(Object.keys(result.bundle.pairDictionary)).toEqual(['KR']);
    expect(result.warnings).toEqual([]);
  });

  it('drops malformed records but keeps the good ones, and says so', () => {
    const result = validateBundle({
      recognitionLogs: [
        goodRecognition,
        { ...goodRecognition, id: 'r2', latencyMs: 'fast' }, // wrong type
        { ...goodRecognition, id: 'r3', mode: 'telepathy' }, // unknown mode
        { timestamp: '2026-08-07T10:00:00.000Z' }, // no id
        'nonsense',
      ],
    });

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.bundle.recognitionLogs).toHaveLength(1);
    expect(result.bundle.dropped.recognitionLogs).toBe(4);
    expect(result.warnings[0]).toBe('4 malformed records skipped in recognitionLogs.');
  });

  it('warns that settings in the file are ignored', () => {
    const result = validateBundle({
      recognitionLogs: [goodRecognition],
      settings: { recognitionTargetMs: 250 },
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.warnings.some((w) => w.includes('never imported'))).toBe(true);
  });

  it('ignores a store that is the wrong type entirely', () => {
    const result = validateBundle({
      recognitionLogs: [goodRecognition],
      pairLogs: 'oops',
      pairDictionary: 'also oops',
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.bundle.pairLogs).toEqual([]);
    expect(result.bundle.pairDictionary).toEqual({});
  });

  it('accepts an ungraded pair rep (correct: null) but not a missing one', () => {
    const base = {
      id: 'p1',
      timestamp: '2026-08-07T10:00:00.000Z',
      pair: 'KR',
      direction: 'pair-to-word',
      latencyMs: 900,
      hadAssociation: true,
    };
    const result = validateBundle({
      pairLogs: [
        { ...base, correct: null },
        { ...base, id: 'p2' }, // correct missing entirely
      ],
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.bundle.pairLogs).toHaveLength(1);
    expect(result.bundle.dropped.pairLogs).toBe(1);
  });
});

describe('parseBundle', () => {
  it('turns a syntax error into a normal failure', () => {
    const result = parseBundle('{ not json');
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.errors[0]).toContain('Not valid JSON');
  });

  it('round-trips a stringified bundle', () => {
    const text = JSON.stringify({ recognitionLogs: [goodRecognition] }, null, 2);
    const result = parseBundle(text);
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.bundle.recognitionLogs).toHaveLength(1);
  });
});
