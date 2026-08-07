import { describe, expect, it } from 'vitest';
import type { SpeffzLetter } from '../../cube';
import { mulberry32, scrambleToState, traceCorners, traceEdges } from '../../cube';
import {
  DEFAULT_ROUND_COUNT,
  buildRound,
  encodingRateSec,
  generateRound,
  generateUsableRound,
  isPairToken,
  moveSelection,
  selectableIndexes,
  selectionForDigit,
} from './encodingLogic';

const BUFFERS = { cornerBuffer: 'A' as SpeffzLetter, edgeBuffer: 'B' as SpeffzLetter };

function letters(s: string): SpeffzLetter[] {
  return [...s] as SpeffzLetter[];
}

// ---------------------------------------------------------------------------
// buildRound
// ---------------------------------------------------------------------------

describe('buildRound', () => {
  it('groups corner targets into pairs', () => {
    const round = buildRound('corner', letters('KRBTNF'), letters('DGJWLP'));
    expect(round.groups).toHaveLength(1);
    expect(round.groups[0].kind).toBe('corner');
    expect(round.tokens).toEqual(['KR', 'BT', 'NF']);
    expect(round.pairs).toEqual(['KR', 'BT', 'NF']);
    expect(round.singles).toEqual([]);
  });

  it('ignores out-of-scope targets', () => {
    const edgeOnly = buildRound('edge', letters('KRBTNF'), letters('DGJW'));
    expect(edgeOnly.groups.map((g) => g.kind)).toEqual(['edge']);
    expect(edgeOnly.tokens).toEqual(['DG', 'JW']);
  });

  it('keeps corners and edges as separate groups for a full round', () => {
    const round = buildRound('full', letters('KRBT'), letters('DGJWLP'));
    expect(round.groups.map((g) => g.kind)).toEqual(['corner', 'edge']);
    expect(round.groups[0].tokens).toEqual(['KR', 'BT']);
    expect(round.groups[1].tokens).toEqual(['DG', 'JW', 'LP']);
    // Corner pairs come before edge pairs in memo order.
    expect(round.tokens).toEqual(['KR', 'BT', 'DG', 'JW', 'LP']);
  });

  it('leaves a trailing single letter on parity and never logs it as a pair', () => {
    const round = buildRound('full', letters('KRBTN'), letters('DGJ'));
    expect(round.groups[0].tokens).toEqual(['KR', 'BT', 'N']);
    expect(round.groups[1].tokens).toEqual(['DG', 'J']);
    expect(round.pairs).toEqual(['KR', 'BT', 'DG']);
    expect(round.singles).toEqual(['N', 'J']);
  });

  it('drops an empty group rather than showing a blank block', () => {
    const round = buildRound('full', [], letters('DGJW'));
    expect(round.groups).toHaveLength(1);
    expect(round.groups[0].kind).toBe('edge');
  });

  it('survives a fully solved cube in scope', () => {
    const round = buildRound('full', [], []);
    expect(round.groups).toEqual([]);
    expect(round.tokens).toEqual([]);
    expect(round.pairs).toEqual([]);
  });

  it('carries the scramble through', () => {
    expect(buildRound('corner', letters('KR'), [], "R U R'").scramble).toBe("R U R'");
  });
});

describe('isPairToken', () => {
  it('distinguishes pairs from parity leftovers', () => {
    expect(isPairToken('KR')).toBe(true);
    expect(isPairToken('K')).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// generateRound
// ---------------------------------------------------------------------------

describe('generateRound', () => {
  it('matches the cube core trace for the scramble it generated', () => {
    const round = generateRound('full', { ...BUFFERS, rng: mulberry32(99) });
    const state = scrambleToState(round.scramble);
    const expected = [
      ...traceCorners(state, BUFFERS.cornerBuffer),
      ...traceEdges(state, BUFFERS.edgeBuffer),
    ].join('');
    expect(round.tokens.join('')).toBe(expected);
  });

  it('is deterministic for a given seed', () => {
    const a = generateRound('corner', { ...BUFFERS, rng: mulberry32(4) });
    const b = generateRound('corner', { ...BUFFERS, rng: mulberry32(4) });
    expect(a.scramble).toBe(b.scramble);
    expect(a.tokens).toEqual(b.tokens);
  });

  it('honours a supplied scramble instead of generating one', () => {
    const round = generateRound('corner', { ...BUFFERS, scramble: "R U R' U'" });
    expect(round.scramble).toBe("R U R' U'");
  });

  it('respects a non-default buffer', () => {
    const scramble = "R U R' F' U2 L D B2";
    const withA = generateRound('corner', { ...BUFFERS, scramble });
    const withC = generateRound('corner', { ...BUFFERS, cornerBuffer: 'C', scramble });
    // Different buffer, different trace (extremely likely, and true here).
    expect(withA.tokens.join('')).not.toBe(withC.tokens.join(''));
  });

  it('only ever emits tokens of one or two Speffz letters', () => {
    const rng = mulberry32(2026);
    for (let i = 0; i < 30; i++) {
      const round = generateRound('full', { ...BUFFERS, rng });
      for (const token of round.tokens) expect(token).toMatch(/^[A-X]{1,2}$/);
      // At most one parity leftover per piece type.
      expect(round.singles.length).toBeLessThanOrEqual(2);
      for (const group of round.groups) {
        const singles = group.tokens.filter((t) => !isPairToken(t));
        expect(singles.length).toBeLessThanOrEqual(1);
        if (singles.length === 1) {
          expect(group.tokens[group.tokens.length - 1]).toBe(singles[0]);
        }
      }
    }
  });

  it('scopes corner-only and edge-only rounds to one group', () => {
    const rng = mulberry32(17);
    for (let i = 0; i < 10; i++) {
      expect(generateRound('corner', { ...BUFFERS, rng }).groups.every((g) => g.kind === 'corner'))
        .toBe(true);
      expect(generateRound('edge', { ...BUFFERS, rng }).groups.every((g) => g.kind === 'edge'))
        .toBe(true);
    }
  });
});

describe('generateUsableRound', () => {
  it('returns a round with at least one loggable pair', () => {
    const rng = mulberry32(8);
    for (let i = 0; i < 20; i++) {
      expect(generateUsableRound('full', { ...BUFFERS, rng }).pairs.length).toBeGreaterThan(0);
    }
  });

  it('gives up gracefully when the supplied scramble is unusable', () => {
    // A solved cube traces to nothing; with maxTries 1 the round comes back empty.
    const round = generateUsableRound('full', { ...BUFFERS, scramble: '' }, 1);
    expect(round.pairs).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// Rate + selection
// ---------------------------------------------------------------------------

describe('encodingRateSec', () => {
  it('reports seconds per pair', () => {
    expect(encodingRateSec(12_000, 6)).toBe(2);
  });
  it('never divides by zero', () => {
    expect(encodingRateSec(12_000, 0)).toBe(0);
  });
});

describe('selection helpers', () => {
  const tokens = ['KR', 'BT', 'N', 'DG'];

  it('only offers real pairs as selectable', () => {
    expect(selectableIndexes(tokens)).toEqual([0, 1, 3]);
    expect(selectableIndexes(['K'])).toEqual([]);
  });

  it('maps number keys to the nth pair, skipping parity leftovers', () => {
    expect(selectionForDigit(tokens, 1)).toBe(0);
    expect(selectionForDigit(tokens, 2)).toBe(1);
    expect(selectionForDigit(tokens, 3)).toBe(3);
    expect(selectionForDigit(tokens, 4)).toBeNull();
    expect(selectionForDigit(tokens, 0)).toBeNull();
  });

  it('walks the selection and wraps at both ends', () => {
    expect(moveSelection(tokens, null, 1)).toBe(0);
    expect(moveSelection(tokens, null, -1)).toBe(3);
    expect(moveSelection(tokens, 0, 1)).toBe(1);
    expect(moveSelection(tokens, 1, 1)).toBe(3);
    expect(moveSelection(tokens, 3, 1)).toBe(0);
    expect(moveSelection(tokens, 0, -1)).toBe(3);
  });

  it('never lands on a parity leftover', () => {
    let at: number | null = null;
    for (let i = 0; i < 10; i++) {
      at = moveSelection(tokens, at, 1);
      expect(at).not.toBe(2);
    }
  });

  it('returns null when nothing is selectable', () => {
    expect(moveSelection(['K'], null, 1)).toBeNull();
    expect(moveSelection([], 0, -1)).toBeNull();
  });
});

describe('DEFAULT_ROUND_COUNT', () => {
  it('is a sane session length', () => {
    expect(DEFAULT_ROUND_COUNT).toBeGreaterThan(0);
  });
});
