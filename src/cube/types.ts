/**
 * Shared types for the 3BLD trainer cube core.
 *
 * See `CubeState.ts` for the authoritative documentation of the piece indexing,
 * orientation and facelet conventions used throughout this directory.
 */

/** The six faces of the cube, in the order used by the facelet array. */
export type Face = 'U' | 'L' | 'F' | 'R' | 'B' | 'D';

/** Which kind of piece a sticker/target refers to. */
export type PieceType = 'corner' | 'edge';

/**
 * Speffz letters. All 24 letters are valid for both corners and edges — the
 * letter identifies a *sticker position*, and the `PieceType` disambiguates
 * whether the corner sticker or the edge sticker of that position is meant.
 */
export type SpeffzLetter =
  | 'A' | 'B' | 'C' | 'D' | 'E' | 'F' | 'G' | 'H'
  | 'I' | 'J' | 'K' | 'L' | 'M' | 'N' | 'O' | 'P'
  | 'Q' | 'R' | 'S' | 'T' | 'U' | 'V' | 'W' | 'X';

/** The 18 legal half-turn-metric face moves. */
export type Move =
  | 'U' | "U'" | 'U2'
  | 'D' | "D'" | 'D2'
  | 'L' | "L'" | 'L2'
  | 'R' | "R'" | 'R2'
  | 'F' | "F'" | 'F2'
  | 'B' | "B'" | 'B2';

/**
 * Cube state in the standard "cubie" representation.
 *
 * - `cp[p]` = index of the corner *piece* currently sitting at corner *position* `p`.
 * - `co[p]` = orientation (0,1,2) of the corner piece at position `p`.
 * - `ep[p]` = index of the edge *piece* currently sitting at edge *position* `p`.
 * - `eo[p]` = orientation (0,1) of the edge piece at position `p`.
 *
 * Piece indices and position indices share the same numbering: in the solved
 * cube, `cp[p] === p` and `co[p] === 0` for every `p`.
 */
export interface CubeState {
  /** Corner permutation, length 8. */
  cp: number[];
  /** Corner orientation, length 8, values in {0,1,2}. */
  co: number[];
  /** Edge permutation, length 12. */
  ep: number[];
  /** Edge orientation, length 12, values in {0,1}. */
  eo: number[];
}

/** A 54-entry facelet (sticker) array; each entry is the face colour of that sticker. */
export type Facelets = Face[];

/**
 * A single sticker, identified by the position it occupies and which slot of
 * that position it is.
 *
 * `pieceIndex` is a *position* index (0..7 for corners, 0..11 for edges) and
 * `orientation` is the slot index within that position (0..2 for corners,
 * 0..1 for edges). See `CubeState.ts` for the slot ordering.
 */
export interface Sticker {
  pieceIndex: number;
  orientation: number;
}

/** A pseudo-random number generator returning a float in [0, 1). */
export type RNG = () => number;
