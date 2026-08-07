/**
 * Get your data out (and back in).
 *
 * Export: one pretty-printed JSON bundle, or a CSV per store.
 * Import: a JSON bundle, validated then merged by id — additive, never
 * destructive. See `importBundle.ts` for exactly what is and is not merged.
 */

import { useCallback, useMemo, useRef, useState } from 'react';
import { DrillShell, Keycap, StatBar, useDrillKeys } from '../../components';
import {
  ALL_STORES,
  STORE_LABELS,
  storeSize,
  useMemoLogs,
  usePairDictionary,
  usePairLogs,
  useRecognitionLogs,
  useSettings,
  useTraceLogs,
  useWeakPairHistory,
} from '../../storage';
import { memosCsv, pairsCsv, recognitionCsv, tracesCsv } from './csv';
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
  const pairLogs = usePairLogs();
  const traceLogs = useTraceLogs();
  const memoLogs = useMemoLogs();
  const dictionary = usePairDictionary();
  const weakHistory = useWeakPairHistory();
  const settings = useSettings();

  const fileInput = useRef<HTMLInputElement>(null);
  const [outcome, setOutcome] = useState<Outcome>({ kind: 'idle' });
  const [busy, setBusy] = useState(false);

  // Built from the live hooks, so both the size hint and the download reflect
  // whatever has just been logged in another tab.
  const json = useMemo(
    () =>
      bundleJson(
        bundleFrom({
          settings,
          recognitionLogs,
          pairLogs,
          traceLogs,
          memoLogs,
          pairDictionary: dictionary,
          weakPairs: weakHistory,
        }),
      ),
    [settings, recognitionLogs, pairLogs, traceLogs, memoLogs, dictionary, weakHistory],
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
        build: () => recognitionCsv(recognitionLogs),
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
    ],
    [recognitionLogs, pairLogs, traceLogs, memoLogs, dictionary],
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
    recognitionLogs.length + pairLogs.length + traceLogs.length + memoLogs.length;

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
          One pretty-printed file with settings, all four log stores, your pair dictionary and the
          weak-pair history. This is the file the importer below reads.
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
        <h2 className="panel__title">Spreadsheet — CSV per store</h2>
        <p className="panel__note">
          RFC 4180 quoting, so commas in memo errors and quotes in notes survive the trip. Memo
          times are in seconds.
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
            Download all four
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
