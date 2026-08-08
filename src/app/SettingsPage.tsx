/**
 * Settings: every field of the `Settings` record, plus a danger zone for
 * wiping individual stores.
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import type { ChangeEvent, ReactNode } from 'react';
import type { SpeffzLetter } from '../cube';
import { ALL_LETTERS, stickerToPieceName } from '../cube';
import { Keycap, useDrillKeys, useHelp } from '../components';
import { formatMs, instantThresholdMs, keyboardFloor, splitSentence } from '../analytics';
import {
  ALL_STORES,
  DEFAULT_SETTINGS,
  STORE_LABELS,
  clearStore,
  exportAll,
  importAll,
  resetSettings,
  storeSize,
  updateSettings,
  useSettings,
} from '../storage';
import type { StoreName } from '../storage';
import { navigate, navigateHome } from './router';
import '../trainers/KeyboardFloor/keyboardFloor.css';

// ---------------------------------------------------------------------------
// Field primitives
// ---------------------------------------------------------------------------

function Field({
  label,
  hint,
  children,
}: {
  label: string;
  hint?: ReactNode;
  children: ReactNode;
}) {
  return (
    <label className="field">
      <span className="field__label">{label}</span>
      {children}
      {hint ? <span className="field__hint">{hint}</span> : null}
    </label>
  );
}

function NumberField({
  label,
  hint,
  value,
  min,
  max,
  step = 1,
  suffix,
  onChange,
}: {
  label: string;
  hint?: ReactNode;
  value: number;
  min?: number;
  max?: number;
  step?: number;
  suffix?: string;
  onChange: (value: number) => void;
}) {
  return (
    <Field label={label} hint={hint}>
      <span className="field__inputrow">
        <input
          className="input mono"
          type="number"
          value={Number.isFinite(value) ? value : ''}
          min={min}
          max={max}
          step={step}
          onChange={(e) => {
            const n = Number(e.target.value);
            if (Number.isFinite(n)) onChange(n);
          }}
        />
        {suffix ? <span className="field__suffix">{suffix}</span> : null}
      </span>
    </Field>
  );
}

function BufferField({
  label,
  hint,
  value,
  pieceType,
  onChange,
}: {
  label: string;
  hint?: ReactNode;
  value: SpeffzLetter;
  pieceType: 'corner' | 'edge';
  onChange: (value: SpeffzLetter) => void;
}) {
  return (
    <Field label={label} hint={hint}>
      <select
        className="input mono"
        value={value}
        onChange={(e) => onChange(e.target.value as SpeffzLetter)}
      >
        {ALL_LETTERS.map((letter) => (
          <option key={letter} value={letter}>
            {letter} — {stickerToPieceName(letter, pieceType)}
          </option>
        ))}
      </select>
    </Field>
  );
}

function ToggleField({
  label,
  hint,
  value,
  onChange,
}: {
  label: string;
  hint?: ReactNode;
  value: boolean;
  onChange: (value: boolean) => void;
}) {
  return (
    <label className="field field--toggle">
      <input type="checkbox" checked={value} onChange={(e) => onChange(e.target.checked)} />
      <span>
        <span className="field__label">{label}</span>
        {hint ? <span className="field__hint">{hint}</span> : null}
      </span>
    </label>
  );
}

// ---------------------------------------------------------------------------
// Backup & restore
// ---------------------------------------------------------------------------

/** `2026-08-07T14-22-31` — safe in a filename, still sorts chronologically. */
function backupStamp(): string {
  return new Date().toISOString().slice(0, 19).replace(/:/g, '-');
}

function BackupPanel() {
  const [copied, setCopied] = useState(false);
  const [status, setStatus] = useState<{ tone: 'good' | 'bad'; text: string } | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);

  const copyBackup = useCallback(() => {
    const json = JSON.stringify(exportAll(), null, 2);
    navigator.clipboard?.writeText(json).then(
      () => setCopied(true),
      () => setCopied(false),
    );
  }, []);

  const downloadBackup = useCallback(() => {
    const json = JSON.stringify(exportAll(), null, 2);
    const url = URL.createObjectURL(new Blob([json], { type: 'application/json' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = `3bld-backup-${backupStamp()}.json`;
    link.click();
    URL.revokeObjectURL(url);
  }, []);

  const restore = useCallback((text: string) => {
    try {
      const restored = importAll(JSON.parse(text));
      setStatus({
        tone: 'good',
        text: `Restored ${restored.length} store${restored.length === 1 ? '' : 's'}: ${restored
          .map((name) => STORE_LABELS[name])
          .join(', ')}.`,
      });
    } catch (err) {
      setStatus({ tone: 'bad', text: `Could not restore: ${(err as Error).message}` });
    }
  }, []);

  const onFile = useCallback(
    (event: ChangeEvent<HTMLInputElement>) => {
      const file = event.target.files?.[0];
      event.target.value = '';
      if (!file) return;
      file.text().then(restore, () => setStatus({ tone: 'bad', text: 'Could not read that file.' }));
    },
    [restore],
  );

  const pasteRestore = useCallback(() => {
    navigator.clipboard?.readText().then(restore, () =>
      setStatus({ tone: 'bad', text: 'Clipboard read was blocked — use "Restore from file".' }),
    );
  }, [restore]);

  return (
    <section className="panel">
      <h2 className="panel__title">Backup &amp; restore</h2>
      <p className="panel__note">
        History is stored in this browser under <span className="mono">{location.origin}</span>.
        A different origin — including the same host on a different port — has its own separate
        history, so a backup file is the only thing that moves data between them.
      </p>

      <div className="danger__row">
        <button type="button" className="btn" onClick={downloadBackup}>
          Download backup file
        </button>
        <button type="button" className="btn btn--ghost" onClick={copyBackup}>
          Copy backup JSON
        </button>
        {copied ? <span className="tone-good">Copied.</span> : null}
      </div>

      <div className="danger__row">
        <button type="button" className="btn btn--ghost" onClick={() => fileInput.current?.click()}>
          Restore from file
        </button>
        <button type="button" className="btn btn--ghost" onClick={pasteRestore}>
          Restore from clipboard
        </button>
        <input
          ref={fileInput}
          type="file"
          accept="application/json,.json"
          hidden
          onChange={onFile}
        />
      </div>
      <p className="panel__note">
        Restoring overwrites every store the backup contains; stores it does not mention are left
        as they are.
      </p>
      {status ? (
        <p className={status.tone === 'good' ? 'tone-good' : 'tone-bad'}>{status.text}</p>
      ) : null}
    </section>
  );
}

// ---------------------------------------------------------------------------
// Danger zone
// ---------------------------------------------------------------------------

function DangerZone() {
  const [confirming, setConfirming] = useState<StoreName | 'all' | null>(null);
  // Bumped after a clear so the record counts below refresh.
  const [, bumpCounts] = useState(0);

  return (
    <section className="panel panel--danger">
      <h2 className="panel__title">Danger zone</h2>
      <p className="panel__note">
        Everything lives in this browser's localStorage. Clearing site data — or these buttons —
        loses it permanently. Take a backup first.
      </p>

      <ul className="danger__list">
        {ALL_STORES.map((store) => (
          <li key={store}>
            <span className="danger__name">
              {STORE_LABELS[store]} <span className="dim mono">({storeSize(store)})</span>
            </span>
            {confirming === store ? (
              <span className="danger__confirm">
                <button
                  type="button"
                  className="btn btn--danger"
                  onClick={() => {
                    if (store === 'settings') resetSettings();
                    else clearStore(store);
                    setConfirming(null);
                    bumpCounts((n) => n + 1);
                  }}
                >
                  Really clear
                </button>
                <button type="button" className="btn btn--ghost" onClick={() => setConfirming(null)}>
                  Cancel
                </button>
              </span>
            ) : (
              <button type="button" className="btn btn--ghost" onClick={() => setConfirming(store)}>
                Clear
              </button>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}

// ---------------------------------------------------------------------------
// Page
// ---------------------------------------------------------------------------

/** The settings screen. */
export function SettingsPage() {
  const settings = useSettings();
  const help = useHelp();
  const floor = keyboardFloor(settings);

  useEffect(() => {
    document.title = 'Settings · 3BLD';
  }, []);

  useDrillKeys({ onExit: navigateHome, onHelp: () => help.setOpen(true), enabled: !help.open });

  return (
    <div className="page">
      <header className="page__head">
        <button type="button" className="btn btn--ghost" onClick={navigateHome}>
          ← Menu
        </button>
        <h1 className="page__title">Settings</h1>
        <span className="dim">
          <Keycap small>Esc</Keycap> to go back
        </span>
      </header>

      <section className="panel">
        <h2 className="panel__title">Buffers</h2>
        <div className="panel__grid">
          <BufferField
            label="Corner buffer"
            hint={`Default ${DEFAULT_SETTINGS.cornerBuffer} (UBL).`}
            value={settings.cornerBuffer}
            pieceType="corner"
            onChange={(cornerBuffer) => updateSettings({ cornerBuffer })}
          />
          <BufferField
            label="Edge buffer"
            hint={`Default ${DEFAULT_SETTINGS.edgeBuffer} (UR).`}
            value={settings.edgeBuffer}
            pieceType="edge"
            onChange={(edgeBuffer) => updateSettings({ edgeBuffer })}
          />
        </div>
      </section>

      <section className="panel">
        <h2 className="panel__title">Recognition benchmark</h2>
        <p className="panel__note">
          A typed rep measures four things: seeing the sticker, recognising the letter, starting
          the finger and hitting the key. Only the first half is memo — on the cube the letter
          arrives and you carry straight on tracing, with no key to find. So the benchmark here is{' '}
          <b>median under 1.0s typed with very few reps past 1.5s</b>, not sub-0.5s, which would
          ask for about 0.15s of actual recognition.
        </p>
        <div className="kf-current">
          <span className="kf-current__value mono">{formatMs(floor.ms)}</span>
          <span className="kf-current__label">
            {floor.measured
              ? `measured keyboard floor${floor.at ? ` · ${floor.at.slice(0, 10)}` : ''}`
              : 'assumed keyboard floor — never measured'}
          </span>
          <button type="button" className="btn btn--ghost" onClick={() => navigate('/keyboard-floor')}>
            {floor.measured ? 'Re-measure' : 'Measure it'}
          </button>
        </div>
        <p className="panel__note dim">
          {splitSentence(settings.recognitionTargetMs, floor)}. The floor is what the keyboard-floor
          drill measures — a giant letter with nothing to recognise — and it is what the snap and
          no-derivation drills add to their instant thresholds, currently{' '}
          <b>{formatMs(instantThresholdMs(floor.ms))}</b>.
        </p>
      </section>

      <section className="panel">
        <h2 className="panel__title">Targets</h2>
        <div className="panel__grid">
          <NumberField
            label="Recognition target"
            hint="Typed, keyboard tax included. A rep slower than this is flagged in the drill."
            value={settings.recognitionTargetMs}
            min={100}
            max={10000}
            step={50}
            suffix="ms"
            onChange={(recognitionTargetMs) => updateSettings({ recognitionTargetMs })}
          />
          <NumberField
            label="Letter pair target"
            value={settings.pairTargetMs}
            min={100}
            max={20000}
            step={50}
            suffix="ms"
            onChange={(pairTargetMs) => updateSettings({ pairTargetMs })}
          />
          <NumberField
            label="Full memo target"
            value={settings.memoTargetSec}
            min={5}
            max={600}
            step={1}
            suffix="s"
            onChange={(memoTargetSec) => updateSettings({ memoTargetSec })}
          />
          <NumberField
            label="Retention delay"
            hint="How long a memo must be held before recall."
            value={settings.retentionDelaySec}
            min={0}
            max={600}
            step={1}
            suffix="s"
            onChange={(retentionDelaySec) => updateSettings({ retentionDelaySec })}
          />
        </div>
      </section>

      <section className="panel">
        <h2 className="panel__title">Weakness detection</h2>
        <p className="panel__note">
          An item is weak when, over its last few attempts, accuracy drops below the floor or the
          average latency rises above the ceiling. Relative mode compares each item against your
          other items too, so that while everything is still above target you get the worst slice
          to drill instead of the whole alphabet.
        </p>
        <div className="panel__grid">
          <NumberField
            label="Recent window"
            hint="Attempts considered."
            value={settings.weakCriteria.recentWindow}
            min={1}
            max={500}
            step={1}
            suffix="reps"
            onChange={(recentWindow) => updateSettings({ weakCriteria: { recentWindow } })}
          />
          <NumberField
            label="Max average latency"
            hint="The fixed ceiling. Relative mode can relax it, never tighten it."
            value={settings.weakCriteria.maxAvgLatencyMs}
            min={100}
            max={30000}
            step={50}
            suffix="ms"
            onChange={(maxAvgLatencyMs) => updateSettings({ weakCriteria: { maxAvgLatencyMs } })}
          />
          <NumberField
            label="Min accuracy"
            hint="0–1. The fixed floor."
            value={settings.weakCriteria.minAccuracy}
            min={0}
            max={1}
            step={0.01}
            onChange={(minAccuracy) =>
              updateSettings({ weakCriteria: { minAccuracy: Math.min(1, Math.max(0, minAccuracy)) } })
            }
          />
          <ToggleField
            label="Relative to my current times"
            hint="Judge each letter or pair against the rest of them, not just the fixed targets."
            value={settings.weakCriteria.relative}
            onChange={(relative) => updateSettings({ weakCriteria: { relative } })}
          />
          <NumberField
            label="Weakest share"
            hint="Relative mode aims to flag about this much of a set. Needs 4+ items with reps."
            value={Math.round(settings.weakCriteria.weakestFraction * 100)}
            min={5}
            max={90}
            step={5}
            suffix="%"
            onChange={(percent) =>
              updateSettings({
                weakCriteria: {
                  weakestFraction: Math.min(0.9, Math.max(0.05, percent / 100)),
                },
              })
            }
          />
        </div>
      </section>

      <section className="panel">
        <h2 className="panel__title">Speed ladder</h2>
        <div className="panel__grid">
          <NumberField
            label="Level"
            value={settings.speedLadder.level}
            min={1}
            max={99}
            step={1}
            onChange={(level) => updateSettings({ speedLadder: { level } })}
          />
          <NumberField
            label="Streak"
            value={settings.speedLadder.streak}
            min={0}
            step={1}
            onChange={(streak) => updateSettings({ speedLadder: { streak } })}
          />
        </div>
      </section>

      <section className="panel">
        <h2 className="panel__title">Behaviour</h2>
        <ToggleField
          label="Reveal the correct trace after each rep"
          hint="Turn off for pure testing conditions."
          value={settings.revealTraceAfter}
          onChange={(revealTraceAfter) => updateSettings({ revealTraceAfter })}
        />
        <ToggleField
          label="Debug mode"
          hint="Shows scrambles, seeds, raw timings and cycle structure inside drills."
          value={settings.debugMode}
          onChange={(debugMode) => updateSettings({ debugMode })}
        />
        <div className="danger__row">
          <button type="button" className="btn btn--ghost" onClick={resetSettings}>
            Reset all settings to defaults
          </button>
        </div>
      </section>

      <BackupPanel />
      <DangerZone />
    </div>
  );
}

export default SettingsPage;
