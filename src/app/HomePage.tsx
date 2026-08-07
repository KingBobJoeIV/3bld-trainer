/**
 * The home menu: every registered trainer, grouped, keyboard-navigable.
 *
 * Keys: `1`–`9` jump straight into a trainer, `↑`/`↓` (or `j`/`k`) move the
 * selection, `Enter` opens it, `s` opens Settings, `?` opens help.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Keycap, Sparkline, useDrillKeys, useHelp } from '../components';
import { formatMs, movingSeries } from '../analytics';
import { useRecognitionLogs, useTodaysRepCount, useTraceLogs } from '../storage';
import { groupedTrainers, orderedTrainers } from '../trainers/registry';
import type { TrainerModule } from '../trainers/registry';
import { SETTINGS_PATH, navigate, trainerPath } from './router';

function QuickStats() {
  const today = useTodaysRepCount();
  const recognitionLogs = useRecognitionLogs();
  const traceLogs = useTraceLogs();

  const recognitionTrend = useMemo(
    () =>
      movingSeries(recognitionLogs.slice(-60), (l) => l.latencyMs, 'attempt').map((p) => p.value),
    [recognitionLogs],
  );

  const lastRecognition = recognitionLogs[recognitionLogs.length - 1];
  const lastTrace = traceLogs[traceLogs.length - 1];

  return (
    <section className="quickstats" aria-label="Today">
      <div className="quickstats__item">
        <span className="quickstats__value mono">{today.total}</span>
        <span className="quickstats__label">reps today</span>
      </div>
      <div className="quickstats__item">
        <span className="quickstats__value mono">{today.recognition}</span>
        <span className="quickstats__label">recognition</span>
      </div>
      <div className="quickstats__item">
        <span className="quickstats__value mono">{today.pairs}</span>
        <span className="quickstats__label">pairs</span>
      </div>
      <div className="quickstats__item">
        <span className="quickstats__value mono">{today.traces + today.memos}</span>
        <span className="quickstats__label">traces &amp; memos</span>
      </div>
      {recognitionTrend.length > 1 ? (
        <div className="quickstats__item quickstats__item--trend">
          <Sparkline values={recognitionTrend} goodDirection="down" width={120} height={26} fill />
          <span className="quickstats__label">
            recognition latency
            {lastRecognition ? ` · last ${formatMs(lastRecognition.latencyMs)}` : ''}
          </span>
        </div>
      ) : null}
      {lastTrace ? (
        <div className="quickstats__item">
          <span className="quickstats__value mono">{formatMs(lastTrace.totalTimeMs, 1)}</span>
          <span className="quickstats__label">last trace</span>
        </div>
      ) : null}
    </section>
  );
}

interface MenuItemProps {
  trainer: TrainerModule;
  index: number;
  selected: boolean;
  onSelect: (index: number) => void;
}

function MenuItem({ trainer, index, selected, onSelect }: MenuItemProps) {
  const ref = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (selected) ref.current?.scrollIntoView({ block: 'nearest' });
  }, [selected]);

  return (
    <li>
      <button
        type="button"
        ref={ref}
        className={['menuitem', selected ? 'is-selected' : ''].filter(Boolean).join(' ')}
        onClick={() => navigate(trainerPath(trainer.id))}
        onMouseEnter={() => onSelect(index)}
      >
        <span className="menuitem__key">{index < 9 ? <Keycap small>{index + 1}</Keycap> : null}</span>
        <span className="menuitem__text">
          <span className="menuitem__title">{trainer.title}</span>
          <span className="menuitem__desc">{trainer.description}</span>
        </span>
        <span className="menuitem__go" aria-hidden="true">
          ↵
        </span>
      </button>
    </li>
  );
}

/** The app's landing screen. */
export function HomePage() {
  const groups = useMemo(() => groupedTrainers(), []);
  const ordered = useMemo(() => orderedTrainers(), []);
  const [selected, setSelected] = useState(0);
  const help = useHelp();

  useEffect(() => {
    document.title = '3BLD trainer';
  }, []);

  const open = useCallback((index: number) => {
    const trainer = orderedTrainers()[index];
    if (trainer) navigate(trainerPath(trainer.id));
  }, []);

  const onKey = useCallback(
    (event: KeyboardEvent) => {
      const count = ordered.length;
      const key = event.key;

      if (key === 's' || key === 'S') {
        event.preventDefault();
        navigate(SETTINGS_PATH);
        return;
      }
      if (count === 0) return;

      if (key >= '1' && key <= '9') {
        const index = Number(key) - 1;
        if (index < count) {
          event.preventDefault();
          open(index);
        }
        return;
      }
      if (key === 'ArrowDown' || key === 'j') {
        event.preventDefault();
        setSelected((s) => (s + 1) % count);
        return;
      }
      if (key === 'ArrowUp' || key === 'k') {
        event.preventDefault();
        setSelected((s) => (s - 1 + count) % count);
        return;
      }
      if (key === 'Enter' || key === ' ') {
        event.preventDefault();
        open(selected);
      }
    },
    [ordered.length, open, selected],
  );

  useDrillKeys({ onKey, onHelp: () => help.setOpen(true), enabled: !help.open });

  let runningIndex = 0;

  return (
    <div className="home">
      <header className="home__head">
        <div>
          <h1 className="home__title">3BLD memo trainer</h1>
          <p className="home__sub">
            Keyboard-first drilling. Everything stays in this browser.
          </p>
        </div>
        <div className="home__actions">
          <button type="button" className="btn" onClick={() => navigate(SETTINGS_PATH)}>
            Settings <Keycap small>S</Keycap>
          </button>
          <button type="button" className="btn" onClick={() => help.setOpen(true)}>
            Help <Keycap small>?</Keycap>
          </button>
        </div>
      </header>

      <QuickStats />

      <div className="home__groups">
        {groups.map(({ group, items }) => (
          <section className="group" key={group.id}>
            <header className="group__head">
              <h2 className="group__title">{group.label}</h2>
              <p className="group__blurb">{group.blurb}</p>
            </header>
            {items.length === 0 ? (
              <p className="group__placeholder">Coming online at integration.</p>
            ) : (
              <ul className="group__list">
                {items.map((trainer) => {
                  const index = runningIndex++;
                  return (
                    <MenuItem
                      key={trainer.id}
                      trainer={trainer}
                      index={index}
                      selected={index === selected}
                      onSelect={setSelected}
                    />
                  );
                })}
              </ul>
            )}
          </section>
        ))}
      </div>

      <footer className="home__foot">
        <span>
          <Keycap small>1</Keycap>–<Keycap small>9</Keycap> open · <Keycap small>↑</Keycap>
          <Keycap small>↓</Keycap> move · <Keycap small>↵</Keycap> select ·{' '}
          <Keycap small>S</Keycap> settings · <Keycap small>?</Keycap> help
        </span>
      </footer>
    </div>
  );
}

export default HomePage;
