/**
 * Public API of the cube core.
 *
 * Read `CubeState.ts` first: its header documents the piece indexing, the
 * orientation conventions and the 54-facelet layout that everything else in
 * this directory is built on.
 */

export type {
  CubeState,
  Face,
  Facelets,
  Move,
  PieceType,
  RNG,
  SpeffzLetter,
  Sticker,
} from './types';

export {
  ALL_MOVES,
  CORNER_FACELETS,
  CORNER_NAMES,
  CORNER_SLOT_NAMES,
  EDGE_FACELETS,
  EDGE_NAMES,
  FACE_OFFSET,
  FACE_ORDER,
  NUM_FACELETS,
  applyMove,
  applyMoves,
  clone,
  faceletFace,
  invertMove,
  invertMoves,
  isMove,
  isSolved,
  parseMoves,
  solvedCube,
  stateToFacelets,
  statesEqual,
} from './CubeState';

export type { ColorScheme } from './speffz';
export {
  ALL_CORNER_LETTERS,
  ALL_EDGE_LETTERS,
  ALL_LETTERS,
  DEFAULT_COLOR_SCHEME,
  FACE_COLORS,
  FACE_COLOR_NAMES,
  cornerLetterToSticker,
  cornerPositionName,
  cornerStickerToLetter,
  edgeLetterToSticker,
  edgePositionName,
  edgeStickerToLetter,
  faceColor,
  faceColorName,
  faceletToLetter,
  indexToLetter,
  isSpeffzLetter,
  letterFace,
  letterIndex,
  letterToFacelet,
  letterToSticker,
  lettersOfCornerPosition,
  lettersOfEdgePosition,
  stickerToLetter,
  stickerToPieceName,
} from './speffz';

export {
  mulberry32,
  randomScramble,
  randomScrambleMoves,
  scrambleToState,
} from './scramble';

export type { TraceResult, TracedCycle } from './tracing';
export {
  DEFAULT_CORNER_BUFFER,
  DEFAULT_EDGE_BUFFER,
  groupIntoPairs,
  traceCorners,
  traceEdges,
  traceWithDetails,
} from './tracing';

export type { GradingError, GradingResult } from './grading';
export { gradeSequence, parseLetterInput } from './grading';
