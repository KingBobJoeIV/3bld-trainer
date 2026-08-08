/**
 * =============================================================================
 * The no-derivation drill screen
 * =============================================================================
 *
 * A sticker, a deadline bar draining under it, and four keys. See
 * `noDerivation.ts` for why the drill is shaped this way and
 * `useNoDerivationDrill.ts` for the state machine.
 *
 * KEY MAP
 * -------
 *   A–X      answer. Every letter key is an answer while a card is up, so
 *            nothing else may be bound to one.
 *   Space    pass — "I could work this out, but it did not come to me". No
 *            penalty, and the answer is shown. THIS IS THE POINT OF THE DRILL:
 *            a guess under time pressure writes a wrong association.
 *   `        the last rep was a typo — discard it (and delete its log record).
 *   Enter    pause / resume. Not a letter, which is why it is the pause key.
 *   Escape   end the session
 *   ?        help
 *
 * The deadline bar is deliberately thin and at the edge of the stage: it is
 * there to be felt, not watched. Nothing about the measurement depends on it —
 * the clock is stamped in an effect, not by the animation.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { formatMs, formatPercent } from '../../analytics';
import { Cube3D, DrillShell, Keycap, StatBar, useDrillKeys, useHelp } from '../../components';
import type { StatItem } from '../../components';
import { isSpeffzLetter, letterToFacelet, stickerToPieceName } from '../../cube';
import type { SpeffzLetter } from '../../cube';
import { getRecognitionLogs, useSettings } from '../../storage';
import type { CardItem } from '../StickerRecognition/shared';
import { computeWeakSets, effectiveAnswerMode, pieceTypeLabel } from '../StickerRecognition/shared';
import { buildCardCube, cubeLabel } from '../StickerRecognition/cubeMode';
import type { CardCube } from '../StickerRecognition/cubeMode';
import type { NoDerivationConfig, RecallRep } from './noDerivation';
import { outcomeLabel, outcomeTone, recallSubtitle, summarizeRecall } from './noDerivation';
import { useNoDerivationDrill } from './useNoDerivationDrill';
import './noDerivation.css';

const MODE = 'no-derivation';

const SHORTCUTS = [
  { keys: 'A–X', label: 'Answer — one keypress, no Enter' },
  { keys: 'Space', label: 'Pass: “it did not come to me”. No penalty — never guess instead.' },
  { keys: '`', label: 'Typo — discard the last rep entirely' },
  { keys: 'Enter', label: 'Pause / resume' },
];

// ---------------------------------------------------------------------------
// Per-card cube
// ---------------------------------------------------------------------------

/**
 * A card's cube, tagged with what it was built from. In scrambled mode this
 * holds a random scramble, so it is built exactly once per card and then held:
 * the answer has to belong to the picture actually on screen.
 */
interface HeldCardCube extends CardCube {
  card: CardItem | null;
  cube: NoDerivationConfig['cube'];
  answer: NoDerivationConfig['answer'];
}

function makeCardCube(
  card: CardItem | null,
  cube: NoDerivationConfig['cube'],
  answer: NoDerivationConfig['answer'],
): HeldCardCube {
  return { card, cube, answer, ...buildCardCube(card, cube, answer) };
}

// ---------------------------------------------------------------------------
// Screen
// ---------------------------------------------------------------------------

export interface NoDerivationDrillScreenProps {
  config: NoDerivationConfig;
  onFinished: (reps: readonly RecallRep[], typos: number) => void;
  onExit: () => void;
}

export function NoDerivationDrillScreen({
  config,
  onFinished,
  onExit,
}: NoDerivationDrillScreenProps) {
  const settings = useSettings();
  const help = useHelp();
  const answerMode = effectiveAnswerMode(config);

  // Snapshotted at mount: the deck must not reshuffle mid-session.
  const [weak] = useState(() => computeWeakSets(getRecognitionLogs(), settings.weakCriteria, MODE));

  // Derived during render rather than in an effect, so a card and its cube
  // always reach the screen in the same commit. A `useMemo` would be wrong: it
  // may legally recompute, which would re-roll the scramble under the user.
  const [cardCube, setCardCube] = useState<HeldCardCube>(() =>
    makeCardCube(null, config.cube, answerMode),
  );
  const cardCubeRef = useRef(cardCube);

  /**
   * The correct answer for a card: its own letter everywhere except scrambled +
   * target, where it is wherever the lit sticker belongs — which only the cube
   * actually on screen can say.
   */
  const answerLetterFor = useCallback((item: CardItem): SpeffzLetter => {
    const cube = cardCubeRef.current;
    return cube.card === item && cube.answerLetter !== null ? cube.answerLetter : item.letter;
  }, []);

  const drill = useNoDerivationDrill({ config, answerLetterFor, weak });
  const { card, reveal, reps, paused, done } = drill;

  let held = cardCube;
  if (held.card !== card || held.cube !== config.cube || held.answer !== answerMode) {
    held = makeCardCube(card, config.cube, answerMode);
    setCardCube(held);
  }
  cardCubeRef.current = held;

  // Hand the session up once it is over (after the commit — never during it).
  const finishedRef = useRef({ reps, typos: drill.typos });
  finishedRef.current = { reps, typos: drill.typos };
  useEffect(() => {
    if (done) onFinished(finishedRef.current.reps, finishedRef.current.typos);
  }, [done, onFinished]);

  // Always the highlighted POSITION — letters are attached to positions, so
  // this is the same facelet in every cube mode.
  const highlight = useMemo(
    () => (card ? [letterToFacelet(card.letter, card.pieceType)] : []),
    [card],
  );

  const summary = useMemo(() => summarizeRecall(reps), [reps]);
  const last = reps.length > 0 ? reps[reps.length - 1] : null;

  const endSession = useCallback(() => {
    if (reps.length > 0) drill.finish();
    else onExit();
  }, [drill, onExit, reps.length]);

  const onKey = useCallback(
    (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        endSession();
        return;
      }
      if (event.key === '?') {
        event.preventDefault();
        help.setOpen(true);
        return;
      }
      if (event.key === 'Enter') {
        event.preventDefault();
        drill.togglePause();
        return;
      }
      if (event.key === '`' || event.key === '~') {
        event.preventDefault();
        drill.voidLast();
        return;
      }
      if (event.key === ' ') {
        event.preventDefault();
        drill.pass();
        return;
      }
      if (paused || event.key.length !== 1) return;

      const letter = event.key.toUpperCase();
      // EVERY letter is an answer while a card is up — no command hotkeys here.
      if (!isSpeffzLetter(letter)) return;
      event.preventDefault();
      // `event.timeStamp` is on the `performance.now()` clock and is taken at
      // the keypress, not at the handler — it excludes any dispatch delay.
      drill.answer(letter, event.timeStamp);
    },
    [drill, endSession, help, paused],
  );

  // `handleReserved: false` keeps this drill's own listener off Escape and `?`,
  // which are handled above instead. (`h` is free everywhere — see useDrillKeys.)
  useDrillKeys({ onKey, handleReserved: false, enabled: !help.open });

  // --- chrome --------------------------------------------------------------

  const running = card !== null && !paused && !reveal && !done;

  const stats: StatItem[] = [
    {
      label: 'cards',
      value: config.count === null ? reps.length : `${reps.length}/${config.count}`,
      mono: true,
    },
    {
      label: 'direct',
      value: formatPercent(summary.directRate),
      mono: true,
      tone: summary.directRate >= 0.8 ? 'good' : summary.directRate >= 0.5 ? 'warn' : 'bad',
      title: 'The letter simply arrived, inside the deadline. The number this drill moves.',
    },
    {
      label: 'median',
      value: formatMs(summary.medianDirectMs),
      mono: true,
      tone: summary.medianDirectMs <= config.instantMs ? 'good' : 'warn',
      title: 'Median latency over direct recalls only — how fast you are when you do know it.',
    },
    {
      label: 'derived',
      value: String(summary.passes + summary.timeouts),
      mono: true,
      tone: 'muted',
      title: 'Passes and timeouts: stickers still on the slow path. Not mistakes.',
    },
    {
      label: 'wrong',
      value: String(summary.wrong),
      mono: true,
      tone: summary.wrong === 0 ? 'good' : 'bad',
      title: 'Wrong associations — the only failures here that are actually errors.',
    },
  ];

  return (
    <DrillShell
      title="No derivation"
      subtitle={
        <>
          {recallSubtitle(config, drill.pool.length)}
          {drill.backfilled && config.weakOnly
            ? ' · not enough weak letters yet — drilling the whole pool'
            : ''}
        </>
      }
      stats={<StatBar items={stats} align="right" />}
      onExit={endSession}
      keysEnabled={false}
      shortcuts={SHORTCUTS}
      footer={
        <span className="nod-progress">
          {summary.instant} automatic · {summary.direct} recalled · {summary.passes} passed ·{' '}
          {summary.timeouts} timed out · {summary.wrong} wrong
          {drill.queued > 0 ? ` · ${drill.queued} queued` : ''}
          {drill.typos > 0 ? ` · ${drill.typos} discarded` : ''}
        </span>
      }
    >
      <div className="nod-stage">
        {/* Thin, at the edge, and restarted by `key` on every prompt. Purely a
            cue: the real deadline is a timer in the hook. */}
        <div className="nod-deadline" aria-hidden>
          {running ? (
            <span
              className="nod-deadline__fill"
              key={drill.prompts}
              style={{ animationDuration: `${config.deadlineMs}ms` }}
            />
          ) : null}
        </div>

        <div className="nod-cube">
          <Cube3D
            facelets={held.facelets}
            highlight={highlight}
            orientToHighlight
            orientJitter
            dimNonHighlighted
            size={200}
            static
            label={cubeLabel(config.cube, answerMode)}
          />
          {drill.hits > 0 ? <span className="recog-flash" key={drill.hits} aria-hidden /> : null}
          {drill.fromReview && running ? <span className="nod-review-tag">again</span> : null}
          {paused ? (
            <div className="recog-pause">
              <strong>Paused</strong>
              <span className="dim">
                <Keycap small>Enter</Keycap> to resume
              </span>
            </div>
          ) : null}
        </div>
      </div>

      <div className="nod-feedback" aria-live="polite">
        {reveal ? (
          <>
            <span className={['nod-reveal', outcomeTone(reveal.outcome)].join(' ')}>
              {reveal.correctLetter}
            </span>
            <span className="nod-feedback__sub">
              {outcomeLabel(reveal.outcome)}
              {reveal.answerLetter && reveal.answerLetter !== reveal.correctLetter
                ? ` · you pressed ${reveal.answerLetter}`
                : ''}{' '}
              — <strong className="mono">
                {stickerToPieceName(reveal.correctLetter, reveal.card.pieceType)}
              </strong>{' '}
              ({pieceTypeLabel(reveal.card.pieceType)}). Say it, then move on.
            </span>
          </>
        ) : (
          <>
            {/* The last card, by what it WAS — a pass shown as a fast green
                latency would read as a success, which is the exact confusion
                this drill exists to remove. */}
            <span
              className={['nod-latency', last ? outcomeTone(last.outcome) : '']
                .filter(Boolean)
                .join(' ')}
            >
              {!last
                ? '—'
                : last.outcome === 'timeout'
                  ? outcomeLabel(last.outcome)
                  : `${formatMs(last.latencyMs)} · ${outcomeLabel(last.outcome)}`}
            </span>
            <span className="nod-feedback__sub">
              {drill.justVoided ? <span className="nod-voided">last rep discarded</span> : null}
              {card ? (
                <>
                  If it does not come to you, press <Keycap small>Space</Keycap> — do not work it
                  out.
                </>
              ) : (
                'Session finished'
              )}
            </span>
          </>
        )}
      </div>
    </DrillShell>
  );
}

export default NoDerivationDrillScreen;
