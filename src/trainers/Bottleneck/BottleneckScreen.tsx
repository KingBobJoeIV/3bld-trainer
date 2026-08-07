/**
 * "Why is my memo slow?" — one screen that ranks every sub-skill of a 3BLD
 * memo by how far off target it is, and hands you the drill that fixes the
 * worst one.
 *
 * All numbers come from {@link analyzeBottlenecks}; this file only renders.
 */

import { useCallback, useMemo, useState } from 'react';
import {
  DrillShell,
  Keycap,
  ResultsTable,
  Sparkline,
  StatBar,
  useDrillKeys,
} from '../../components';
import {
  useMemoLogs,
  usePairDictionary,
  usePairLogs,
  useRecognitionLogs,
  useSettings,
  useTraceLogs,
} from '../../storage';
import { navigate } from '../../app/router';
import type { DeepLink, SkillCard, SkillStatus, WindowId } from './bottleneck';
import { MIN_SAMPLES, STATUS_LABELS, WINDOWS, analyzeBottlenecks } from './bottleneck';
import './bottleneck.css';

const TONE: Record<SkillStatus, string> = {
  good: 'tone-good',
  warn: 'tone-warn',
  'needs-work': 'tone-bad',
  insufficient: 'tone-muted',
};

function go(link: DeepLink): void {
  navigate(link.path, link.params);
}

function LaunchButton({
  link,
  primary,
  shortcut,
}: {
  link: DeepLink;
  primary?: boolean;
  shortcut?: string;
}) {
  return (
    <span className="bn__go">
      <button
        type="button"
        className={primary ? 'btn btn--primary' : 'btn bn__cardlink'}
        onClick={() => go(link)}
      >
        {link.label} →
      </button>
      {shortcut ? <Keycap small>{shortcut}</Keycap> : null}
    </span>
  );
}

function Card({ card }: { card: SkillCard }) {
  const isRate = card.unit === 'rate';
  return (
    <article className={`bn__card is-${card.status}`}>
      <div className="bn__cardhead">
        <h3 className="bn__cardtitle">{card.label}</h3>
        <span className={`bn__pill ${TONE[card.status]}`}>{STATUS_LABELS[card.status]}</span>
      </div>

      <div className="bn__metric">
        <span className={`bn__value mono ${TONE[card.status]}`}>{card.valueText}</span>
        <span className="bn__target">{card.targetText}</span>
      </div>

      <div className="bn__trend">
        {card.trend.length > 1 ? (
          <Sparkline
            values={card.trend}
            width={140}
            height={26}
            goodDirection={isRate ? 'up' : 'down'}
            label={`${card.label} trend`}
          />
        ) : (
          <span className="bn__samples">no trend yet</span>
        )}
        <span className="bn__samples">n={card.sampleSize}</span>
      </div>

      {card.status === 'insufficient' ? (
        <p className="bn__cardnote">{card.recommendation}</p>
      ) : (
        <ul className="bn__evidence">
          {card.evidence.map((line, i) => (
            <li key={i}>{line}</li>
          ))}
        </ul>
      )}

      <LaunchButton link={card.link} />
    </article>
  );
}

function Verdict({ card }: { card: SkillCard }) {
  return (
    <section className={`panel bn__verdict is-${card.status}`}>
      <h2 className="panel__title">Current estimated bottleneck</h2>
      <p className={`bn__headline ${TONE[card.status]}`}>{card.headline}</p>
      <ul className="bn__evidence">
        {card.evidence.map((line, i) => (
          <li key={i}>{line}</li>
        ))}
      </ul>
      <div className="bn__recommend">
        <span className="bn__recommendtext">{card.recommendation}</span>
        <LaunchButton link={card.link} primary shortcut="↵" />
      </div>
      <code className="bn__hash">{card.link.hash}</code>
    </section>
  );
}

function NothingYet({ cards }: { cards: SkillCard[] }) {
  return (
    <section className="panel bn__verdict">
      <h2 className="panel__title">Current estimated bottleneck</h2>
      <p className="bn__headline">Not enough data to name a bottleneck.</p>
      <p className="bn__empty">
        Every skill needs at least {MIN_SAMPLES} reps in the selected window before it gets a
        number. Nothing here is estimated or filled in — go and produce some:
      </p>
      <ul className="bn__todo">
        {cards.map((card) => (
          <li key={card.id}>
            <span className="bn__todoname">
              <strong>{card.label}</strong> — {card.recommendation}
            </span>
            <LaunchButton link={card.link} />
          </li>
        ))}
      </ul>
    </section>
  );
}

export default function Bottleneck() {
  const recognitionLogs = useRecognitionLogs();
  const pairLogs = usePairLogs();
  const traceLogs = useTraceLogs();
  const memoLogs = useMemoLogs();
  const dictionary = usePairDictionary();
  const settings = useSettings();
  const [range, setRange] = useState<WindowId>('last50');

  const report = useMemo(
    () =>
      analyzeBottlenecks({
        recognitionLogs,
        pairLogs,
        traceLogs,
        memoLogs,
        dictionary,
        settings,
        window: range,
      }),
    [recognitionLogs, pairLogs, traceLogs, memoLogs, dictionary, settings, range],
  );

  const top = report.top;

  const onKey = useCallback(
    (event: KeyboardEvent) => {
      const index = Number.parseInt(event.key, 10);
      if (index >= 1 && index <= WINDOWS.length) {
        event.preventDefault();
        setRange(WINDOWS[index - 1].id);
        return;
      }
      if (event.key === 'Enter' && top) {
        event.preventDefault();
        go(top.link);
      }
    },
    [top],
  );

  useDrillKeys({ onKey, handleReserved: false });

  const worstRows = useMemo(
    () =>
      (top?.worst ?? []).map((w) => ({
        key: w.key,
        label: w.label,
        sublabel: w.sublabel,
        count: w.count,
        meanMs: w.meanMs,
        accuracy: w.accuracy,
        weak: true,
      })),
    [top],
  );

  return (
    <DrillShell
      className="bn"
      title="Bottleneck"
      subtitle="Ranked by how far each skill is from its target — 1.0× is on target."
      stats={
        <StatBar
          align="right"
          items={[
            { label: 'window', value: WINDOWS.find((w) => w.id === range)?.label ?? '', mono: false },
            { label: 'reps in window', value: report.totalSamples },
            {
              label: 'skills scored',
              value: `${report.ranked.length}/${report.cards.length}`,
            },
          ]}
        />
      }
      shortcuts={[
        { keys: ['1', '2', '3', '4'], label: 'window' },
        { keys: 'Enter', label: 'start the recommended drill' },
      ]}
    >
      <div className="bn__windows">
        <span className="bn__windowlabel">window</span>
        {WINDOWS.map((w, i) => (
          <button
            key={w.id}
            type="button"
            className={`btn bn__window ${w.id === range ? 'is-active' : ''}`}
            onClick={() => setRange(w.id)}
          >
            <Keycap small>{i + 1}</Keycap>
            {w.label}
          </button>
        ))}
      </div>

      {top ? <Verdict card={top} /> : <NothingYet cards={report.insufficient} />}

      <div className="bn__cards">
        {report.cards.map((card) => (
          <Card key={card.id} card={card} />
        ))}
      </div>

      {top && worstRows.length > 0 ? (
        <section className="panel">
          <h2 className="panel__title">{top.label} — worst offenders</h2>
          <ResultsTable
            rows={worstRows}
            weakLabel=""
            headings={{ label: '', count: 'n', meanMs: 'avg', accuracy: 'acc' }}
            emptyMessage="Nothing stands out."
          />
        </section>
      ) : null}
    </DrillShell>
  );
}
