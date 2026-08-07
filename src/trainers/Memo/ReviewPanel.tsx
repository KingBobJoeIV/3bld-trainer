/**
 * A study view of an attempt that has already been graded: the scramble, the
 * cube and the full correct memo, with the cycle structure spelled out.
 *
 * Shown on demand (`R`) under the result, so a missed attempt can be looked at
 * properly instead of being replaced by the next scramble.
 */

import { Cube3D } from '../../components';
import type { AttemptResult, Section } from './engine';
import { bufferWarning, formatCycles, formatPairs, sectionsOf, targetsOf, traceOf } from './engine';
import { sectionFieldLabel } from './MemoAttempt';

export interface ReviewPanelProps {
  result: AttemptResult;
}

/** Cycle-break help: the app's canonical convention, spelled out. */
export const CYCLE_BREAK_HINT =
  'Cycle breaks always take the lowest Speffz letter first — a legitimate convention, and the one this app grades against.';

export function ReviewPanel({ result }: ReviewPanelProps) {
  const attempt = result.attempt;
  const sections: Section[] = sectionsOf(attempt.scope);

  return (
    <section className="ma__section">
      <header className="ma__sectionhead">
        <span className="ma__sectiontitle">Review</span>
        <span className="faint mono">{attempt.scramble}</span>
      </header>

      {/* Nothing binds the arrow keys on a result screen, so the cube takes them. */}
      <Cube3D facelets={attempt.facelets} size={150} label="Scrambled cube" keyboardRotate />

      {sections.map((section) => {
        const trace = traceOf(attempt, section);
        const warning = bufferWarning(section, trace);
        return (
          <div key={section} className="ma__meta" style={{ flexDirection: 'column', gap: 4 }}>
            <span className="ma__sectiontitle">
              {sectionFieldLabel(
                section,
                section === 'corner' ? attempt.cornerBuffer : attempt.edgeBuffer,
              )}
            </span>
            <span>
              memo <b className="ma__pairs">{formatPairs(targetsOf(attempt, section)) || '—'}</b>
            </span>
            {trace ? (
              <span>
                cycles <b className="ma__pairs">{formatCycles(trace) || '—'}</b> ·{' '}
                {trace.cycleBreaks} break{trace.cycleBreaks === 1 ? '' : 's'}
                {trace.parity ? ' · parity' : ''}
              </span>
            ) : null}
            {warning ? <span className="ma__warn">{warning}</span> : null}
          </div>
        );
      })}

      <p className="faint" style={{ fontSize: '0.82rem' }}>
        {CYCLE_BREAK_HINT}
      </p>
    </section>
  );
}

export default ReviewPanel;
