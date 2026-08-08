import type { TrainerModule } from '../registry';
import KeyboardFloor from './KeyboardFloorScreen';

const module: TrainerModule = {
  id: 'keyboard-floor',
  title: 'Keyboard floor',
  description:
    'A giant letter, and that letter on the keyboard. Measures the part of every typed rep that is not recognition, so the rest of the app can subtract it.',
  component: KeyboardFloor,
  group: 'recognition',
  order: 5,
};

export default module;
