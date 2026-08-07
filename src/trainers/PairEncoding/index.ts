import type { TrainerModule } from '../registry';
import PairEncoding from './PairEncoding';

const module: TrainerModule = {
  id: 'pair-encoding',
  title: 'Pair encoding',
  description: 'Trace a real scramble, then encode the pairs it gives you into your words.',
  component: PairEncoding,
  group: 'pairs',
  order: 11,
};

export default module;
