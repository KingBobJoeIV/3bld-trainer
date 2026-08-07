/**
 * The end-of-session breakdown: one row per letter/pair/target, with weak rows
 * called out.
 *
 * ```tsx
 * <ResultsTable
 *   rows={[...perLetterStats(logs)].map(([letter, s]) => ({
 *     key: letter,
 *     label: letter,
 *     sublabel: stickerToPieceName(letter, 'corner'),
 *     count: s.count,
 *     meanMs: s.recentMeanMs,
 *     accuracy: s.accuracy,
 *     weak: weak.includes(letter),
 *   }))}
 *   sortBy="meanMs"
 * />
 * ```
 * renders `N  UBL  12  1.37s  82%  ← weak`.
 */

import type { ReactNode } from 'react';
import { useMemo } from 'react';
import { formatMs, formatPercent } from '../analytics/stats';

/** One row of the table. Any numeric field may be omitted or null. */
export interface ResultsRow {
  /** React key; usually the letter or pair. */
  key: string;
  /** Main cell — the letter, pair or target. Rendered monospace. */
  label: ReactNode;
  /** Dim text next to the label (piece name, memo word, …). */
  sublabel?: ReactNode;
  /** Number of attempts. */
  count?: number | null;
  /** Mean/typical latency in ms. */
  meanMs?: number | null;
  /** Median latency in ms. Its column appears only when some row has one. */
  medianMs?: number | null;
  /** 90th-percentile latency in ms. Column appears only when some row has one. */
  p90Ms?: number | null;
  /** Accuracy 0..1. */
  accuracy?: number | null;
  /** Highlight the row and append the weak marker. */
  weak?: boolean;
  /** Anything extra, rendered in a trailing cell. */
  extra?: ReactNode;
  /** Makes the row clickable (e.g. to deep-link a focused drill). */
  onClick?: () => void;
}

/** Which numeric column to sort on. `'none'` keeps the given order. */
export type ResultsSort =
  | 'none'
  | 'label'
  | 'count'
  | 'meanMs'
  | 'medianMs'
  | 'p90Ms'
  | 'accuracy'
  | 'weak';

export interface ResultsTableProps {
  rows: ResultsRow[];
  /** Default `'none'` (caller-controlled order). */
  sortBy?: ResultsSort;
  /** Default: slowest/least accurate first for numeric sorts. */
  descending?: boolean;
  /**
   * Column headings. Pass `null` for a column to hide it. `medianMs`/`p90Ms`
   * are opt-in: their columns appear only when rows carry those values.
   */
  headings?: {
    label?: string;
    count?: string | null;
    meanMs?: string | null;
    medianMs?: string | null;
    p90Ms?: string | null;
    accuracy?: string | null;
    extra?: string | null;
  };
  /** Marker appended to weak rows. Default `'← weak'`. */
  weakLabel?: string;
  /** Shown instead of the table when `rows` is empty. */
  emptyMessage?: ReactNode;
  caption?: ReactNode;
  /** Limit to the first N rows after sorting. */
  limit?: number;
  className?: string;
}

function compare(a: ResultsRow, b: ResultsRow, sortBy: ResultsSort): number {
  switch (sortBy) {
    case 'label':
      return String(a.label).localeCompare(String(b.label));
    case 'count':
      return (a.count ?? 0) - (b.count ?? 0);
    case 'meanMs':
      return (a.meanMs ?? 0) - (b.meanMs ?? 0);
    case 'medianMs':
      return (a.medianMs ?? 0) - (b.medianMs ?? 0);
    case 'p90Ms':
      return (a.p90Ms ?? 0) - (b.p90Ms ?? 0);
    case 'accuracy':
      return (a.accuracy ?? 0) - (b.accuracy ?? 0);
    case 'weak':
      return Number(Boolean(b.weak)) - Number(Boolean(a.weak));
    default:
      return 0;
  }
}

/** Letter → time/accuracy table with weak-row highlighting. */
export function ResultsTable({
  rows,
  sortBy = 'none',
  descending,
  headings,
  weakLabel = '← weak',
  emptyMessage = 'No reps yet.',
  caption,
  limit,
  className,
}: ResultsTableProps) {
  const showCount = headings?.count !== null;
  const showMean = headings?.meanMs !== null;
  const showMedian = headings?.medianMs !== null && rows.some((r) => r.medianMs != null);
  const showP90 = headings?.p90Ms !== null && rows.some((r) => r.p90Ms != null);
  const showAccuracy = headings?.accuracy !== null;
  const showExtra = headings?.extra !== null && rows.some((r) => r.extra !== undefined);

  const ordered = useMemo(() => {
    if (sortBy === 'none') return limit ? rows.slice(0, limit) : rows;
    // Default direction: worst first (slowest, least accurate, most attempts).
    const desc = descending ?? (sortBy === 'meanMs' || sortBy === 'count' || sortBy === 'weak');
    const sorted = [...rows].sort((a, b) => (desc ? -compare(a, b, sortBy) : compare(a, b, sortBy)));
    return limit ? sorted.slice(0, limit) : sorted;
  }, [rows, sortBy, descending, limit]);

  if (rows.length === 0) {
    return <p className={['results__empty', className].filter(Boolean).join(' ')}>{emptyMessage}</p>;
  }

  return (
    <table className={['results', className].filter(Boolean).join(' ')}>
      {caption ? <caption className="results__caption">{caption}</caption> : null}
      <thead>
        <tr>
          <th scope="col">{headings?.label ?? ''}</th>
          {showCount ? <th scope="col" className="num">{headings?.count ?? 'n'}</th> : null}
          {showMean ? <th scope="col" className="num">{headings?.meanMs ?? 'time'}</th> : null}
          {showMedian ? <th scope="col" className="num">{headings?.medianMs ?? 'med'}</th> : null}
          {showP90 ? <th scope="col" className="num">{headings?.p90Ms ?? 'p90'}</th> : null}
          {showAccuracy ? <th scope="col" className="num">{headings?.accuracy ?? 'acc'}</th> : null}
          {showExtra ? <th scope="col">{headings?.extra ?? ''}</th> : null}
          <th scope="col" className="results__flagcol" />
        </tr>
      </thead>
      <tbody>
        {ordered.map((row) => (
          <tr
            key={row.key}
            className={[row.weak ? 'is-weak' : '', row.onClick ? 'is-clickable' : '']
              .filter(Boolean)
              .join(' ')}
            onClick={row.onClick}
          >
            <th scope="row">
              <span className="mono results__label">{row.label}</span>
              {row.sublabel ? <span className="results__sublabel">{row.sublabel}</span> : null}
            </th>
            {showCount ? <td className="num mono">{row.count ?? '–'}</td> : null}
            {showMean ? (
              <td className="num mono">
                {row.meanMs === null || row.meanMs === undefined ? '–' : formatMs(row.meanMs)}
              </td>
            ) : null}
            {showMedian ? (
              <td className="num mono">{row.medianMs == null ? '–' : formatMs(row.medianMs)}</td>
            ) : null}
            {showP90 ? (
              <td className="num mono">{row.p90Ms == null ? '–' : formatMs(row.p90Ms)}</td>
            ) : null}
            {showAccuracy ? (
              <td className="num mono">
                {row.accuracy === null || row.accuracy === undefined
                  ? '–'
                  : formatPercent(row.accuracy)}
              </td>
            ) : null}
            {showExtra ? <td>{row.extra}</td> : null}
            <td className="results__flag">{row.weak ? weakLabel : ''}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

export default ResultsTable;
