import type { TrainerModule } from '../registry';
import ReverseRecognition from './ReverseRecognition';

const module: TrainerModule = {
  id: 'reverse-recognition',
  title: 'Reverse recognition',
  description: 'A letter is shown; click that sticker on the cube.',
  component: ReverseRecognition,
  group: 'recognition',
  order: 2,
};

export default module;
