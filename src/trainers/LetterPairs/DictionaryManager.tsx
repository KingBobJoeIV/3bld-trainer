/**
 * The dictionary manager.
 *
 * The dictionary is never pre-generated: 24×23 blank rows would be a chore, not
 * a tool. It grows from pairs actually met in practice, so the most important
 * thing on this screen is the coverage line — "you have met these pairs and
 * still have no word for them" — with one click to fill each gap.
 *
 * Stats come from the pair logs, so a word you keep fumbling shows up as slow
 * or inaccurate right next to the word itself.
 */

import { useCallback, useMemo, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { DrillShell, Keycap, StatBar, useDrillKeys } from '../../components';
import type { ShortcutHint } from '../../components';
import { formatMs, formatPercent, perPairStats } from '../../analytics';
import {
  deletePairAssociation,
  setPairAssociation,
  toggleWeakPair,
  usePairDictionary,
  usePairLogs,
  useSettings,
  useWeakPairs,
} from '../../storage';
import {
  coverageReport,
  dictionaryRows,
  isValidPair,
  sanitizePairInput,
  weakPairSet,
} from './pairLogic';
import type { DictionarySort } from './pairLogic';

const SHORTCUTS: ShortcutHint[] = [
  { keys: '/', label: 'Jump to the search box' },
  { keys: '↵', label: 'Save the pair being edited' },
];

const SORTS: { id: DictionarySort; label: string }[] = [
  { id: 'alpha', label: 'A–X' },
  { id: 'recent', label: 'newest' },
  { id: 'weakest', label: 'weakest' },
];

export function DictionaryManager({ onExit }: { onExit: () => void }) {
  const dictionary = usePairDictionary();
  const logs = usePairLogs();
  const weakEntries = useWeakPairs();
  const settings = useSettings();

  const [query, setQuery] = useState('');
  const [sort, setSort] = useState<DictionarySort>('alpha');
  const [formPair, setFormPair] = useState('');
  const [formWord, setFormWord] = useState('');
  const [formNote, setFormNote] = useState('');
  const [pendingDelete, setPendingDelete] = useState<string | null>(null);
  const [flash, setFlash] = useState<string | null>(null);

  const searchRef = useRef<HTMLInputElement>(null);
  const wordRef = useRef<HTMLInputElement>(null);
  const pairRef = useRef<HTMLInputElement>(null);

  const weakQueue = useMemo(() => weakEntries.map((e) => e.pair), [weakEntries]);
  const weakQueueSet = useMemo(() => new Set(weakQueue), [weakQueue]);
  const stats = useMemo(
    () => perPairStats(logs, { recentWindow: settings.weakCriteria.recentWindow }),
    [logs, settings.weakCriteria.recentWindow],
  );
  const weak = useMemo(
    () => weakPairSet({ dictionary, weakQueue, logs, criteria: settings.weakCriteria }),
    [dictionary, weakQueue, logs, settings.weakCriteria],
  );
  const coverage = useMemo(() => coverageReport(dictionary, logs), [dictionary, logs]);
  const rows = useMemo(
    () => dictionaryRows({ dictionary, stats, weak, query, sort }),
    [dictionary, stats, weak, query, sort],
  );

  const total = Object.keys(dictionary).length;
  const editingExisting = isValidPair(formPair) && dictionary[formPair] !== undefined;

  const loadIntoForm = useCallback(
    (pair: string, focus: 'word' | 'pair' = 'word') => {
      const entry = dictionary[pair];
      setFormPair(pair);
      setFormWord(entry?.word ?? '');
      setFormNote(entry?.note ?? '');
      setPendingDelete(null);
      window.setTimeout(() => {
        if (focus === 'word') wordRef.current?.focus();
        else pairRef.current?.focus();
      }, 0);
    },
    [dictionary],
  );

  const clearForm = useCallback(() => {
    setFormPair('');
    setFormWord('');
    setFormNote('');
  }, []);

  const submit = useCallback(
    (event: FormEvent) => {
      event.preventDefault();
      const pair = sanitizePairInput(formPair);
      const word = formWord.trim();
      if (!isValidPair(pair) || word === '') return;
      const note = formNote.trim();
      setPairAssociation(pair, word, note === '' ? undefined : note);
      setFlash(pair);
      clearForm();
      pairRef.current?.focus();
    },
    [formPair, formWord, formNote, clearForm],
  );

  const remove = useCallback((pair: string) => {
    deletePairAssociation(pair);
    setPendingDelete(null);
  }, []);

  // `/` is the only bare hotkey here: every letter key on this screen is
  // either being typed into a field or meaningless, and `useDrillKeys`
  // suppresses shortcuts entirely while a field has focus.
  const onKey = useCallback((event: KeyboardEvent) => {
    if (event.key === '/') {
      event.preventDefault();
      searchRef.current?.focus();
    }
  }, []);
  useDrillKeys({ onKey });

  const formValid = isValidPair(sanitizePairInput(formPair)) && formWord.trim() !== '';

  return (
    <DrillShell
      title="Pair dictionary"
      subtitle={`${coverage.savedCount} word${coverage.savedCount === 1 ? '' : 's'} saved${
        total > coverage.savedCount ? ` · ${total - coverage.savedCount} blank` : ''
      }`}
      shortcuts={SHORTCUTS}
      onExit={onExit}
      stats={
        <StatBar
          align="right"
          items={[
            { label: 'saved', value: coverage.savedCount },
            { label: 'met', value: coverage.encounteredCount },
            {
              label: 'gaps',
              value: coverage.missing.length,
              tone: coverage.missing.length > 0 ? 'warn' : 'good',
            },
            { label: 'weak', value: weakQueue.length, tone: weakQueue.length ? 'warn' : 'muted' },
          ]}
        />
      }
    >
      <div className="dict">
        {/* ------------------------------------------------------------- */}
        <form className="dict__form panel" onSubmit={submit}>
          <h2 className="panel__title">{editingExisting ? 'Edit association' : 'Add association'}</h2>
          <div className="dict__formrow">
            <label className="field dict__field dict__field--pair">
              <span className="field__label">pair</span>
              <input
                ref={pairRef}
                className="input mono"
                type="text"
                value={formPair}
                maxLength={2}
                placeholder="KR"
                autoComplete="off"
                spellCheck={false}
                onChange={(e) => {
                  setFormPair(sanitizePairInput(e.target.value));
                  setFlash(null);
                }}
              />
            </label>
            <label className="field dict__field">
              <span className="field__label">word</span>
              <input
                ref={wordRef}
                className="input"
                type="text"
                value={formWord}
                placeholder="car"
                autoComplete="off"
                onChange={(e) => setFormWord(e.target.value)}
              />
            </label>
            <label className="field dict__field">
              <span className="field__label">note (optional)</span>
              <input
                className="input"
                type="text"
                value={formNote}
                placeholder="red one, engine noise…"
                autoComplete="off"
                onChange={(e) => setFormNote(e.target.value)}
              />
            </label>
            <div className="dict__formactions">
              <button type="submit" className="btn btn--primary" disabled={!formValid}>
                {editingExisting ? 'Update' : 'Save'} <Keycap small>↵</Keycap>
              </button>
              {formPair || formWord || formNote ? (
                <button type="button" className="btn btn--ghost" onClick={clearForm}>
                  Clear
                </button>
              ) : null}
            </div>
          </div>
          <p className="field__hint">
            Sound, not spelling — KR is “car”, KT is “cat”, SN is “sun”.
            {flash ? <span className="badge badge--good">{flash} saved</span> : null}
          </p>
        </form>

        {/* ------------------------------------------------------------- */}
        {coverage.missing.length > 0 ? (
          <section className="panel dict__gaps">
            <h2 className="panel__title">Met in practice, still no word</h2>
            <p className="panel__note">
              {coverage.missing.length} pair{coverage.missing.length === 1 ? '' : 's'} — most
              recently met first. Click one to fill it in.
            </p>
            <div className="dict__chips">
              {coverage.missing.slice(0, 60).map((pair) => (
                <button
                  key={pair}
                  type="button"
                  className="chip mono"
                  onClick={() => loadIntoForm(pair)}
                >
                  {pair}
                </button>
              ))}
              {coverage.missing.length > 60 ? (
                <span className="dim">+{coverage.missing.length - 60} more</span>
              ) : null}
            </div>
          </section>
        ) : null}

        {/* ------------------------------------------------------------- */}
        <div className="dict__controls">
          <label className="field dict__search">
            <span className="field__label">
              search <Keycap small>/</Keycap>
            </span>
            <input
              ref={searchRef}
              className="input"
              type="search"
              value={query}
              placeholder="pair, word or note…"
              autoComplete="off"
              onChange={(e) => setQuery(e.target.value)}
            />
          </label>
          <div className="dict__sorts">
            <span className="field__label">sort</span>
            {SORTS.map((option) => (
              <button
                key={option.id}
                type="button"
                className={['btn', 'btn--tiny', sort === option.id ? 'btn--primary' : ''].join(' ')}
                onClick={() => setSort(option.id)}
              >
                {option.label}
              </button>
            ))}
          </div>
        </div>

        {/* ------------------------------------------------------------- */}
        {rows.length === 0 ? (
          <p className="pairempty__title">
            {total === 0
              ? 'No associations yet. Add one above, or let Rapid mode throw pairs at you.'
              : 'Nothing matches that search.'}
          </p>
        ) : (
          <table className="results pairtable">
            <thead>
              <tr>
                <th scope="col">pair</th>
                <th scope="col">word</th>
                <th scope="col">note</th>
                <th scope="col" className="num">
                  n
                </th>
                <th scope="col" className="num">
                  mean
                </th>
                <th scope="col" className="num">
                  acc
                </th>
                <th scope="col" />
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.pair} className={row.weak ? 'is-weak' : undefined}>
                  <th scope="row">
                    <span className="mono results__label">{row.pair}</span>
                    {weakQueueSet.has(row.pair) ? (
                      <span className="badge badge--warn">weak</span>
                    ) : null}
                  </th>
                  <td>{row.word || <em className="dim">— blank</em>}</td>
                  <td className="dim">{row.note}</td>
                  <td className="num mono">{row.stats?.count ?? '–'}</td>
                  <td className="num mono">
                    {/* A pair only ever met while unencoded has reps but no
                        time — showing its 0 as a latency would read as
                        instant. */}
                    {row.stats && row.stats.recentTimedCount > 0
                      ? formatMs(row.stats.recentMeanMs)
                      : '–'}
                  </td>
                  <td className="num mono">
                    {row.stats ? formatPercent(row.stats.recentAccuracy) : '–'}
                  </td>
                  <td className="pairtable__actions">
                    {pendingDelete === row.pair ? (
                      <>
                        <button
                          type="button"
                          className="btn btn--tiny btn--danger"
                          onClick={() => remove(row.pair)}
                        >
                          Delete {row.pair}?
                        </button>
                        <button
                          type="button"
                          className="btn btn--tiny btn--ghost"
                          onClick={() => setPendingDelete(null)}
                        >
                          Keep
                        </button>
                      </>
                    ) : (
                      <>
                        <button
                          type="button"
                          className="btn btn--tiny btn--ghost"
                          onClick={() => loadIntoForm(row.pair)}
                        >
                          Edit
                        </button>
                        <button
                          type="button"
                          className="btn btn--tiny btn--ghost"
                          onClick={() => toggleWeakPair(row.pair)}
                        >
                          {weakQueueSet.has(row.pair) ? 'Unflag' : 'Flag'}
                        </button>
                        <button
                          type="button"
                          className="btn btn--tiny btn--ghost"
                          onClick={() => setPendingDelete(row.pair)}
                        >
                          Delete
                        </button>
                      </>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </DrillShell>
  );
}

export default DictionaryManager;
