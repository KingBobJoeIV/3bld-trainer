/**
 * =============================================================================
 * Snap session summary
 * =============================================================================
 *
 * Led by the snap rate, because that is the only number here that cannot be
 * satisfied by deduction. Accuracy and median latency are shown underneath —
 * they are real, but a session can look fine on both while every answer was
 * worked out rather than recognised, which is precisely the failure this drill
 * is built to expose.
 *
 * The per-sticker table is sorted by snap rate ascending: the letters you had
 * to think about are the top rows, and they are the ones to take back to a
 * recognition drill.
 */

import { useCallback, useMemo } from 'react';
import { formatMs, formatPercent } from '../../analytics';
import { Keycap, ResultsTable, useDrillKeys, useHelp } from '../../components';
import type { ResultsRow } from '../../components';
import { navigate, navigateHome } from '../../app/router';
import { stickerToPieceName } from '../../cube';
import { pieceTypeLabel } from '../StickerRecognition/shared';
import type { SnapConfig, SnapRep } from './snap';
import { isWeakSnapRow, snapCardStats, summarizeSnap, worstSnapCards } from './snap';
import './snap.css';

function Headline({
  value,
  label,
  tone,
  big,
  title,
}: {
  value: string;
  label: string;
  tone?: string;
  big?: boolean;
  title?: string;
}) {
  return (
    <div className={['recog-headline__item', big ? 'snap-headline--big' : ''].join(' ')} title={title}>
      <span className={['recog-headline__value', tone].filter(Boolean).join(' ')}>{value}</span>
      <span className="recog-headline__label">{label}</span>
    </div>
  );
}

export interface SnapSummaryProps {
  config: SnapConfig;
  reps: readonly SnapRep[];
  falseStarts: number;
  onAgain: () => void;
  onReconfigure: () => void;
  onShowStats: () => void;
}

export function SnapSummary({
  config,
  reps,
  falseStarts,
  onAgain,
  onReconfigure,
  onShowStats,
}: SnapSummaryProps) {
  const help = useHelp();
  const summary = useMemo(() => summarizeSnap(reps), [reps]);
  const cards = useMemo(() => snapCardStats(reps), [reps]);
  const worst = useMemo(() => worstSnapCards(reps), [reps]);

  const rows = useMemo<ResultsRow[]>(
    () =>
      cards.map((row) => ({
        key: row.key,
        label: `${row.letter} · ${pieceTypeLabel(row.pieceType)}`,
        sublabel: stickerToPieceName(row.letter, row.pieceType),
        count: row.count,
        // `accuracy` is the table's percentage column, so it carries the snap
        // rate here — the share of this sticker's cards that were actually
        // recognised, which is what the table is for.
        accuracy: row.snapRate,
        meanMs: row.medianMs,
        weak: isWeakSnapRow(row),
        extra: (
          <span className="mono dim recog-extra">
            {row.misses > 0 ? `✗${row.misses}` : '·'}
          </span>
        ),
      })),
    [cards],
  );

  /** Take the letters you did not snap straight into a focused drill. */
  const drillWorst = useCallback(() => {
    const letters = [...new Set(worst.map((row) => row.letter))].join('');
    if (letters === '') return;
    navigate('/sticker-recognition', { type: config.pieceType, letters, count: 30 });
  }, [config.pieceType, worst]);

  const onKey = useCallback(
    (event: KeyboardEvent) => {
      if (event.key === 'r' || event.key === 'R') {
        event.preventDefault();
        onAgain();
        return;
      }
      if (event.key === 'c' || event.key === 'C') {
        event.preventDefault();
        onReconfigure();
        return;
      }
      if (event.key === 's' || event.key === 'S') {
        event.preventDefault();
        onShowStats();
        return;
      }
      if ((event.key === 'd' || event.key === 'D') && worst.length > 0) {
        event.preventDefault();
        drillWorst();
      }
    },
    [drillWorst, onAgain, onReconfigure, onShowStats, worst.length],
  );

  useDrillKeys({
    onKey,
    onExit: navigateHome,
    onHelp: () => help.setOpen(true),
    enabled: !help.open,
  });

  const tiers = [
    { key: 'snap', label: 'snap', count: summary.snaps, tone: 'tone-good' },
    { key: 'hesitant', label: 'too slow', count: summary.hesitant, tone: 'tone-warn' },
    { key: 'miss', label: 'wrong', count: summary.misses, tone: 'tone-bad' },
    { key: 'timeout', label: 'no answer', count: summary.timeouts, tone: 'tone-bad' },
  ];
  const maxTier = Math.max(1, ...tiers.map((t) => t.count));

  return (
    <div className="page">
      <header className="page__head">
        <button type="button" className="btn btn--ghost" onClick={navigateHome}>
          ← Menu
        </button>
        <h1 className="page__title">Snap recognition · session</h1>
        <span className="dim mono">
          {config.pieceType === 'mixed' ? 'corners + edges' : `${config.pieceType}s`} ·{' '}
          {config.input === 'voice' ? 'voice' : 'keyboard'}
        </span>
      </header>

      <section className="panel">
        <div className="recog-headline">
          <Headline
            value={formatPercent(summary.snapRate)}
            label={`snapped (≤ ${formatMs(config.snapMs)})`}
            tone={
              summary.snapRate >= 0.8
                ? 'tone-good'
                : summary.snapRate >= 0.5
                  ? 'tone-warn'
                  : 'tone-bad'
            }
            big
            title="Correct AND instant, over every card. The only outcome that means you knew it."
          />
          <Headline value={String(summary.count)} label="cards" />
          <Headline
            value={formatPercent(summary.accuracy)}
            label="correct eventually"
            title="Includes the answers that were too slow to count as recognition."
          />
          <Headline
            value={formatMs(summary.medianMs)}
            label="median response"
            tone={summary.medianMs <= config.snapMs ? 'tone-good' : 'tone-bad'}
          />
          <Headline
            value={formatMs(summary.medianSnapMs)}
            label="median when snapped"
            title="How fast you are on the stickers you actually know."
          />
          <Headline value={formatMs(summary.bestMs)} label="best" />
          {falseStarts > 0 ? (
            <Headline
              value={String(falseStarts)}
              label="answered too early"
              tone="tone-warn"
              title="Keys pressed before the sticker was on screen. Those rounds were thrown away, not scored."
            />
          ) : null}
        </div>
      </section>

      <section className="panel">
        <h2 className="panel__title">How the cards landed</h2>
        <div className="recog-buckets snap-tiers">
          {tiers.map((tier) => (
            <div className="recog-bucket" key={tier.key}>
              <span className={tier.tone}>{tier.label}</span>
              <span className="recog-bucket__bar">
                <span
                  className={`recog-bucket__fill snap-fill--${tier.key}`}
                  style={{ width: `${(tier.count / maxTier) * 100}%` }}
                />
              </span>
              <span>{tier.count}</span>
            </div>
          ))}
        </div>
        <p className="panel__note">
          “Too slow” is the row that matters while you are learning this: those are the stickers you
          can produce but have not associated. They are what the next session should be made of.
        </p>
      </section>

      <section className="panel">
        <h2 className="panel__title">Every sticker this session</h2>
        <ResultsTable
          rows={rows}
          sortBy="accuracy"
          descending={false}
          headings={{
            label: 'sticker',
            count: 'cards',
            meanMs: 'median',
            accuracy: 'snap rate',
            extra: '',
          }}
          weakLabel="← drill"
          emptyMessage="No cards were answered."
        />
      </section>

      {worst.length > 0 ? (
        <section className="panel">
          <h2 className="panel__title">Not associated yet</h2>
          <div className="recog-misses">
            {worst.map((row) => (
              <span className="recog-miss" key={row.key}>
                <strong>{row.letter}</strong> {pieceTypeLabel(row.pieceType)} ·{' '}
                {formatPercent(row.snapRate)} snapped
                {row.misses > 0 ? ` · ${row.misses} wrong` : ''}
              </span>
            ))}
          </div>
          <div className="recog-start">
            <button type="button" className="btn" onClick={drillWorst}>
              Drill these in sticker recognition <Keycap small>D</Keycap>
            </button>
            <span className="dim">Self-paced, with the answer shown when you miss.</span>
          </div>
        </section>
      ) : null}

      <div className="recog-start">
        <button type="button" className="btn btn--primary" onClick={onAgain}>
          Again <Keycap small>R</Keycap>
        </button>
        <button type="button" className="btn" onClick={onReconfigure}>
          Change setup <Keycap small>C</Keycap>
        </button>
        <button type="button" className="btn btn--ghost" onClick={onShowStats}>
          All-time stats <Keycap small>S</Keycap>
        </button>
        <span className="dim">
          <Keycap small>Esc</Keycap> menu
        </span>
      </div>
    </div>
  );
}

export default SnapSummary;
