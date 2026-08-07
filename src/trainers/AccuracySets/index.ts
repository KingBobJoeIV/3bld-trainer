import type { TrainerModule } from '../registry';
import AccuracySets from './AccuracySets';

export * from './summary';

const module: TrainerModule = {
  id: 'accuracy-sets',
  title: 'Accuracy sets',
  description: 'A run of 5, 10 or 20 memos scored together — median, spread, perfect recalls.',
  component: AccuracySets,
  group: 'memo',
  order: 32,
};

export default module;
