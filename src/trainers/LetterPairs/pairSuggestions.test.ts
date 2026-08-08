import { describe, expect, it } from 'vitest';
import type { PairAssociation } from '../../storage';
import { ALL_PAIRS } from './pairLogic';
import {
  LETTER_WORDS,
  PREFIX_WORDS,
  SUGGESTION_LIMIT,
  compoundFor,
  prefixCoverage,
  suggestWords,
  suggestedWords,
  usedWords,
} from './pairSuggestions';

function dict(entries: Record<string, string>): Record<string, PairAssociation> {
  const out: Record<string, PairAssociation> = {};
  for (const [pair, word] of Object.entries(entries)) {
    out[pair] = { pair, word, createdAt: '', updatedAt: '' };
  }
  return out;
}

describe('the tables', () => {
  it('has a fallback noun for every Speffz letter', () => {
    for (const letter of 'ABCDEFGHIJKLMNOPQRSTUVWX') {
      expect(LETTER_WORDS[letter], letter).toBeTruthy();
    }
  });

  it('only uses Speffz letters as prefixes — no Y, no Z, no doubles', () => {
    for (const prefix of Object.keys(PREFIX_WORDS)) {
      expect(prefix, prefix).toMatch(/^[A-X]{2}$/);
      expect(prefix[0], prefix).not.toBe(prefix[1]);
    }
  });

  it('never suggests the same word for two different pairs', () => {
    const seen = new Map<string, string>();
    for (const [prefix, words] of Object.entries(PREFIX_WORDS)) {
      for (const word of words) {
        const previous = seen.get(word);
        expect(previous, `${word} used by both ${previous} and ${prefix}`).toBeUndefined();
        seen.set(word, prefix);
      }
    }
  });

  it('actually starts every prefix word with its pair', () => {
    for (const [prefix, words] of Object.entries(PREFIX_WORDS)) {
      for (const word of words) {
        expect(word.toUpperCase().startsWith(prefix), `${word} vs ${prefix}`).toBe(true);
      }
    }
  });
});

describe('compoundFor', () => {
  it('joins the two letters’ nouns', () => {
    expect(compoundFor('QJ')).toBe('queen jug');
    expect(compoundFor('AX')).toBe('apple x-ray');
  });

  it('rejects anything that is not a pair', () => {
    expect(compoundFor('Q')).toBeNull();
    expect(compoundFor('QZ')).toBeNull();
    expect(compoundFor('')).toBeNull();
  });
});

describe('suggestWords', () => {
  it('puts the single word starting with the pair first', () => {
    const out = suggestWords('KR');
    expect(out[0]).toEqual({ word: 'krill', source: 'prefix' });
  });

  it('always offers something, even for a pair no English word starts with', () => {
    const out = suggestWords('QJ');
    expect(out).toHaveLength(1);
    expect(out[0]).toEqual({ word: 'queen jug', source: 'compound' });
  });

  it('covers every one of the 552 memo pairs', () => {
    for (const pair of ALL_PAIRS) {
      expect(suggestWords(pair).length, pair).toBeGreaterThan(0);
    }
  });

  it('drops a word the dictionary has already spent on another pair', () => {
    const words = suggestedWords('KR', dict({ AB: 'krill' }));
    expect(words).not.toContain('krill');
    expect(words).toContain('king rat');
  });

  it('keeps a word the pair itself already uses — that is not a collision', () => {
    expect(suggestedWords('KR', dict({ KR: 'krill' }))).toContain('krill');
  });

  it('never repeats a word within one call', () => {
    for (const pair of ALL_PAIRS) {
      const words = suggestedWords(pair);
      expect(new Set(words).size, pair).toBe(words.length);
    }
  });

  it('honours the limit, and defaults to SUGGESTION_LIMIT', () => {
    expect(suggestWords('AL', {}, 1)).toHaveLength(1);
    expect(suggestWords('AL', {}, 0)).toHaveLength(0);
    expect(suggestWords('AL').length).toBeLessThanOrEqual(SUGGESTION_LIMIT);
  });

  it('returns nothing for a malformed pair rather than throwing', () => {
    expect(suggestWords('')).toEqual([]);
    expect(suggestWords('kr!')).toEqual([]);
    expect(suggestWords('YZ')).toEqual([]);
  });
});

describe('usedWords', () => {
  it('lowercases, trims and skips blanks', () => {
    const set = usedWords(dict({ AB: '  Krill ', AC: '', AD: 'Car' }));
    expect([...set].sort()).toEqual(['car', 'krill']);
  });

  it('can exclude one pair', () => {
    expect(usedWords(dict({ AB: 'krill' }), 'AB').size).toBe(0);
  });
});

describe('prefixCoverage', () => {
  it('counts against the 552 memo pairs and is nowhere near all of them', () => {
    const { withWord, total } = prefixCoverage();
    expect(total).toBe(552);
    expect(withWord).toBeGreaterThan(100);
    expect(withWord).toBeLessThan(total);
  });
});
