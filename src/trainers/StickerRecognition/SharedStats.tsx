/**
 * =============================================================================
 * All-time recognition stats — shared by both recognition trainers
 * =============================================================================
 *
 * The "A: 0.31s 100% / N: 1.37s 82% ← weak" view, per piece type, for one
 * recognition mode. Live: it re-renders as reps land.
 *
 * Every weak table also offers a one-click drill of exactly those letters, via
 * the router's query contract (`?type=corner&weak=1`), so the loop from
 * "these are slow" to "drilling them" is a single keystroke.
 */

import { useCallback, useMemo, useState } from 'react';
import {
  formatMs,
  formatPercent,
  keyboardFloor,
  mean,
  meetsRecognitionGoal,
  perLetterStats,
  splitSentence,
  weakLetterReport,
} from '../../analytics';
import type { LetterStats } from '../../analytics';
import { Keycap, ResultsTable, useDrillKeys, useHelp } from '../../components';
import type { ResultsRow } from '../../components';
import { navigate, navigateHome } from '../../app/router';
import type { PieceType, SpeffzLetter } from '../../cube';
import { stickerToPieceName } from '../../cube';
import type { RecognitionMode } from '../../storage';
import { useRecognitionLogs, useSettings } from '../../storage';
import { LetterDetail } from './LetterDetail';
import './recognition.css';

function StatsTable({
  pieceType,
  mode,
  onDrillWeak,
  onDrillLetter,
}: {
  pieceType: PieceType;
  mode: RecognitionMode;
  onDrillWeak: (pieceType: PieceType, letters: SpeffzLetter[]) => void;
  onDrillLetter: (pieceType: PieceType, letter: SpeffzLetter) => void;
}) {
  const logs = useRecognitionLogs();
  const settings = useSettings();
  const criteria = settings.weakCriteria;
  const [openLetter, setOpenLetter] = useState<SpeffzLetter | null>(null);

  const { rows, stats, weakSet, weak, cutoffs, total, meanMs, accuracy } = useMemo(() => {
    const perLetter = perLetterStats(logs, {
      mode,
      pieceType,
      recentWindow: criteria.recentWindow,
    });
    const report = weakLetterReport(perLetter, criteria);
    const weakList = report.letters;
    const flagged = new Set(weakList);

    const entries = [...perLetter.entries()].sort(([a], [b]) => a.localeCompare(b));
    const built: ResultsRow[] = entries.map(([letter, s]: [SpeffzLetter, LetterStats]) => ({
      key: letter,
      label: letter,
      sublabel: stickerToPieceName(letter, pieceType),
      count: s.count,
      meanMs: s.meanMs,
      medianMs: s.medianMs,
      p90Ms: s.p90Ms,
      accuracy: s.accuracy,
      weak: flagged.has(letter),
      onClick: () => setOpenLetter((current) => (current === letter ? null : letter)),
      extra: (
        <span
          className="mono dim recog-extra"
          title={`Last ${s.recentCount} reps: mean ${formatMs(s.recentMeanMs)}, median ${formatMs(s.recentMedianMs)}, p90 ${formatMs(s.recentP90Ms)}, ${s.recentMisses} wrong`}
        >
          ↻{formatMs(s.recentMeanMs)}
          {s.recentMisses > 0 ? ` ✗${s.recentMisses}` : ''}
        </span>
      ),
    }));

    const counts = entries.reduce((sum, [, s]) => sum + s.count, 0);
    return {
      rows: built,
      stats: perLetter,
      weakSet: flagged,
      weak: weakList,
      cutoffs: report.cutoffs,
      total: counts,
      meanMs: mean(entries.flatMap(([, s]) => Array(s.count).fill(s.meanMs) as number[])),
      accuracy:
        counts === 0
          ? 1
          : entries.reduce((sum, [, s]) => sum + s.accuracy * s.count, 0) / counts,
    };
  }, [criteria, logs, mode, pieceType]);

  // Every rep of the open letter, chronological — the detail panel's raw data.
  const letterReps = useMemo(
    () =>
      openLetter === null
        ? []
        : logs.filter(
            (l) => l.letter === openLetter && l.pieceType === pieceType && l.mode === mode,
          ),
    [logs, mode, openLetter, pieceType],
  );

  return (
    <section className="panel">
      <h2 className="panel__title">
        {pieceType === 'corner' ? 'Corners' : 'Edges'} · {total} reps
      </h2>
      <p className="panel__note mono">
        mean {formatMs(meanMs)} · accuracy {formatPercent(accuracy)} · {weak.length} weak
      </p>
      <p className="panel__note">
        weak = slower than {formatMs(cutoffs.maxAvgLatencyMs)} or under{' '}
        {formatPercent(cutoffs.minAccuracy)} over the last {criteria.recentWindow}
        {cutoffs.adjusted
          ? ` — your weakest ${formatPercent(criteria.weakestFraction)} right now, not a fixed target`
          : ''}
        . Click a letter for its trend.
      </p>
      <ResultsTable
        rows={rows}
        sortBy="meanMs"
        headings={{
          label: 'letter',
          count: 'reps',
          meanMs: 'mean',
          medianMs: 'median',
          p90Ms: 'p90',
          accuracy: 'acc',
          extra: '',
        }}
        emptyMessage={`No ${pieceType} reps in this drill yet.`}
      />
      {openLetter !== null && stats.has(openLetter) ? (
        <LetterDetail
          letter={openLetter}
          pieceType={pieceType}
          reps={letterReps}
          stats={stats.get(openLetter)!}
          recentWindow={criteria.recentWindow}
          targetMs={settings.recognitionTargetMs}
          weak={weakSet.has(openLetter)}
          onDrill={() => onDrillLetter(pieceType, openLetter)}
          onClose={() => setOpenLetter(null)}
        />
      ) : null}
      {weak.length > 0 ? (
        <div className="recog-start">
          <button
            type="button"
            className="btn"
            onClick={() => onDrillWeak(pieceType, weak)}
            title={weak.join(' ')}
          >
            Drill these {weak.length} weak {pieceType}s
          </button>
          <span className="mono dim">{weak.join(' ')}</span>
        </div>
      ) : null}
    </section>
  );
}

export interface StatsViewProps {
  title: string;
  mode: RecognitionMode;
  /** Route path of the trainer, for the weak-letter deep links. */
  path: string;
  onBack: () => void;
}

/**
 * Where all these reps put you against the benchmark: median under 1.0s typed,
 * with very few reps past 1.5s. Lifetime rather than per session, because
 * twenty reps is the point at which a median is worth reading at all.
 */
function BenchmarkPanel({ mode }: { mode: RecognitionMode }) {
  const logs = useRecognitionLogs();
  const settings = useSettings();
  const floor = keyboardFloor(settings);
  const verdict = useMemo(
    () =>
      meetsRecognitionGoal(
        logs.filter((l) => l.mode === mode && l.correct).map((l) => l.latencyMs),
        floor,
      ),
    [logs, mode, floor],
  );

  return (
    <section className="panel">
      <h2 className="panel__title">
        Against the benchmark
        <span className={`recog-band recog-band--${verdict.band.id}`}>{verdict.band.label}</span>
      </h2>
      <p className="panel__note">
        {verdict.verdict}
        {verdict.enoughData ? (
          <>
            {' '}
            Median <b>{formatMs(verdict.medianMs)}</b> typed against the 1.0s goal, with{' '}
            <b>{formatPercent(verdict.derivations)}</b> of reps past 1.5s.
          </>
        ) : null}
      </p>
      <p className="panel__note dim">
        {splitSentence(verdict.medianMs, floor)}.{' '}
        {floor.measured
          ? 'Only the first part is paid on the cube.'
          : 'That floor is assumed — measure it at #/keyboard-floor and this split becomes yours.'}
      </p>
    </section>
  );
}

export function StatsView({ title, mode, path, onBack }: StatsViewProps) {
  const help = useHelp();

  const drillWeak = useCallback(
    (pieceType: PieceType) => {
      navigate(path, { type: pieceType, weak: '1' });
    },
    [path],
  );

  const drillLetter = useCallback(
    (pieceType: PieceType, letter: SpeffzLetter) => {
      navigate(path, { type: pieceType, letters: letter, count: 20 });
    },
    [path],
  );

  const onKey = useCallback(
    (event: KeyboardEvent) => {
      if (event.key === 's' || event.key === 'S' || event.key === 'Backspace') {
        event.preventDefault();
        onBack();
      }
    },
    [onBack],
  );

  useDrillKeys({ onKey, onExit: onBack, onHelp: () => help.setOpen(true), enabled: !help.open });

  return (
    <div className="page">
      <header className="page__head">
        <button type="button" className="btn btn--ghost" onClick={onBack}>
          ← Setup
        </button>
        <h1 className="page__title">{title} · all time</h1>
        <button type="button" className="btn btn--ghost" onClick={navigateHome}>
          Menu
        </button>
      </header>

      <p className="panel__note">
        Every rep of this drill, per letter and piece type. A row is flagged weak when its recent
        accuracy or its recent average latency crosses the cutoffs shown under each table — which,
        with relative weakness on, follow your current times so the list stays the letters worth
        drilling next rather than every letter you have.
      </p>

      <BenchmarkPanel mode={mode} />

      <div className="recog-tables">
        <StatsTable
          pieceType="corner"
          mode={mode}
          onDrillWeak={drillWeak}
          onDrillLetter={drillLetter}
        />
        <StatsTable
          pieceType="edge"
          mode={mode}
          onDrillWeak={drillWeak}
          onDrillLetter={drillLetter}
        />
      </div>

      <div className="recog-start">
        <span className="dim">
          <Keycap small>S</Keycap> or <Keycap small>Esc</Keycap> back to setup
        </span>
      </div>
    </div>
  );
}

export default StatsView;
