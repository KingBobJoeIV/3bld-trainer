/**
 * =============================================================================
 * No derivation — screen switcher
 * =============================================================================
 *
 * setup → drill → summary, plus the all-time stats view, all in one component
 * so "another set" is instant and the config never round-trips through the
 * router.
 *
 * The setup screen is the shared recognition one (pieces, letters, count,
 * weakness — identical semantics to every other recognition drill, so a
 * weak-letter deep link means the same thing here) with this drill's own
 * timings slotted into its `extra` panel.
 *
 * Deep links: `#/no-derivation?type=edge&weak=1`,
 * `#/no-derivation?letters=NQSW&deadline=1500`, `#/no-derivation?start`.
 */

import { useCallback, useMemo, useState } from 'react';
import { useRoute } from '../../app/router';
import { instantThresholdMs, keyboardFloor } from '../../analytics';
import { getRecognitionLogs, useSettings } from '../../storage';
import { ConfigScreen } from '../StickerRecognition/SharedConfig';
import { StatsView } from '../StickerRecognition/SharedStats';
import { computeWeakSets } from '../StickerRecognition/shared';
import type { NoDerivationConfig, RecallRep } from './noDerivation';
import { configFromRecallParams, hasRecallParams } from './noDerivation';
import { NoDerivationConfigPanel } from './NoDerivationConfigPanel';
import { NoDerivationDrillScreen } from './NoDerivationDrillScreen';
import { NoDerivationSummary } from './NoDerivationSummary';
import './noDerivation.css';

const MODE = 'no-derivation';
const PATH = '/no-derivation';
const TITLE = 'No derivation';

const DESCRIPTION =
  'One sticker, a hard deadline, and a pass key. If the letter does not come to you, press Space and read the answer — never reason it out. This measures how much of the alphabet is in fast memory, which is the only thing left to train once you already know the scheme.';

type Screen = 'config' | 'drill' | 'summary' | 'stats';

/** No-derivation recognition. Rendered with no props (see the registry). */
export function NoDerivation() {
  const route = useRoute();
  const settings = useSettings();

  const [config, setConfig] = useState<NoDerivationConfig>(() =>
    // The "automatic" threshold is a MENTAL target with the keyboard tax added
    // back — your measured floor plus ~350ms of recognition. The per-sticker
    // goal (a typed 1.0s) would call almost anything automatic, and a flat
    // 500ms would ask a 350ms-floor typist for 150ms of thought.
    configFromRecallParams(route.params, {
      instantMs: instantThresholdMs(keyboardFloor(settings).ms),
    }),
  );
  // A deep link is an explicit request to drill: skip the setup screen.
  const [screen, setScreen] = useState<Screen>(() =>
    hasRecallParams(route.params) ? 'drill' : 'config',
  );
  // Bumped to force a fresh drill mount for "another set".
  const [run, setRun] = useState(0);
  const [reps, setReps] = useState<readonly RecallRep[]>([]);
  const [typos, setTypos] = useState(0);

  const weak = useMemo(
    () => computeWeakSets(getRecognitionLogs(), settings.weakCriteria, MODE),
    // Recomputed whenever the setup screen is (re)shown or the criteria change.
    [settings.weakCriteria, screen, run],
  );

  const patch = useCallback((change: Partial<NoDerivationConfig>) => {
    setConfig((previous) => ({ ...previous, ...change }));
  }, []);

  const start = useCallback(() => {
    setReps([]);
    setTypos(0);
    setRun((n) => n + 1);
    setScreen('drill');
  }, []);

  const finished = useCallback((sessionReps: readonly RecallRep[], discarded: number) => {
    setReps(sessionReps);
    setTypos(discarded);
    setScreen('summary');
  }, []);

  if (screen === 'stats') {
    return <StatsView title={TITLE} mode={MODE} path={PATH} onBack={() => setScreen('config')} />;
  }

  if (screen === 'drill') {
    return (
      <NoDerivationDrillScreen
        key={run}
        config={config}
        onFinished={finished}
        onExit={() => setScreen('config')}
      />
    );
  }

  if (screen === 'summary') {
    return (
      <NoDerivationSummary
        config={config}
        reps={reps}
        typos={typos}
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
      targetMs={config.instantMs}
      showCubeMode
      extra={<NoDerivationConfigPanel config={config} onChange={patch} />}
    />
  );
}

export default NoDerivation;
