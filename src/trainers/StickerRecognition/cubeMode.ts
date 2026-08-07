/**
 * =============================================================================
 * Scrambled-cube cards — pure logic
 * =============================================================================
 *
 * Sticker recognition can be drilled on a solved cube (the original drill) or
 * on a fresh random scramble per card. Scrambled cards come in two flavours:
 *
 *   POSITION  the highlighted sticker's Speffz letter — the *same* answer as on
 *             a solved cube, because letters are attached to positions, never to
 *             colours. The scramble is purely visual noise, which is what makes
 *             this the honest version of the recognition reflex.
 *
 *   TARGET    where the sticker *currently sitting* in the highlighted position
 *             belongs. That is single-sticker tracing: the first half-step of
 *             every 3-style cycle, drilled on its own.
 *
 * THE TARGET DERIVATION
 * ---------------------
 * `CubeState` (see `src/cube/CubeState.ts`) stores, for corner position `p`:
 * the piece now sitting there (`cp[p]`) and how far it is twisted clockwise
 * (`co[p]`). Slot `j` of that position therefore shows piece-sticker
 * `(j - co[p]) mod 3`. Piece `cp[p]` is at home in position `cp[p]`, where its
 * sticker `k` sits in slot `k` — so the sticker on screen belongs at
 * `(cp[p], (j - co[p]) mod 3)`, which is a Speffz letter via
 * `cornerStickerToLetter`. Edges are the same story with `ep`/`eo` and mod 2.
 *
 * `(p, j)` for the highlighted position comes straight from the Speffz letter:
 * `cornerLetterToSticker` / `edgeLetterToSticker`.
 *
 * Everything here is pure and synchronous — no React, no DOM (`cubeMode.test.ts`).
 */

import type { CubeState, Face, PieceType, RNG, SpeffzLetter } from '../../cube';
import {
  cornerLetterToSticker,
  cornerStickerToLetter,
  edgeLetterToSticker,
  edgeStickerToLetter,
  randomScramble,
  scrambleToState,
  solvedCube,
  stateToFacelets,
} from '../../cube';
import type { AnswerMode, CardItem, CubeMode } from './shared';
import { pieceTypeLabel } from './shared';

/** Moves in a card's scramble. Long enough that nothing looks nearly solved. */
export const SCRAMBLE_LENGTH = 20;

/** `stateToFacelets(solvedCube())`, computed once — the solved-mode render. */
export const SOLVED_CARD_FACELETS: readonly Face[] = stateToFacelets(solvedCube());

/**
 * The letter of where the sticker currently sitting at `letter`'s position
 * belongs — the TARGET answer. On a solved cube this is `letter` itself.
 */
export function targetLetter(
  state: CubeState,
  letter: SpeffzLetter,
  pieceType: PieceType,
): SpeffzLetter {
  if (pieceType === 'corner') {
    const { pieceIndex: position, orientation: slot } = cornerLetterToSticker(letter);
    const piece = state.cp[position];
    const sticker = (slot - state.co[position] + 3) % 3;
    return cornerStickerToLetter(piece, sticker);
  }
  const { pieceIndex: position, orientation: slot } = edgeLetterToSticker(letter);
  const piece = state.ep[position];
  const sticker = (slot - state.eo[position] + 2) % 2;
  return edgeStickerToLetter(piece, sticker);
}

/** Everything one card needs beyond its scheduling identity. */
export interface CardCube {
  /** The 54 facelets to render. */
  facelets: readonly Face[];
  /**
   * The letter that answers this card: the position letter in every mode except
   * scrambled + target, where it is the target letter. `null` only when there
   * is no card (an empty pool).
   */
  answerLetter: SpeffzLetter | null;
  /** The scramble behind the render; `null` on a solved cube. */
  scramble: string | null;
  /** The scrambled state, kept for debugging / future feedback. `null` when solved. */
  state: CubeState | null;
}

/** A solved-cube card: the original drill, unchanged. */
function solvedCard(card: CardItem | null): CardCube {
  return {
    facelets: SOLVED_CARD_FACELETS,
    answerLetter: card ? card.letter : null,
    scramble: null,
    state: null,
  };
}

/**
 * Build the cube for one card.
 *
 * Called once per card (a new scramble every time in scrambled mode), so the
 * caller must hold the result for as long as the card is on screen — the answer
 * letter has to be the one the user is actually looking at.
 */
export function buildCardCube(
  card: CardItem | null,
  cube: CubeMode,
  answer: AnswerMode,
  rng: RNG = Math.random,
): CardCube {
  if (cube !== 'scrambled' || card === null) return solvedCard(card);
  const scramble = randomScramble(SCRAMBLE_LENGTH, rng);
  const state = scrambleToState(scramble);
  return {
    facelets: stateToFacelets(state),
    answerLetter:
      answer === 'target' ? targetLetter(state, card.letter, card.pieceType) : card.letter,
    scramble,
    state,
  };
}

/**
 * What the drill asks for, in words. The two scrambled modes look identical on
 * screen, so this is the only thing telling them apart mid-session.
 */
export function answerPrompt(cube: CubeMode, answer: AnswerMode, pieceType: PieceType): string {
  const piece = pieceTypeLabel(pieceType);
  if (cube === 'scrambled') {
    return answer === 'target'
      ? `Type where the lit ${piece} sticker belongs`
      : `Type the position letter of the lit ${piece} sticker`;
  }
  return `Type the letter of the lit ${piece} sticker`;
}

/** The same question, as the cube's accessible label. */
export function cubeLabel(cube: CubeMode, answer: AnswerMode): string {
  if (cube === 'scrambled') {
    return answer === 'target'
      ? 'Where does the highlighted sticker belong?'
      : 'Which letter is the highlighted position?';
  }
  return 'Which letter is the highlighted sticker?';
}
