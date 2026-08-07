/**
 * "Train my weaknesses" — one button, one generated plan.
 *
 * The plan is built by {@link buildPlan} from the real logs, and lives in
 * `sessionStorage` so that going off to run item 1 and coming back shows item 1
 * ticked off and item 2 waiting.
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { DrillShell, Keycap, StatBar, useDrillKeys } from '../../components';
import {
  useMemoLogs,
  usePairDictionary,
  usePairLogs,
  useRecognitionLogs,
  useSettings,
  useTraceLogs,
  useWeakPairs,
} from '../../storage';
import { navigate } from '../../app/router';
import type { PlanItem, PlanItemKind } from './plan';
import { buildPlan, planRepCount } from './plan';
import type { ItemState, StoredSession } from './session';
import {
  doneCount,
  freshSession,
  loadSession,
  promoteStarted,
  saveSession,
  stateOf,
  withItemState,
} from './session';
import './weaknessDrill.css';

const STATE_MARK: Record<ItemState, string> = {
  pending: '○',
  started: '◐',
  done: '✓',
};

export default function WeaknessDrill() {
  const recognitionLogs = useRecognitionLogs();
  const pairLogs = usePairLogs();
  const traceLogs = useTraceLogs();
  const memoLogs = useMemoLogs();
  const dictionary = usePairDictionary();
  const weakQueue = useWeakPairs();
  const settings = useSettings();

  // The plan is a snapshot, not a live view: it must not reshuffle underneath
  // the user while they work through it.
  const generate = useCallback(
    () =>
      buildPlan({
        recognitionLogs,
        pairLogs,
        traceLogs,
        memoLogs,
        dictionary,
        weakQueue,
        settings,
      }),
    [recognitionLogs, pairLogs, traceLogs, memoLogs, dictionary, weakQueue, settings],
  );

  // Read once on mount; anything the user had started is done now that they
  // are back on this screen.
  const [session, setSession] = useState<StoredSession>(() => {
    const saved = loadSession();
    return saved ? promoteStarted(saved) : freshSession(generate());
  });

  // Persist whenever the session changes (including the mount-time promotion).
  const lastSaved = useRef<StoredSession | null>(null);
  useEffect(() => {
    if (lastSaved.current === session) return;
    lastSaved.current = session;
    saveSession(session);
  }, [session]);

  const start = useCallback((item: PlanItem) => {
    setSession((current) => {
      const next = withItemState(current, item.kind, 'started');
      saveSession(next); // navigation unmounts us before the effect would run
      return next;
    });
    navigate(item.link.path, item.link.params);
  }, []);

  const regenerate = useCallback(() => {
    setSession(freshSession(generate()));
  }, [generate]);

  const toggleDone = useCallback((kind: PlanItemKind, to: ItemState) => {
    setSession((current) => withItemState(current, kind, to));
  }, []);

  const items = session.plan.items;

  const onKey = useCallback(
    (event: KeyboardEvent) => {
      if (event.key === 'r' || event.key === 'R') {
        event.preventDefault();
        regenerate();
        return;
      }
      const index = Number.parseInt(event.key, 10);
      if (index >= 1 && index <= items.length) {
        event.preventDefault();
        start(items[index - 1]);
      }
    },
    [items, regenerate, start],
  );
  useDrillKeys({ onKey, handleReserved: false });

  const done = doneCount(session);
  const reps = planRepCount(session.plan);

  return (
    <DrillShell
      className="wd"
      title="Train my weaknesses"
      subtitle="Built from your logs, worst first. Recent failures outrank slow-but-correct."
      stats={
        <StatBar
          align="right"
          items={[
            { label: 'items', value: `${done}/${items.length}` },
            { label: 'reps', value: reps },
          ]}
        />
      }
      shortcuts={[
        { keys: ['1', '…', '5'], label: 'start that item' },
        { keys: 'R', label: 'regenerate plan' },
      ]}
    >
      <div className="wd__head">
        <p className="wd__lede">
          {items.length > 0
            ? `${items.length} item${items.length === 1 ? '' : 's'}, ${reps} reps. Each one is here because the data says so — the reason line is the evidence.`
            : 'Nothing in your logs currently justifies a drill. That is a real result, not an empty screen.'}
        </p>
        <button type="button" className="btn" onClick={regenerate}>
          <Keycap small>R</Keycap> Regenerate
        </button>
      </div>

      {items.length > 0 ? (
        <ol className="wd__list">
          {items.map((item, i) => {
            const state = stateOf(session, item.kind);
            return (
              <li key={item.kind} className={`wd__item is-${state}`}>
                <span className="wd__rank mono">{STATE_MARK[state]}</span>
                <span className="wd__text">
                  <span className="wd__title">{item.title}</span>
                  <span className="wd__reason">{item.reason}</span>
                  <span className="wd__score">
                    priority {item.score.toFixed(2)} · failures{' '}
                    {(item.parts.failures * 100).toFixed(0)}% · latency{' '}
                    {(item.parts.latency * 100).toFixed(0)}% over target ·{' '}
                    <span className="wd__hash">{item.link.hash}</span>
                  </span>
                </span>
                <span className="wd__action">
                  {state === 'done' ? (
                    <button
                      type="button"
                      className="btn btn--ghost"
                      onClick={() => toggleDone(item.kind, 'pending')}
                    >
                      undo
                    </button>
                  ) : null}
                  <button
                    type="button"
                    className={state === 'done' ? 'btn' : 'btn btn--primary'}
                    onClick={() => start(item)}
                  >
                    {state === 'done' ? 'Again' : 'Start'} →
                  </button>
                  <Keycap small>{i + 1}</Keycap>
                </span>
              </li>
            );
          })}
        </ol>
      ) : (
        <section className="panel">
          <h2 className="panel__title">Nothing to drill</h2>
          <p className="wd__empty">
            A plan item only appears when there is evidence for it. Go and make some — then
            press <Keycap small>R</Keycap>.
          </p>
          <div className="wd__starters">
            <button
              type="button"
              className="btn btn--primary"
              onClick={() => navigate('/sticker-recognition', { type: 'mixed', count: 30 })}
            >
              30 sticker reps →
            </button>
            <button
              type="button"
              className="btn"
              onClick={() => navigate('/memo', { type: 'mixed', count: 3 })}
            >
              3 full memos →
            </button>
            <button type="button" className="btn" onClick={() => navigate('/bottleneck')}>
              See the bottleneck report →
            </button>
          </div>
        </section>
      )}

      {session.plan.skipped.length > 0 ? (
        <section className="panel">
          <h2 className="panel__title">Not in the plan</h2>
          <ul className="wd__skipped">
            {session.plan.skipped.map((s) => (
              <li key={s.kind}>
                <span className="wd__skippedname">{s.label}</span>
                <span>{s.why}</span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </DrillShell>
  );
}
