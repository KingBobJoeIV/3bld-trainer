/**
 * Session / weekend progress. Big current numbers, a trend line, an honest
 * delta against the previous period, and the milestone ladder to 30-second
 * memo.
 *
 * Every number comes from `dashboard.ts`; this file only renders.
 */

import { useCallback, useMemo, useState } from 'react';
import { DrillShell, Keycap, Sparkline, StatBar, useDrillKeys } from '../../components';
import { formatMs, formatPercent } from '../../analytics';
import {
  useMemoLogs,
  usePairLogs,
  useRecognitionLogs,
  useTraceLogs,
} from '../../storage';
import { navigate } from '../../app/router';
import type { MetricRow, Milestone, RangeId, SessionLogRow } from './dashboard';
import {
  CONSISTENCY_WINDOW,
  RANGES,
  buildMetrics,
  memoMilestones,
  recognitionMilestones,
  traceMilestones,
  sessionLog,
} from './dashboard';
import './dashboard.css';

function whenText(iso: string | null): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function Metric({ row }: { row: MetricRow }) {
  const tone = row.improved === null ? 'tone-muted' : row.improved ? 'tone-good' : 'tone-bad';
  return (
    <div className="db__metric">
      <div>
        <span className="db__metriclabel">{row.label}</span>
        <span className="db__metricsub">n={row.sampleSize}</span>
      </div>

      <div className={`db__big ${row.value === null ? 'is-empty' : ''}`}>
        {row.value === null ? '–' : row.valueText}
      </div>

      <div className="db__delta">
        {row.delta === null ? (
          <span className="tone-muted">—</span>
        ) : (
          <span className={tone}>{row.deltaText}</span>
        )}
        <span className="db__deltalabel">{row.deltaLabel}</span>
      </div>

      <div className="db__spark">
        {row.value === null ? (
          <>
            <span className="db__hint">{row.emptyHint}</span>
            <button
              type="button"
              className="btn db__hintlink"
              onClick={() => navigate(row.link.path, row.link.params)}
            >
              start →
            </button>
          </>
        ) : row.trend.length > 1 ? (
          <Sparkline
            values={row.trend}
            width={180}
            height={26}
            goodDirection={row.goodDirection}
            label={`${row.label} trend`}
          />
        ) : (
          <span className="db__hint">not enough points for a trend</span>
        )}
      </div>
    </div>
  );
}

function MilestoneTable({ title, stones }: { title: string; stones: Milestone[] }) {
  return (
    <section className="panel">
      <h2 className="panel__title">{title}</h2>
      <table className="db__stones">
        <thead>
          <tr>
            <th scope="col" />
            <th scope="col">goal</th>
            <th scope="col">first hit</th>
            <th scope="col" className="num">last {CONSISTENCY_WINDOW}</th>
          </tr>
        </thead>
        <tbody>
          {stones.map((stone) => (
            <tr key={stone.id} className={stone.met ? 'is-met' : ''}>
              <td className={`db__state ${stone.met ? 'tone-good' : 'tone-muted'}`}>
                {stone.met ? '●' : stone.achievedAt ? '◐' : '○'}
              </td>
              <th scope="row">
                <span className="db__goal">{stone.label}</span>
                <span className="db__metricsub">{stone.basis}</span>
              </th>
              <td className={stone.achievedAt ? '' : 'tone-muted'}>{whenText(stone.achievedAt)}</td>
              <td
                className={`num ${
                  stone.consistency === null
                    ? 'tone-muted'
                    : stone.consistency >= 0.9
                      ? 'tone-good'
                      : stone.consistency > 0
                        ? 'tone-warn'
                        : 'tone-muted'
                }`}
              >
                {stone.consistency === null ? '—' : formatPercent(stone.consistency)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}

function SessionLog({ rows }: { rows: SessionLogRow[] }) {
  if (rows.length === 0) {
    return (
      <section className="panel">
        <h2 className="panel__title">Today's memo attempts</h2>
        <p className="db__empty">
          Nothing logged today yet.{' '}
          <button
            type="button"
            className="btn db__hintlink"
            onClick={() => navigate('/memo', { type: 'mixed', count: 3 })}
          >
            3 full memos →
          </button>
        </p>
      </section>
    );
  }

  return (
    <section className="panel">
      <h2 className="panel__title">Today's memo attempts — {rows.length} shown, newest first</h2>
      <table className="db__session">
        <thead>
          <tr>
            <th scope="col">time</th>
            <th scope="col">mode</th>
            <th scope="col" className="num">memo</th>
            <th scope="col" className="num">tgts</th>
            <th scope="col" className="num">acc</th>
            <th scope="col">errors</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.id}>
              <td>{row.clock}</td>
              <td>{row.mode}</td>
              <td className="num">{formatMs(row.totalMemoTimeMs)}</td>
              <td className="num">{row.targetCount}</td>
              <td className={`num ${row.perfectRecall ? 'tone-good' : 'tone-bad'}`}>
                {formatPercent(row.recallAccuracy)}
              </td>
              <td className="db__errors">{row.errors.join('; ') || '—'}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}

export default function DashboardScreen() {
  const recognitionLogs = useRecognitionLogs();
  const pairLogs = usePairLogs();
  const traceLogs = useTraceLogs();
  const memoLogs = useMemoLogs();
  const [range, setRange] = useState<RangeId>('last25');

  const metrics = useMemo(
    () => buildMetrics({ recognitionLogs, pairLogs, traceLogs, memoLogs, range }),
    [recognitionLogs, pairLogs, traceLogs, memoLogs, range],
  );
  const recognitionStones = useMemo(
    () => recognitionMilestones(recognitionLogs),
    [recognitionLogs],
  );
  const memoStones = useMemo(() => memoMilestones(memoLogs), [memoLogs]);
  const traceStones = useMemo(() => traceMilestones(traceLogs), [traceLogs]);
  const today = useMemo(() => sessionLog(memoLogs), [memoLogs]);

  const onKey = useCallback((event: KeyboardEvent) => {
    const index = Number.parseInt(event.key, 10);
    if (index >= 1 && index <= RANGES.length) {
      event.preventDefault();
      setRange(RANGES[index - 1].id);
    }
  }, []);
  useDrillKeys({ onKey, handleReserved: false });

  const repsToday = metrics.find((m) => m.id === 'reps-today');
  const stonesMet =
    recognitionStones.filter((s) => s.met).length + memoStones.filter((s) => s.met).length;

  return (
    <DrillShell
      className="db"
      title="Progress"
      subtitle="Current number, trend, and how it moved against the previous period."
      stats={
        <StatBar
          align="right"
          items={[
            { label: 'range', value: RANGES.find((r) => r.id === range)?.label ?? '', mono: false },
            { label: 'reps today', value: repsToday?.value ?? 0 },
            {
              label: 'milestones held',
              value: `${stonesMet}/${recognitionStones.length + memoStones.length}`,
            },
          ]}
        />
      }
      shortcuts={[{ keys: ['1', '2', '3', '4'], label: 'range' }]}
    >
      <div className="db__ranges">
        <span className="db__rangelabel">range</span>
        {RANGES.map((r, i) => (
          <button
            key={r.id}
            type="button"
            className={`btn db__range ${r.id === range ? 'is-active' : ''}`}
            onClick={() => setRange(r.id)}
          >
            <Keycap small>{i + 1}</Keycap>
            {r.label}
          </button>
        ))}
      </div>

      <div className="db__metrics">
        {metrics.map((row) => (
          <Metric key={row.id} row={row} />
        ))}
      </div>

      <div className="db__grid">
        <MilestoneTable title="Recognition milestones (typed)" stones={recognitionStones} />
        <MilestoneTable title="Tracing pace" stones={traceStones} />
        <MilestoneTable title="Full memo milestones" stones={memoStones} />
      </div>

      <SessionLog rows={today} />
    </DrillShell>
  );
}
