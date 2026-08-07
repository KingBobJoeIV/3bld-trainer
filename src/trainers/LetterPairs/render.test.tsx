/**
 * Render smoke tests.
 *
 * The project has no DOM test environment, so these use React's server
 * renderer: enough to prove every screen's hooks, memos and JSX survive a
 * first render with an empty store — which is exactly the state a new user
 * arrives in, and the one most likely to divide by zero or index into nothing.
 *
 * Effects do not run under the server renderer, so these check the initial
 * branch of each screen (empty pool / config), not the mid-drill states. The
 * mid-drill *decisions* are covered by `pairLogic.test.ts`.
 */

import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import type { ReactElement } from 'react';
import PairEncoding from '../PairEncoding/PairEncoding';
import LetterPairs from './LetterPairs';
import { DictionaryManager } from './DictionaryManager';
import { PairToWord } from './PairToWord';
import { WordToPair } from './WordToPair';
import { RapidPairs } from './RapidPairs';
import { SequenceEncoding } from './SequenceEncoding';
import { InlineAddForm } from './InlineAddForm';
import { PairReveal } from './PairReveal';

function render(element: ReactElement): string {
  return renderToStaticMarkup(element);
}

const modeProps = { onExit: () => {}, weakOnly: false, count: 0 };

describe('screens render with an empty dictionary', () => {
  it('renders the letter-pair landing menu', () => {
    const html = render(<LetterPairs />);
    expect(html).toContain('Letter pairs');
    expect(html).toContain('Dictionary');
    expect(html).toContain('Rapid pairs');
    expect(html).toContain('Sequence encoding');
  });

  it('renders the dictionary manager', () => {
    const html = render(<DictionaryManager onExit={() => {}} />);
    expect(html).toContain('Pair dictionary');
    expect(html).toContain('Add association');
    // The empty-state nudge, not a crash on zero rows.
    expect(html).toContain('No associations yet');
  });

  it('renders every drill mode', () => {
    for (const element of [
      <PairToWord key="a" {...modeProps} />,
      <WordToPair key="b" {...modeProps} />,
      <RapidPairs key="c" {...modeProps} />,
      <SequenceEncoding key="d" {...modeProps} />,
    ]) {
      expect(render(element).length).toBeGreaterThan(0);
    }
  });

  it('renders the pair-encoding config screen', () => {
    const html = render(<PairEncoding />);
    expect(html).toContain('Pair encoding');
    expect(html).toContain('Configure');
    expect(html).toContain('Corners');
    expect(html).toContain('Full memo');
  });

  it('renders drills in weak-only mode without a weak queue', () => {
    const weak = { ...modeProps, weakOnly: true };
    expect(render(<PairToWord {...weak} />)).toContain('Nothing to draw yet');
  });

  it('honours a count parameter without dividing by zero', () => {
    expect(render(<SequenceEncoding {...modeProps} count={8} />)).toContain('8 pairs');
  });
});

describe('shared pieces render', () => {
  it('renders the inline add form with the pair prefilled', () => {
    const html = render(<InlineAddForm pair="KR" onSaved={() => {}} onSkip={() => {}} />);
    expect(html).toContain('KR');
    expect(html).toContain('Memo word for KR');
  });

  it('renders a reveal list with words, gaps and parity leftovers', () => {
    const html = render(
      <PairReveal
        groups={[
          {
            key: 'g',
            label: 'corner',
            items: [
              { index: 0, token: 'KR' },
              { index: 1, token: 'BT' },
              { index: 2, token: 'N' },
            ],
          },
        ]}
        dictionary={{
          KR: { pair: 'KR', word: 'car', createdAt: '', updatedAt: '' },
        }}
        weak={new Set(['BT'])}
        failed={new Set([0])}
        selected={1}
        addingIndex={null}
        onSelect={() => {}}
        onToggleFailed={() => {}}
        onToggleWeak={() => {}}
        onStartAdd={() => {}}
        onAddDone={() => {}}
      />,
    );
    expect(html).toContain('car');
    expect(html).toContain('no association'); // BT has no word
    expect(html).toContain('parity'); // the trailing N
    expect(html).toContain('is-failed'); // KR was marked missed
    expect(html).toContain('is-selected'); // BT is the cursor
  });
});
