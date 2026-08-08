/**
 * =============================================================================
 * Snap recognition — screen switcher
 * =============================================================================
 *
 * setup → drill → summary, plus the all-time stats view, all in one component
 * so "again" is instant and the config never round-trips through the router.
 *
 * The setup screen is the shared recognition one (pieces, letters, count,
 * weakness — identical semantics to every other recognition drill, so a
 * weak-letter deep link means the same thing here) with this drill's own
 * thresholds slotted into its `extra` panel.
 *
 * Deep links: `#/snap?type=edge&weak=1`, `#/snap?letters=NQSW&snap=400`,
 * `#/snap?input=voice&gate=auto&deadline=1200`.
 */

import { useCallback, useMemo, useState } from 'react';
import { useRoute } from '../../app/router';
import { instantThresholdMs, keyboardFloor } from '../../analytics';
import { getRecognitionLogs, useSettings } from '../../storage';
import { ConfigScreen } from '../StickerRecognition/SharedConfig';
import { StatsView } from '../StickerRecognition/SharedStats';
import { computeWeakSets } from '../StickerRecognition/shared';
import type { SnapConfig, SnapRep } from './snap';
import { configFromSnapParams, hasSnapParams } from './snap';
import { SnapConfigPanel } from './SnapConfigPanel';
import { SnapDrillScreen } from './SnapDrillScreen';
import { SnapSummary } from './SnapSummary';
import './snap.css';

const MODE = 'snap';
const PATH = '/snap';
const TITLE = 'Snap recognition';

const DESCRIPTION =
  'Blank screen. Press Space, a sticker appears, and the first letter out of you is the answer — no second guess, and a deadline past which a correct answer no longer counts. This trains the association, not the derivation.';

type Screen = 'config' | 'drill' | 'summary' | 'stats';

/** Snap recognition. Rendered with no props (see the registry). */
export function Snap() {
  const route = useRoute();
  const settings = useSettings();

  const [config, setConfig] = useState<SnapConfig>(() =>
    // The snap threshold is a MENTAL target with the keyboard tax added back —
    // your measured floor plus ~350ms of recognition. Defaulting it to the
    // per-sticker goal (a typed 1.0s) would make almost anything a snap, and
    // hard-coding 500ms would ask a 350ms-floor typist for 150ms of thought.
    configFromSnapParams(route.params, {
      snapMs: instantThresholdMs(keyboardFloor(settings).ms),
    }),
  );
  // A deep link is an explicit request to drill: skip the setup screen.
  const [screen, setScreen] = useState<Screen>(() =>
    hasSnapParams(route.params) ? 'drill' : 'config',
  );
  // Bumped to force a fresh drill mount for "again".
  const [run, setRun] = useState(0);
  const [reps, setReps] = useState<readonly SnapRep[]>([]);
  const [falseStarts, setFalseStarts] = useState(0);

  const weak = useMemo(
    () => computeWeakSets(getRecognitionLogs(), settings.weakCriteria, MODE),
    // Recomputed whenever the setup screen is (re)shown or the criteria change.
    [settings.weakCriteria, screen, run],
  );

  const patch = useCallback((change: Partial<SnapConfig>) => {
    setConfig((previous) => ({ ...previous, ...change }));
  }, []);

  const start = useCallback(() => {
    setReps([]);
    setFalseStarts(0);
    setRun((n) => n + 1);
    setScreen('drill');
  }, []);

  const finished = useCallback((sessionReps: readonly SnapRep[], early: number) => {
    setReps(sessionReps);
    setFalseStarts(early);
    setScreen('summary');
  }, []);

  if (screen === 'stats') {
    return <StatsView title={TITLE} mode={MODE} path={PATH} onBack={() => setScreen('config')} />;
  }

  if (screen === 'drill') {
    return (
      <SnapDrillScreen
        key={run}
        config={config}
        onFinished={finished}
        onExit={() => setScreen('config')}
      />
    );
  }

  if (screen === 'summary') {
    return (
      <SnapSummary
        config={config}
        reps={reps}
        falseStarts={falseStarts}
        onAgain={start}
        onReconfigure={() => setScreen('config')}
        onShowStats={() => setScreen('stats')}
      />
    );
  }

  return (
    <ConfigScreen
      title={TITLE}
      description={DESCRIPTION}
      config={config}
      onChange={patch}
      onStart={start}
      onShowStats={() => setScreen('stats')}
      weak={weak}
      targetMs={config.snapMs}
      showCubeMode
      extra={<SnapConfigPanel config={config} onChange={patch} />}
    />
  );
}

export default Snap;
