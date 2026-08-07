/**
 * Render smoke test for the session summary, in the same server-renderer style
 * as `LetterPairs/render.test.tsx`. Covers the columns the table only shows
 * when the rows carry the data (median, p90) and the session-relative weak
 * flagging.
 */

import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { DEFAULT_SETTINGS } from '../../storage';
import { SessionSummary } from './SharedSummary';
import { DEFAULT_CONFIG } from './shared';
import type { SessionRep } from './shared';

function rep(letter: string, latencyMs: number, correct = true): SessionRep {
  return { letter: letter as SessionRep['letter'], pieceType: 'corner', latencyMs, correct };
}

function render(reps: readonly SessionRep[]): string {
  return renderToStaticMarkup(
    <SessionSummary
      title="Sticker recognition"
      config={DEFAULT_CONFIG}
      reps={reps}
      targetMs={500}
      criteria={DEFAULT_SETTINGS.weakCriteria}
      onAgain={() => {}}
      onReconfigure={() => {}}
      onShowStats={() => {}}
    />,
  );
}

describe('SessionSummary', () => {
  it('renders median and p90 alongside the mean', () => {
    const letters = 'ABCDEFGH'.split('');
    const reps = letters.flatMap((letter, i) => [
      rep(letter, 1000 + i * 200),
      rep(letter, 1100 + i * 200),
    ]);
    const html = render(reps);
    expect(html).toContain('median');
    expect(html).toContain('p90');
    // Every card is over the 0.5s target, so only the session's worst are weak.
    const weakRows = html.match(/is-weak/g) ?? [];
    expect(weakRows.length).toBeGreaterThan(0);
    expect(weakRows.length).toBeLessThan(letters.length);
  });

  it('renders an empty session without throwing', () => {
    expect(render([])).toContain('No cards were answered.');
  });
});
