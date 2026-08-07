import { describe, expect, it } from 'vitest';
import { ALL_LETTERS } from '../../cube';
import {
  SPOKEN_LETTERS,
  letterFromAlternatives,
  letterFromTranscript,
  normalizeTranscript,
  spokenHint,
  transcriptTokens,
} from './voice';

describe('normalizeTranscript', () => {
  it('lower-cases and strips punctuation', () => {
    expect(normalizeTranscript('  A.  ')).toBe('a');
    expect(normalizeTranscript('X-Ray')).toBe('x ray');
    expect(normalizeTranscript('Double-U!')).toBe('double u');
  });

  it('collapses to an empty string when there is nothing to read', () => {
    expect(normalizeTranscript('')).toBe('');
    expect(normalizeTranscript('  ...  ')).toBe('');
    expect(transcriptTokens('   ')).toEqual([]);
  });
});

describe('the spoken-letter table', () => {
  it('covers all 24 Speffz letters and starts each list with the letter itself', () => {
    for (const letter of ALL_LETTERS) {
      const words = SPOKEN_LETTERS[letter];
      expect(words.length).toBeGreaterThan(1);
      expect(words[0]).toBe(letter.toLowerCase());
    }
  });

  it('never gives one phrase to two letters', () => {
    const owner = new Map<string, string>();
    for (const letter of ALL_LETTERS) {
      for (const word of SPOKEN_LETTERS[letter]) {
        const phrase = normalizeTranscript(word);
        expect(
          owner.has(phrase),
          `"${phrase}" is claimed by both ${owner.get(phrase)} and ${letter}`,
        ).toBe(false);
        owner.set(phrase, letter);
      }
    }
  });

  it('resolves every phrase back to its own letter', () => {
    for (const letter of ALL_LETTERS) {
      for (const word of SPOKEN_LETTERS[letter]) {
        expect(letterFromTranscript(word), `"${word}" should be ${letter}`).toBe(letter);
      }
    }
  });

  it('suggests a spoken form that is not just the letter', () => {
    expect(spokenHint('B')).toBe('be');
    expect(spokenHint('W')).toBe('double u');
  });
});

describe('letterFromTranscript', () => {
  it('reads the homophones a dictation engine actually returns', () => {
    expect(letterFromTranscript('bee')).toBe('B');
    expect(letterFromTranscript('sea')).toBe('C');
    expect(letterFromTranscript('are')).toBe('R');
    expect(letterFromTranscript('you')).toBe('U');
    expect(letterFromTranscript('queue')).toBe('Q');
    expect(letterFromTranscript('eye')).toBe('I');
  });

  it('prefers the longest phrase at a position, so "double u" is W not D', () => {
    expect(letterFromTranscript('double u')).toBe('W');
    expect(letterFromTranscript('double you')).toBe('W');
    expect(letterFromTranscript('x ray')).toBe('X');
  });

  it('takes the FIRST letter in the transcript — a correction never lands', () => {
    // The whole drill rests on this: "R... no, A!" is an R.
    expect(letterFromTranscript('are no ay')).toBe('R');
    expect(letterFromTranscript('em, no, en')).toBe('M');
  });

  it('skips leading noise to find the first letter', () => {
    expect(letterFromTranscript('um sierra')).toBe('S');
    expect(letterFromTranscript('hmm... november')).toBe('N');
  });

  it('returns null rather than guessing when there is no letter in it', () => {
    expect(letterFromTranscript('')).toBeNull();
    expect(letterFromTranscript('what')).toBeNull();
    expect(letterFromTranscript('hmm')).toBeNull();
    // Y and Z are not Speffz letters, so they must not resolve to anything.
    expect(letterFromTranscript('why')).toBeNull();
    expect(letterFromTranscript('zed')).toBeNull();
  });
});

describe('letterFromAlternatives', () => {
  it('takes the most confident alternative that is a letter at all', () => {
    expect(letterFromAlternatives(['hmm', 'the', 'kay'])).toBe('K');
  });

  it('prefers an earlier alternative when both resolve', () => {
    expect(letterFromAlternatives(['tea', 'pea'])).toBe('T');
  });

  it('is null when nothing resolves', () => {
    expect(letterFromAlternatives([])).toBeNull();
    expect(letterFromAlternatives(['hmm', 'okay then'])).toBeNull();
  });
});
