/**
 * Render smoke tests. The project has no DOM test environment, so these use
 * React's server renderer: enough to prove the screens' hooks and memos survive
 * a first render against an empty store. Effects do not run there, so the drill
 * screen is checked in its opening state — blank, no card up yet.
 */

import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import type { ReactElement } from 'react';
import { HelpProvider } from '../../components';
import KeyboardFloor from './KeyboardFloorScreen';
import { FloorDrillScreen } from './FloorDrillScreen';
import { FloorSummary } from './FloorSummary';
import type { FloorRep } from './keyboardFloor';
import { DEFAULT_FLOOR_CONFIG } from './keyboardFloor';

function render(element: ReactElement): string {
  return renderToStaticMarkup(<HelpProvider>{element}</HelpProvider>);
}

const reps: FloorRep[] = Array.from({ length: 40 }, (_, i) => ({
  letter: 'ABCDEFGHIJKL'[i % 12] as FloorRep['letter'],
  latencyMs: 300 + (i % 5) * 20,
  correct: i % 20 !== 0,
}));

describe('KeyboardFloor screens', () => {
  it('renders the setup screen with the assumed floor', () => {
    const html = render(<KeyboardFloor />);
    expect(html).toContain('Keyboard floor');
    expect(html).toContain('assumed floor');
  });

  it('renders the drill screen before the first card', () => {
    const html = render(
      <FloorDrillScreen config={DEFAULT_FLOOR_CONFIG} onFinished={() => {}} onExit={() => {}} />,
    );
    expect(html).toContain('Keyboard floor');
    expect(html).toContain('nothing to recognise');
  });

  it('renders the summary and reports the calibration', () => {
    const html = render(
      <FloorSummary
        config={DEFAULT_FLOOR_CONFIG}
        reps={reps}
        falseStarts={1}
        onAgain={() => {}}
        onReconfigure={() => {}}
      />,
    );
    expect(html).toContain('median (the floor)');
    expect(html).toContain('Saved as your keyboard floor');
  });

  it('renders an empty summary without dividing by zero', () => {
    const html = render(
      <FloorSummary
        config={DEFAULT_FLOOR_CONFIG}
        reps={[]}
        falseStarts={0}
        onAgain={() => {}}
        onReconfigure={() => {}}
      />,
    );
    expect(html).toContain('0 of 30 correct reps');
  });
});
