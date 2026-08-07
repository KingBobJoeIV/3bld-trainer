import type { TrainerModule } from '../registry';
import Sub30 from './Sub30';

export * from './ladder';

const module: TrainerModule = {
  id: 'sub30',
  title: 'Sub-30',
  description: 'Full-cube memo against a target time, with a speed ladder.',
  component: Sub30,
  group: 'memo',
  order: 31,
};

export default module;
