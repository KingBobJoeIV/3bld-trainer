/**
 * =============================================================================
 * One letter, in full — the drill-down behind a row of the all-time stats
 * =============================================================================
 *
 * Everything the aggregate table has to flatten away: the whole latency trend
 * rep by rep and day by day, mean/median/p90 over both lifetime and the recent
 * window, whether the letter is getting faster or slower, and exactly which
 * letters it gets confused with.
 *
 * Pure presentation — it receives the already-filtered logs and derives the
 * rest with the shared analytics helpers.
 */

import { useMemo } from 'react';
import { compareWindows, formatMs, formatPercent, movingAverage, movingSeries } from '../../analytics';
import type { LetterStats } from '../../analytics';
import { Sparkline } from '../../components';
import type { PieceType, SpeffzLetter } from '../../cube';
import { stickerToPieceName } from '../../cube';
import type { RecognitionLog } from '../../storage';
import './recognition.css';

/** Longest run of individual reps the per-attempt trend draws. */
const TREND_REPS = 60;
/** Smoothing window for the per-attempt trend line. */
const SMOOTHING = 5;

function Stat({
  label,
  value,
  tone,
  hint,
}: {
  label: string;
  value: string;
  tone?: string;
  hint?: string;
}) {
  return (
    <div className="recog-detail__stat" title={hint}>
      <span className={['recog-detail__value', tone].filter(Boolean).join(' ')}>{value}</span>
      <span className="recog-detail__label">{label}</span>
    </div>
  );
}

export interface LetterDetailProps {
  letter: SpeffzLetter;
  pieceType: PieceType;
  /** Every rep of this letter for this piece type and drill, chronological. */
  reps: readonly RecognitionLog[];
  /** The aggregate row this panel was opened from. */
  stats: LetterStats;
  /** How many trailing reps count as "recent" (the weakness window). */
  recentWindow: number;
  /** Per-rep goal, for the good/bad colouring. */
  targetMs: number;
  /** True when the letter is currently flagged weak. */
  weak: boolean;
  onDrill: () => void;
  onClose: () => void;
}

export function LetterDetail({
  letter,
  pieceType,
  reps,
  stats,
  recentWindow,
  targetMs,
  weak,
  onDrill,
  onClose,
}: LetterDetailProps) {
  const view = useMemo(() => {
    const latencies = reps.map((r) => r.latencyMs);
    const attemptSeries = latencies.slice(Math.max(0, latencies.length - TREND_REPS));
    const daily = movingSeries(reps, (r) => r.latencyMs, 'day');
    const trend = compareWindows(latencies, recentWindow);

    // What this letter actually gets called instead, worst offender first.
    const confusions = new Map<string, number>();
    for (const rep of reps) {
      if (rep.correct) continue;
      const answer = rep.answerLetter?.trim().toUpperCase() || '?';
      confusions.set(answer, (confusions.get(answer) ?? 0) + 1);
    }

    return {
      attemptSeries,
      smoothed: movingAverage(attemptSeries, SMOOTHING),
      daily,
      dailyMeans: daily.map((d) => d.value),
      trend,
      bestMs: latencies.length === 0 ? 0 : Math.min(...latencies),
      confusions: [...confusions.entries()].sort((a, b) => b[1] - a[1]),
      misses: reps.filter((r) => !r.correct).length,
    };
  }, [recentWindow, reps]);

  const tone = (ms: number) => (ms <= targetMs ? 'tone-good' : 'tone-bad');
  const improving = view.trend.delta < 0;

  return (
    <section className="panel recog-detail">
      <div className="recog-detail__head">
        <h2 className="panel__title">
          <span className="mono">{letter}</span> · {stickerToPieceName(letter, pieceType)} ·{' '}
          {pieceType}
          {weak ? <span className="recog-detail__flag"> weak</span> : null}
        </h2>
        <div className="recog-start">
          <button type="button" className="btn" onClick={onDrill}>
            Drill {letter}
          </button>
          <button type="button" className="btn btn--ghost" onClick={onClose}>
            Close
          </button>
        </div>
      </div>

      <div className="recog-detail__stats">
        <Stat label="reps" value={String(stats.count)} />
        <Stat label="mean" value={formatMs(stats.meanMs)} tone={tone(stats.meanMs)} />
        <Stat label="median" value={formatMs(stats.medianMs)} tone={tone(stats.medianMs)} />
        <Stat
          label="p90"
          value={formatMs(stats.p90Ms)}
          tone={tone(stats.p90Ms)}
          hint="9 reps in 10 land under this — the bad-case recognition, not the lucky one."
        />
        <Stat label="best" value={formatMs(view.bestMs)} />
        <Stat
          label="accuracy"
          value={formatPercent(stats.accuracy)}
          tone={stats.accuracy >= 1 ? 'tone-good' : 'tone-bad'}
          hint={`${view.misses} wrong of ${stats.count}`}
        />
      </div>

      <h3 className="recog-detail__subtitle">Last {recentWindow} reps</h3>
      <div className="recog-detail__stats">
        <Stat label="mean" value={formatMs(stats.recentMeanMs)} tone={tone(stats.recentMeanMs)} />
        <Stat
          label="median"
          value={formatMs(stats.recentMedianMs)}
          tone={tone(stats.recentMedianMs)}
        />
        <Stat label="p90" value={formatMs(stats.recentP90Ms)} tone={tone(stats.recentP90Ms)} />
        <Stat
          label="accuracy"
          value={formatPercent(stats.recentAccuracy)}
          tone={stats.recentAccuracy >= 1 ? 'tone-good' : 'tone-bad'}
          hint={`${stats.recentMisses} wrong of ${stats.recentCount}`}
        />
        <Stat
          label="vs previous"
          value={
            view.trend.comparable
              ? `${view.trend.delta <= 0 ? '−' : '+'}${formatMs(Math.abs(view.trend.delta))}`
              : '–'
          }
          tone={view.trend.comparable ? (improving ? 'tone-good' : 'tone-bad') : undefined}
          hint={
            view.trend.comparable
              ? `${formatMs(view.trend.recent)} now against ${formatMs(view.trend.previous)} over the ${recentWindow} reps before these`
              : `needs ${recentWindow * 2} reps to compare two windows`
          }
        />
      </div>

      <div className="recog-detail__charts">
        <div className="recog-detail__chart">
          <span className="recog-detail__label">
            per rep · last {view.attemptSeries.length}
            {view.attemptSeries.length > SMOOTHING ? ` · ${SMOOTHING}-rep average` : ''}
          </span>
          {view.attemptSeries.length > 1 ? (
            <Sparkline
              values={
                view.attemptSeries.length > SMOOTHING ? view.smoothed : view.attemptSeries
              }
              width={320}
              height={56}
              fill
              goodDirection="down"
              label={`${letter} latency per rep`}
            />
          ) : (
            <span className="dim">one rep so far — no trend yet</span>
          )}
        </div>

        <div className="recog-detail__chart">
          <span className="recog-detail__label">
            per day · {view.daily.length} {view.daily.length === 1 ? 'day' : 'days'}
          </span>
          {view.daily.length > 1 ? (
            <Sparkline
              values={view.dailyMeans}
              width={320}
              height={56}
              fill
              goodDirection="down"
              label={`${letter} mean latency per day`}
            />
          ) : (
            <span className="dim">drilled on one day so far</span>
          )}
          {view.daily.length > 1 ? (
            <span className="dim mono recog-detail__range">
              {view.daily[0].key} {formatMs(view.daily[0].value)} →{' '}
              {view.daily[view.daily.length - 1].key}{' '}
              {formatMs(view.daily[view.daily.length - 1].value)}
            </span>
          ) : null}
        </div>
      </div>

      {view.confusions.length > 0 ? (
        <p className="panel__note">
          Called it{' '}
          {view.confusions.map(([answer, n], i) => (
            <span key={answer}>
              {i > 0 ? ', ' : ''}
              <span className="mono">{answer}</span>
              {n > 1 ? ` ×${n}` : ''}
            </span>
          ))}{' '}
          instead.
        </p>
      ) : null}

      {stats.count >= 2 && stats.p90Ms > stats.medianMs * 2 ? (
        <p className="panel__note dim">
          p90 is more than twice the median: this letter is fine most of the time and occasionally
          stalls. That is a recall problem on a few specific stickers, not raw speed.
        </p>
      ) : null}
    </section>
  );
}

export default LetterDetail;
