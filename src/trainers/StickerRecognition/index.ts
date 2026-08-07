import type { TrainerModule } from '../registry';
import StickerRecognition from './StickerRecognition';

const module: TrainerModule = {
  id: 'sticker-recognition',
  title: 'Sticker recognition',
  description:
    'A sticker lights up on a solved or scrambled cube; type its Speffz letter — or where it belongs.',
  component: StickerRecognition,
  group: 'recognition',
  order: 1,
};

export default module;
