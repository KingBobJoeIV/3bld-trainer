import { describe, expect, it } from 'vitest';
import { ALL_LETTERS, faceletToLetter, letterToFacelet } from '../../cube';
import type { SpeffzLetter } from '../../cube';
import type { CardItem } from '../StickerRecognition/shared';
import { describeClick, gradeClick } from './logic';

const card = (letter: string, pieceType: 'corner' | 'edge'): CardItem => ({
  letter: letter as SpeffzLetter,
  pieceType,
});

describe('gradeClick', () => {
  it('accepts the exact target facelet', () => {
    for (const letter of ALL_LETTERS) {
      for (const type of ['corner', 'edge'] as const) {
        const target = letterToFacelet(letter, type);
        const answer = gradeClick(target, card(letter, type));
        expect(answer.correct).toBe(true);
        expect(answer.answerLetter).toBe(letter);
        expect(answer.answerPieceType).toBe(type);
        expect(answer.targetFacelet).toBe(target);
      }
    }
  });

  it('rejects the same letter on the other piece type', () => {
    // A is the corner sticker UBL but the edge sticker UB — different facelets.
    const cornerA = letterToFacelet('A', 'corner');
    const edgeA = letterToFacelet('A', 'edge');
    expect(cornerA).not.toBe(edgeA);

    const answer = gradeClick(edgeA, card('A', 'corner'));
    expect(answer.correct).toBe(false);
    expect(answer.answerLetter).toBe('A');
    expect(answer.answerPieceType).toBe('edge');
  });

  it('rejects another sticker of the right piece', () => {
    // A (UBL) and E (LUB) are two stickers of the same corner.
    const answer = gradeClick(letterToFacelet('E', 'corner'), card('A', 'corner'));
    expect(answer.correct).toBe(false);
    expect(answer.answerLetter).toBe('E');
  });

  it('reports a centre click as an ungradeable miss', () => {
    const centre = 4; // U centre
    expect(faceletToLetter(centre)).toBeNull();
    const answer = gradeClick(centre, card('A', 'corner'));
    expect(answer.correct).toBe(false);
    expect(answer.answerLetter).toBeNull();
    expect(answer.answerPieceType).toBeNull();
    expect(describeClick(answer)).toBe('a centre');
  });

  it('describes a wrong click with its piece type', () => {
    const answer = gradeClick(letterToFacelet('M', 'edge'), card('N', 'edge'));
    expect(describeClick(answer)).toBe('M (edge)');
  });

  it('is wrong for every non-target facelet', () => {
    const target = letterToFacelet('K', 'edge');
    let wrong = 0;
    for (let i = 0; i < 54; i++) {
      if (i === target) continue;
      expect(gradeClick(i, card('K', 'edge')).correct).toBe(false);
      wrong += 1;
    }
    expect(wrong).toBe(53);
  });
});
