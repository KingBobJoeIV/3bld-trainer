/**
 * Letter pairs — the landing screen.
 *
 * Five sections: the dictionary itself and four ways to drill it. The route
 * decides the starting point, so a weakness deep-link can drop the user
 * straight into the right drill:
 *
 *     #/letter-pairs                            the menu
 *     #/letter-pairs?mode=rapid                 straight into rapid mode
 *     #/letter-pairs?mode=pair-to-word&weak=1   drill the weak queue
 *     #/letter-pairs?mode=sequence&count=8      eight-pair sequences
 *
 * Leaving a drill (Escape, twice if a session is in progress) comes back here
 * rather than to the home menu, because switching between the four directions
 * is the normal rhythm of a pair session.
 */

import { useCallback, useMemo, useState } from 'react';
import { DrillShell, Keycap, StatBar, useDrillKeys } from '../../components';
import { paramCount, paramWeak, useRoute } from '../../app/router';
import { usePairDictionary, usePairLogs, useSettings, useWeakPairs } from '../../storage';
import { coverageReport, weakPairSet } from './pairLogic';
import { DictionaryManager } from './DictionaryManager';
import { PairToWord } from './PairToWord';
import { WordToPair } from './WordToPair';
import { RapidPairs } from './RapidPairs';
import { SequenceEncoding } from './SequenceEncoding';
import './pairs.css';

/** The five screens this trainer can show. `null` is the menu. */
export type PairMode = 'dictionary' | 'pair-to-word' | 'word-to-pair' | 'rapid' | 'sequence';

const MODES: { id: PairMode; title: string; description: string }[] = [
  {
    id: 'dictionary',
    title: 'Dictionary',
    description: 'Add, edit and search your words. See which met pairs still have none.',
  },
  {
    id: 'pair-to-word',
    title: 'Pair → word',
    description:
      'Flashcards in random order over all 552 pairs; recall the word, reveal, grade yourself. A pair with no encoding is never clocked — it opens the add form so you write it there and then.',
  },
  {
    id: 'word-to-pair',
    title: 'Word → pair',
    description: 'The word appears; type the two letters. Graded automatically.',
  },
  {
    id: 'rapid',
    title: 'Rapid pairs',
    description:
      'Pure speed. Space the instant it lands, S when you have gone blank. Unencoded pairs open the add form instead of a clock.',
  },
  {
    id: 'sequence',
    title: 'Sequence encoding',
    description: 'Six pairs at once — chain them, then check every link.',
  },
];

/** `?mode=…`, validated against the five real modes. */
export function parseMode(raw: string | null): PairMode | null {
  const found = MODES.find((m) => m.id === raw);
  return found ? found.id : null;
}

export function LetterPairs() {
  const route = useRoute();
  const dictionary = usePairDictionary();
  const logs = usePairLogs();
  const weakEntries = useWeakPairs();
  const settings = useSettings();

  const weakOnly = paramWeak(route.params);
  const count = paramCount(route.params, 0);
  const [mode, setMode] = useState<PairMode | null>(() => parseMode(route.params.get('mode')));
  const [selected, setSelected] = useState(0);

  const back = useCallback(() => setMode(null), []);

  const coverage = useMemo(() => coverageReport(dictionary, logs), [dictionary, logs]);
  const weak = useMemo(
    () =>
      weakPairSet({
        dictionary,
        weakQueue: weakEntries.map((e) => e.pair),
        logs,
        criteria: settings.weakCriteria,
      }),
    [dictionary, weakEntries, logs, settings.weakCriteria],
  );

  const open = useCallback((index: number) => {
    const target = MODES[index];
    if (target) setMode(target.id);
  }, []);

  const onKey = useCallback(
    (event: KeyboardEvent) => {
      const key = event.key;
      if (key >= '1' && key <= String(MODES.length)) {
        event.preventDefault();
        open(Number(key) - 1);
        return;
      }
      if (key === 'ArrowDown') {
        event.preventDefault();
        setSelected((s) => (s + 1) % MODES.length);
        return;
      }
      if (key === 'ArrowUp') {
        event.preventDefault();
        setSelected((s) => (s - 1 + MODES.length) % MODES.length);
        return;
      }
      if (key === 'Enter' || key === ' ') {
        event.preventDefault();
        open(selected);
      }
    },
    [open, selected],
  );

  useDrillKeys({ onKey, enabled: mode === null });

  if (mode === 'dictionary') return <DictionaryManager onExit={back} />;
  if (mode === 'pair-to-word') {
    return <PairToWord onExit={back} weakOnly={weakOnly} count={count} />;
  }
  if (mode === 'word-to-pair') {
    return <WordToPair onExit={back} weakOnly={weakOnly} count={count} />;
  }
  if (mode === 'rapid') return <RapidPairs onExit={back} weakOnly={weakOnly} count={count} />;
  if (mode === 'sequence') {
    return <SequenceEncoding onExit={back} weakOnly={weakOnly} count={count} />;
  }

  return (
    <DrillShell
      title="Letter pairs"
      subtitle={
        weakOnly ? 'weak-queue session — pick a direction' : 'your words for the 552 memo pairs'
      }
      shortcuts={[
        { keys: '1–5', label: 'Open a section' },
        { keys: ['↑', '↓'], label: 'Move the selection' },
        { keys: '↵', label: 'Open the selected section' },
      ]}
      stats={
        <StatBar
          align="right"
          items={[
            { label: 'saved', value: coverage.savedCount },
            {
              label: 'gaps',
              value: coverage.missing.length,
              tone: coverage.missing.length > 0 ? 'warn' : 'good',
              title: 'pairs met in practice with no word yet',
            },
            { label: 'weak', value: weak.size, tone: weak.size > 0 ? 'warn' : 'muted' },
          ]}
        />
      }
    >
      <ul className="group__list pairmenu">
        {MODES.map((item, index) => (
          <li key={item.id}>
            <button
              type="button"
              className={['menuitem', index === selected ? 'is-selected' : ''].join(' ')}
              onClick={() => setMode(item.id)}
              onMouseEnter={() => setSelected(index)}
            >
              <span className="menuitem__key">
                <Keycap small>{index + 1}</Keycap>
              </span>
              <span className="menuitem__text">
                <span className="menuitem__title">{item.title}</span>
                <span className="menuitem__desc">{item.description}</span>
              </span>
              <span className="menuitem__go" aria-hidden="true">
                ↵
              </span>
            </button>
          </li>
        ))}
      </ul>

      {coverage.missing.length > 0 ? (
        <p className="dim pairmenu__note">
          {coverage.missing.length} pair{coverage.missing.length === 1 ? '' : 's'} you have drilled
          still have no word — the dictionary lists them.
        </p>
      ) : null}
    </DrillShell>
  );
}

export default LetterPairs;
