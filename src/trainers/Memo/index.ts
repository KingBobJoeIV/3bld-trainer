/**
 * Memo trainer registration.
 *
 * This folder also owns the shared memo-attempt engine (`engine.ts`) and its
 * UI state machine (`MemoAttempt.tsx`), which `Sub30/` and `AccuracySets/`
 * import. Those are the only cross-trainer imports in the app.
 */

import type { TrainerModule } from '../registry';
import Memo from './Memo';

export * from './engine';
export { MemoAttempt, bufferName, sectionFieldLabel, PHASE_GUARD_MS } from './MemoAttempt';
export type { AttemptPhase, MemoAttemptProps } from './MemoAttempt';
export { ReviewPanel, CYCLE_BREAK_HINT } from './ReviewPanel';

const module: TrainerModule = {
  id: 'memo',
  title: 'Memo',
  description: 'Memorise a scramble, hold it through a delay, recall it. The core mode.',
  component: Memo,
  group: 'memo',
  order: 30,
};

export default module;
