import type { TrainerModule } from '../registry';
import Tracing from './Tracing';

export * from './traceInput';

const module: TrainerModule = {
  id: 'tracing',
  title: 'Tracing',
  description: 'Scramble in, target sequence out — timed, per-target or in one go.',
  component: Tracing,
  group: 'tracing',
  order: 20,
};

export default module;
