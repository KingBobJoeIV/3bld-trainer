import type { TrainerModule } from '../registry';
import NoDerivation from './NoDerivationScreen';

const module: TrainerModule = {
  id: 'no-derivation',
  title: 'No derivation',
  description:
    'A sticker on a hard deadline, with a pass key instead of a guess. Measures how much of the alphabet is in fast memory, and re-injects what is not.',
  component: NoDerivation,
  group: 'recognition',
  order: 4,
};

export default module;
