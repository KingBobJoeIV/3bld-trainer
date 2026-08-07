/**
 * Render smoke tests.
 *
 * The project has no DOM test environment, so these use React's server
 * renderer: enough to prove each screen's hooks and memos survive a first
 * render with an empty store. Effects do not run there, so the drill screen is
 * checked in its opening state — the blank gate — which is exactly the state
 * that has no card, no verdict and no reps to divide by.
 */

import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { HelpProvider } from '../../components';
import type { ReactElement } from 'react';
import Snap from './SnapScreen';
import { SnapDrillScreen } from './SnapDrillScreen';
import { SnapSummary } from './SnapSummary';
import { configFromSnapParams } from './snap';
import type { SnapRep } from './snap';

function render(element: ReactElement): string {
  return renderToStaticMarkup(<HelpProvider>{element}</HelpProvider>);
}

const config = configFromSnapParams(new URLSearchParams(''));

const reps: SnapRep[] = [
  { letter: 'A', pieceType: 'corner', latencyMs: 320, correct: true, outcome: 'snap', input: 'key' },
  {
    letter: 'N',
    pieceType: 'corner',
    latencyMs: 1100,
    correct: true,
    outcome: 'hesitant',
    input: 'key',
  },
  {
    letter: 'N',
    pieceType: 'corner',
    latencyMs: 1500,
    correct: false,
    outcome: 'timeout',
    input: 'key',
  },
];

describe('snap screens render from empty', () => {
  it('renders the setup screen with the snap-only panels', () => {
    const html = render(<Snap />);
    expect(html).toContain('Snap recognition');
    expect(html).toContain('What counts as a snap');
    expect(html).toContain('Snap threshold');
    expect(html).toContain('Deadline');
    expect(html).toContain('Answer with');
  });

  it('renders the drill in its blank opening state', () => {
    const html = render(
      <SnapDrillScreen config={config} onFinished={() => {}} onExit={() => {}} />,
    );
    // The gate, not a sticker: nothing is revealed until the user releases it.
    expect(html).toContain('Look away');
    expect(html).toContain('snap rate');
  });

  it('renders the drill in voice mode without a microphone', () => {
    const html = render(
      <SnapDrillScreen
        config={{ ...config, input: 'voice', gate: 'auto' }}
        onFinished={() => {}}
        onExit={() => {}}
      />,
    );
    expect(html).toContain('keys still work');
  });

  it('renders the summary, led by the snap rate', () => {
    const html = render(
      <SnapSummary
        config={config}
        reps={reps}
        falseStarts={2}
        onAgain={() => {}}
        onReconfigure={() => {}}
        onShowStats={() => {}}
      />,
    );
    expect(html).toContain('snapped');
    expect(html).toContain('33%'); // one snap in three cards
    expect(html).toContain('answered too early');
    expect(html).toContain('Not associated yet');
  });

  it('renders a summary of nothing without dividing by zero', () => {
    const html = render(
      <SnapSummary
        config={config}
        reps={[]}
        falseStarts={0}
        onAgain={() => {}}
        onReconfigure={() => {}}
        onShowStats={() => {}}
      />,
    );
    expect(html).toContain('No cards were answered.');
  });
});
