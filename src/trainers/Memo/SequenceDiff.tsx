/**
 * The aligned "your letters over the correct ones" strip.
 *
 * Shared by the memo result screen and the tracing result screen, so a mistake
 * is rendered identically wherever it turns up. Top row = what you gave,
 * bottom row = what was expected.
 */

import type { DiffCell } from './engine';

export interface SequenceDiffProps {
  cells: readonly DiffCell[];
  /** Shown when there is genuinely nothing to compare. */
  emptyNote?: string;
}

export function SequenceDiff({ cells, emptyNote }: SequenceDiffProps) {
  if (cells.length === 0) {
    return <p className="dim">{emptyNote ?? 'Nothing to compare.'}</p>;
  }
  return (
    <div className="ma__diff" aria-label="answer diff">
      {cells.map((cell, i) => (
        <div
          className={`ma__cell ma__cell--${cell.status}`}
          key={i}
          title={
            cell.status === 'ok'
              ? `position ${cell.index + 1}: ${cell.expected}`
              : cell.status === 'extra'
                ? `extra letter ${cell.got}`
                : `position ${cell.index + 1}: expected ${cell.expected}, got ${cell.got ?? '–'}`
          }
        >
          <span className="ma__cellgot">{cell.got ?? '·'}</span>
          <span className="ma__cellexp">{cell.expected ?? '–'}</span>
        </div>
      ))}
    </div>
  );
}

export default SequenceDiff;
