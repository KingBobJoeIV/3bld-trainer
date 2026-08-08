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

const goodSession = {
  id: 's1',
  timestamp: '2026-08-07T09:59:00.000Z',
  mode: 'no-derivation',
  scope: 'mixed',
  letters: 'ABCDEFGHIJKL',
  preset: 'a-l',
  weakOnly: false,
  weighted: true,
  count: 50,
  cube: 'scrambled',
  answer: 'target',
  instantMs: 1000,
  deadlineMs: 2000,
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

  it('keeps recognition sessions alongside the reps that point at them', () => {
    const result = validateBundle({
      recognitionLogs: [{ ...goodRecognition, sessionId: 's1' }],
      recognitionSessions: [goodSession],
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.bundle.recognitionSessions).toHaveLength(1);
    expect(result.bundle.recognitionLogs[0].sessionId).toBe('s1');
  });

  it('accepts a bundle that is nothing but sessions', () => {
    const result = validateBundle({ recognitionSessions: [goodSession] });
    expect(result.ok).toBe(true);
  });

  it('drops sessions whose setup cannot be read, and keeps an endless one', () => {
    const result = validateBundle({
      recognitionSessions: [
        { ...goodSession, id: 's0', count: null }, // endless is legitimate
        { ...goodSession, id: 's2', cube: 'melted' },
        { ...goodSession, id: 's3', scope: 'centres' },
        { ...goodSession, id: 's4', answer: 'vibes' },
        { ...goodSession, id: 's5', count: 'lots' },
      ],
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.bundle.recognitionSessions.map((s) => s.id)).toEqual(['s0']);
    expect(result.bundle.dropped.recognitionSessions).toBe(4);
  });

  it('keeps a session whose drill-specific numbers are junk — the pool still reads', () => {
    const result = validateBundle({
      recognitionSessions: [{ ...goodSession, snapMs: 'fast', gate: 42 }],
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.bundle.recognitionSessions).toHaveLength(1);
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
