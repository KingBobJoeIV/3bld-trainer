/**
 * =============================================================================
 * No-derivation session summary
 * =============================================================================
 *
 * Led by the DIRECT RECALL RATE, and by nothing else. Accuracy is not shown as
 * a headline on purpose: a session where every card was worked out inside the
 * deadline would score 100% accurate and would mean the drill had failed.
 *
 * The breakdown underneath is the readout the whole design is for:
 *
 *     47%  automatic  (< 1.0s)
 *     31%  recalled   (< deadline)
 *     15%  derived    (passed or timed out)
 *      5%  wrong      (a confusion, not a gap)
 *      2%  discarded  (typos — excluded from everything above)
 *
 * Milestones are 80% → 90% → 95% direct. Latency comes after that, not before.
 */

import { useCallback, useMemo } from 'react';
import { formatMs, formatPercent } from '../../analytics';
import { Keycap, ResultsTable, useDrillKeys, useHelp } from '../../components';
import type { ResultsRow } from '../../components';
import { navigate, navigateHome } from '../../app/router';
import { stickerToPieceName } from '../../cube';
import { pieceTypeLabel } from '../StickerRecognition/shared';
import type { NoDerivationConfig, RecallRep } from './noDerivation';
import {
  isWeakRecallRow,
  nextMilestone,
  recallCardStats,
  summarizeRecall,
  worstRecallCards,
} from './noDerivation';
import './noDerivation.css';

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
    <div className={['recog-headline__item', big ? 'nod-headline--big' : ''].join(' ')} title={title}>
      <span className={['recog-headline__value', tone].filter(Boolean).join(' ')}>{value}</span>
      <span className="recog-headline__label">{label}</span>
    </div>
  );
}

export interface NoDerivationSummaryProps {
  config: NoDerivationConfig;
  reps: readonly RecallRep[];
  /** Reps the user discarded as typos. Excluded from everything else here. */
  typos: number;
  onAgain: () => void;
  onReconfigure: () => void;
  onShowStats: () => void;
}

export function NoDerivationSummary({
  config,
  reps,
  typos,
  onAgain,
  onReconfigure,
  onShowStats,
}: NoDerivationSummaryProps) {
  const help = useHelp();
  const summary = useMemo(() => summarizeRecall(reps), [reps]);
  const cards = useMemo(() => recallCardStats(reps), [reps]);
  const worst = useMemo(() => worstRecallCards(reps), [reps]);
  const milestone = nextMilestone(summary.directRate);

  const rows = useMemo<ResultsRow[]>(
    () =>
      cards.map((row) => ({
        key: row.key,
        label: `${row.letter} · ${pieceTypeLabel(row.pieceType)}`,
        sublabel: stickerToPieceName(row.letter, row.pieceType),
        count: row.count,
        // The table's percentage column carries the direct-recall rate here —
        // the share of this sticker's cards whose letter simply arrived.
        accuracy: row.directRate,
        meanMs: row.medianDirectMs,
        weak: isWeakRecallRow(row),
        extra: (
          <span className="mono dim recog-extra">
            {row.wrong > 0 ? `✗${row.wrong}` : ''}
            {row.wrong > 0 && row.passes + row.timeouts > 0 ? ' ' : ''}
            {row.passes + row.timeouts > 0 ? `?${row.passes + row.timeouts}` : ''}
            {row.wrong === 0 && row.passes + row.timeouts === 0 ? '·' : ''}
          </span>
        ),
      })),
    [cards],
  );

  /** Take the stickers that are not associated yet into a self-paced drill. */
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
    {
      key: 'instant',
      label: `automatic ≤ ${formatMs(config.instantMs, 1)}`,
      count: summary.instant,
      tone: 'tone-good',
    },
    {
      key: 'direct',
      label: `recalled ≤ ${formatMs(config.deadlineMs, 1)}`,
      count: summary.direct,
      tone: 'tone-good',
    },
    { key: 'pass', label: 'passed', count: summary.passes, tone: 'tone-warn' },
    { key: 'timeout', label: 'timed out', count: summary.timeouts, tone: 'tone-warn' },
    { key: 'wrong', label: 'wrong', count: summary.wrong, tone: 'tone-bad' },
  ];
  const maxTier = Math.max(1, ...tiers.map((t) => t.count));

  return (
    <div className="page">
      <header className="page__head">
        <button type="button" className="btn btn--ghost" onClick={navigateHome}>
          ← Menu
        </button>
        <h1 className="page__title">No derivation · set</h1>
        <span className="dim mono">
          {config.pieceType === 'mixed' ? 'corners + edges' : `${config.pieceType}s`} ·{' '}
          {summary.count} cards
        </span>
      </header>

      <section className="panel">
        <div className="recog-headline">
          <Headline
            value={formatPercent(summary.directRate)}
            label="directly recalled"
            tone={
              summary.directRate >= 0.9
                ? 'tone-good'
                : summary.directRate >= 0.7
                  ? 'tone-warn'
                  : 'tone-bad'
            }
            big
            title="The letter arrived on its own, inside the deadline. The only number that matters here."
          />
          <Headline
            value={formatPercent(summary.instantRate)}
            label={`automatic (≤ ${formatMs(config.instantMs, 1)})`}
            title="The share that were not merely recalled but immediate."
          />
          <Headline
            value={formatPercent(summary.derivationRate)}
            label="passed or timed out"
            tone="tone-warn"
            title="Stickers still on the slow path. These are not mistakes — they are the work list."
          />
          <Headline
            value={formatPercent(summary.wrongRate)}
            label="wrong association"
            tone={summary.wrong === 0 ? 'tone-good' : 'tone-bad'}
            title="A letter you believed and got wrong. Different problem from a gap: it needs contrast drilling."
          />
          {/* Both are over direct recalls only, so with none there is no number
              to show — `formatMs(0)` would print a flattering "0.00s". */}
          <Headline
            value={summary.recalled === 0 ? '–' : formatMs(summary.medianDirectMs)}
            label="median when recalled"
            title="Latency over direct recalls only. Timeouts and passes are excluded — they are not measurements of recall speed."
          />
          <Headline
            value={summary.recalled === 0 ? '–' : formatMs(summary.bestMs)}
            label="best"
          />
          {typos > 0 ? (
            <Headline
              value={String(typos)}
              label="discarded as typos"
              tone="tone-muted"
              title="Deleted outright, not counted anywhere above — keyboard noise is not learning data."
            />
          ) : null}
        </div>

        <p className="panel__note nod-milestone">
          {summary.count === 0 ? (
            'No cards were scored.'
          ) : milestone === null ? (
            <>
              Past <strong>95%</strong> direct. The lookup is in fast memory — now start squeezing
              the latency: drop the automatic threshold a notch and work toward 0.5–0.7s.
            </>
          ) : (
            <>
              Next milestone: <strong>{formatPercent(milestone)}</strong> directly recalled. You are
              at <strong>{formatPercent(summary.directRate)}</strong> — over a set this size that is{' '}
              <strong>
                {Math.max(1, Math.ceil(milestone * summary.count) - summary.recalled)}
              </strong>{' '}
              more cards that would have to land on their own. Scrambled cubes are worth adding once
              this is past 90%.
            </>
          )}
        </p>
      </section>

      <section className="panel">
        <h2 className="panel__title">How the cards landed</h2>
        <div className="recog-buckets nod-tiers">
          {tiers.map((tier) => (
            <div className="recog-bucket" key={tier.key}>
              <span className={tier.tone}>{tier.label}</span>
              <span className="recog-bucket__bar">
                <span
                  className={`recog-bucket__fill nod-fill--${tier.key}`}
                  style={{ width: `${(tier.count / maxTier) * 100}%` }}
                />
              </span>
              <span>{tier.count}</span>
            </div>
          ))}
        </div>
        <p className="panel__note">
          “Passed” is the healthy row — it is you refusing to derive. What it measures is how much of
          the alphabet is still in slow memory, and it is the row that should fall first. “Wrong” is
          a different animal: those letters are confused with something, and they want a session of
          just them plus whatever they get confused with.
        </p>
      </section>

      <section className="panel">
        <h2 className="panel__title">Every sticker this set</h2>
        <ResultsTable
          rows={rows}
          sortBy="accuracy"
          descending={false}
          headings={{
            label: 'sticker',
            count: 'cards',
            meanMs: 'median',
            accuracy: 'direct',
            extra: '✗ / ?',
          }}
          weakLabel="← drill"
          emptyMessage="No cards were scored."
        />
      </section>

      {worst.length > 0 ? (
        <section className="panel">
          <h2 className="panel__title">Still on the slow path</h2>
          <div className="recog-misses">
            {worst.map((row) => (
              <span className="recog-miss" key={row.key}>
                <strong>{row.letter}</strong> {pieceTypeLabel(row.pieceType)} ·{' '}
                {formatPercent(row.directRate)} direct
                {row.wrong > 0 ? ` · ${row.wrong} wrong` : ''}
                {row.passes + row.timeouts > 0 ? ` · ${row.passes + row.timeouts} derived` : ''}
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
          Another set <Keycap small>R</Keycap>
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

export default NoDerivationSummary;
