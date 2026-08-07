/**
 * =============================================================================
 * Cube3D — the cube display
 * =============================================================================
 *
 * A real 3D cube built from pure CSS transforms (`transform-style: preserve-3d`).
 * No three.js, no canvas, no dependencies.
 *
 * TWO EQUAL-SIZED CUBES, SIDE BY SIDE
 * -----------------------------------
 * Drills have to be readable at a glance, so nothing is hidden behind an
 * interaction: the component renders the same cube twice, from opposite
 * corners, at the same size.
 *
 *   - "front" — the U / F / R corner, isometric-ish.
 *   - "rear"  — the D / B / L corner.
 *
 * Between them all 54 stickers are visible at once, and a highlighted sticker
 * is always big and legible in whichever cube shows its face.
 *
 * INPUT
 * -----
 * The same `Face[54]` array the rest of the app uses (`stateToFacelets(state)`),
 * indexed U 0-8, L 9-17, F 18-26, R 27-35, B 36-44, D 45-53, row-major in the
 * net orientation. Those net rows/columns map straight onto the CSS face grids
 * (see `FACE_TRANSFORM` below), so facelet index `9*f + 3*row + col` is exactly
 * the sticker drawn at that row/column of face `f`.
 *
 * ```tsx
 * <Cube3D
 *   facelets={stateToFacelets(scrambleToState(scramble))}
 *   highlight={[letterToFacelet('K', 'corner')]}
 *   dimNonHighlighted
 *   onStickerClick={(i) => answer(faceletToLetter(i))}
 * />
 * ```
 *
 * INTERACTION
 * -----------
 * Both cubes can be dragged to rotate (pointer events → rotateX/rotateY), and
 * a "reset view" button — a real focusable button, so it is keyboard reachable —
 * snaps both back to their default angles. With `keyboardRotate` the arrow keys
 * step the front cube (rear follows). Rotation is instant: no easing, no
 * inertia, no transitions anywhere in this component.
 *
 * SHOWING THE WHOLE PIECE
 * -----------------------
 * A called-out sticker is only useful if you can tell *which piece* it is on,
 * so two things follow the highlight around (see `cube3dGeometry.ts`):
 *
 *   - `orientToHighlight` snaps the front cube so the highlighted piece points
 *     at the camera — all three stickers of a corner, both of an edge — and the
 *     rear cube to the complementary angle, so all 54 stay on screen.
 *   - `dimNonHighlighted` never dims the highlighted sticker's *piece-mates*:
 *     they are the identity cue. Everything else fades to a readable 45%,
 *     not to black. Piece-mates get no other treatment — the ring and glow
 *     belong to the highlighted sticker alone, so a bright neighbour never
 *     reads as a second target.
 */

import { memo, useCallback, useEffect, useRef, useState } from 'react';
import type { CSSProperties, PointerEvent as ReactPointerEvent } from 'react';
import type { Face } from '../cube';
import { FACE_COLORS, FACE_ORDER, faceletToLetter } from '../cube';
import type { CubeAngle } from './cube3dGeometry';
import {
  KEY_STEP,
  complementaryView,
  highlightedPieceFacelets,
  sampleViewJitter,
  stepView,
  viewsForFacelet,
} from './cube3dGeometry';
import { isTextEntryTarget } from './useDrillKeys';

// ---------------------------------------------------------------------------
// Geometry
// ---------------------------------------------------------------------------

/**
 * Face placement. With these transforms every face's local grid axes line up
 * with the net orientation the facelet array uses:
 *
 *   U  grid-down → towards F, grid-right → towards R   (net: B at the top)
 *   D  grid-down → towards B, grid-right → towards R   (net: F at the top)
 *   L  grid-right → towards F      F  grid-right → towards R
 *   R  grid-right → towards B      B  grid-right → towards L
 *
 * which is why no per-face index remapping is needed.
 */
const FACE_TRANSFORM: Record<Face, string> = {
  U: 'rotateX(90deg)',
  L: 'rotateY(-90deg)',
  F: '',
  R: 'rotateY(90deg)',
  B: 'rotateY(180deg)',
  D: 'rotateX(-90deg)',
};

/** Default camera angle of the front cube: the U / F / R corner. */
export const FRONT_VIEW = { x: -24, y: -34 } as const;
/** Default camera angle of the rear cube: the D / B / L corner. */
export const REAR_VIEW = { x: 24, y: 146 } as const;

/** How far a pointer may move before a drag stops counting as a click. */
const DRAG_SLOP = 4;
/** Degrees of rotation per pixel dragged. */
const DRAG_SPEED = 0.55;

/**
 * Opacity of a dimmed sticker. Enough contrast for the highlight to pop, but
 * the face colours stay recognisable — you can still read the piece you are
 * being asked about (a near-black dim made scrambled cubes unreadable).
 */
const DIM_OPACITY = 0.45;

type Angle = CubeAngle;

// ---------------------------------------------------------------------------
// Props
// ---------------------------------------------------------------------------

export interface Cube3DProps {
  /** 54 face letters, as returned by `stateToFacelets(state)`. */
  facelets: readonly Face[];
  /**
   * Facelet indices to call out. Highlighted stickers get a strong accent ring
   * and glow in BOTH cubes, so a target on D/B/L is just as findable as one on
   * U/F/R.
   */
  highlight?: readonly number[];
  /**
   * Fade every non-highlighted sticker. Only meaningful with `highlight`.
   *
   * Stickers on the *same physical piece* as a highlighted one are never
   * dimmed: they are what identifies the piece. Dimming is a soft fade, not a
   * blackout, so the rest of the cube stays readable.
   */
  dimNonHighlighted?: boolean;
  /**
   * Snap the front cube so the highlighted sticker's piece points at the
   * camera — a corner shows all three of its stickers, an edge both of its
   * own, a centre faces you — and the rear cube to the complementary angle so
   * the other 27 stickers stay on screen. Instant, like every other rotation
   * here.
   *
   * The piece is therefore never split between the two cubes: every one of its
   * stickers is in the front view and the rear view shows none of them, so
   * exactly one ringed sticker is ever on screen. (`Cube3D.test.ts` asserts
   * this for all 8 corners x 3 stickers and 12 edges x 2 stickers.)
   *
   * With several highlights the first one wins. Dragging overrides the angle
   * until the highlight changes; the view returns to the defaults when
   * `highlight` empties or this is off. Default false.
   */
  orientToHighlight?: boolean;
  /**
   * Randomise the aim: a roll about the viewing axis plus up to ±20° of tilt,
   * re-rolled every time a **new `highlight` array** arrives. Without it every
   * card for a given sticker is pixel-identical and can be answered from the
   * shape of the picture instead of from the cube.
   *
   * The piece stays fully readable — the tilt is shrunk if it would foreshorten
   * any of the piece's stickers too far — and the rear cube keeps the
   * complementary angle. Only meaningful with `orientToHighlight`. Default
   * false.
   *
   * Pass a memoised `highlight` (one array per card, as the drills do): a fresh
   * array literal on every render would re-roll the view on every render.
   */
  orientJitter?: boolean;
  /**
   * Let the arrow keys rotate the front cube in 45° steps (the rear cube
   * follows, staying complementary). Arrows move the cube the way dragging in
   * that direction would. Keys are ignored while a text field has focus, and
   * while `static`. Default false.
   */
  keyboardRotate?: boolean;
  /**
   * Makes every sticker clickable, in both cubes (this is how
   * reverse-recognition takes its answer). A drag never fires a click.
   */
  onStickerClick?: (faceletIndex: number) => void;
  /** Draw centres as blank dark cells, so the colour scheme is not a hint. */
  hideCenters?: boolean;
  /** Edge length of each cube in px. Default 190. Both cubes use it. */
  size?: number;
  /** Show only one cube. Default `'both'`. */
  views?: 'both' | 'front' | 'rear';
  /** Turn off drag-to-rotate and the reset button. Default false. */
  static?: boolean;
  /** Overlay the Speffz letter on each sticker. */
  showLetters?: boolean;
  /** Which lettering to overlay when `showLetters` is on. Default `'corner'`. */
  letterType?: 'corner' | 'edge';
  /** Accessible label for the pair of cubes. */
  label?: string;
  className?: string;
}

// ---------------------------------------------------------------------------
// One cube
// ---------------------------------------------------------------------------

interface CubeViewProps {
  facelets: readonly Face[];
  highlight: ReadonlySet<number>;
  /** Highlighted stickers *plus* their piece-mates: the set that is never dimmed. */
  undimmed: ReadonlySet<number>;
  dimNonHighlighted: boolean;
  onStickerClick?: (faceletIndex: number) => void;
  hideCenters: boolean;
  size: number;
  angle: Angle;
  onAngleChange?: (next: Angle) => void;
  showLetters: boolean;
  letterType: 'corner' | 'edge';
  caption: string;
}

function CubeView({
  facelets,
  highlight,
  undimmed,
  dimNonHighlighted,
  onStickerClick,
  hideCenters,
  size,
  angle,
  onAngleChange,
  showLetters,
  letterType,
  caption,
}: CubeViewProps) {
  const drag = useRef({ active: false, moved: false, x: 0, y: 0, from: angle });

  const onPointerDown = useCallback(
    (event: ReactPointerEvent<HTMLDivElement>) => {
      if (!onAngleChange || event.button !== 0) return;
      drag.current = { active: true, moved: false, x: event.clientX, y: event.clientY, from: angle };
      event.currentTarget.setPointerCapture(event.pointerId);
    },
    [angle, onAngleChange],
  );

  const onPointerMove = useCallback(
    (event: ReactPointerEvent<HTMLDivElement>) => {
      const d = drag.current;
      if (!d.active || !onAngleChange) return;
      const dx = event.clientX - d.x;
      const dy = event.clientY - d.y;
      if (!d.moved && Math.hypot(dx, dy) < DRAG_SLOP) return;
      d.moved = true;
      onAngleChange({
        // Any roll rides along untouched, so dragging never un-jitters the view.
        ...d.from,
        // Clamp the pitch: past vertical the cube reads as upside down.
        x: Math.max(-85, Math.min(85, d.from.x - dy * DRAG_SPEED)),
        y: d.from.y + dx * DRAG_SPEED,
      });
    },
    [onAngleChange],
  );

  const endDrag = useCallback((event: ReactPointerEvent<HTMLDivElement>) => {
    drag.current.active = false;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
  }, []);

  const clickSticker = useCallback(
    (index: number) => {
      // Swallow the click that ends a drag.
      if (drag.current.moved) return;
      onStickerClick?.(index);
    },
    [onStickerClick],
  );

  const gap = Math.max(2, Math.round(size * 0.028));
  const clickable = typeof onStickerClick === 'function';

  // A rotated cube projects to roughly 1.45x its edge, so the stage is padded
  // out to that; otherwise the corners spill over the caption below.
  const stage = Math.round(size * 1.45);

  const stageStyle: CSSProperties = {
    width: stage,
    height: stage,
    perspective: `${Math.round(size * 4.5)}px`,
    cursor: onAngleChange ? 'grab' : 'default',
    touchAction: 'none',
  };

  // `rotateZ` comes first so it applies about the *viewing* axis (it multiplies
  // on the left of the aiming rotations): a pure spin of the picture in the
  // screen plane, which cannot change which faces are visible.
  const roll = angle.z ? `rotateZ(${angle.z}deg) ` : '';

  const cubeStyle: CSSProperties = {
    width: size,
    height: size,
    marginLeft: -size / 2,
    marginTop: -size / 2,
    transform: `translateZ(${-size / 2}px) ${roll}rotateX(${angle.x}deg) rotateY(${angle.y}deg)`,
    // This box is the cube's middle slice, so at steeper yaw angles it lies in
    // front of the L/R faces and would swallow their sticker clicks. It draws
    // nothing; the faces below opt back in.
    pointerEvents: 'none',
  };

  return (
    <div className="cube3d__view">
      <div
        className="cube3d__stage"
        style={stageStyle}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={endDrag}
        onPointerCancel={endDrag}
      >
        <div className="cube3d__cube" style={cubeStyle}>
          {FACE_ORDER.map((face, f) => (
            <div
              key={face}
              className="cube3d__face"
              style={{
                width: size,
                height: size,
                padding: gap,
                gap,
                transform: `${FACE_TRANSFORM[face]} translateZ(${size / 2}px)`,
                pointerEvents: 'auto',
              }}
            >
              {Array.from({ length: 9 }, (_, i) => {
                const index = f * 9 + i;
                const isCenter = i === 4;
                const blank = hideCenters && isCenter;
                const on = highlight.has(index);
                // Piece-mates of a highlighted sticker stay bright: they are
                // how you tell which piece is being pointed at.
                const dimmed = dimNonHighlighted && highlight.size > 0 && !undimmed.has(index);
                const speffz = faceletToLetter(index);
                const letter =
                  showLetters && speffz && speffz.pieceType === letterType ? speffz.letter : null;

                return (
                  <div
                    key={index}
                    className={[
                      'cube3d__sticker',
                      on ? 'is-highlighted' : '',
                      dimmed ? 'is-dimmed' : '',
                      blank ? 'is-blank' : '',
                      clickable && !blank ? 'is-clickable' : '',
                    ]
                      .filter(Boolean)
                      .join(' ')}
                    style={{
                      background: blank ? 'var(--cube-blank)' : FACE_COLORS[facelets[index] ?? face],
                      borderRadius: Math.max(2, Math.round(size * 0.018)),
                      fontSize: Math.round(size * 0.11),
                      // Overrides the harsher `.is-dimmed` opacity in the
                      // stylesheet; kept here so the fix is local to Cube3D.
                      opacity: dimmed ? DIM_OPACITY : undefined,
                    }}
                    onClick={clickable && !blank ? () => clickSticker(index) : undefined}
                    role={clickable && !blank ? 'button' : undefined}
                    aria-label={
                      clickable && !blank && speffz
                        ? `${speffz.pieceType} sticker ${speffz.letter}`
                        : undefined
                    }
                  >
                    {letter}
                  </div>
                );
              })}
            </div>
          ))}
        </div>
      </div>
      <div className="cube3d__caption">{caption}</div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// The pair
// ---------------------------------------------------------------------------

interface Views {
  front: Angle;
  rear: Angle;
}

const DEFAULT_VIEWS: Views = { front: FRONT_VIEW, rear: REAR_VIEW };

/**
 * The angles a target resolves to before anyone drags. With `jitter` this draws
 * a random one, so the result must be *stored*, not recomputed — recomputing
 * would re-roll the cube under the user (and on every render).
 */
function seatViews(target: number | null, jitter: boolean): Views {
  if (target === null) return DEFAULT_VIEWS;
  return viewsForFacelet(target, jitter ? sampleViewJitter() : undefined) ?? DEFAULT_VIEWS;
}

/** State for a freshly seated pair of cubes, before any dragging. */
function seat(target: number | null, source: readonly number[] | null, jitter: boolean) {
  const base = seatViews(target, jitter);
  return { target, source, base, front: base.front, rear: base.rear };
}

/** Whether two angles are the same picture. */
function sameAngle(a: Angle, b: Angle): boolean {
  return a.x === b.x && a.y === b.y && (a.z ?? 0) === (b.z ?? 0);
}

function Cube3DImpl({
  facelets,
  highlight,
  dimNonHighlighted = false,
  orientToHighlight = false,
  orientJitter = false,
  keyboardRotate = false,
  onStickerClick,
  hideCenters = false,
  size = 190,
  views = 'both',
  static: isStatic = false,
  showLetters = false,
  letterType = 'corner',
  label = 'Cube',
  className,
}: Cube3DProps) {
  // `highlight` is usually a fresh literal each render; a Set keeps lookups O(1)
  // and the component is memoised on the array identity anyway.
  const highlightSet = new Set(highlight ?? []);
  // Highlighted stickers and everything else on their pieces.
  const undimmed = highlightedPieceFacelets(highlightSet);

  // Which sticker the camera is currently following, or null for "defaults".
  const orienting = orientToHighlight && highlight !== undefined && highlight.length > 0;
  const target = orienting ? highlight[0] : null;
  // Jitter has to re-roll for every card, including two cards in a row for the
  // same sticker — so with it on, a new `highlight` array *is* a new card.
  // Without it the target alone decides, and a re-render with an equal-but-new
  // array leaves a drag in place.
  const source = orienting && orientJitter ? highlight : null;

  // One piece of state for both cubes: the angles they were seated at for this
  // card (`base`, re-drawn per card when jittering) and wherever the user has
  // since dragged them.
  const [view, setView] = useState(() => seat(target, source, orientJitter));
  if (view.target !== target || view.source !== source) {
    // Adjusting state during render — React's documented way to derive state
    // from a changed prop without a wasted commit. Instant, as this drill needs.
    setView(seat(target, source, orientJitter));
  }
  const { front, rear, base } = view;

  const setFront = useCallback((next: Angle) => {
    setView((current) => ({ ...current, front: next }));
  }, []);
  const setRear = useCallback((next: Angle) => {
    setView((current) => ({ ...current, rear: next }));
  }, []);

  const reset = useCallback(() => {
    // Back to the seated angles — the *jittered* ones for this card, not the
    // un-jittered aim and not the global defaults.
    setView((current) => ({ ...current, front: current.base.front, rear: current.base.rear }));
  }, []);

  // Arrow keys drive the front cube; the rear stays on the opposite diagonal so
  // the pair still covers all 54 stickers however far you spin it.
  useEffect(() => {
    if (!keyboardRotate || isStatic || typeof window === 'undefined') return;

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      if (isTextEntryTarget(event.target)) return;

      let dx = 0;
      let dy = 0;
      switch (event.key) {
        // Pitch: same sense as dragging the cube up or down.
        case 'ArrowUp': dx = KEY_STEP; break;
        case 'ArrowDown': dx = -KEY_STEP; break;
        // Yaw: same sense as dragging the cube left or right.
        case 'ArrowRight': dy = KEY_STEP; break;
        case 'ArrowLeft': dy = -KEY_STEP; break;
        default: return;
      }

      event.preventDefault();
      setView((current) => {
        const next = stepView(current.front, dx, dy);
        return { ...current, front: next, rear: complementaryView(next) };
      });
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [keyboardRotate, isStatic]);

  const moved = !sameAngle(front, base.front) || !sameAngle(rear, base.rear);

  return (
    <div
      className={['cube3d', className].filter(Boolean).join(' ')}
      role="group"
      aria-label={label}
    >
      <div className="cube3d__views">
        {views !== 'rear' ? (
          <CubeView
            facelets={facelets}
            highlight={highlightSet}
            undimmed={undimmed}
            dimNonHighlighted={dimNonHighlighted}
            onStickerClick={onStickerClick}
            hideCenters={hideCenters}
            size={size}
            angle={front}
            onAngleChange={isStatic ? undefined : setFront}
            showLetters={showLetters}
            letterType={letterType}
            caption="front · U F R"
          />
        ) : null}
        {views !== 'front' ? (
          <CubeView
            facelets={facelets}
            highlight={highlightSet}
            undimmed={undimmed}
            dimNonHighlighted={dimNonHighlighted}
            onStickerClick={onStickerClick}
            hideCenters={hideCenters}
            size={size}
            angle={rear}
            onAngleChange={isStatic ? undefined : setRear}
            showLetters={showLetters}
            letterType={letterType}
            caption="rear · D B L"
          />
        ) : null}
      </div>
      {isStatic ? null : (
        // Always rendered (just hidden when untouched) so revealing it never
        // shifts the drill's layout mid-rep.
        <button
          type="button"
          className="btn btn--ghost cube3d__reset"
          style={{ visibility: moved ? 'visible' : 'hidden' }}
          onClick={reset}
          tabIndex={moved ? 0 : -1}
        >
          Reset view
        </button>
      )}
    </div>
  );
}

/**
 * The cube, drawn as two equal-sized CSS-3D cubes (front and rear corners) so
 * every sticker is readable without interaction.
 *
 * Memoised — pass a stable `highlight` array (e.g. from `useMemo`) when the
 * surrounding drill re-renders often.
 */
export const Cube3D = memo(Cube3DImpl);

/** `stateToFacelets(solvedCube())`, computed once. */
export const SOLVED_FACELETS: readonly Face[] = FACE_ORDER.flatMap((face) =>
  Array<Face>(9).fill(face),
);

/** A solved cube. Handy as a pure click target for reverse recognition. */
export const SolvedCube3D = memo(function SolvedCube3D(props: Omit<Cube3DProps, 'facelets'>) {
  return <Cube3D {...props} facelets={SOLVED_FACELETS} />;
});

export default Cube3D;
