import type { TrainerModule } from '../registry';
import DashboardScreen from './DashboardScreen';

export type {
  DashboardInput,
  MetricRow,
  MetricUnit,
  Milestone,
  RangeId,
  SessionLogRow,
} from './dashboard';
export { buildMetrics, memoMilestones, recognitionMilestones, sessionLog } from './dashboard';

const trainer: TrainerModule = {
  id: 'dashboard',
  title: 'Progress',
  description: 'Session and weekend trends, milestone ladder, and today’s attempts.',
  component: DashboardScreen,
  group: 'analytics',
  order: 40,
};

export default trainer;
