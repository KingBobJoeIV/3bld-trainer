/**
 * Render smoke tests.
 *
 * The project has no DOM test environment, so these use React's server
 * renderer: enough to prove each screen's hooks and memos survive a first
 * render with an empty store. Effects do not run there, so the drill screen is
 * checked in its opening state — first card up, nothing answered yet, which is
 * exactly the state that has no reps to divide by.
 */

import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import type { ReactElement } from 'react';
import { HelpProvider } from '../../components';
import NoDerivation from './NoDerivationScreen';
import { NoDerivationDrillScreen } from './NoDerivationDrillScreen';
import { NoDerivationSummary } from './NoDerivationSummary';
import { configFromRecallParams } from './noDerivation';
import type { RecallRep } from './noDerivation';

function render(element: ReactElement): string {
  return renderToStaticMarkup(<HelpProvider>{element}</HelpProvider>);
}

const config = configFromRecallParams(new URLSearchParams(''));

const reps: RecallRep[] = [
  { letter: 'A', pieceType: 'corner', latencyMs: 640, correct: true, outcome: 'instant', step: 0 },
  { letter: 'N', pieceType: 'corner', latencyMs: 1400, correct: true, outcome: 'direct', step: 1 },
  { letter: 'Q', pieceType: 'corner', latencyMs: 1800, correct: false, outcome: 'pass', step: 2 },
  { letter: 'W', pieceType: 'edge', latencyMs: 2000, correct: false, outcome: 'timeout', step: 3 },
  {
    letter: 'S',
    pieceType: 'edge',
    latencyMs: 900,
    correct: false,
    outcome: 'wrong',
    answerLetter: 'D',
    step: 4,
  },
];

describe('NoDerivation screens', () => {
  it('renders the config screen', () => {
    const html = render(<NoDerivation />);
    expect(html).toContain('No derivation');
    expect(html).toContain('Deadline');
  });

  it('renders the drill screen with a card up', () => {
    const html = render(
      <NoDerivationDrillScreen config={config} onFinished={() => {}} onExit={() => {}} />,
    );
    expect(html).toContain('No derivation');
    expect(html).toContain('deadline 2s');
  });

  it('renders the summary, led by the direct-recall rate', () => {
    const html = render(
      <NoDerivationSummary
        config={config}
        reps={reps}
        typos={2}
        onAgain={() => {}}
        onReconfigure={() => {}}
        onShowStats={() => {}}
      />,
    );
    expect(html).toContain('directly recalled');
    // 2 of 5 recalled directly.
    expect(html).toContain('40%');
    expect(html).toContain('discarded as typos');
  });

  it('renders an empty summary without dividing by zero', () => {
    const html = render(
      <NoDerivationSummary
        config={config}
        reps={[]}
        typos={0}
        onAgain={() => {}}
        onReconfigure={() => {}}
        onShowStats={() => {}}
      />,
    );
    expect(html).toContain('No cards were scored.');
  });
});
