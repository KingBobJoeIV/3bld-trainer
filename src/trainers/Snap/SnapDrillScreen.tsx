/**
 * =============================================================================
 * The snap drill screen
 * =============================================================================
 *
 * Blank → Space → sticker → first response → blank. See `useSnapDrill.ts` for
 * the state machine and `snap.ts` for why the drill is shaped this way.
 *
 * THE CUBE IS NEVER UNMOUNTED
 * ---------------------------
 * It is rendered on every phase and hidden with a class while the screen is
 * meant to be blank. Building two 3D cubes takes real work, and doing it at the
 * moment of the reveal would put that work between the clock starting and the
 * user seeing anything. The next card is handed over during `arming`, so the
 * reveal itself is one class flip.
 *
 * KEY MAP
 * -------
 *   Space    release the next card (gate) · skip the verdict (feedback)
 *   A–X      answer, while a sticker is up. Pressed on a blank screen it is a
 *            false start: the round is thrown away rather than scored, because
 *            an answer given before the card is not an answer.
 *   Escape   end the session
 *   ?        help
 *
 * Every letter key is an answer here, so — as in sticker recognition — nothing
 * else may be bound to one.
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
import type { SnapConfig, SnapRep } from './snap';
import { outcomeLabel, outcomeTone, snapSubtitle, summarizeSnap } from './snap';
import { useSnapDrill } from './useSnapDrill';
import { useVoiceAnswer } from './useVoiceAnswer';
import './snap.css';

const MODE = 'snap';

const SHORTCUTS = [
  { keys: 'Space', label: 'Show the next sticker' },
  { keys: 'A–X', label: 'Answer — first response only, no take-backs' },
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
  cube: SnapConfig['cube'];
  answer: SnapConfig['answer'];
}

function makeCardCube(
  card: CardItem | null,
  cube: SnapConfig['cube'],
  answer: SnapConfig['answer'],
): HeldCardCube {
  return { card, cube, answer, ...buildCardCube(card, cube, answer) };
}

// ---------------------------------------------------------------------------
// Screen
// ---------------------------------------------------------------------------

export interface SnapDrillScreenProps {
  config: SnapConfig;
  onFinished: (reps: readonly SnapRep[], falseStarts: number) => void;
  onExit: () => void;
}

export function SnapDrillScreen({ config, onFinished, onExit }: SnapDrillScreenProps) {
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
    const held = cardCubeRef.current;
    return held.card === item && held.answerLetter !== null ? held.answerLetter : item.letter;
  }, []);

  const drill = useSnapDrill({ config, answerLetterFor, weak });
  const { phase, card, verdict, reps } = drill;

  let held = cardCube;
  if (held.card !== card || held.cube !== config.cube || held.answer !== answerMode) {
    held = makeCardCube(card, config.cube, answerMode);
    setCardCube(held);
  }
  cardCubeRef.current = held;

  // Hand the session up once it is over (after the commit — never during it).
  const finishedRef = useRef({ reps, falseStarts: drill.falseStarts });
  finishedRef.current = { reps, falseStarts: drill.falseStarts };
  useEffect(() => {
    if (phase === 'done') onFinished(finishedRef.current.reps, finishedRef.current.falseStarts);
  }, [onFinished, phase]);

  const highlight = useMemo(
    () => (card ? [letterToFacelet(card.letter, card.pieceType)] : []),
    [card],
  );

  const summary = useMemo(() => summarizeSnap(reps), [reps]);

  const endSession = useCallback(() => {
    if (reps.length > 0) drill.finish();
    else onExit();
  }, [drill, onExit, reps.length]);

  // --- voice ---------------------------------------------------------------

  const onSpokenLetter = useCallback(
    (letter: SpeffzLetter, onsetMs: number) => drill.answer(letter, 'voice', onsetMs),
    [drill],
  );
  const voice = useVoiceAnswer({ enabled: config.input === 'voice', onLetter: onSpokenLetter });

  // --- keys ----------------------------------------------------------------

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
      if (event.key === ' ') {
        event.preventDefault();
        if (phase === 'gate') drill.arm();
        else if (phase === 'feedback') drill.skipFeedback();
        return;
      }
      if (event.key.length !== 1) return;

      const letter = event.key.toUpperCase();
      // EVERY letter is an answer in this drill — no command hotkeys here.
      if (!isSpeffzLetter(letter)) return;
      event.preventDefault();
      if (phase === 'live') {
        // `event.timeStamp` is on the `performance.now()` clock and is taken at
        // the keypress, not at the handler — it excludes any dispatch delay.
        drill.answer(letter, 'key', event.timeStamp);
        return;
      }
      if (phase === 'gate' || phase === 'arming') drill.noteFalseStart();
    },
    [drill, endSession, help, phase],
  );

  useDrillKeys({ onKey, handleReserved: false, enabled: !help.open });

  // --- chrome --------------------------------------------------------------

  const showCube = phase === 'live' || phase === 'feedback';
  const target = config.snapMs;

  const stats: StatItem[] = [
    {
      label: 'cards',
      value: config.count === null ? reps.length : `${reps.length}/${config.count}`,
      mono: true,
    },
    {
      label: 'snap rate',
      value: formatPercent(summary.snapRate),
      mono: true,
      tone: summary.snapRate >= 0.8 ? 'good' : summary.snapRate >= 0.5 ? 'warn' : 'bad',
      title: 'Instant AND correct, as a share of every card. The number this drill moves.',
    },
    {
      label: 'median',
      value: formatMs(summary.medianMs),
      mono: true,
      tone: summary.medianMs <= target ? 'good' : 'bad',
    },
    {
      label: 'wrong',
      value: String(summary.misses + summary.timeouts),
      mono: true,
      tone: summary.misses + summary.timeouts === 0 ? 'good' : 'bad',
    },
    { label: 'snap ≤', value: formatMs(target), mono: true, tone: 'muted' },
  ];

  return (
    <DrillShell
      title="Snap recognition"
      subtitle={
        <>
          {snapSubtitle(config, drill.pool.length)}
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
        <span className="snap-progress">
          {summary.snaps} snap · {summary.hesitant} slow · {summary.misses} wrong ·{' '}
          {summary.timeouts} no answer
          {drill.falseStarts > 0 ? ` · ${drill.falseStarts} early` : ''}
        </span>
      }
    >
      <div className="snap-stage">
        <div className={['snap-cube', showCube ? 'is-shown' : ''].filter(Boolean).join(' ')}>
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
        </div>

        {!showCube ? (
          <div className="snap-blank">
            {phase === 'arming' ? (
              // A fixation point: it keeps your eyes where the sticker will be,
              // so the reveal costs no eye movement.
              <span className="snap-dot" aria-hidden />
            ) : phase === 'gate' ? (
              <div className="snap-gate">
                {drill.falseStart ? (
                  <strong className="tone-bad">Too early — wait for the sticker.</strong>
                ) : config.gate === 'auto' ? (
                  <strong className="dim">Listening…</strong>
                ) : (
                  <strong>
                    <Keycap>Space</Keycap>
                  </strong>
                )}
                <span className="dim">
                  {config.gate === 'auto'
                    ? 'The next sticker comes on its own. Look away until it does.'
                    : 'Look away. Then release the next sticker and answer it instantly.'}
                </span>
              </div>
            ) : null}
          </div>
        ) : null}
      </div>

      <div className="snap-feedback" aria-live="polite">
        {verdict ? (
          <>
            <span className={['snap-verdict', outcomeTone(verdict.outcome)].join(' ')}>
              {outcomeLabel(verdict.outcome)}
              {verdict.outcome === 'timeout' ? '' : ` · ${formatMs(verdict.latencyMs)}`}
            </span>
            <span className="snap-feedback__sub">
              {verdict.outcome === 'snap' ? (
                <>
                  <strong className="mono">{verdict.correctLetter}</strong> ·{' '}
                  {stickerToPieceName(verdict.correctLetter, verdict.card.pieceType)}
                </>
              ) : (
                <>
                  <strong className="mono">{verdict.correctLetter}</strong> —{' '}
                  {stickerToPieceName(verdict.correctLetter, verdict.card.pieceType)} (
                  {pieceTypeLabel(verdict.card.pieceType)})
                  {verdict.answerLetter && verdict.answerLetter !== verdict.correctLetter
                    ? ` · you said ${verdict.answerLetter}`
                    : ''}
                </>
              )}
            </span>
          </>
        ) : (
          <span className="snap-feedback__sub dim">
            {config.input === 'voice'
              ? 'Say the letter the moment you see it. Do not think — the first sound is the answer.'
              : 'One key, the moment you see it. The first key is the answer.'}
          </span>
        )}
      </div>

      {config.input === 'voice' ? (
        <div className={['snap-mic', `is-${voice.state}`].join(' ')}>
          <span className="snap-mic__dot" aria-hidden />
          <span className="snap-mic__state">
            {voice.state === 'listening'
              ? 'mic live'
              : voice.state === 'starting'
                ? 'starting mic…'
                : voice.state === 'denied'
                  ? 'mic blocked'
                  : voice.state === 'unsupported'
                    ? 'no speech API'
                    : voice.state === 'error'
                      ? 'mic error'
                      : 'mic off'}
          </span>
          {voice.heard ? <span className="snap-mic__heard mono">“{voice.heard}”</span> : null}
          {voice.message ? <span className="snap-mic__msg">{voice.message}</span> : null}
          <span className="dim snap-mic__fallback">keys still work</span>
        </div>
      ) : null}
    </DrillShell>
  );
}

export default SnapDrillScreen;
