/**
 * =============================================================================
 * Speffz lettering
 * =============================================================================
 *
 * Speffz letters are attached to *positions on the cube*, never to colours.
 * Each face carries four letters, going clockwise from the top-left sticker of
 * that face when you look straight at it in the standard net orientation
 * (U with B at the top, L/F/R/B upright, D with F at the top):
 *
 *     U = A B C D      L = E F G H      F = I J K L
 *     R = M N O P      B = Q R S T      D = U V W X
 *
 * Within a face, the corner stickers are facelets 0, 2, 8, 6 (top-left,
 * top-right, bottom-right, bottom-left) and the edge stickers are facelets
 * 1, 5, 7, 3 (top, right, bottom, left). Since the facelet array in
 * `CubeState.ts` also stores faces in the order U, L, F, R, B, D, the letter
 * index maps to a facelet with a one-liner:
 *
 *     corner letter i -> facelet 9*floor(i/4) + [0, 2, 8, 6][i % 4]
 *     edge   letter i -> facelet 9*floor(i/4) + [1, 5, 7, 3][i % 4]
 *
 * Sanity checks: corners on U are A=UBL, B=UBR, C=UFR, D=UFL; edges on U are
 * A=UB, B=UR, C=UF, D=UL — matching the standard scheme.
 *
 * COLOUR SCHEME
 * -------------
 * The colour scheme is *not* part of the lettering. It only matters for
 * rendering. This module ships the scheme requested by this user
 * (U=yellow, F=blue, R=red, L=orange, B=green, D=white) as the default, and
 * every colour-consuming helper takes an optional `ColorScheme` so a different
 * one can be swapped in later without touching the lettering.
 */

import type { Face, PieceType, SpeffzLetter, Sticker } from './types';
import {
  CORNER_FACELETS,
  CORNER_NAMES,
  EDGE_FACELETS,
  EDGE_NAMES,
  NUM_FACELETS,
  faceletFace,
} from './CubeState';

// ---------------------------------------------------------------------------
// Letters
// ---------------------------------------------------------------------------

const LETTER_STRING = 'ABCDEFGHIJKLMNOPQRSTUVWX';

/** All 24 Speffz letters (valid for corners). */
export const ALL_CORNER_LETTERS: readonly SpeffzLetter[] =
  LETTER_STRING.split('') as SpeffzLetter[];

/** All 24 Speffz letters (valid for edges — same 24 letters). */
export const ALL_EDGE_LETTERS: readonly SpeffzLetter[] =
  LETTER_STRING.split('') as SpeffzLetter[];

/** All 24 Speffz letters. */
export const ALL_LETTERS: readonly SpeffzLetter[] = ALL_CORNER_LETTERS;

/** True when `s` is one of the 24 Speffz letters. */
export function isSpeffzLetter(s: string): s is SpeffzLetter {
  return s.length === 1 && LETTER_STRING.includes(s);
}

/** Letter -> 0..23 index. Throws for anything outside A..X. */
export function letterIndex(letter: SpeffzLetter | string): number {
  const idx = LETTER_STRING.indexOf(letter);
  if (idx < 0) throw new Error(`Not a Speffz letter: "${letter}"`);
  return idx;
}

/** 0..23 index -> letter. */
export function indexToLetter(index: number): SpeffzLetter {
  if (index < 0 || index > 23) throw new Error(`Speffz index out of range: ${index}`);
  return LETTER_STRING[index] as SpeffzLetter;
}

// ---------------------------------------------------------------------------
// Letter <-> facelet
// ---------------------------------------------------------------------------

/** Within-face facelet index of the four corner stickers, in letter order. */
const CORNER_FACE_SLOTS = [0, 2, 8, 6];
/** Within-face facelet index of the four edge stickers, in letter order. */
const EDGE_FACE_SLOTS = [1, 5, 7, 3];

/** letter index -> facelet index, for corners. */
const CORNER_LETTER_FACELET: number[] = ALL_LETTERS.map(
  (_, i) => 9 * Math.floor(i / 4) + CORNER_FACE_SLOTS[i % 4],
);
/** letter index -> facelet index, for edges. */
const EDGE_LETTER_FACELET: number[] = ALL_LETTERS.map(
  (_, i) => 9 * Math.floor(i / 4) + EDGE_FACE_SLOTS[i % 4],
);

/** Facelet index of a Speffz sticker. */
export function letterToFacelet(letter: SpeffzLetter, pieceType: PieceType): number {
  const i = letterIndex(letter);
  return pieceType === 'corner' ? CORNER_LETTER_FACELET[i] : EDGE_LETTER_FACELET[i];
}

/** Reverse lookup table: facelet -> { letter, pieceType } (centres are null). */
const FACELET_TO_LETTER: ({ letter: SpeffzLetter; pieceType: PieceType } | null)[] =
  (() => {
    const table = new Array<{ letter: SpeffzLetter; pieceType: PieceType } | null>(
      NUM_FACELETS,
    ).fill(null);
    for (let i = 0; i < 24; i++) {
      table[CORNER_LETTER_FACELET[i]] = { letter: indexToLetter(i), pieceType: 'corner' };
      table[EDGE_LETTER_FACELET[i]] = { letter: indexToLetter(i), pieceType: 'edge' };
    }
    return table;
  })();

/**
 * Facelet index -> Speffz sticker, or `null` for the six centres.
 * (Every non-centre facelet belongs to exactly one letter.)
 */
export function faceletToLetter(
  faceletIndex: number,
): { letter: SpeffzLetter; pieceType: PieceType } | null {
  if (faceletIndex < 0 || faceletIndex >= NUM_FACELETS) return null;
  return FACELET_TO_LETTER[faceletIndex];
}

// ---------------------------------------------------------------------------
// Letter <-> (piece position, slot)
// ---------------------------------------------------------------------------

/** facelet -> { pieceIndex, orientation } for corners. */
const FACELET_TO_CORNER_STICKER: (Sticker | null)[] = (() => {
  const table = new Array<Sticker | null>(NUM_FACELETS).fill(null);
  for (let p = 0; p < 8; p++) {
    for (let slot = 0; slot < 3; slot++) {
      table[CORNER_FACELETS[p][slot]] = { pieceIndex: p, orientation: slot };
    }
  }
  return table;
})();

/** facelet -> { pieceIndex, orientation } for edges. */
const FACELET_TO_EDGE_STICKER: (Sticker | null)[] = (() => {
  const table = new Array<Sticker | null>(NUM_FACELETS).fill(null);
  for (let p = 0; p < 12; p++) {
    for (let slot = 0; slot < 2; slot++) {
      table[EDGE_FACELETS[p][slot]] = { pieceIndex: p, orientation: slot };
    }
  }
  return table;
})();

const CORNER_LETTER_STICKER: Sticker[] = ALL_LETTERS.map((_, i) => {
  const s = FACELET_TO_CORNER_STICKER[CORNER_LETTER_FACELET[i]];
  if (!s) throw new Error(`Corner letter ${indexToLetter(i)} has no sticker`);
  return s;
});

const EDGE_LETTER_STICKER: Sticker[] = ALL_LETTERS.map((_, i) => {
  const s = FACELET_TO_EDGE_STICKER[EDGE_LETTER_FACELET[i]];
  if (!s) throw new Error(`Edge letter ${indexToLetter(i)} has no sticker`);
  return s;
});

/** Inverse tables: [pieceIndex][slot] -> letter. */
const CORNER_STICKER_LETTER: SpeffzLetter[][] = (() => {
  const table: SpeffzLetter[][] = Array.from({ length: 8 }, () => new Array(3));
  for (let i = 0; i < 24; i++) {
    const { pieceIndex, orientation } = CORNER_LETTER_STICKER[i];
    table[pieceIndex][orientation] = indexToLetter(i);
  }
  return table;
})();

const EDGE_STICKER_LETTER: SpeffzLetter[][] = (() => {
  const table: SpeffzLetter[][] = Array.from({ length: 12 }, () => new Array(2));
  for (let i = 0; i < 24; i++) {
    const { pieceIndex, orientation } = EDGE_LETTER_STICKER[i];
    table[pieceIndex][orientation] = indexToLetter(i);
  }
  return table;
})();

/**
 * Corner letter -> the sticker it denotes, as
 * `{ pieceIndex: corner position 0..7, orientation: slot 0..2 }`.
 */
export function cornerLetterToSticker(letter: SpeffzLetter): Sticker {
  return { ...CORNER_LETTER_STICKER[letterIndex(letter)] };
}

/**
 * Edge letter -> the sticker it denotes, as
 * `{ pieceIndex: edge position 0..11, orientation: slot 0..1 }`.
 */
export function edgeLetterToSticker(letter: SpeffzLetter): Sticker {
  return { ...EDGE_LETTER_STICKER[letterIndex(letter)] };
}

/** Generic form of the two functions above. */
export function letterToSticker(letter: SpeffzLetter, pieceType: PieceType): Sticker {
  return pieceType === 'corner'
    ? cornerLetterToSticker(letter)
    : edgeLetterToSticker(letter);
}

/** Inverse map: corner (position, slot) -> letter. */
export function cornerStickerToLetter(pieceIndex: number, orientation: number): SpeffzLetter {
  const letter = CORNER_STICKER_LETTER[pieceIndex]?.[orientation];
  if (!letter) throw new Error(`No corner letter for position ${pieceIndex} slot ${orientation}`);
  return letter;
}

/** Inverse map: edge (position, slot) -> letter. */
export function edgeStickerToLetter(pieceIndex: number, orientation: number): SpeffzLetter {
  const letter = EDGE_STICKER_LETTER[pieceIndex]?.[orientation];
  if (!letter) throw new Error(`No edge letter for position ${pieceIndex} slot ${orientation}`);
  return letter;
}

/** Generic form of the two inverse maps. */
export function stickerToLetter(
  pieceIndex: number,
  orientation: number,
  pieceType: PieceType,
): SpeffzLetter {
  return pieceType === 'corner'
    ? cornerStickerToLetter(pieceIndex, orientation)
    : edgeStickerToLetter(pieceIndex, orientation);
}

/** Every letter that lives on the given corner position, in slot order. */
export function lettersOfCornerPosition(pieceIndex: number): SpeffzLetter[] {
  return CORNER_STICKER_LETTER[pieceIndex].slice();
}

/** Every letter that lives on the given edge position, in slot order. */
export function lettersOfEdgePosition(pieceIndex: number): SpeffzLetter[] {
  return EDGE_STICKER_LETTER[pieceIndex].slice();
}

// ---------------------------------------------------------------------------
// Human-readable names
// ---------------------------------------------------------------------------

/** The face a Speffz sticker sits on (identical for corners and edges). */
export function letterFace(letter: SpeffzLetter): Face {
  return faceletFace(letterToFacelet(letter, 'corner'));
}

/**
 * Human name of the piece a letter refers to, written with the letter's *own*
 * face first, e.g. `stickerToPieceName('A', 'corner') === 'UBL'`,
 * `stickerToPieceName('E', 'corner') === 'LUB'` (same cubie, L sticker),
 * `stickerToPieceName('B', 'edge') === 'UR'`.
 */
export function stickerToPieceName(letter: SpeffzLetter, type: PieceType): string {
  const { pieceIndex } = letterToSticker(letter, type);
  const name = type === 'corner' ? CORNER_NAMES[pieceIndex] : EDGE_NAMES[pieceIndex];
  const face = letterFace(letter);
  const at = name.indexOf(face);
  if (at < 0) return name; // should never happen
  return face + name.slice(0, at) + name.slice(at + 1);
}

/** Canonical name of a corner position, e.g. 2 -> "UBL". */
export function cornerPositionName(pieceIndex: number): string {
  return CORNER_NAMES[pieceIndex];
}

/** Canonical name of an edge position, e.g. 0 -> "UR". */
export function edgePositionName(pieceIndex: number): string {
  return EDGE_NAMES[pieceIndex];
}

// ---------------------------------------------------------------------------
// Colour scheme
// ---------------------------------------------------------------------------

/**
 * A renderable colour scheme. `colors` are CSS colours; `names` are the
 * human colour names used in prompts and accessibility labels.
 */
export interface ColorScheme {
  colors: Record<Face, string>;
  names: Record<Face, string>;
}

/** CSS colours for this user's orientation: U=yellow, F=blue, R=red, L=orange, B=green, D=white. */
export const FACE_COLORS: Record<Face, string> = {
  U: '#f2d024', // yellow
  L: '#ee7726', // orange
  F: '#1560d1', // blue
  R: '#c8102e', // red
  B: '#12a15a', // green
  D: '#f7f7f7', // white
};

/** Human colour names for the default scheme. */
export const FACE_COLOR_NAMES: Record<Face, string> = {
  U: 'yellow',
  L: 'orange',
  F: 'blue',
  R: 'red',
  B: 'green',
  D: 'white',
};

/** The default (this user's) colour scheme. */
export const DEFAULT_COLOR_SCHEME: ColorScheme = {
  colors: FACE_COLORS,
  names: FACE_COLOR_NAMES,
};

/** CSS colour of a face under the given scheme. */
export function faceColor(face: Face, scheme: ColorScheme = DEFAULT_COLOR_SCHEME): string {
  return scheme.colors[face];
}

/** Human colour name of a face under the given scheme. */
export function faceColorName(face: Face, scheme: ColorScheme = DEFAULT_COLOR_SCHEME): string {
  return scheme.names[face];
}
