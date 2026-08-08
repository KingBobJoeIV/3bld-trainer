/**
 * =============================================================================
 * Trainer registry
 * =============================================================================
 *
 * The single place the app learns which drills exist. Each trainer lives in its
 * own folder under `src/trainers/<Name>/` and DEFAULT-EXPORTS a
 * {@link TrainerModule} from its `index.ts(x)`:
 *
 * ```tsx
 * // src/trainers/StickerRecognition/index.ts
 * import type { TrainerModule } from '../registry';
 * import StickerRecognition from './StickerRecognition';
 *
 * const module: TrainerModule = {
 *   id: 'sticker-recognition',            // also the route path: #/sticker-recognition
 *   title: 'Sticker recognition',
 *   description: 'A sticker is shown; type its Speffz letter.',
 *   component: StickerRecognition,
 *   group: 'recognition',
 *   order: 10,
 * };
 * export default module;
 * ```
 *
 * The `trainers` array below is intentionally EMPTY. Trainer agents must not
 * edit it — the orchestrator wires every module in here at integration time,
 * so that parallel work on separate folders never conflicts:
 *
 * ```ts
 * import stickerRecognition from './StickerRecognition';
 * export const trainers: TrainerModule[] = [stickerRecognition, ...];
 * ```
 *
 * The component is rendered with NO props; everything it needs comes from the
 * route query string (see `src/app/router.ts`) and the storage layer.
 */

import type { ComponentType } from 'react';
import stickerRecognition from './StickerRecognition';
import reverseRecognition from './ReverseRecognition';
import snap from './Snap';
import noDerivation from './NoDerivation';
import keyboardFloor from './KeyboardFloor';
import letterPairs from './LetterPairs';
import pairEncoding from './PairEncoding';
import tracing from './Tracing';
import memo from './Memo';
import sub30 from './Sub30';
import accuracySets from './AccuracySets';
import dashboard from './Dashboard';
import bottleneck from './Bottleneck';
import weaknessDrill from './WeaknessDrill';
import dataExport from './DataExport';

/** Which section of the home menu a trainer appears under. */
export type TrainerGroup = 'recognition' | 'pairs' | 'tracing' | 'memo' | 'analytics';

/** One drill, as registered with the app. */
export interface TrainerModule {
  /**
   * Stable kebab-case id. Doubles as the route path (`#/<id>`), so it must be
   * unique and URL-safe.
   */
  id: string;
  /** Short name shown in the home menu and as the drill title. */
  title: string;
  /** One line explaining what the drill does; shown under the title. */
  description: string;
  /** The drill itself. Rendered with no props. */
  component: ComponentType;
  /** Home-menu section. */
  group: TrainerGroup;
  /** Sort order within the group; lower first. Ties fall back to title. */
  order: number;
}

/**
 * ALL REGISTERED TRAINERS.
 *
 * Deliberately empty in the skeleton — the orchestrator adds the imports once
 * the individual trainer folders land. The home page renders correctly (with
 * per-group placeholders) while it is empty.
 */
export const trainers: TrainerModule[] = [
  stickerRecognition,
  reverseRecognition,
  snap,
  noDerivation,
  keyboardFloor,
  letterPairs,
  pairEncoding,
  tracing,
  memo,
  sub30,
  accuracySets,
  dashboard,
  bottleneck,
  weaknessDrill,
  dataExport,
];

/** The home-menu sections, in display order. */
export const TRAINER_GROUPS: readonly {
  id: TrainerGroup;
  label: string;
  blurb: string;
}[] = [
  {
    id: 'recognition',
    label: 'Recognition',
    blurb: 'Sticker ⇄ letter, until it is reflex.',
  },
  {
    id: 'pairs',
    label: 'Letter pairs',
    blurb: 'Words and images for the 576 pairs.',
  },
  {
    id: 'tracing',
    label: 'Tracing',
    blurb: 'Scramble in, target sequence out.',
  },
  {
    id: 'memo',
    label: 'Memo',
    blurb: 'Full memos, retention delays, timed sets.',
  },
  {
    id: 'analytics',
    label: 'Progress',
    blurb: 'What is slow, what is wrong, what is improving.',
  },
];

/** Look a trainer up by id. */
export function getTrainer(id: string): TrainerModule | undefined {
  return trainers.find((t) => t.id === id);
}

/** Look a trainer up by route path (`'/sticker-recognition'`). */
export function getTrainerByPath(path: string): TrainerModule | undefined {
  return getTrainer(path.replace(/^\//, ''));
}

/** Trainers of one group, sorted by `order` then `title`. */
export function trainersInGroup(group: TrainerGroup): TrainerModule[] {
  return trainers
    .filter((t) => t.group === group)
    .sort((a, b) => a.order - b.order || a.title.localeCompare(b.title));
}

/**
 * Every trainer, grouped and sorted the way the home page lists them.
 * Groups with no trainers are included (with an empty array) so the menu keeps
 * its shape while the registry fills up.
 */
export function groupedTrainers(): { group: (typeof TRAINER_GROUPS)[number]; items: TrainerModule[] }[] {
  return TRAINER_GROUPS.map((group) => ({ group, items: trainersInGroup(group.id) }));
}

/** Every trainer in home-menu order — the order the number keys select. */
export function orderedTrainers(): TrainerModule[] {
  return groupedTrainers().flatMap((g) => g.items);
}
