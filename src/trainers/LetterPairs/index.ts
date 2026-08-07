import type { TrainerModule } from '../registry';
import LetterPairs from './LetterPairs';

const module: TrainerModule = {
  id: 'letter-pairs',
  title: 'Letter pairs',
  description: 'Your word for every pair — dictionary, recall both ways, rapid, sequences.',
  component: LetterPairs,
  group: 'pairs',
  order: 10,
};

export default module;
