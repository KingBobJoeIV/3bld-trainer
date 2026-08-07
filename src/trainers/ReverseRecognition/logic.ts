/**
 * Reverse recognition — grading a click.
 *
 * The answer is a facelet index, and correctness is exact facelet identity:
 * `letterToFacelet(letter, pieceType)`. That matters because one letter names a
 * different sticker on a corner than on an edge (`A` is the corner sticker UBL
 * but the edge sticker UB), and because two stickers of the same piece are
 * different letters — clicking "the right piece, wrong sticker" is wrong.
 *
 * Kept separate from the component so it can be unit-tested without a DOM.
 */

import type { PieceType } from '../../cube';
import { faceletToLetter, letterToFacelet } from '../../cube';
import type { CardItem } from '../StickerRecognition/shared';

/** What a click on the cube meant. */
export interface ClickAnswer {
  /** True only when the exact target facelet was clicked. */
  correct: boolean;
  /** The facelet that was clicked. */
  facelet: number;
  /** The Speffz letter of the clicked sticker; `null` for a centre. */
  answerLetter: string | null;
  /** The piece type of the clicked sticker; `null` for a centre. */
  answerPieceType: PieceType | null;
  /** The facelet the user should have clicked. */
  targetFacelet: number;
}

/** Grade a click against the card on screen. */
export function gradeClick(faceletIndex: number, card: CardItem): ClickAnswer {
  const targetFacelet = letterToFacelet(card.letter, card.pieceType);
  const sticker = faceletToLetter(faceletIndex);
  return {
    correct: faceletIndex === targetFacelet,
    facelet: faceletIndex,
    answerLetter: sticker?.letter ?? null,
    answerPieceType: sticker?.pieceType ?? null,
    targetFacelet,
  };
}

/** How a wrong click is described: `"M (corner)"`, or `"a centre"`. */
export function describeClick(answer: ClickAnswer): string {
  if (!answer.answerLetter || !answer.answerPieceType) return 'a centre';
  return `${answer.answerLetter} (${answer.answerPieceType})`;
}
