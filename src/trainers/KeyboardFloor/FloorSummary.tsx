/**
 * =============================================================================
 * Keyboard floor — set summary
 * =============================================================================
 *
 * The headline is the MEDIAN OF THE CORRECT REPS, and the point of the screen
 * is the line under it: what your sticker recognition costs once this floor is
 * taken out of it.
 *
 * The floor is saved automatically when the set qualifies (enough correct reps,
 * a plausible median). It is a measurement, not a preference — there is nothing
 * for the user to decide, and a "save?" prompt would only invite banking a
 * flukey 12-rep set as the number every other screen subtracts.
 */

import { useEffect, useMemo, useRef } from 'react';
import {
  formatMs,
  formatPercent,
  keyboardFloor,
  median,
  mentalMs,
  recognitionBand,
} from '../../analytics';
import { Keycap, useDrillKeys, useHelp } from '../../components';
import { navigateHome } from '../../app/router';
import { getRecognitionLogs, updateSettings, useSettings } from '../../storage';
import type { FloorConfig, FloorRep } from './keyboardFloor';
import { calibrationFrom, floorLetterStats, summarizeFloor } from './keyboardFloor';
import './keyboardFloor.css';

/** How many recent sticker reps the comparison median is drawn from. */
const RECOGNITION_WINDOW = 100;

function Headline({ value, label, tone }: { value: string; label: string; tone?: string }) {
  return (
    <div className="recog-headline__item">
      <span className={['recog-headline__value', tone].filter(Boolean).join(' ')}>{value}</span>
      <span className="recog-headline__label">{label}</span>
    </div>
  );
}

/** The median of your recent typed sticker reps, or `null` when there are none. */
function recentRecognitionMedian(): number | null {
  const reps = getRecognitionLogs()
    .filter((l) => l.mode === 'sticker-recognition' && l.correct)
    .slice(-RECOGNITION_WINDOW);
  if (reps.length < 10) return null;
  return median(reps.map((r) => r.latencyMs));
}

export interface FloorSummaryProps {
  config: FloorConfig;
  reps: readonly FloorRep[];
  falseStarts: number;
  onAgain: () => void;
  onReconfigure: () => void;
}

export function FloorSummary({
  config,
  reps,
  falseStarts,
  onAgain,
  onReconfigure,
}: FloorSummaryProps) {
  const help = useHelp();
  const settings = useSettings();
  const summary = useMemo(() => summarizeFloor(reps), [reps]);
  const calibration = useMemo(() => calibrationFrom(summary), [summary]);
  const letters = useMemo(() => floorLetterStats(reps), [reps]);
  const recognitionMedian = useMemo(recentRecognitionMedian, [reps]);

  // Write the floor once per set, not once per render.
  const saved = useRef(false);
  useEffect(() => {
    if (saved.current || calibration.status !== 'ok') return;
    saved.current = true;
    updateSettings({
      keyboardFloorMs: Math.round(calibration.ms),
      keyboardFloorAt: new Date().toISOString(),
    });
  }, [calibration]);

  useDrillKeys({
    onKey: (event) => {
      if (event.key === 'r' || event.key === 'R') {
        event.preventDefault();
        onAgain();
      } else if (event.key === 'c' || event.key === 'C') {
        event.preventDefault();
        onReconfigure();
      }
    },
    onExit: navigateHome,
    onHelp: () => help.setOpen(true),
    enabled: !help.open,
  });

  // The floor to reason with: this set when it qualified, otherwise whatever is
  // already saved (or the assumption).
  const floor =
    calibration.status === 'ok'
      ? { ms: calibration.ms, measured: true, at: null }
      : keyboardFloor(settings);

  const slowest = letters.slice(0, 6);

  return (
    <div className="page">
      <header className="page__head">
        <button type="button" className="btn btn--ghost" onClick={navigateHome}>
          ← Menu
        </button>
        <h1 className="page__title">Keyboard floor · set</h1>
        <span className="dim mono">{config.count} cards</span>
      </header>

      <section className="panel">
        <div className="recog-headline">
          <Headline value={formatMs(summary.medianMs)} label="median (the floor)" tone="tone-good" />
          <Headline value={formatMs(summary.meanMs)} label="mean" />
          <Headline value={formatMs(summary.p90Ms)} label="p90" />
          <Headline value={formatMs(summary.bestMs)} label="best" />
          <Headline
            value={formatPercent(1 - summary.accuracy)}
            label="wrong key"
            tone={summary.accuracy >= 0.95 ? 'tone-good' : 'tone-warn'}
          />
          <Headline value={String(falseStarts)} label="false starts" />
        </div>
        <p className={`panel__note ${calibration.status === 'ok' ? 'tone-good' : 'tone-warn'}`}>
          {calibration.reason}
        </p>
      </section>

      <section className="panel">
        <h2 className="panel__title">What this makes of your recognition</h2>
        {recognitionMedian === null ? (
          <p className="panel__note">
            No sticker reps to compare against yet. Run a recognition set and come back — this
            number is only useful as something to subtract.
          </p>
        ) : (
          <>
            <div className="kf-split">
              <span
                className="kf-split__seg kf-split__seg--mental"
                style={{ flexGrow: Math.max(1, mentalMs(recognitionMedian, floor.ms)) }}
              >
                {formatMs(mentalMs(recognitionMedian, floor.ms))} recognition
              </span>
              <span
                className="kf-split__seg kf-split__seg--floor"
                style={{ flexGrow: Math.max(1, Math.min(floor.ms, recognitionMedian)) }}
              >
                {formatMs(Math.min(floor.ms, recognitionMedian))} keyboard
              </span>
            </div>
            <p className="panel__note">
              Your recent sticker median is <b>{formatMs(recognitionMedian)}</b> typed —{' '}
              <b>{recognitionBand(recognitionMedian).label}</b>. Take this floor out of it and
              roughly <b>{formatMs(mentalMs(recognitionMedian, floor.ms))}</b> of each rep is
              actually sticker association; the rest is finding the key, and you never pay it on
              the cube. The two stages overlap a little, so read the split as an estimate rather
              than an exact subtraction.
            </p>
          </>
        )}
      </section>

      {slowest.length > 0 ? (
        <section className="panel">
          <h2 className="panel__title">Slowest keys</h2>
          <div className="recog-misses">
            {slowest.map((stat) => (
              <span className="recog-miss" key={stat.letter}>
                <strong>{stat.letter}</strong> {formatMs(stat.meanMs)}
                {stat.errors > 0 ? ` · ${stat.errors} wrong` : ''}
              </span>
            ))}
          </div>
          <p className="panel__note">
            A key that is consistently slow here is slow in every other drill too — the letter is
            not the problem, the reach is.
          </p>
        </section>
      ) : null}

      <div className="recog-start">
        <button type="button" className="btn btn--primary" onClick={onAgain}>
          Again <Keycap small>R</Keycap>
        </button>
        <button type="button" className="btn" onClick={onReconfigure}>
          Change setup <Keycap small>C</Keycap>
        </button>
        <span className="dim">
          <Keycap small>Esc</Keycap> menu
        </span>
      </div>
    </div>
  );
}

export default FloorSummary;
