/**
 * Render smoke tests for the per-letter drill-down.
 *
 * Same approach as `LetterPairs/render.test.tsx`: React's server renderer, no
 * DOM. The interesting cases are the degenerate ones — a letter with a single
 * rep has no trend to draw and no previous window to compare against, and that
 * is exactly the state a freshly drilled letter is in.
 */

import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { perLetterStats } from '../../analytics';
import type { RecognitionLog } from '../../storage';
import { LetterDetail } from './LetterDetail';

let clock = 0;
function rep(latencyMs: number, correct = true, answerLetter?: string): RecognitionLog {
  clock += 60_000;
  return {
    id: `r${clock}`,
    timestamp: new Date(Date.UTC(2026, 0, 1) + clock).toISOString(),
    mode: 'sticker-recognition',
    pieceType: 'corner',
    letter: 'N',
    latencyMs,
    correct,
    answerLetter,
  };
}

function render(reps: readonly RecognitionLog[], recentWindow = 20): string {
  const stats = perLetterStats(reps, { recentWindow }).get('N')!;
  return renderToStaticMarkup(
    <LetterDetail
      letter="N"
      pieceType="corner"
      reps={reps}
      stats={stats}
      recentWindow={recentWindow}
      targetMs={500}
      weak
      onDrill={() => {}}
      onClose={() => {}}
    />,
  );
}

describe('LetterDetail', () => {
  it('renders the headline stats for a well-drilled letter', () => {
    const html = render(Array.from({ length: 40 }, (_, i) => rep(400 + i * 10)));
    expect(html).toContain('median');
    expect(html).toContain('p90');
    expect(html).toContain('Drill N');
    expect(html).toContain('weak');
  });

  it('survives a letter with a single rep', () => {
    const html = render([rep(700)]);
    expect(html).toContain('no trend yet');
    // No previous window to compare against, so the delta is blanked.
    expect(html).toContain('vs previous');
  });

  it('names the letters it gets confused with', () => {
    const html = render([rep(700), rep(900, false, 'M'), rep(800, false, 'M'), rep(600)]);
    expect(html).toContain('M');
    expect(html).toContain('×2');
  });

  it('calls out a letter that stalls rather than one that is uniformly slow', () => {
    // Three stalls in twenty: fast at the median, disastrous at p90.
    const stalling = [...Array.from({ length: 17 }, () => rep(300)), rep(9000), rep(9000), rep(9000)];
    expect(render(stalling)).toContain('occasionally');
    const uniform = Array.from({ length: 20 }, () => rep(900));
    expect(render(uniform)).not.toContain('occasionally');
  });
});
