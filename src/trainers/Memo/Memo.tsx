/**
 * =============================================================================
 * Memo trainer — the core mode
 * =============================================================================
 *
 * Memorise a scramble, hold it through a retention delay, type it back.
 * No execution, no solving: the thing being trained is the memo itself.
 *
 * Everything is keyboard driven, and the cube is gone the instant the memo is
 * declared complete — an aphantasic memo has to survive on its own.
 */

import { useCallback, useMemo, useState } from 'react';
import { DrillShell, Keycap, StatBar, useDrillKeys } from '../../components';
import { formatMs, formatPercent, mean } from '../../analytics';
import { appendMemoLog, isSameLocalDay, useMemoLogs, useSettings } from '../../storage';
import type { MemoScope } from '../../storage';
import { paramPieceType, useRoute } from '../../app/router';
import type { AttemptResult, PreparedAttempt } from './engine';
import { prepareAttempt, scopeLabel } from './engine';
import { MemoAttempt } from './MemoAttempt';
import { ReviewPanel } from './ReviewPanel';
import './memo.css';

const SCOPES: MemoScope[] = ['corner', 'edge', 'full'];

/** `?type=` maps onto the memo scope; `mixed` means the full cube. */
export function scopeFromParams(params: URLSearchParams, fallback: MemoScope): MemoScope {
  const type = paramPieceType(params, fallback === 'full' ? 'mixed' : fallback);
  return type === 'mixed' ? 'full' : type;
}

export function Memo() {
  const route = useRoute();
  const settings = useSettings();
  const logs = useMemoLogs();

  const [started, setStarted] = useState(false);
  const [scope, setScope] = useState<MemoScope>(() => scopeFromParams(route.params, 'full'));
  const [delaySec, setDelaySec] = useState(settings.retentionDelaySec);
  const [splitMarking, setSplitMarking] = useState(true);

  const [attempt, setAttempt] = useState<PreparedAttempt | null>(null);
  const [lastResult, setLastResult] = useState<AttemptResult | null>(null);
  const [reviewing, setReviewing] = useState(false);
  const [session, setSession] = useState<AttemptResult[]>([]);

  const nextAttempt = useCallback(
    (nextScope: MemoScope) =>
      prepareAttempt({
        scope: nextScope,
        cornerBuffer: settings.cornerBuffer,
        edgeBuffer: settings.edgeBuffer,
      }),
    [settings.cornerBuffer, settings.edgeBuffer],
  );

  const begin = useCallback(() => {
    setAttempt(nextAttempt(scope));
    setSession([]);
    setStarted(true);
  }, [nextAttempt, scope]);

  const onGraded = useCallback(
    (result: AttemptResult) => {
      setLastResult(result);
      setSession((s) => [...s, result]);
      appendMemoLog({
        mode: 'memo',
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
        targetTimeSec: null,
        metTarget: null,
      });
    },
    [],
  );

  const onNext = useCallback(() => {
    setReviewing(false);
    setAttempt(nextAttempt(scope));
  }, [nextAttempt, scope]);

  // --- config screen -------------------------------------------------------

  const configKeys = useCallback(
    (event: KeyboardEvent) => {
      if (started) return;
      if (event.key === ' ' || event.key === 'Enter') {
        event.preventDefault();
        begin();
        return;
      }
      if (event.key === '[') {
        event.preventDefault();
        setDelaySec((d) => Math.max(0, d - 5));
        return;
      }
      if (event.key === ']') {
        event.preventDefault();
        setDelaySec((d) => Math.min(120, d + 5));
        return;
      }
      if (event.key === 'm' || event.key === 'M') {
        event.preventDefault();
        setSplitMarking((v) => !v);
        return;
      }
      const index = SCOPES.indexOf(scope);
      if (event.key === '1' || event.key === '2' || event.key === '3') {
        event.preventDefault();
        setScope(SCOPES[Number(event.key) - 1]);
        return;
      }
      if (event.key === 'ArrowRight' || event.key === 'ArrowDown') {
        event.preventDefault();
        setScope(SCOPES[(index + 1) % SCOPES.length]);
      }
      if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') {
        event.preventDefault();
        setScope(SCOPES[(index + SCOPES.length - 1) % SCOPES.length]);
      }
    },
    [started, begin, scope],
  );

  useDrillKeys({ onKey: configKeys, enabled: !started, handleReserved: false });

  // --- stats ---------------------------------------------------------------

  const stats = useMemo(() => {
    const today = logs.filter((l) => l.mode === 'memo' && isSameLocalDay(l.timestamp));
    const times = today.map((l) => l.totalMemoTimeMs);
    const accuracies = today.map((l) => l.recallAccuracy);
    return {
      attempts: session.length,
      todayCount: today.length,
      meanMemo: times.length ? mean(times) : null,
      bestMemo: times.length ? Math.min(...times) : null,
      meanAccuracy: accuracies.length ? mean(accuracies) : null,
    };
  }, [logs, session.length]);

  const statBar = (
    <StatBar
      align="right"
      items={[
        { label: 'attempts', value: stats.attempts },
        { label: 'today', value: stats.todayCount },
        {
          label: 'mean memo',
          value: stats.meanMemo === null ? '–' : formatMs(stats.meanMemo, 1),
        },
        {
          label: 'best today',
          value: stats.bestMemo === null ? '–' : formatMs(stats.bestMemo, 1),
          tone: 'good',
        },
        {
          label: 'accuracy',
          value: stats.meanAccuracy === null ? '–' : formatPercent(stats.meanAccuracy),
          tone:
            stats.meanAccuracy === null ? 'default' : stats.meanAccuracy >= 0.9 ? 'good' : 'warn',
        },
      ]}
    />
  );

  const shortcuts = started
    ? [
        { keys: 'Space', label: 'start / finish memo / next' },
        { keys: 'E', label: 'mark corners → edges' },
        { keys: 'S', label: 'skip the delay' },
        { keys: 'Enter', label: 'submit recall' },
        { keys: 'R', label: 'review scramble' },
      ]
    : [
        { keys: ['1', '2', '3'], label: 'scope' },
        { keys: ['[', ']'], label: 'retention delay' },
        { keys: 'M', label: 'split marking' },
        { keys: 'Space', label: 'start' },
      ];

  return (
    <DrillShell
      title="Memo"
      subtitle={
        started
          ? `${scopeLabel(scope)} · ${delaySec}s retention · corners from ${settings.cornerBuffer}, edges from ${settings.edgeBuffer}`
          : 'Memorise, hold, recall. Configure the session, then Space.'
      }
      stats={started ? statBar : undefined}
      shortcuts={shortcuts}
    >
      {!started ? (
        <ConfigPanel
          scope={scope}
          setScope={setScope}
          delaySec={delaySec}
          setDelaySec={setDelaySec}
          splitMarking={splitMarking}
          setSplitMarking={setSplitMarking}
          onStart={begin}
        />
      ) : attempt ? (
        <MemoAttempt
          attempt={attempt}
          retentionDelaySec={delaySec}
          splitMarking={splitMarking}
          debugMode={settings.debugMode}
          onGraded={onGraded}
          onNext={onNext}
          onReplay={() => setReviewing((v) => !v)}
          replayLabel={reviewing ? 'hide review' : 'review scramble'}
          resultExtra={reviewing && lastResult ? <ReviewPanel result={lastResult} /> : null}
        />
      ) : null}
    </DrillShell>
  );
}

// ---------------------------------------------------------------------------
// Config
// ---------------------------------------------------------------------------

interface ConfigProps {
  scope: MemoScope;
  setScope: (s: MemoScope) => void;
  delaySec: number;
  setDelaySec: (n: number) => void;
  splitMarking: boolean;
  setSplitMarking: (b: boolean) => void;
  onStart: () => void;
}

function ConfigPanel({
  scope,
  setScope,
  delaySec,
  setDelaySec,
  splitMarking,
  setSplitMarking,
  onStart,
}: ConfigProps) {
  return (
    <div className="panel" style={{ width: 'min(620px, 100%)' }}>
      <h2 className="panel__title">Session</h2>

      <div className="field">
        <span className="field__label">Scope</span>
        <div className="ma__row" style={{ justifyContent: 'flex-start' }}>
          {SCOPES.map((s, i) => (
            <button
              type="button"
              key={s}
              className={`btn ${scope === s ? 'btn--primary' : ''}`}
              onClick={() => setScope(s)}
            >
              <Keycap small>{String(i + 1)}</Keycap>
              {scopeLabel(s)}
            </button>
          ))}
        </div>
      </div>

      <div className="field">
        <span className="field__label">Retention delay</span>
        <div className="ma__row" style={{ justifyContent: 'flex-start' }}>
          <input
            className="input"
            style={{ width: 90 }}
            type="number"
            min={0}
            max={120}
            step={5}
            value={delaySec}
            onChange={(e) =>
              setDelaySec(Math.max(0, Math.min(120, Math.round(Number(e.target.value) || 0))))
            }
          />
          <span className="field__hint">seconds of blank screen before recall (0–120)</span>
        </div>
      </div>

      {scope === 'full' ? (
        <label className="field field--toggle">
          <input
            type="checkbox"
            checked={splitMarking}
            onChange={(e) => setSplitMarking(e.target.checked)}
          />
          <span>
            Mark the corner → edge handover with <Keycap small>E</Keycap> during memo
          </span>
        </label>
      ) : null}

      <div className="ma__row" style={{ justifyContent: 'flex-start', marginTop: 8 }}>
        <button type="button" className="btn btn--primary" onClick={onStart}>
          Start
        </button>
        <span className="field__hint">
          or press <Keycap small>Space</Keycap>
        </span>
      </div>
    </div>
  );
}

export default Memo;
