import type { TrainerModule } from '../registry';
import WeaknessDrill from './WeaknessDrill';

export type { PlanInput, PlanItem, PlanItemKind, ScoreParts, SessionPlan, SkippedItem } from './plan';
export { buildPlan, planRepCount } from './plan';

const trainer: TrainerModule = {
  id: 'weakness-drill',
  title: 'Train my weaknesses',
  description: 'One button: a prioritised session plan built from what you are actually bad at.',
  component: WeaknessDrill,
  group: 'analytics',
  order: 42,
};

export default trainer;
