/**
 * =============================================================================
 * Blind tracing
 * =============================================================================
 *
 * Method-agnostic cycle tracing: turn a cube state into a sequence of Speffz
 * targets, exactly the memo a blindsolver would produce with a single fixed
 * buffer piece (Old Pochmann, M2/OP hybrid, 3-style — the memo is the same;
 * only the execution differs).
 *
 * MODEL
 * -----
 * A "sticker location" is a (position, slot) pair — see `CubeState.ts` for the
 * slot conventions. Given a state, the sticker sitting at location `(p, s)`
 * belongs to piece `perm[p]`, and its *home* location is
 *
 *     homePos  = perm[p]
 *     homeSlot = (s - orient[p]) mod n        (n = 3 for corners, 2 for edges)
 *
 * because slot `s` of position `p` currently shows piece-sticker
 * `(s - orient[p]) mod n`, and piece-sticker `k` lives at slot `k` of the
 * piece's home position.
 *
 * ALGORITHM
 * ---------
 * 1. Buffer cycle: start at the buffer sticker. Repeatedly look at the sticker
 *    in the current location, emit its home location's letter, and move there.
 *    Stop as soon as the sticker under inspection belongs to the buffer piece
 *    (the cycle closes; the buffer's own letters are never emitted).
 *
 * 2. Cycle breaks: while unsolved, unvisited, non-buffer pieces remain, pick
 *    the one whose position carries the alphabetically lowest Speffz letter and
 *    break in on that letter. Emit it, then continue tracing as above; the
 *    cycle closes when a home location lands back on the break-in *position*,
 *    and that closing sticker is emitted too. A cycle of length k therefore
 *    costs k + 1 targets. A single piece twisted/flipped in place is a cycle of
 *    length 1 and costs 2 targets — two different stickers of the same piece.
 *
 * 3. A buffer piece that is twisted/flipped in place produces no targets at
 *    all; it is reported via `bufferTwistedInPlace` (a.k.a. `bufferFlippedInPlace`
 *    for edges) so the UI can handle it separately, as is conventional.
 *
 * Executing the resulting targets as buffer-swaps (swap the buffer piece with
 * the piece at the target location, orienting so the buffer's sticker lands on
 * the target sticker) solves every non-buffer piece. `tracing.test.ts` proves
 * this for 200 random scrambles.
 */

import type { CubeState, PieceType, SpeffzLetter, Sticker } from './types';
import {
  cornerLetterToSticker,
  cornerStickerToLetter,
  edgeLetterToSticker,
  edgeStickerToLetter,
  letterIndex,
  lettersOfCornerPosition,
  lettersOfEdgePosition,
} from './speffz';

/** Default corner buffer: A = the U sticker of UBL. */
export const DEFAULT_CORNER_BUFFER: SpeffzLetter = 'A';
/** Default edge buffer: B = the U sticker of UR. */
export const DEFAULT_EDGE_BUFFER: SpeffzLetter = 'B';

/** One traced cycle. */
export interface TracedCycle {
  /** Targets emitted for this cycle, in order. */
  letters: SpeffzLetter[];
  /** True when this cycle began with a cycle break (i.e. it is not the buffer's cycle). */
  isBreak: boolean;
}

/** Full result of a trace. */
export interface TraceResult {
  /** The flat target sequence — the memo. */
  targets: SpeffzLetter[];
  /** The same targets, split by cycle. Empty cycles are omitted. */
  cycles: TracedCycle[];
  /** How many cycle breaks were needed (= number of non-buffer cycles). */
  cycleBreaks: number;
  /** How many pieces of this type are already solved (position + orientation), buffer included. */
  solvedPieces: number;
  /** True when the buffer piece is home and correctly oriented. */
  bufferSolved: boolean;
  /** True when the buffer piece is home but twisted (corners) / flipped (edges). */
  bufferTwistedInPlace: boolean;
  /** Alias of `bufferTwistedInPlace`, for readability when tracing edges. */
  bufferFlippedInPlace: boolean;
  /** True when the number of targets is odd (i.e. this piece type has parity). */
  parity: boolean;
}

/** Internal per-type view of the state so corners and edges share one code path. */
interface PieceModel {
  count: number;
  slots: number;
  perm: number[];
  orient: number[];
  letterOf(pieceIndex: number, slot: number): SpeffzLetter;
  stickerOf(letter: SpeffzLetter): Sticker;
  /** Slot carrying the alphabetically lowest letter of the given position. */
  primarySlot(pieceIndex: number): number;
}

function cornerModel(state: CubeState): PieceModel {
  return {
    count: 8,
    slots: 3,
    perm: state.cp,
    orient: state.co,
    letterOf: cornerStickerToLetter,
    stickerOf: cornerLetterToSticker,
    primarySlot: (p) => lowestLetterSlot(lettersOfCornerPosition(p)),
  };
}

function edgeModel(state: CubeState): PieceModel {
  return {
    count: 12,
    slots: 2,
    perm: state.ep,
    orient: state.eo,
    letterOf: edgeStickerToLetter,
    stickerOf: edgeLetterToSticker,
    primarySlot: (p) => lowestLetterSlot(lettersOfEdgePosition(p)),
  };
}

function lowestLetterSlot(letters: SpeffzLetter[]): number {
  let best = 0;
  for (let i = 1; i < letters.length; i++) {
    if (letterIndex(letters[i]) < letterIndex(letters[best])) best = i;
  }
  return best;
}

function modelFor(state: CubeState, type: PieceType): PieceModel {
  return type === 'corner' ? cornerModel(state) : edgeModel(state);
}

function defaultBuffer(type: PieceType): SpeffzLetter {
  return type === 'corner' ? DEFAULT_CORNER_BUFFER : DEFAULT_EDGE_BUFFER;
}

/**
 * Trace a cube state into a Speffz memo.
 *
 * @param state  the scrambled state
 * @param type   'corner' or 'edge'
 * @param buffer the buffer sticker as a Speffz letter (defaults: corners 'A' = UBL,
 *               edges 'B' = UR). The buffer *piece* is the piece whose home is that
 *               sticker's position; the slot fixes which sticker the solver reads.
 */
export function traceWithDetails(
  state: CubeState,
  type: PieceType,
  buffer: SpeffzLetter = defaultBuffer(type),
): TraceResult {
  const m = modelFor(state, type);
  const bufferSticker = m.stickerOf(buffer);
  const bufferPos = bufferSticker.pieceIndex;

  const isPositionSolved = (p: number) => m.perm[p] === p && m.orient[p] === 0;

  const targets: SpeffzLetter[] = [];
  const cycles: TracedCycle[] = [];
  const visited = new Array<boolean>(m.count).fill(false);

  // Where does the sticker currently at (pos, slot) belong?
  const homeOf = (pos: number, slot: number): Sticker => ({
    pieceIndex: m.perm[pos],
    orientation: ((slot - m.orient[pos]) % m.slots + m.slots) % m.slots,
  });

  // --- 1. the buffer's own cycle -------------------------------------------
  visited[bufferPos] = true;
  const bufferCycle: SpeffzLetter[] = [];
  {
    let pos = bufferPos;
    let slot = bufferSticker.orientation;
    // Guard against a malformed state producing an unbounded walk.
    for (let guard = 0; guard <= m.count; guard++) {
      const home = homeOf(pos, slot);
      if (home.pieceIndex === bufferPos) break; // cycle closed on the buffer piece
      bufferCycle.push(m.letterOf(home.pieceIndex, home.orientation));
      visited[home.pieceIndex] = true;
      pos = home.pieceIndex;
      slot = home.orientation;
      if (guard === m.count) throw new Error('Trace failed to terminate (invalid state?)');
    }
  }
  if (bufferCycle.length > 0) {
    cycles.push({ letters: bufferCycle, isBreak: false });
    targets.push(...bufferCycle);
  }

  // --- 2. cycle breaks -----------------------------------------------------
  for (;;) {
    // Lowest-letter unvisited, unsolved, non-buffer position.
    let breakPos = -1;
    let breakSlot = -1;
    let breakLetterIdx = Infinity;
    for (let p = 0; p < m.count; p++) {
      if (visited[p] || p === bufferPos || isPositionSolved(p)) continue;
      const slot = m.primarySlot(p);
      const idx = letterIndex(m.letterOf(p, slot));
      if (idx < breakLetterIdx) {
        breakLetterIdx = idx;
        breakPos = p;
        breakSlot = slot;
      }
    }
    if (breakPos < 0) break;

    const cycle: SpeffzLetter[] = [m.letterOf(breakPos, breakSlot)];
    visited[breakPos] = true;
    let pos = breakPos;
    let slot = breakSlot;
    for (let guard = 0; guard <= m.count; guard++) {
      const home = homeOf(pos, slot);
      cycle.push(m.letterOf(home.pieceIndex, home.orientation));
      visited[home.pieceIndex] = true;
      if (home.pieceIndex === breakPos) break; // cycle closed on the break-in position
      pos = home.pieceIndex;
      slot = home.orientation;
      if (guard === m.count) throw new Error('Trace failed to terminate (invalid state?)');
    }
    cycles.push({ letters: cycle, isBreak: true });
    targets.push(...cycle);
  }

  let solvedPieces = 0;
  for (let p = 0; p < m.count; p++) if (isPositionSolved(p)) solvedPieces++;

  const bufferHome = m.perm[bufferPos] === bufferPos;
  const bufferSolved = bufferHome && m.orient[bufferPos] === 0;
  const bufferTwistedInPlace = bufferHome && m.orient[bufferPos] !== 0;

  return {
    targets,
    cycles,
    cycleBreaks: cycles.filter((c) => c.isBreak).length,
    solvedPieces,
    bufferSolved,
    bufferTwistedInPlace,
    bufferFlippedInPlace: bufferTwistedInPlace,
    parity: targets.length % 2 === 1,
  };
}

/** Corner memo for a state. Buffer defaults to 'A' (the U sticker of UBL). */
export function traceCorners(
  state: CubeState,
  buffer: SpeffzLetter = DEFAULT_CORNER_BUFFER,
): SpeffzLetter[] {
  return traceWithDetails(state, 'corner', buffer).targets;
}

/** Edge memo for a state. Buffer defaults to 'B' (the U sticker of UR). */
export function traceEdges(
  state: CubeState,
  buffer: SpeffzLetter = DEFAULT_EDGE_BUFFER,
): SpeffzLetter[] {
  return traceWithDetails(state, 'edge', buffer).targets;
}

/**
 * Group targets into memo pairs: `['K','R','B','T','N','F','D']` becomes
 * `['KR', 'BT', 'NF', 'D']`. An odd sequence ends in a single letter.
 */
export function groupIntoPairs(targets: SpeffzLetter[]): string[] {
  const pairs: string[] = [];
  for (let i = 0; i < targets.length; i += 2) {
    pairs.push(targets.slice(i, i + 2).join(''));
  }
  return pairs;
}
