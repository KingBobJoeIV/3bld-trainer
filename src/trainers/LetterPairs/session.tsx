/**
 * Session bookkeeping shared by every pair drill: the rep list, the stat-bar
 * items, and the end-of-session breakdown.
 *
 * A session ends either because the `?count=N` quota was met or because the
 * user pressed Escape with reps on the board — in which case the summary is
 * shown first and the *second* Escape leaves. That way no session is ever lost
 * by exiting one key too eagerly.
 */

import { useCallback, useEffect, useMemo, useState } from 'react';
import type { ReactNode } from 'react';
import { Keycap, ResultsTable, StatBar } from '../../components';
import type { DrillTimer, ResultsRow, StatItem } from '../../components';
import { formatMs, formatPercent } from '../../analytics';
import type { PairDictionary } from '../../storage';
import type { SessionRep, SessionSummary } from './pairLogic';
import { sessionRows, summarize, wordFor } from './pairLogic';

/** What every training mode is handed by the landing screen. */
export interface ModeProps {
  /** Back to the letter-pair menu. */
  onExit: () => void;
  /** `?weak=1` — drill the weak queue rather than the whole dictionary. */
  weakOnly: boolean;
  /** `?count=N` — reps (or sequences) before the summary. 0 = endless. */
  count: number;
}

/** What {@link usePairSession} hands back. */
export interface PairSession {
  reps: SessionRep[];
  summary: SessionSummary;
  /** True once the quota is met or {@link finish} was called. */
  finished: boolean;
  /** Record a rep. Meeting the quota finishes the session automatically. */
  add: (rep: SessionRep) => void;
  /** Show the summary now. */
  finish: () => void;
  /** Clear everything and start again. */
  restart: () => void;
  /** `0` means "no quota, drill until you stop". */
  quota: number;
}

/**
 * Session state for one drill.
 *
 * @param targetMs per-rep goal (`settings.pairTargetMs`)
 * @param quota    reps before the summary appears; 0 for an endless session
 */
export function usePairSession(targetMs: number, quota = 0): PairSession {
  const [reps, setReps] = useState<SessionRep[]>([]);
  const [finished, setFinished] = useState(false);

  const add = useCallback(
    (rep: SessionRep) => {
      setReps((prev) => {
        const next = [...prev, rep];
        if (quota > 0 && next.length >= quota) setFinished(true);
        return next;
      });
    },
    [quota],
  );

  const finish = useCallback(() => setFinished(true), []);
  const restart = useCallback(() => {
    setReps([]);
    setFinished(false);
  }, []);

  const summary = useMemo(() => summarize(reps, targetMs), [reps, targetMs]);

  return { reps, summary, finished, add, finish, restart, quota };
}

/**
 * Park the clock once the summary is up, so the drill timer in the stat bar
 * does not keep counting behind a screen that is no longer timing anything.
 */
export function useStopTimerWhenFinished(timer: DrillTimer, finished: boolean): void {
  useEffect(() => {
    if (finished) timer.stop();
  }, [finished, timer]);
}

/**
 * The stat-bar row every mode shows: reps, mean latency against the target,
 * and accuracy when the mode grades anything.
 *
 * The mean covers `summary.timed` reps, not all of them: a pair with no word
 * was never clocked, so it has no time to average in.
 */
export function sessionStatItems(
  summary: SessionSummary,
  targetMs: number,
  extra: StatItem[] = [],
): StatItem[] {
  const items: StatItem[] = [
    { label: 'reps', value: summary.reps },
    {
      label: 'mean',
      value: summary.timed === 0 ? '–' : formatMs(summary.meanMs),
      tone: summary.timed === 0 ? 'muted' : summary.onTarget ? 'good' : 'bad',
      title:
        summary.timed === summary.reps
          ? `target ${formatMs(targetMs)}`
          : `target ${formatMs(targetMs)} · over ${summary.timed} timed rep${summary.timed === 1 ? '' : 's'}`,
    },
    { label: 'target', value: formatMs(targetMs), tone: 'muted' },
  ];
  if (summary.accuracy !== null) {
    items.push({
      label: 'acc',
      value: formatPercent(summary.accuracy),
      tone: summary.accuracy >= 0.9 ? 'good' : summary.accuracy >= 0.7 ? 'warn' : 'bad',
    });
  }
  return [...items, ...extra];
}

/**
 * Shown when a drill has nothing to draw from. The dictionary starts empty on
 * purpose — this screen is the signpost towards filling it, not an error.
 */
export function EmptyPool({ weakOnly }: { weakOnly: boolean }) {
  return (
    <div className="pairempty">
      <p className="pairempty__title">Nothing to draw yet.</p>
      <p className="dim">
        {weakOnly
          ? 'No weak pair has a word saved. Flag pairs with W while drilling, or write their words first.'
          : 'This drill only shows pairs you have written a word for. Add a few in the dictionary, or run Rapid mode with “all pairs” on and define them as they come up.'}
      </p>
    </div>
  );
}

export interface PairSessionSummaryProps {
  session: PairSession;
  targetMs: number;
  dictionary: PairDictionary;
  /** Pairs considered weak, for the row flags. */
  weak: ReadonlySet<string>;
  /** `R` — start the same drill again. */
  onRestart: () => void;
  /** `Escape` — back to the letter-pair menu. */
  onExit: () => void;
  /** Extra lines above the table. */
  children?: ReactNode;
}

/** The end-of-session breakdown: one row per pair, worst first. */
export function PairSessionSummary({
  session,
  targetMs,
  dictionary,
  weak,
  onRestart,
  onExit,
  children,
}: PairSessionSummaryProps) {
  const { summary } = session;
  const rows: ResultsRow[] = useMemo(
    () =>
      sessionRows(session.reps, weak).map((row) => ({
        key: row.pair,
        label: row.pair,
        sublabel: wordFor(dictionary, row.pair) || '— no association',
        count: row.count,
        meanMs: row.meanMs,
        accuracy: row.accuracy,
        weak: row.weak,
      })),
    [session.reps, weak, dictionary],
  );

  return (
    <div className="pairsummary">
      <h2 className="pairsummary__title">Session over</h2>
      <StatBar align="center" items={sessionStatItems(summary, targetMs)} />
      {children}
      <ResultsTable
        rows={rows}
        headings={{ label: 'pair', count: 'n', meanMs: 'mean', accuracy: 'acc' }}
        emptyMessage="No reps this session."
        caption={
          summary.unsaved > 0
            ? `${summary.unsaved} rep${summary.unsaved === 1 ? '' : 's'} on pairs with no word yet.`
            : undefined
        }
      />
      <div className="pairsummary__actions">
        <button type="button" className="btn btn--primary" onClick={onRestart}>
          Again <Keycap small>R</Keycap>
        </button>
        <button type="button" className="btn" onClick={onExit}>
          Back <Keycap small>Esc</Keycap>
        </button>
      </div>
    </div>
  );
}
