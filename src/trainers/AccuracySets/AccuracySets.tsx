/**
 * =============================================================================
 * Accuracy sets — N memos back to back
 * =============================================================================
 *
 * A single memo tells you almost nothing. A set of ten tells you whether the
 * memo actually holds. The summary leads with the MEDIAN memo time and keeps
 * perfect-recall count next to it, because the pair is the only honest reading
 * of "how fast can I memo".
 *
 * Every attempt in a set carries the same `sessionId`, so the analytics views
 * can pull a set back out of the log later.
 */

import { useCallback, useMemo, useState } from 'react';
import { DrillShell, Keycap, StatBar, useDrillKeys } from '../../components';
import { formatMs, formatPercent } from '../../analytics';
import { appendMemoLog, useSettings } from '../../storage';
import { paramCount, useRoute } from '../../app/router';
import type { AttemptResult, PreparedAttempt } from '../Memo/engine';
import { prepareAttempt } from '../Memo/engine';
import { MemoAttempt } from '../Memo/MemoAttempt';
import { ReviewPanel } from '../Memo/ReviewPanel';
import '../Memo/memo.css';
import './accuracysets.css';
import type { SetAttemptStat } from './summary';
import { runningMedianMs, summarizeSet } from './summary';

const SIZES: readonly number[] = [5, 10, 20];

function newSessionId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `set-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

export function AccuracySets() {
  const route = useRoute();
  const settings = useSettings();

  const [size, setSize] = useState(() => paramCount(route.params, 10));
  const [started, setStarted] = useState(false);
  const [sessionId, setSessionId] = useState('');
  const [done, setDone] = useState<AttemptResult[]>([]);
  const [attempt, setAttempt] = useState<PreparedAttempt | null>(null);
  const [finished, setFinished] = useState(false);
  const [reviewing, setReviewing] = useState(false);

  const nextAttempt = useCallback(
    () =>
      prepareAttempt({
        scope: 'full',
        cornerBuffer: settings.cornerBuffer,
        edgeBuffer: settings.edgeBuffer,
      }),
    [settings.cornerBuffer, settings.edgeBuffer],
  );

  const startSet = useCallback(
    (n: number) => {
      setSize(n);
      setSessionId(newSessionId());
      setDone([]);
      setFinished(false);
      setReviewing(false);
      setAttempt(nextAttempt());
      setStarted(true);
    },
    [nextAttempt],
  );

  const stats: SetAttemptStat[] = useMemo(
    () =>
      done.map((r) => ({
        totalMemoTimeMs: r.totalMemoTimeMs,
        perfectRecall: r.perfectRecall,
        recallAccuracy: r.recallAccuracy,
        targetCount: r.targetCount,
      })),
    [done],
  );

  const onGraded = useCallback(
    (result: AttemptResult) => {
      setDone((d) => [...d, result]);
      appendMemoLog({
        mode: 'accuracy-set',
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
        sessionId,
      });
    },
    [sessionId],
  );

  const onNext = useCallback(() => {
    setReviewing(false);
    if (done.length >= size) {
      setFinished(true);
      setAttempt(null);
      return;
    }
    setAttempt(nextAttempt());
  }, [done.length, size, nextAttempt]);

  // --- keys outside an attempt --------------------------------------------

  const outsideKeys = useCallback(
    (event: KeyboardEvent) => {
      if (!started) {
        if (event.key === ' ' || event.key === 'Enter') {
          event.preventDefault();
          startSet(size);
          return;
        }
        const n = Number(event.key);
        if (Number.isInteger(n) && n >= 1 && n <= SIZES.length) {
          event.preventDefault();
          setSize(SIZES[n - 1]);
        }
        return;
      }
      if (finished && (event.key === 'r' || event.key === 'R' || event.key === ' ')) {
        event.preventDefault();
        startSet(size);
      }
    },
    [started, finished, size, startSet],
  );

  useDrillKeys({ onKey: outsideKeys, enabled: !started || finished, handleReserved: false });

  // --- render --------------------------------------------------------------

  const summary = useMemo(() => summarizeSet(stats), [stats]);
  const median = runningMedianMs(stats);

  const statBar = (
    <StatBar
      align="right"
      items={[
        { label: 'attempt', value: `${Math.min(done.length + (finished ? 0 : 1), size)}/${size}` },
        { label: 'median', value: median === null ? '–' : formatMs(median, 1), tone: 'good' },
        { label: 'perfect', value: `${summary.perfectCount}/${summary.count}` },
      ]}
    />
  );

  const shortcuts = !started
    ? [
        { keys: ['1', '2', '3'], label: 'set size' },
        { keys: 'Space', label: 'start the set' },
      ]
    : finished
      ? [{ keys: ['R', 'Space'], label: 'new set, same size' }]
      : [
          { keys: 'Space', label: 'start / finish memo / continue' },
          { keys: 'E', label: 'mark corners → edges' },
          { keys: 'S', label: 'skip the delay' },
          { keys: 'R', label: 'review scramble' },
        ];

  return (
    <DrillShell
      title="Accuracy sets"
      subtitle={
        started
          ? `${size} full-cube memos · ${settings.retentionDelaySec}s retention`
          : 'A run of memos scored together. The median is the number that counts.'
      }
      stats={started ? statBar : undefined}
      shortcuts={shortcuts}
      footer={
        started ? (
          <div className="as__progress" aria-label="set progress">
            {Array.from({ length: size }, (_, i) => (
              <span
                key={i}
                className={[
                  'as__pip',
                  i < done.length ? (done[i].perfectRecall ? 'as__pip--perfect' : 'as__pip--miss') : '',
                ]
                  .filter(Boolean)
                  .join(' ')}
              />
            ))}
          </div>
        ) : null
      }
    >
      {!started ? (
        <div className="panel" style={{ width: 'min(620px, 100%)' }}>
          <h2 className="panel__title">Set size</h2>
          <div className="ma__row" style={{ justifyContent: 'flex-start' }}>
            {SIZES.map((n, i) => (
              <button
                type="button"
                key={n}
                className={`btn ${size === n ? 'btn--primary' : ''}`}
                onClick={() => setSize(n)}
              >
                <Keycap small>{String(i + 1)}</Keycap>
                {n} memos
              </button>
            ))}
          </div>
          <p className="panel__note">
            {size} full-cube attempts back to back, each with the standard{' '}
            {settings.retentionDelaySec}s retention delay. Nothing is scored until the set ends.
          </p>
          <div className="ma__row" style={{ justifyContent: 'flex-start', marginTop: 8 }}>
            <button type="button" className="btn btn--primary" onClick={() => startSet(size)}>
              Start set
            </button>
            <span className="field__hint">
              or press <Keycap small>Space</Keycap>
            </span>
          </div>
        </div>
      ) : finished ? (
        <SetSummaryScreen summary={summary} size={size} />
      ) : attempt ? (
        <MemoAttempt
          attempt={attempt}
          retentionDelaySec={settings.retentionDelaySec}
          splitMarking
          debugMode={settings.debugMode}
          onGraded={onGraded}
          onNext={onNext}
          onReplay={() => setReviewing((v) => !v)}
          replayLabel={reviewing ? 'hide review' : 'review scramble'}
          nextLabel={done.length >= size ? 'see the set summary' : 'continue'}
          idleTitle={`Attempt ${done.length + 1}/${size}`}
          idleSub={
            median === null
              ? 'Space to begin the set'
              : `running median ${formatMs(median, 1)} · ${summary.perfectCount}/${summary.count} perfect · Space to continue`
          }
          resultExtra={reviewing && done.length > 0 ? <ReviewPanel result={done[done.length - 1]} /> : null}
        />
      ) : null}
    </DrillShell>
  );
}

// ---------------------------------------------------------------------------
// Summary screen
// ---------------------------------------------------------------------------

function Tile({ value, label, tone }: { value: string; label: string; tone?: string }) {
  return (
    <div className="as__tile">
      <span className={['as__tilevalue', tone].filter(Boolean).join(' ')}>{value}</span>
      <span className="as__tilelabel">{label}</span>
    </div>
  );
}

function SetSummaryScreen({
  summary,
  size,
}: {
  summary: ReturnType<typeof summarizeSet>;
  size: number;
}) {
  return (
    <div className="as__summary">
      <div className="as__headline">
        <span className="as__median">{(summary.medianMemoMs / 1000).toFixed(1)}s</span>
        <span className="as__medianlabel">median memo · {summary.count} attempts</span>
      </div>

      <div className="as__grid">
        <Tile value={formatMs(summary.meanMemoMs, 1)} label="mean" />
        <Tile value={formatMs(summary.bestMemoMs, 1)} label="best" tone="tone-good" />
        <Tile value={formatMs(summary.worstMemoMs, 1)} label="worst" tone="tone-bad" />
        <Tile
          value={`${summary.perfectCount}/${summary.count}`}
          label="perfect recalls"
          tone={summary.perfectRate >= 0.8 ? 'tone-good' : 'tone-warn'}
        />
        <Tile value={formatPercent(summary.meanAccuracy)} label="recall accuracy" />
        <Tile value={String(summary.sub30Count)} label="sub-30" />
        <Tile value={String(summary.sub35Count)} label="sub-35" />
        <Tile value={summary.meanTargetCount.toFixed(1)} label="avg targets" />
      </div>

      <p className="dim" style={{ textAlign: 'center' }}>
        Median {formatMs(summary.medianMemoMs, 1)} · mean {formatMs(summary.meanMemoMs, 1)} ·{' '}
        {summary.perfectCount}/{summary.count} perfect ({formatPercent(summary.perfectRate)}) ·{' '}
        {summary.sub30Count} sub-30 · {summary.sub35Count} sub-35 · avg{' '}
        {summary.meanTargetCount.toFixed(1)} targets
      </p>

      <div className="ma__hint">
        <Keycap small>R</Keycap> new set of {size}
        <Keycap small>Esc</Keycap> done
      </div>
    </div>
  );
}

export default AccuracySets;
