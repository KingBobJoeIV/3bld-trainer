/**
 * =============================================================================
 * Session summary — shared by both recognition trainers
 * =============================================================================
 *
 * What the session was worth, ranked by what to fix: the slow stickers first,
 * then the ones that were actually wrong. `R` starts another session with the
 * same config, Escape goes home.
 */

import { useCallback, useMemo } from 'react';
import {
  formatMs,
  formatPercent,
  keyboardFloor,
  meetsRecognitionGoal,
  splitSentence,
} from '../../analytics';
import { Keycap, ResultsTable, useDrillKeys, useHelp } from '../../components';
import type { ResultsRow } from '../../components';
import { navigateHome, navigate } from '../../app/router';
import { stickerToPieceName } from '../../cube';
import type { WeakCriteria } from '../../storage';
import { useSettings } from '../../storage';
import type { DrillConfig, SessionRep } from './shared';
import {
  bucketCounts,
  cardLabel,
  cubeModeLabel,
  isWeakSessionRow,
  latencyBuckets,
  missedReps,
  pieceTypeLabel,
  sessionCardStats,
  sessionWeakCutoffs,
  summarizeSession,
} from './shared';
import './recognition.css';

function Headline({ value, label, tone }: { value: string; label: string; tone?: string }) {
  return (
    <div className="recog-headline__item">
      <span className={['recog-headline__value', tone].filter(Boolean).join(' ')}>{value}</span>
      <span className="recog-headline__label">{label}</span>
    </div>
  );
}

export interface SessionSummaryProps {
  title: string;
  config: DrillConfig;
  reps: readonly SessionRep[];
  targetMs: number;
  criteria: WeakCriteria;
  /** Run the same session again. */
  onAgain: () => void;
  /** Back to the config screen. */
  onReconfigure: () => void;
  onShowStats: () => void;
}

export function SessionSummary({
  title,
  config,
  reps,
  targetMs,
  criteria,
  onAgain,
  onReconfigure,
  onShowStats,
}: SessionSummaryProps) {
  const help = useHelp();
  const settings = useSettings();
  const summary = useMemo(() => summarizeSession(reps, targetMs), [reps, targetMs]);
  // The benchmark is deliberately NOT `targetMs`: it is the fixed typed goal
  // (median ≤ 1.0s, few derivations), judged net of the keyboard floor.
  const floor = useMemo(() => keyboardFloor(settings), [settings]);
  const verdict = useMemo(
    () => meetsRecognitionGoal(reps.filter((r) => r.correct).map((r) => r.latencyMs), floor),
    [reps, floor],
  );
  const cards = useMemo(() => sessionCardStats(reps), [reps]);
  const misses = useMemo(() => missedReps(reps), [reps]);
  const buckets = useMemo(() => latencyBuckets(targetMs), [targetMs]);
  const counts = useMemo(
    () => bucketCounts(reps.map((r) => r.latencyMs), targetMs),
    [reps, targetMs],
  );

  const rows = useMemo<ResultsRow[]>(() => {
    // Weak *for this session*: when every card was slow, flag the worst of them
    // rather than the whole table.
    const cutoffs = sessionWeakCutoffs(cards, criteria);
    return cards.map((card) => ({
      key: card.key,
      label: cardLabel(card),
      sublabel: stickerToPieceName(card.letter, card.pieceType),
      count: card.count,
      meanMs: card.meanMs,
      medianMs: card.medianMs,
      p90Ms: card.p90Ms,
      accuracy: card.accuracy,
      weak: isWeakSessionRow(card, cutoffs),
    }));
  }, [cards, criteria]);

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
      }
    },
    [onAgain, onReconfigure, onShowStats],
  );

  useDrillKeys({
    onKey,
    onExit: navigateHome,
    onHelp: () => help.setOpen(true),
    enabled: !help.open,
  });

  const slowest = cards.slice(0, 5);
  const maxCount = Math.max(1, ...counts);

  return (
    <div className="page">
      <header className="page__head">
        <button type="button" className="btn btn--ghost" onClick={navigateHome}>
          ← Menu
        </button>
        <h1 className="page__title">{title} · session</h1>
        <span className="dim mono">
          {config.pieceType === 'mixed' ? 'corners + edges' : `${config.pieceType}s`}
          {cubeModeLabel(config) ? ` · ${cubeModeLabel(config)}` : ''}
        </span>
      </header>

      <section className="panel">
        <div className="recog-headline">
          <Headline value={String(summary.count)} label="cards" />
          <Headline
            value={formatPercent(summary.accuracy)}
            label="accuracy"
            tone={summary.accuracy >= criteria.minAccuracy ? 'tone-good' : 'tone-bad'}
          />
          <Headline
            value={formatMs(summary.meanMs)}
            label="mean"
            tone={summary.meanMs <= targetMs ? 'tone-good' : 'tone-bad'}
          />
          <Headline
            value={formatMs(summary.medianMs)}
            label="median"
            tone={summary.medianMs <= targetMs ? 'tone-good' : 'tone-bad'}
          />
          <Headline
            value={formatMs(summary.p90Ms)}
            label="p90"
            tone={summary.p90Ms <= targetMs ? 'tone-good' : 'tone-bad'}
          />
          <Headline value={formatMs(summary.bestMs)} label="best" />
          <Headline
            value={formatPercent(summary.underTargetRate)}
            label={`under ${formatMs(targetMs)}`}
          />
        </div>
      </section>

      {reps.length > 0 ? (
        <section className="panel">
          <h2 className="panel__title">
            Against the benchmark
            <span className={`recog-band recog-band--${verdict.band.id}`}>{verdict.band.label}</span>
          </h2>
          <p className="panel__note">
            {verdict.verdict}{' '}
            {verdict.enoughData ? (
              <>
                Median <b>{formatMs(verdict.medianMs)}</b> typed against the 1.0s goal, with{' '}
                <b>{formatPercent(verdict.derivations)}</b> of reps past 1.5s (the line past which
                an answer was worked out rather than recalled).
              </>
            ) : null}
          </p>
          <p className="panel__note dim">
            {splitSentence(verdict.medianMs, floor)}. On the cube you pay only the first part —
            the letter arrives and you carry on tracing, with no key to find.
            {floor.measured ? null : (
              <>
                {' '}
                <button
                  type="button"
                  className="btn btn--ghost"
                  onClick={() => navigate('/keyboard-floor')}
                >
                  Measure your floor
                </button>
              </>
            )}
          </p>
        </section>
      ) : null}

      {reps.length > 0 ? (
        <section className="panel">
          <h2 className="panel__title">Where the time went</h2>
          <div className="recog-buckets">
            {buckets.map((bucket, i) => (
              <div className="recog-bucket" key={bucket.key}>
                <span>{bucket.label}</span>
                <span className="recog-bucket__bar">
                  <span
                    className="recog-bucket__fill"
                    style={{ width: `${(counts[i] / maxCount) * 100}%` }}
                  />
                </span>
                <span>{counts[i]}</span>
              </div>
            ))}
          </div>
        </section>
      ) : null}

      <section className="panel">
        <h2 className="panel__title">Every sticker this session</h2>
        <ResultsTable
          rows={rows}
          sortBy="meanMs"
          headings={{
            label: 'sticker',
            count: 'n',
            meanMs: 'mean',
            medianMs: 'median',
            p90Ms: 'p90',
            accuracy: 'acc',
          }}
          emptyMessage="No cards were answered."
        />
      </section>

      <div className="recog-tables">
        <section className="panel">
          <h2 className="panel__title">Slowest</h2>
          {slowest.length === 0 ? (
            <p className="panel__note">Nothing yet.</p>
          ) : (
            <div className="recog-misses">
              {slowest.map((card) => (
                <span className="recog-miss" key={card.key}>
                  <strong>{card.letter}</strong> {pieceTypeLabel(card.pieceType)} ·{' '}
                  {formatMs(card.meanMs)}
                </span>
              ))}
            </div>
          )}
        </section>

        <section className="panel">
          <h2 className="panel__title">Missed</h2>
          {misses.length === 0 ? (
            <p className="panel__note tone-good">Nothing missed. </p>
          ) : (
            <div className="recog-misses">
              {misses.map((miss, i) => (
                <span className="recog-miss" key={`${miss.letter}${miss.pieceType}${i}`}>
                  <strong>{miss.letter}</strong> {pieceTypeLabel(miss.pieceType)}
                  {miss.answerLetter ? ` → ${miss.answerLetter}` : ' → –'}
                  {miss.answerPieceType ? ` (${pieceTypeLabel(miss.answerPieceType)})` : ''}
                </span>
              ))}
            </div>
          )}
        </section>
      </div>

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

export default SessionSummary;
