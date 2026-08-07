/**
 * =============================================================================
 * Sub-30 — full-cube memo against a clock
 * =============================================================================
 *
 * The same attempt engine as `Memo/`, plus a goal time. The timer turns red
 * when the goal passes but never stops the attempt: a memo abandoned halfway
 * teaches nothing, so the run always finishes and the miss is simply recorded.
 *
 * "Met the target" deliberately means fast AND perfect. A 24-second memo you
 * cannot recall is slower than a 34-second one you can.
 */

import { useCallback, useMemo, useState } from 'react';
import { DrillShell, Keycap, StatBar, useDrillKeys } from '../../components';
import { formatMs, formatPercent, mean } from '../../analytics';
import { appendMemoLog, isSameLocalDay, updateSettings, useMemoLogs, useSettings } from '../../storage';
import { paramNumber, useRoute } from '../../app/router';
import type { AttemptResult, PreparedAttempt } from '../Memo/engine';
import { prepareAttempt } from '../Memo/engine';
import { MemoAttempt } from '../Memo/MemoAttempt';
import { ReviewPanel } from '../Memo/ReviewPanel';
import '../Memo/memo.css';
import type { LadderState } from './ladder';
import {
  ADVANCE_STREAK,
  LADDER_LEVELS,
  applyLadderAttempt,
  clampLevel,
  dropLevel,
  ladderProgressLabel,
  shouldSuggestDrop,
  targetForLevel,
} from './ladder';

const PRESETS: readonly number[] = LADDER_LEVELS;

export function Sub30() {
  const route = useRoute();
  const settings = useSettings();
  const logs = useMemoLogs();

  const [started, setStarted] = useState(false);
  const [ladderMode, setLadderMode] = useState(false);
  const [customSec, setCustomSec] = useState(() =>
    Math.round(paramNumber(route.params, 'target', settings.memoTargetSec)),
  );
  const [attempt, setAttempt] = useState<PreparedAttempt | null>(null);
  const [lastResult, setLastResult] = useState<AttemptResult | null>(null);
  const [lastStep, setLastStep] = useState<{ advanced: boolean; atTop: boolean } | null>(null);
  const [reviewing, setReviewing] = useState(false);
  const [session, setSession] = useState<AttemptResult[]>([]);
  const [dropped, setDropped] = useState(false);

  // Kept as primitives so the callbacks below do not churn on every render.
  const ladderLevel = clampLevel(settings.speedLadder.level);
  const ladderStreak = settings.speedLadder.streak;
  const ladder: LadderState = useMemo(
    () => ({ level: ladderLevel, streak: ladderStreak }),
    [ladderLevel, ladderStreak],
  );
  const targetSec = ladderMode ? targetForLevel(ladderLevel) : Math.max(1, customSec);

  /** Ladder history at THIS rung — what the drop suggestion is judged on. */
  const rungHistory = useMemo(
    () =>
      logs
        .filter((l) => l.mode === 'sub30' && l.targetTimeSec === targetSec)
        .slice(-10)
        .map((l) => ({ perfectRecall: l.perfectRecall })),
    [logs, targetSec],
  );

  const suggestDrop = ladderMode && !dropped && shouldSuggestDrop(rungHistory, ladder);

  const nextAttempt = useCallback(
    () =>
      prepareAttempt({
        scope: 'full',
        cornerBuffer: settings.cornerBuffer,
        edgeBuffer: settings.edgeBuffer,
      }),
    [settings.cornerBuffer, settings.edgeBuffer],
  );

  const begin = useCallback(() => {
    if (!ladderMode) updateSettings({ memoTargetSec: Math.max(1, customSec) });
    setSession([]);
    setAttempt(nextAttempt());
    setStarted(true);
  }, [ladderMode, customSec, nextAttempt]);

  const onGraded = useCallback(
    (result: AttemptResult) => {
      const underTarget = result.totalMemoTimeMs <= targetSec * 1000;
      const metTarget = underTarget && result.perfectRecall;

      setLastResult(result);
      setSession((s) => [...s, result]);

      appendMemoLog({
        mode: 'sub30',
        scope: result.scope,
        scramble: result.scramble,
        cornerTargets: result.cornerTargets,
        edgeTargets: result.edgeTargets,
        cornerTargetCount: result.cornerTargetCount,
        edgeTargetCount: result.edgeTargetCount,
        cornerMemoTimeMs: result.cornerMemoTimeMs,
        edgeMemoTimeMs: result.edgeMemoTimeMs,
        totalMemoTimeMs: result.totalMemoTimeMs,
        retentionDelaySec: result.retentionDelaySec,
        recallAnswer: result.recallAnswer,
        recallAccuracy: result.recallAccuracy,
        perfectRecall: result.perfectRecall,
        errors: result.errors,
        targetTimeSec: targetSec,
        metTarget,
      });

      if (ladderMode) {
        const step = applyLadderAttempt(ladder, {
          perfectRecall: result.perfectRecall,
          underTarget,
        });
        updateSettings({ speedLadder: step.state });
        setLastStep({ advanced: step.advanced, atTop: step.atTop });
        if (step.advanced) setDropped(false);
      } else {
        setLastStep(null);
      }
    },
    [targetSec, ladderMode, ladder],
  );

  const onNext = useCallback(() => {
    setReviewing(false);
    setLastStep(null);
    setAttempt(nextAttempt());
  }, [nextAttempt]);

  const takeDrop = useCallback(() => {
    updateSettings({ speedLadder: dropLevel(ladder) });
    setDropped(true);
  }, [ladder]);

  const onResultKey = useCallback(
    (event: KeyboardEvent) => {
      if (suggestDrop && (event.key === 'd' || event.key === 'D')) {
        event.preventDefault();
        takeDrop();
      }
    },
    [suggestDrop, takeDrop],
  );

  // --- config keys ---------------------------------------------------------

  const configKeys = useCallback(
    (event: KeyboardEvent) => {
      if (started) return;
      if (event.key === ' ' || event.key === 'Enter') {
        event.preventDefault();
        begin();
        return;
      }
      if (event.key === 'l' || event.key === 'L') {
        event.preventDefault();
        setLadderMode((v) => !v);
        return;
      }
      const n = Number(event.key);
      if (Number.isInteger(n) && n >= 1 && n <= PRESETS.length) {
        event.preventDefault();
        setLadderMode(false);
        setCustomSec(PRESETS[n - 1]);
      }
    },
    [started, begin],
  );

  useDrillKeys({ onKey: configKeys, enabled: !started, handleReserved: false });

  // --- stats ---------------------------------------------------------------

  const stats = useMemo(() => {
    const today = logs.filter((l) => l.mode === 'sub30' && isSameLocalDay(l.timestamp));
    const times = today.map((l) => l.totalMemoTimeMs);
    const hits = today.filter((l) => l.metTarget === true).length;
    return {
      today: today.length,
      hits,
      meanMemo: times.length ? mean(times) : null,
      bestMemo: times.length ? Math.min(...times) : null,
    };
  }, [logs]);

  const statBar = (
    <StatBar
      align="right"
      items={[
        { label: 'attempts', value: session.length },
        { label: 'target', value: `${targetSec}s`, tone: 'warn' },
        { label: 'met today', value: `${stats.hits}/${stats.today}`, tone: 'good' },
        {
          label: 'mean memo',
          value: stats.meanMemo === null ? '–' : formatMs(stats.meanMemo, 1),
        },
        {
          label: 'best today',
          value: stats.bestMemo === null ? '–' : formatMs(stats.bestMemo, 1),
          tone: 'good',
        },
      ]}
    />
  );

  // --- result extras -------------------------------------------------------

  const met =
    lastResult !== null &&
    lastResult.totalMemoTimeMs <= targetSec * 1000 &&
    lastResult.perfectRecall;

  const banner = lastResult ? (
    <div className={`ma__banner ma__banner--${met ? 'good' : 'bad'}`}>
      {met
        ? `Target met — ${formatMs(lastResult.totalMemoTimeMs, 1)} under ${targetSec}s, perfect recall`
        : lastResult.totalMemoTimeMs > targetSec * 1000
          ? `Missed — ${formatMs(lastResult.totalMemoTimeMs, 1)} over the ${targetSec}s target`
          : `Under ${targetSec}s, but recall was ${formatPercent(lastResult.recallAccuracy)} — the target needs both`}
    </div>
  ) : null;

  const extra = (
    <>
      {ladderMode ? (
        <div className="ma__section">
          <span className="ma__sectiontitle">Speed ladder</span>
          {lastStep?.advanced ? (
            <div className="ma__banner ma__banner--good">
              Level up — now {targetForLevel(ladder.level)}s
            </div>
          ) : null}
          {lastStep?.atTop ? (
            <div className="ma__banner ma__banner--good">
              Top rung held — {ADVANCE_STREAK} clean at {targetSec}s
            </div>
          ) : null}
          <div className="ma__meta">
            <span>
              <b>{ladderProgressLabel(ladder)}</b>
            </span>
          </div>
          {suggestDrop ? (
            <p className="ma__warn">
              Recall is slipping at this rung (under 60% perfect over the last 5).{' '}
              <Keycap small>D</Keycap> to step back to {targetForLevel(ladder.level - 1)}s — only if
              you want to.
            </p>
          ) : null}
          {dropped ? <p className="dim">Stepped back a rung. Target is now {targetSec}s.</p> : null}
        </div>
      ) : null}
      {reviewing && lastResult ? <ReviewPanel result={lastResult} /> : null}
    </>
  );

  const shortcuts = started
    ? [
        { keys: 'Space', label: 'start / finish memo / next' },
        { keys: 'E', label: 'mark corners → edges' },
        { keys: 'S', label: 'skip the delay' },
        { keys: 'R', label: 'review scramble' },
        ...(suggestDrop ? [{ keys: 'D', label: 'drop a rung' }] : []),
      ]
    : [
        { keys: '1–7', label: 'preset target' },
        { keys: 'L', label: 'ladder mode' },
        { keys: 'Space', label: 'start' },
      ];

  return (
    <DrillShell
      title="Sub-30"
      subtitle={
        started
          ? ladderMode
            ? ladderProgressLabel(ladder)
            : `Full cube · target ${targetSec}s`
          : 'Full-cube memo against a target time.'
      }
      stats={started ? statBar : undefined}
      shortcuts={shortcuts}
    >
      {!started ? (
        <div className="panel" style={{ width: 'min(620px, 100%)' }}>
          <h2 className="panel__title">Target</h2>

          <div className="field">
            <span className="field__label">Preset</span>
            <div className="ma__row" style={{ justifyContent: 'flex-start' }}>
              {PRESETS.map((sec, i) => (
                <button
                  type="button"
                  key={sec}
                  className={`btn ${!ladderMode && customSec === sec ? 'btn--primary' : ''}`}
                  onClick={() => {
                    setLadderMode(false);
                    setCustomSec(sec);
                  }}
                >
                  <Keycap small>{String(i + 1)}</Keycap>
                  {sec}s
                </button>
              ))}
            </div>
          </div>

          <div className="field">
            <span className="field__label">Custom</span>
            <div className="ma__row" style={{ justifyContent: 'flex-start' }}>
              <input
                className="input"
                style={{ width: 90 }}
                type="number"
                min={5}
                max={600}
                value={customSec}
                onChange={(e) => {
                  setLadderMode(false);
                  setCustomSec(Math.max(1, Math.round(Number(e.target.value) || 0)));
                }}
              />
              <span className="field__hint">seconds — saved as your memo target</span>
            </div>
          </div>

          <label className="field field--toggle">
            <input
              type="checkbox"
              checked={ladderMode}
              onChange={(e) => setLadderMode(e.target.checked)}
            />
            <span>
              Speed ladder — {ADVANCE_STREAK} clean attempts move you up a rung (
              {LADDER_LEVELS.join(' → ')}s)
            </span>
          </label>

          {ladderMode ? <p className="dim">{ladderProgressLabel(ladder)}</p> : null}

          <div className="ma__row" style={{ justifyContent: 'flex-start', marginTop: 8 }}>
            <button type="button" className="btn btn--primary" onClick={begin}>
              Start
            </button>
            <span className="field__hint">
              or press <Keycap small>Space</Keycap>
            </span>
          </div>
        </div>
      ) : attempt ? (
        <MemoAttempt
          attempt={attempt}
          retentionDelaySec={settings.retentionDelaySec}
          splitMarking
          debugMode={settings.debugMode}
          targetTimeSec={targetSec}
          onGraded={onGraded}
          onNext={onNext}
          onReplay={() => setReviewing((v) => !v)}
          replayLabel={reviewing ? 'hide review' : 'review scramble'}
          onResultKey={onResultKey}
          resultBanner={banner}
          resultExtra={extra}
        />
      ) : null}
    </DrillShell>
  );
}

export default Sub30;
