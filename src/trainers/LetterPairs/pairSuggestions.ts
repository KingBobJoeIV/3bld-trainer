/**
 * =============================================================================
 * Suggested memo words
 * =============================================================================
 *
 * A starting point for a pair you have no encoding for. Suggestions are never
 * saved on your behalf and never overwrite anything — the add form offers them,
 * you take one or ignore it. The dictionary stays yours, which matters: an
 * association only works if it is *your* association.
 *
 * TWO SOURCES, IN ORDER
 * ---------------------
 * 1. **A word starting with the pair** — `KR` → "krill", `SP` → "spoon". By far
 *    the best kind: one word, and the letters are right there at the front of
 *    it. Only about 150 of the 552 pairs have a usable one; English simply has
 *    no words starting `QJ`.
 * 2. **A two-word compound** — `QJ` → "queen jug". One concrete noun per
 *    letter, stuck together. Covers every remaining pair, and it is a standard
 *    3BLD fallback: two things doing something to each other is easy to hold
 *    even without visual imagery.
 *
 * WORDS ARE PHONETIC, NOT SPELT
 * -----------------------------
 * These are prompts for a sound, not a spelling test — nothing here is ever
 * matched against what you type. See `PairToWord`, which self-grades for exactly
 * that reason.
 *
 * ALREADY-USED WORDS ARE FILTERED OUT
 * -----------------------------------
 * A memo word that maps to two different pairs is worse than no word at all:
 * mid-solve you recall the word and cannot say which pair it was. So
 * {@link suggestWords} drops any candidate the dictionary has already spent.
 *
 * Everything here is pure — no React, no storage.
 */

import type { PairAssociation } from '../../storage';
import { ALL_LETTERS } from '../../cube';
import { isValidPair } from './pairLogic';

/** How many suggestions the add form offers at once. */
export const SUGGESTION_LIMIT = 3;

/**
 * One concrete noun per Speffz letter, for the two-word fallback.
 *
 * Chosen to be short, concrete and phonetically distinct from each other — the
 * point is that "queen jug" is unmistakably `QJ` when it comes back to you.
 */
export const LETTER_WORDS: Readonly<Record<string, string>> = {
  A: 'apple',
  B: 'bear',
  C: 'cat',
  D: 'dog',
  E: 'eagle',
  F: 'fish',
  G: 'goat',
  H: 'horse',
  I: 'igloo',
  J: 'jug',
  K: 'king',
  L: 'lion',
  M: 'moon',
  N: 'nurse',
  O: 'otter',
  P: 'pig',
  Q: 'queen',
  R: 'rat',
  S: 'snake',
  T: 'tiger',
  U: 'urn',
  V: 'van',
  W: 'wolf',
  X: 'x-ray',
};

/**
 * Words that START with the pair, for the pairs where English offers one.
 *
 * Only Speffz letters appear here (A–X), so prefixes needing Y or Z — "gym",
 * "system" — are absent by construction. Doubled pairs ("EE", "LL") are absent
 * too: a piece is never shot to itself, so they never come up in a memo.
 *
 * Where a pair has more than one good word, the more concrete one is first.
 */
export const PREFIX_WORDS: Readonly<Record<string, readonly string[]>> = {
  // A
  AB: ['abbey'], AC: ['acorn'], AD: ['adder'], AE: ['aerial'], AF: ['afro'],
  AG: ['agate'], AI: ['aisle'], AJ: ['ajar'], AK: ['akita'], AL: ['album', 'alps'],
  AM: ['amber'], AN: ['anchor', 'ant'], AP: ['apple'], AQ: ['aqueduct'],
  AR: ['arrow', 'arch'], AS: ['ash', 'asphalt'], AT: ['atlas'], AU: ['auger'],
  AV: ['avocado'], AW: ['awning'], AX: ['axe'],
  // B
  BA: ['badge', 'barn'], BE: ['bell', 'bench'], BI: ['bike'], BL: ['blade'],
  BO: ['boat'], BR: ['brick'], BU: ['bull'],
  // C
  CA: ['cat', 'cabin'], CE: ['cedar'], CH: ['chair'], CI: ['cigar'], CL: ['clock'],
  CO: ['cork'], CR: ['crab'], CU: ['cup'],
  // D
  DA: ['dart'], DE: ['desk'], DI: ['dice'], DO: ['dog'], DR: ['drum'],
  DU: ['duck'], DW: ['dwarf'],
  // E
  EA: ['eagle'], EB: ['ebony'], EC: ['echo'], ED: ['edge'], EG: ['egg'],
  EL: ['elk'], EM: ['ember'], EN: ['engine'], EP: ['epaulette'], ES: ['espresso'],
  ET: ['etching'], EV: ['everest'], EW: ['ewe'], EX: ['exit'],
  // F
  FA: ['fan'], FE: ['fern'], FI: ['fig'], FL: ['flag'], FO: ['fox'],
  FR: ['frog'], FU: ['fudge'],
  // G
  GA: ['gate'], GE: ['gem'], GH: ['ghost'], GI: ['gift'], GL: ['glue'],
  GN: ['gnome'], GO: ['goat'], GR: ['grape'], GU: ['gull'],
  // H
  HA: ['hat'], HE: ['hen'], HI: ['hive'], HO: ['horse'], HU: ['hut'],
  // I
  IC: ['icicle'], ID: ['idol'], IG: ['igloo'], IN: ['ink'], IR: ['iron'],
  IS: ['island'], IV: ['ivy'],
  // J
  JA: ['jar'], JE: ['jet'], JI: ['jigsaw'], JO: ['jockey'], JU: ['jug'],
  // K
  KA: ['kayak'], KE: ['kettle'], KI: ['kite'], KN: ['knife'], KO: ['koala'],
  KR: ['krill'],
  // L
  LA: ['lamp'], LE: ['leaf'], LI: ['lion'], LO: ['lock'], LU: ['lure'],
  // M
  MA: ['mask'], ME: ['melon'], MI: ['mirror'], MO: ['moon'], MU: ['mug'],
  // N
  NA: ['nail'], NE: ['nest'], NI: ['nickel'], NO: ['nose'], NU: ['nut'],
  // O
  OA: ['oak'], OB: ['oboe'], OC: ['octopus'], OG: ['ogre'], OI: ['oil'],
  OK: ['okra'], OL: ['olive'], OM: ['omelette'], ON: ['onion'], OP: ['opal'],
  OR: ['orange'], OS: ['ostrich'], OT: ['otter'], OV: ['oven'], OW: ['owl'],
  OX: ['ox'],
  // P
  PA: ['pan'], PE: ['pen'], PH: ['phone'], PI: ['pig'], PL: ['plug'],
  PO: ['pot'], PR: ['prawn'], PU: ['puck'],
  // Q
  QU: ['queen', 'quilt'],
  // R
  RA: ['rat'], RE: ['reef'], RI: ['ring'], RO: ['rope'], RU: ['rug'],
  // S
  SA: ['sack'], SC: ['scarf'], SE: ['seal'], SH: ['shark'], SI: ['sink'],
  SK: ['skull'], SL: ['sled'], SM: ['smoke'], SN: ['snake'], SO: ['sock'],
  SP: ['spoon'], SQ: ['squid'], ST: ['stone'], SU: ['sun'], SW: ['swan'],
  // T
  TA: ['tap'], TE: ['tent'], TH: ['thorn'], TI: ['tiger'], TO: ['torch'],
  TR: ['train'], TU: ['tuba'], TW: ['twig'],
  // U
  UD: ['udder'], UK: ['ukulele'], UM: ['umbrella'], UN: ['unicorn'],
  UR: ['urn'], US: ['usher'],
  // V
  VA: ['vase'], VE: ['vest'], VI: ['violin'], VO: ['volcano'], VU: ['vulture'],
  // W
  WA: ['wall'], WE: ['well'], WH: ['whale'], WI: ['wig'], WO: ['wolf'],
  WR: ['wrench'],
  // X — nothing. Every English word starting with X needs a Y ("xylophone") or
  // a vowel Speffz does not pair it with, so all 23 X-first pairs fall through
  // to the compound.
};

/** Where a suggestion came from — the add form labels them. */
export type SuggestionSource = 'prefix' | 'compound';

/** One offered word. */
export interface PairSuggestion {
  word: string;
  source: SuggestionSource;
}

/** The two-word compound for a pair, e.g. `QJ` → `"queen jug"`. */
export function compoundFor(pair: string): string | null {
  if (!isValidPair(pair)) return null;
  const a = LETTER_WORDS[pair[0]];
  const b = LETTER_WORDS[pair[1]];
  if (!a || !b) return null;
  return `${a} ${b}`;
}

/** Every word the dictionary has already spent, lowercased, for collision checks. */
export function usedWords(
  dictionary: Readonly<Record<string, PairAssociation>>,
  except?: string,
): Set<string> {
  const out = new Set<string>();
  for (const entry of Object.values(dictionary)) {
    if (except !== undefined && entry.pair === except) continue;
    const word = entry.word?.trim().toLowerCase();
    if (word) out.add(word);
  }
  return out;
}

/**
 * Suggestions for one pair, best first.
 *
 * The pair's own dictionary entry is excluded from the collision check, so
 * re-opening the form on a saved pair does not filter out the word already
 * sitting in it.
 *
 * Returns `[]` for anything that is not a well-formed pair.
 */
export function suggestWords(
  pair: string,
  dictionary: Readonly<Record<string, PairAssociation>> = {},
  limit: number = SUGGESTION_LIMIT,
): PairSuggestion[] {
  if (!isValidPair(pair)) return [];
  const taken = usedWords(dictionary, pair);

  const out: PairSuggestion[] = [];
  const push = (word: string, source: SuggestionSource) => {
    const clean = word.trim();
    const key = clean.toLowerCase();
    if (clean === '' || taken.has(key) || out.some((s) => s.word.toLowerCase() === key)) return;
    out.push({ word: clean, source });
  };

  for (const word of PREFIX_WORDS[pair] ?? []) push(word, 'prefix');
  const compound = compoundFor(pair);
  if (compound) push(compound, 'compound');

  return out.slice(0, Math.max(0, limit));
}

/** Just the words, for callers that do not care where they came from. */
export function suggestedWords(
  pair: string,
  dictionary: Readonly<Record<string, PairAssociation>> = {},
  limit: number = SUGGESTION_LIMIT,
): string[] {
  return suggestWords(pair, dictionary, limit).map((s) => s.word);
}

/**
 * How many memo pairs have a single-word suggestion — the honest coverage
 * number, quoted in the dictionary manager so the fallback is not a surprise.
 */
export function prefixCoverage(): { withWord: number; total: number } {
  let withWord = 0;
  let total = 0;
  for (const a of ALL_LETTERS) {
    for (const b of ALL_LETTERS) {
      if (a === b) continue;
      total += 1;
      if ((PREFIX_WORDS[`${a}${b}`] ?? []).length > 0) withWord += 1;
    }
  }
  return { withWord, total };
}
