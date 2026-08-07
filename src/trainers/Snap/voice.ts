/**
 * =============================================================================
 * Spoken letters — transcript → Speffz letter
 * =============================================================================
 *
 * Saying a letter is the fastest way to answer a recognition card: no hand, no
 * key travel, and it is what you would do at a competition anyway. The problem
 * is that a speech recogniser is a *dictation* engine — it hears words, not
 * letters, and it will happily give you "bee", "be", "sea", "are", "you" and
 * "double you" when what you said was B, B, C, R, U and W.
 *
 * So this module owns one thing: turning whatever the recogniser produced into
 * a Speffz letter, or into nothing at all.
 *
 * THE RULES
 * ---------
 * 1. FIRST TOKEN WINS. "R, no, A" resolves to `R`, which is the whole point of
 *    the drill (see `snap.ts`) — the first response is the answer, and letting
 *    a correction through would train exactly the search habit being removed.
 * 2. LONGEST PHRASE FIRST at each position, so "double u" is W rather than D
 *    followed by a stray U.
 * 3. UNKNOWN IS NOTHING. A transcript with no letter in it returns `null` and
 *    the card stays open; it is not scored as a wrong answer. Coughs, "um" and
 *    the recogniser's own noise must not cost a rep.
 *
 * Only A–X exist in Speffz, so "why" and "zed" are deliberately unmapped.
 *
 * Pure and synchronous — the Web Speech plumbing lives in `useVoiceAnswer.ts`.
 */

import type { SpeffzLetter } from '../../cube';
import { ALL_LETTERS } from '../../cube';

/**
 * What each letter sounds like to a dictation engine.
 *
 * The first entry of each list is the letter itself (recognisers do sometimes
 * return bare letters); the rest are the spellings actually observed for a
 * spoken letter, plus the NATO word, which is worth saying when a letter keeps
 * being misheard — "sierra" is unmistakable in a way that "S" is not.
 *
 * Entries must stay globally unique: a phrase may only belong to one letter.
 * `voice.test.ts` asserts that.
 */
export const SPOKEN_LETTERS: Record<SpeffzLetter, readonly string[]> = {
  A: ['a', 'ay', 'aye', 'eh', 'hey', 'ae', 'alpha', 'alfa'],
  B: ['b', 'be', 'bee', 'bea', 'bravo'],
  C: ['c', 'cee', 'see', 'sea', 'si', 'charlie'],
  D: ['d', 'dee', 'de', 'di', 'delta'],
  E: ['e', 'ee', 'eee', 'echo'],
  F: ['f', 'ef', 'eff', 'foxtrot'],
  G: ['g', 'gee', 'jee', 'ge', 'golf'],
  H: ['h', 'aitch', 'aych', 'haitch', 'hotel'],
  I: ['i', 'eye', 'ai', 'india'],
  J: ['j', 'jay', 'jai', 'juliet', 'juliett'],
  K: ['k', 'kay', 'cay', 'ka', 'kilo'],
  L: ['l', 'el', 'ell', 'elle', 'lima'],
  M: ['m', 'em', 'emm', 'mike'],
  N: ['n', 'en', 'enn', 'november'],
  O: ['o', 'oh', 'owe', 'oscar'],
  P: ['p', 'pee', 'pea', 'papa'],
  Q: ['q', 'cue', 'queue', 'kew', 'quebec'],
  R: ['r', 'are', 'ar', 'arr', 'romeo'],
  S: ['s', 'es', 'ess', 'sierra'],
  T: ['t', 'tee', 'tea', 'ti', 'tango'],
  U: ['u', 'you', 'yu', 'ewe', 'uniform'],
  V: ['v', 'vee', 've', 'victor'],
  W: ['w', 'double u', 'double you', 'double yu', 'dub', 'dubya', 'whiskey', 'whisky'],
  // "x-ray" is not listed separately: it normalises to "x ray", which is here.
  X: ['x', 'ex', 'ecks', 'eks', 'x ray', 'xray'],
};

/** Phrase → letter, built once from {@link SPOKEN_LETTERS}. */
const PHRASES: Map<string, SpeffzLetter> = (() => {
  const map = new Map<string, SpeffzLetter>();
  for (const letter of ALL_LETTERS) {
    for (const phrase of SPOKEN_LETTERS[letter]) {
      // Normalised here too, so "x-ray" in the table and "x ray" from the
      // recogniser are the same key.
      map.set(normalizeTranscript(phrase), letter);
    }
  }
  return map;
})();

/** The longest phrase in the table, in tokens — how wide the window has to be. */
const MAX_PHRASE_TOKENS = 2;

/**
 * Lower-case, strip everything that is not a letter or a digit, collapse
 * whitespace. Hyphens and full stops become spaces, so "x-ray" and "a." arrive
 * as `"x ray"` and `"a"`.
 */
export function normalizeTranscript(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

/** The tokens of a transcript, in order. Empty for an empty transcript. */
export function transcriptTokens(text: string): string[] {
  const normalized = normalizeTranscript(text);
  return normalized === '' ? [] : normalized.split(' ');
}

/**
 * The letter a transcript starts with, or `null` when it contains none.
 *
 * Scans left to right and returns on the first hit, trying the longest phrase
 * at each position — so `"double u"` is W, and `"um, are, no, ay"` is R.
 */
export function letterFromTranscript(text: string): SpeffzLetter | null {
  const tokens = transcriptTokens(text);
  for (let i = 0; i < tokens.length; i++) {
    for (let length = Math.min(MAX_PHRASE_TOKENS, tokens.length - i); length >= 1; length--) {
      const hit = PHRASES.get(tokens.slice(i, i + length).join(' '));
      if (hit) return hit;
    }
  }
  return null;
}

/**
 * The letter from the best alternative that contains one.
 *
 * Recognisers return alternatives in confidence order, so the first one that
 * resolves is the most confident reading that was actually a letter — which
 * beats taking alternative 0 and giving up when it came back as "hmm".
 */
export function letterFromAlternatives(transcripts: readonly string[]): SpeffzLetter | null {
  for (const transcript of transcripts) {
    const letter = letterFromTranscript(transcript);
    if (letter) return letter;
  }
  return null;
}

/** A short "say it like this" cheat line for the UI, e.g. `"B → bee"`. */
export function spokenHint(letter: SpeffzLetter): string {
  const words = SPOKEN_LETTERS[letter];
  // Skip the bare letter itself: it is not advice.
  return words[1] ?? words[0];
}
