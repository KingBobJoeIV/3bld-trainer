/**
 * =============================================================================
 * The keyboard-floor drill screen
 * =============================================================================
 *
 * A letter, as big as the page will allow, and the same letter on the keyboard.
 * No cube, no colours, no thinking — see `keyboardFloor.ts` for why this drill
 * has to be that boring to be worth anything.
 *
 * KEY MAP
 * -------
 *   A–X      the answer, while a letter is up. Pressed during the blank it is a
 *            false start: the card is thrown away rather than scored.
 *   Escape   end the set (the reps so far are kept)
 *   ?        help
 *
 * The stage is a fixed height and the letter is swapped in place, so nothing on
 * the page moves between the blank and the card — a layout shift is a cue you
 * could start reacting to before you had read anything.
 */

import { useCallback, useMemo } from 'react';
import { formatMs, formatPercent, median } from '../../analytics';
import { BigPrompt, DrillShell, StatBar, useDrillKeys, useHelp } from '../../components';
import type { StatItem } from '../../components';
import { isSpeffzLetter } from '../../cube';
import type { FloorConfig, FloorRep } from './keyboardFloor';
import { floorSubtitle } from './keyboardFloor';
import { useFloorDrill } from './useFloorDrill';
import './keyboardFloor.css';

const SHORTCUTS = [{ keys: 'A–X', label: 'Press the letter on screen' }];

export interface FloorDrillScreenProps {
  config: FloorConfig;
  onFinished: (reps: readonly FloorRep[], falseStarts: number) => void;
  onExit: () => void;
}

export function FloorDrillScreen({ config, onFinished, onExit }: FloorDrillScreenProps) {
  const help = useHelp();
  const drill = useFloorDrill({ config, onFinished });
  const { phase, letter, reps, falseStart } = drill;

  // Escape on a set with reps in it ends the set and shows the summary — the
  // floor you just measured is the whole point, and throwing it away because
  // you stopped at 60 of 100 would be perverse. An untouched set just leaves.
  const endSet = useCallback(() => {
    if (drill.reps.length > 0) drill.finish();
    else onExit();
  }, [drill, onExit]);

  const onKey = useCallback(
    (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        endSet();
        return;
      }
      if (event.key === '?') {
        event.preventDefault();
        help.setOpen(true);
        return;
      }
      const key = event.key.toUpperCase();
      if (key.length !== 1 || !isSpeffzLetter(key)) return;
      event.preventDefault();
      if (drill.phase === 'live') {
        // `event.timeStamp` is on the same clock as `performance.now()`, so it
        // measures the keystroke rather than when this handler got to run.
        drill.answer(key, event.timeStamp);
      } else {
        drill.noteFalseStart();
      }
    },
    [drill, endSet, help],
  );

  // `handleReserved: false` keeps this drill's own listener off Escape and `?`,
  // which are handled above instead. (`h` is free everywhere — see useDrillKeys.)
  useDrillKeys({ onKey, handleReserved: false, enabled: !help.open });

  const hits = useMemo(() => reps.filter((r) => r.correct).map((r) => r.latencyMs), [reps]);

  const stats: StatItem[] = [
    { label: 'card', value: `${Math.min(reps.length + 1, config.count)}/${config.count}` },
    { label: 'median', value: hits.length ? formatMs(median(hits)) : '–' },
    {
      label: 'errors',
      value: formatPercent(reps.length ? 1 - hits.length / reps.length : 0),
      tone: reps.length && hits.length / reps.length < 0.95 ? 'warn' : 'default',
    },
  ];

  return (
    <DrillShell
      title="Keyboard floor"
      subtitle={floorSubtitle(config)}
      stats={<StatBar items={stats} align="right" />}
      onExit={endSet}
      shortcuts={SHORTCUTS}
      footer={
        <span className="dim">
          {drill.falseStarts > 0 ? `${drill.falseStarts} false start${drill.falseStarts === 1 ? '' : 's'} discarded` : null}
        </span>
      }
    >
      <div className="kf-stage">
        {phase === 'live' && letter ? (
          <BigPrompt size="xl" label="press">
            {letter}
          </BigPrompt>
        ) : (
          <div className={['kf-blank', falseStart ? 'is-false' : ''].filter(Boolean).join(' ')}>
            {falseStart ? 'too early — card discarded' : '·'}
          </div>
        )}
      </div>

      <div className="kf-progress">
        <span
          className="kf-progress__fill"
          style={{ width: `${Math.min(100, (reps.length / config.count) * 100)}%` }}
        />
      </div>
    </DrillShell>
  );
}

export default FloorDrillScreen;
