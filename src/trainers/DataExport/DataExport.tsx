/**
 * Get your data out (and back in).
 *
 * Export: one pretty-printed JSON bundle, or a CSV per store.
 * Import: a JSON bundle, validated then merged by id — additive, never
 * destructive. See `importBundle.ts` for exactly what is and is not merged.
 *
 * Two things here rewrite the log store, and they are the only two that do: the
 * pair-log repair, which removes reps that predate their pair's association,
 * and the Rapid regrade, which stamps old self-acknowledged hits as the hits
 * they were. Both show exactly what they will touch first, and both are the
 * reason the backup button sits directly above them. See `repair.ts`.
 */

import { useCallback, useMemo, useRef, useState } from 'react';
import { DrillShell, Keycap, StatBar, useDrillKeys } from '../../components';
import { formatMs } from '../../analytics';
import {
  ALL_STORES,
  STORE_LABELS,
  removePairLogs,
  storeSize,
  updatePairLogs,
  useFloorLogs,
  useMemoLogs,
  usePairDictionary,
  usePairLogs,
  useRecognitionLogs,
  useRecognitionSessions,
  useSettings,
  useTraceLogs,
  useWeakPairHistory,
} from '../../storage';
import { findPredatedPairLogs, findUngradedRapidHits, isUngradedRapidHit } from './repair';
import { floorCsv, memosCsv, pairsCsv, recognitionCsv, sessionsCsv, tracesCsv } from './csv';
import {
  bundleFrom,
  bundleJson,
  byteSize,
  downloadText,
  exportFilename,
  formatBytes,
} from './bundle';
import type { ImportResult } from './importBundle';
import { mergeBundle, parseBundle } from './importBundle';
import './dataExport.css';

type Outcome =
  | { kind: 'idle' }
  | { kind: 'error'; errors: string[] }
  | { kind: 'ok'; result: ImportResult; warnings: string[]; filename: string };

export default function DataExport() {
  const recognitionLogs = useRecognitionLogs();
  const recognitionSessions = useRecognitionSessions();
  const pairLogs = usePairLogs();
  const traceLogs = useTraceLogs();
  const memoLogs = useMemoLogs();
  const floorLogs = useFloorLogs();
  const dictionary = usePairDictionary();
  const weakHistory = useWeakPairHistory();
  const settings = useSettings();

  const fileInput = useRef<HTMLInputElement>(null);
  const [outcome, setOutcome] = useState<Outcome>({ kind: 'idle' });
  const [busy, setBusy] = useState(false);
  /** How many reps the last repair removed; `null` until one is run. */
  const [repaired, setRepaired] = useState<number | null>(null);
  /** How many reps the last regrade stamped; `null` until one is run. */
  const [regraded, setRegraded] = useState<number | null>(null);

  // Recomputed from the live logs, so it empties out the moment a repair runs.
  const repair = useMemo(
    () => findPredatedPairLogs(pairLogs, dictionary),
    [pairLogs, dictionary],
  );
  const regrade = useMemo(() => findUngradedRapidHits(pairLogs), [pairLogs]);

  const runRepair = useCallback(() => {
    const ids = new Set(repair.stale.map((l) => l.id));
    if (ids.size === 0) return;
    setRepaired(removePairLogs((log) => ids.has(log.id)));
  }, [repair.stale]);

  // Re-tests each record rather than matching the ids found at render time, so
  // a rep logged in another tab since then is regraded too, never half-missed.
  const runRegrade = useCallback(() => {
    setRegraded(updatePairLogs((log) => (isUngradedRapidHit(log) ? { ...log, correct: true } : log)));
  }, []);

  // Built from the live hooks, so both the size hint and the download reflect
  // whatever has just been logged in another tab.
  const json = useMemo(
    () =>
      bundleJson(
        bundleFrom({
          settings,
          recognitionLogs,
          recognitionSessions,
          pairLogs,
          traceLogs,
          memoLogs,
          floorLogs,
          pairDictionary: dictionary,
          weakPairs: weakHistory,
        }),
      ),
    [
      settings,
      recognitionLogs,
      recognitionSessions,
      pairLogs,
      traceLogs,
      memoLogs,
      floorLogs,
      dictionary,
      weakHistory,
    ],
  );

  const exportJson = useCallback(() => {
    downloadText(exportFilename('export', 'json'), json, 'application/json');
  }, [json]);

  const csvFiles = useMemo(
    () => [
      {
        id: 'recognition',
        label: 'Recognition logs',
        count: recognitionLogs.length,
        build: () => recognitionCsv(recognitionLogs, recognitionSessions),
      },
      {
        id: 'sessions',
        label: 'Recognition sessions',
        count: recognitionSessions.length,
        build: () => sessionsCsv(recognitionSessions),
      },
      {
        id: 'pairs',
        label: 'Pair logs',
        count: pairLogs.length,
        build: () => pairsCsv(pairLogs, dictionary),
      },
      {
        id: 'traces',
        label: 'Tracing logs',
        count: traceLogs.length,
        build: () => tracesCsv(traceLogs),
      },
      {
        id: 'memos',
        label: 'Memo logs',
        count: memoLogs.length,
        build: () => memosCsv(memoLogs),
      },
      {
        id: 'floor',
        label: 'Keyboard floor logs',
        count: floorLogs.length,
        build: () => floorCsv(floorLogs),
      },
    ],
    [recognitionLogs, recognitionSessions, pairLogs, traceLogs, memoLogs, floorLogs, dictionary],
  );

  const exportCsv = useCallback((id: string, build: () => string) => {
    downloadText(exportFilename(id, 'csv'), build(), 'text/csv');
  }, []);

  const exportAllCsv = useCallback(() => {
    for (const file of csvFiles) {
      if (file.count > 0) exportCsv(file.id, file.build);
    }
  }, [csvFiles, exportCsv]);

  const onFile = useCallback(async (file: File | undefined) => {
    if (!file) return;
    setBusy(true);
    try {
      const text = await file.text();
      const parsed = parseBundle(text);
      if (!parsed.ok) {
        setOutcome({ kind: 'error', errors: parsed.errors });
        return;
      }
      const result = mergeBundle(parsed.bundle);
      setOutcome({
        kind: 'ok',
        result,
        warnings: parsed.warnings,
        filename: file.name,
      });
    } catch (error) {
      setOutcome({
        kind: 'error',
        errors: [error instanceof Error ? error.message : 'Could not read the file.'],
      });
    } finally {
      setBusy(false);
      if (fileInput.current) fileInput.current.value = '';
    }
  }, []);

  const onKey = useCallback(
    (event: KeyboardEvent) => {
      if (event.key === 'j' || event.key === 'J') {
        event.preventDefault();
        exportJson();
        return;
      }
      if (event.key === 'c' || event.key === 'C') {
        event.preventDefault();
        exportAllCsv();
        return;
      }
      if (event.key === 'i' || event.key === 'I') {
        event.preventDefault();
        fileInput.current?.click();
      }
    },
    [exportAllCsv, exportJson],
  );
  useDrillKeys({ onKey, handleReserved: false });

  const totalRecords =
    recognitionLogs.length +
    recognitionSessions.length +
    pairLogs.length +
    traceLogs.length +
    memoLogs.length;

  return (
    <DrillShell
      className="dx"
      title="Export & import"
      subtitle="Your logs are yours. Everything here runs locally — nothing is uploaded."
      stats={
        <StatBar
          align="right"
          items={[
            { label: 'records', value: totalRecords },
            { label: 'bundle', value: formatBytes(byteSize(json)), mono: false },
          ]}
        />
      }
      shortcuts={[
        { keys: 'J', label: 'export JSON' },
        { keys: 'C', label: 'export all CSV' },
        { keys: 'I', label: 'import JSON' },
      ]}
    >
      <section className="panel">
        <h2 className="panel__title">Full backup — JSON</h2>
        <p className="panel__note">
          One pretty-printed file with settings, all four log stores, the recognition session
          setups, your pair dictionary and the weak-pair history. This is the file the importer
          below reads.
        </p>
        <div className="dx__big">
          <button type="button" className="btn btn--primary dx__bigbtn" onClick={exportJson}>
            Download {exportFilename('export', 'json')}
          </button>
          <Keycap>J</Keycap>
          <span className="dx__csvcount">
            {totalRecords} records · {formatBytes(byteSize(json))}
          </span>
        </div>
      </section>

      <section className="panel">
        <h2 className="panel__title">Repair pair logs</h2>
        <p className="panel__note">
          Reps logged on a pair <em>before</em> you wrote a word for it. They were timed while
          there was nothing to retrieve, so they hand a freshly encoded pair the worst time in
          its history and it is flagged weak the day it is born. Nothing counts them any more —
          this removes them outright. Reps on pairs you still have no word for are kept: they
          are what puts those pairs on the to-do list.
        </p>
        {repair.stale.length === 0 ? (
          <p className="dx__csvcount">
            {repaired === null
              ? 'Nothing to repair — no rep predates its pair’s word.'
              : `Removed ${repaired} rep${repaired === 1 ? '' : 's'}. Nothing left to repair.`}
            {repair.keptEncounters > 0
              ? ` (${repair.keptEncounters} encounter${repair.keptEncounters === 1 ? '' : 's'} with unencoded pairs kept.)`
              : ''}
          </p>
        ) : (
          <>
            <table className="dx__sizes">
              <thead>
                <tr>
                  <th scope="col">pair</th>
                  <th scope="col">word</th>
                  <th scope="col" className="num">reps</th>
                  <th scope="col" className="num">mean</th>
                </tr>
              </thead>
              <tbody>
                {repair.groups.slice(0, 12).map((group) => (
                  <tr key={group.pair}>
                    <th scope="row">{group.pair}</th>
                    <td>{group.word}</td>
                    <td className="num">{group.count}</td>
                    <td className="num">{formatMs(group.meanMs)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <div className="dx__big">
              <button type="button" className="btn btn--primary" onClick={runRepair}>
                Remove {repair.stale.length} rep{repair.stale.length === 1 ? '' : 's'} across{' '}
                {repair.groups.length} pair{repair.groups.length === 1 ? '' : 's'}
              </button>
              <span className="dx__csvcount">
                {repair.groups.length > 12 ? `${repair.groups.length - 12} more pairs · ` : ''}
                back it up above first — this cannot be undone
              </span>
            </div>
          </>
        )}
      </section>

      <section className="panel">
        <h2 className="panel__title">Regrade old Rapid reps</h2>
        <p className="panel__note">
          Rapid pairs used to file a Space — <em>I had it</em> — ungraded, while filing an{' '}
          <em>S</em> as a miss. Grading only the misses meant every accuracy the drill produced
          was misses over misses: 0% for a session that went well, and a single blank could hold
          a pair at 0% in the dictionary forever. Both halves are graded now. This stamps the
          reps written before that as the hits they were — nothing is deleted and no time is
          touched.
        </p>
        {regrade.hits.length === 0 ? (
          <p className="dx__csvcount">
            {regraded === null
              ? 'Nothing to regrade — every Rapid rep already carries a grade.'
              : `Regraded ${regraded} rep${regraded === 1 ? '' : 's'}. Nothing left to regrade.`}
          </p>
        ) : (
          <div className="dx__big">
            <button type="button" className="btn btn--primary" onClick={runRegrade}>
              Grade {regrade.hits.length} rep{regrade.hits.length === 1 ? '' : 's'} across{' '}
              {regrade.pairs} pair{regrade.pairs === 1 ? '' : 's'} as hits
            </button>
            <span className="dx__csvcount">
              {regrade.zeroed.length > 0
                ? `${regrade.zeroed.length} pair${regrade.zeroed.length === 1 ? '' : 's'} currently reading 0% — ${regrade.zeroed.slice(0, 8).join(', ')}${regrade.zeroed.length > 8 ? '…' : ''}`
                : 'no pair is stuck at 0% — this only fills in the missing hits'}
            </span>
          </div>
        )}
      </section>

      <section className="panel">
        <h2 className="panel__title">Spreadsheet — CSV per store</h2>
        <p className="panel__note">
          RFC 4180 quoting, so commas in memo errors and quotes in notes survive the trip. Memo
          times are in seconds. Every recognition row carries the setup it was drilled under —
          pool, cube mode, answer mode — so you can filter on it without a second table. Reps
          logged before sessions were recorded leave those columns empty.
        </p>
        <div className="dx__csvgrid">
          {csvFiles.map((file) => (
            <button
              key={file.id}
              type="button"
              className="btn dx__csvbtn"
              disabled={file.count === 0}
              onClick={() => exportCsv(file.id, file.build)}
            >
              <span>{file.label}</span>
              <span className="dx__csvcount">
                {file.count === 0 ? 'empty' : `${file.count} rows`}
              </span>
            </button>
          ))}
        </div>
        <div className="dx__big">
          <button
            type="button"
            className="btn"
            onClick={exportAllCsv}
            disabled={totalRecords === 0}
          >
            Download all five
          </button>
          <Keycap>C</Keycap>
        </div>
      </section>

      <section className="panel">
        <h2 className="panel__title">Import a JSON backup</h2>
        <p className="panel__note">
          Merged by record id: anything already here is left alone, so importing twice is
          harmless. Nothing is ever deleted. Settings are not imported, and weak pairs you have
          already resolved are not reopened.
        </p>
        <div className="dx__drop">
          <input
            ref={fileInput}
            type="file"
            accept="application/json,.json"
            className="dx__file"
            onChange={(event) => void onFile(event.target.files?.[0])}
          />
          <Keycap>I</Keycap>
          {busy ? <span className="dx__csvcount">reading…</span> : null}
        </div>

        {outcome.kind === 'error' ? (
          <div className="dx__result is-error">
            <strong className="dx__err">Import failed</strong>
            {outcome.errors.map((error, i) => (
              <span key={i} className="dx__err">
                {error}
              </span>
            ))}
          </div>
        ) : null}

        {outcome.kind === 'ok' ? (
          <div className="dx__result is-ok">
            <strong>
              Imported {outcome.result.totalAdded} new record
              {outcome.result.totalAdded === 1 ? '' : 's'} from {outcome.filename}
            </strong>
            {outcome.result.reports.map((report) => (
              <span key={report.store} className="dx__resultline">
                <span>{report.store}</span>
                <span>
                  +{report.added}
                  {report.skipped > 0 ? ` · ${report.skipped} skipped` : ''}
                  {report.note ? <span className="dx__resultnote"> ({report.note})</span> : null}
                </span>
              </span>
            ))}
            {outcome.warnings.map((warning, i) => (
              <span key={i} className="dx__warn">
                {warning}
              </span>
            ))}
          </div>
        ) : null}
      </section>

      <section className="panel">
        <h2 className="panel__title">What is stored</h2>
        <table className="dx__sizes">
          <thead>
            <tr>
              <th scope="col">store</th>
              <th scope="col" className="num">records</th>
            </tr>
          </thead>
          <tbody>
            {ALL_STORES.map((store) => (
              <tr key={store}>
                <th scope="row">{STORE_LABELS[store]}</th>
                <td className="num">{storeSize(store)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
    </DrillShell>
  );
}
