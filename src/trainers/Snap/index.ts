import type { TrainerModule } from '../registry';
import Snap from './SnapScreen';

const module: TrainerModule = {
  id: 'snap',
  title: 'Snap recognition',
  description:
    'Blank screen, then one sticker. Your first answer is the answer, and it is on a deadline — recognition, not deduction.',
  component: Snap,
  group: 'recognition',
  order: 3,
};

export default module;
