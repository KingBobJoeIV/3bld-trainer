/**
 * Shared UI for every trainer. Import from `src/components`:
 *
 * ```tsx
 * import { DrillShell, BigPrompt, StatBar, useDrillKeys, useTimer } from '../../components';
 * ```
 */

export type { Cube3DProps } from './Cube3D';
export { Cube3D, FRONT_VIEW, REAR_VIEW, SOLVED_FACELETS, SolvedCube3D } from './Cube3D';

export type { CubeAngle, CubePieceKind, FaceletPiece, ViewJitter } from './cube3dGeometry';
export {
  CENTER_VIEW_ANGLES,
  CORNER_VIEW_ANGLES,
  EDGE_VIEW_ANGLES,
  JITTER_TILT,
  MIN_MATE_VISIBILITY,
  complementaryView,
  faceTowardsCamera,
  faceletPiece,
  highlightedPieceFacelets,
  jitteredViewForFacelet,
  orientationForFacelet,
  pieceFacelets,
  sampleViewJitter,
  viewsForFacelet,
} from './cube3dGeometry';

export type { DrillShellProps } from './DrillShell';
export { DrillShell } from './DrillShell';

export type { BigPromptProps, PromptTone } from './BigPrompt';
export { BigPrompt } from './BigPrompt';

export type { StatBarProps, StatItem, StatTone } from './StatBar';
export { StatBar } from './StatBar';

export type { ResultsRow, ResultsSort, ResultsTableProps } from './ResultsTable';
export { ResultsTable } from './ResultsTable';

export type { SparklineProps } from './Sparkline';
export { Sparkline } from './Sparkline';

export type { HelpModalProps, HelpSection, ShortcutHint } from './HelpModal';
export {
  GLOBAL_SHORTCUTS,
  HelpModal,
  HelpProvider,
  useHelp,
  useRegisterShortcuts,
} from './HelpModal';

export type { KeycapProps } from './Keycap';
export { Keycap } from './Keycap';

export type { DrillKeyOptions } from './useDrillKeys';
export { isTextEntryTarget, useAutoFocus, useDrillKeys } from './useDrillKeys';

export type { DrillTimer } from './useTimer';
export { formatClock, formatElapsed, useElapsed, useTimer } from './useTimer';

export type { TimerDisplayProps } from './TimerDisplay';
export { TimerDisplay } from './TimerDisplay';
