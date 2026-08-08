/**
 * =============================================================================
 * Keyboard floor — screen switcher
 * =============================================================================
 *
 * setup → drill → summary, in one component so "another set" is instant.
 *
 * Deep links: `#/keyboard-floor?start`, `#/keyboard-floor?count=50`.
 */

import { useCallback, useState } from 'react';
import { useRoute } from '../../app/router';
import { formatMs, keyboardFloor, splitSentence } from '../../analytics';
import { Keycap, useDrillKeys, useHelp } from '../../components';
import { navigateHome } from '../../app/router';
import { useSettings } from '../../storage';
import type { FloorConfig, FloorRep } from './keyboardFloor';
import { COUNT_CHOICES, configFromFloorParams, hasFloorParams } from './keyboardFloor';
import { FloorDrillScreen } from './FloorDrillScreen';
import { FloorSummary } from './FloorSummary';
import './keyboardFloor.css';

type Screen = 'config' | 'drill' | 'summary';

const DESCRIPTION =
  'A giant letter, and the same letter on the keyboard. There is nothing to recognise, so what this measures is the part of every typed rep that is not memo: seeing the prompt and finding the key. Subtract it from your sticker times and what is left is the association you are actually training.';

export function KeyboardFloor() {
  const route = useRoute();
  const settings = useSettings();
  const help = useHelp();

  const [config, setConfig] = useState<FloorConfig>(() => configFromFloorParams(route.params));
  const [screen, setScreen] = useState<Screen>(() =>
    hasFloorParams(route.params) ? 'drill' : 'config',
  );
  const [run, setRun] = useState(0);
  const [reps, setReps] = useState<readonly FloorRep[]>([]);
  const [falseStarts, setFalseStarts] = useState(0);

  const start = useCallback(() => {
    setReps([]);
    setFalseStarts(0);
    setRun((n) => n + 1);
    setScreen('drill');
  }, []);

  const finished = useCallback((setReps_: readonly FloorRep[], discarded: number) => {
    setReps(setReps_);
    setFalseStarts(discarded);
    setScreen('summary');
  }, []);

  useDrillKeys({
    onKey: (event) => {
      if (screen !== 'config') return;
      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        start();
      }
    },
    onExit: navigateHome,
    onHelp: () => help.setOpen(true),
    enabled: screen === 'config' && !help.open,
  });

  if (screen === 'drill') {
    return (
      <FloorDrillScreen
        key={run}
        config={config}
        onFinished={finished}
        onExit={() => setScreen('config')}
      />
    );
  }

  if (screen === 'summary') {
    return (
      <FloorSummary
        config={config}
        reps={reps}
        falseStarts={falseStarts}
        onAgain={start}
        onReconfigure={() => setScreen('config')}
      />
    );
  }

  const floor = keyboardFloor(settings);

  return (
    <div className="page">
      <header className="page__head">
        <button type="button" className="btn btn--ghost" onClick={navigateHome}>
          ← Menu
        </button>
        <h1 className="page__title">Keyboard floor</h1>
        <span className="dim">
          <Keycap small>Esc</Keycap> to go back
        </span>
      </header>

      <section className="panel">
        <p className="panel__note">{DESCRIPTION}</p>
        <div className="kf-current">
          <span className="kf-current__value mono">{formatMs(floor.ms)}</span>
          <span className="kf-current__label">
            {floor.measured
              ? `your measured floor${floor.at ? ` · ${floor.at.slice(0, 10)}` : ''}`
              : 'assumed floor — not measured yet'}
          </span>
        </div>
        <p className="panel__note dim">{splitSentence(850, floor)}</p>
      </section>

      <section className="panel">
        <h2 className="panel__title">Set length</h2>
        <div className="kf-choices">
          {COUNT_CHOICES.map((count) => (
            <button
              type="button"
              key={count}
              className={['btn', config.count === count ? 'btn--primary' : ''].join(' ')}
              onClick={() => setConfig({ count })}
            >
              {count}
            </button>
          ))}
        </div>
        <p className="panel__note">
          100 reps is the default because it is where the median stops moving. Fewer than 30
          correct reps will not be saved as a floor at all.
        </p>
      </section>

      <div className="recog-start">
        <button type="button" className="btn btn--primary" onClick={start}>
          Start <Keycap small>Enter</Keycap>
        </button>
      </div>
    </div>
  );
}

export default KeyboardFloor;
