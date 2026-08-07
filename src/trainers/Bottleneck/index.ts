import type { TrainerModule } from '../registry';
import BottleneckScreen from './BottleneckScreen';

export type {
  BottleneckInput,
  BottleneckReport,
  DeepLink,
  SkillCard,
  SkillId,
  SkillStatus,
  WindowId,
  WorstItem,
} from './bottleneck';
export { analyzeBottlenecks } from './bottleneck';

const trainer: TrainerModule = {
  id: 'bottleneck',
  title: 'Bottleneck',
  description: 'Which sub-skill is costing you the most seconds, with the drill that fixes it.',
  component: BottleneckScreen,
  group: 'analytics',
  order: 41,
};

export default trainer;
