/**
 * =============================================================================
 * Sticker recognition — one sticker is lit, type its Speffz letter
 * =============================================================================
 *
 * The core reflex drill: a cube with EXACTLY ONE sticker highlighted, everything
 * else dimmed, and a single keystroke as the answer. No Enter, no confirmation,
 * no animation between cards — a correct letter puts the next sticker on screen
 * in the same frame.
 *
 * CUBE MODES (see `cubeMode.ts`)
 * -----------------------------
 *   solved                  the original drill: a solved cube, type the lit
 *                           sticker's letter.
 *   scrambled · position    a fresh scramble per card; the answer is unchanged
 *                           (letters are attached to positions), so the colours
 *                           are pure noise — recognition without the free cues.
 *   scrambled · target      same picture, but the answer is where the sticker
 *                           now sitting in the lit position BELONGS: single-
 *                           sticker tracing.
 *
 * Cards are always scheduled by the letter the user has to PRODUCE — that is
 * what the letter pool, the weak weighting and the logs mean. In target mode
 * the lit position is therefore derived backwards from the card letter through
 * the card's scramble (see `positionShowingTarget` in `cubeMode.ts`); in every
 * other mode the two are the same sticker.
 *
 * KEY MAP (drill)
 * ---------------
 *   A–X      answer — and nothing else. Every letter key is an answer while a
 *            card is up, so `R`, `W`, `S`… never trigger a command here.
 *   Space    pause / resume (hides the cube; the clock is not running)
 *   Escape   end the session (straight to the summary if anything was answered)
 *   ?        help
 *
 * Restart (`R`) lives on the config, summary and stats screens only.
 *
 * The three screens (setup → drill → summary, plus the stats view) are one
 * component so that "again" is instant and the config never round-trips
 * through the router.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { formatMs, formatPercent } from '../../analytics';
import {
  Cube3D,
  DrillShell,
  Keycap,
  StatBar,
  useHelp,
  useDrillKeys,
} from '../../components';
import type { StatItem } from '../../components';
import { isSpeffzLetter, letterToFacelet, stickerToPieceName } from '../../cube';
import { useRoute } from '../../app/router';
import { getRecognitionLogs, useSettings } from '../../storage';
import type { AnswerMode, CardItem, CubeMode, DrillConfig } from './shared';
import {
  computeWeakSets,
  configFromParams,
  configSubtitle,
  effectiveAnswerMode,
  hasDrillParams,
  pieceTypeLabel,
  summarizeSession,
} from './shared';
import type { CardCube } from './cubeMode';
import { answerPrompt, buildCardCube, cubeLabel } from './cubeMode';
import { useRecognitionDrill } from './useRecognitionDrill';
import { ConfigScreen } from './SharedConfig';
import { SessionSummary } from './SharedSummary';
import { StatsView } from './SharedStats';
import './recognition.css';

const MODE = 'sticker-recognition';
const PATH = '/sticker-recognition';
const TITLE = 'Sticker recognition';

/** How long a wrong answer is held on screen before the next card, in ms. */
const WRONG_HOLD_MS = 600;

// Escape / `?` are listed by DrillShell itself, so they are not repeated here.
const SHORTCUTS = [
  { keys: 'A–X', label: 'Answer (single keypress — no Enter)' },
  { keys: 'Space', label: 'Pause / resume' },
];

// ---------------------------------------------------------------------------
// Per-card cube
// ---------------------------------------------------------------------------

/**
 * A card's cube, tagged with what it was built from.
 *
 * In scrambled mode this holds a random scramble, so it must be built exactly
 * once per card and then held: the answer letter has to belong to the picture
 * actually on screen (during a wrong-answer hold included).
 */
interface HeldCardCube extends CardCube {
  card: CardItem | null;
  cube: CubeMode;
  answer: AnswerMode;
}

function makeCardCube(card: CardItem | null, cube: CubeMode, answer: AnswerMode): HeldCardCube {
  return { card, cube, answer, ...buildCardCube(card, cube, answer) };
}

// ---------------------------------------------------------------------------
// The drill
// ---------------------------------------------------------------------------

interface DrillProps {
  config: DrillConfig;
  onFinished: (reps: ReturnType<typeof useRecognitionDrill>['reps']) => void;
  onExit: () => void;
}

function StickerDrill({ config, onFinished, onExit }: DrillProps) {
  const settings = useSettings();
  const help = useHelp();
  const targetMs = settings.recognitionTargetMs;

  // Weak letters are read once, when the drill mounts: the session's deck must
  // not reshuffle while it is being played.
  const [weak] = useState(() =>
    computeWeakSets(getRecognitionLogs(), settings.weakCriteria, MODE),
  );

  const drill = useRecognitionDrill({ mode: MODE, config, weak, wrongHoldMs: WRONG_HOLD_MS });
  const { card, reps, wrong, paused, done, submit, togglePause } = drill;

  const answerMode = effectiveAnswerMode(config);

  // Derived from `card` during render (React's documented pattern) rather than
  // in an effect: a card and its cube must reach the screen in the same commit,
  // and a `useMemo` may legally be recomputed — which would re-roll the
  // scramble under the user.
  const [cardCube, setCardCube] = useState<HeldCardCube>(() =>
    makeCardCube(card, config.cube, answerMode),
  );
  let held = cardCube;
  if (held.card !== card || held.cube !== config.cube || held.answer !== answerMode) {
    held = makeCardCube(card, config.cube, answerMode);
    setCardCube(held);
  }
  /** The letter that answers the card on screen — always the card's own letter. */
  const answerLetter = card ? card.letter : null;

  // The session is over: hand the reps up for the summary (after the commit —
  // never update the parent during this component's render).
  const repsRef = useRef(reps);
  repsRef.current = reps;
  useEffect(() => {
    if (done) onFinished(repsRef.current);
  }, [done, onFinished]);

  // The lit POSITION, which is the card's own letter except in target mode,
  // where the card letter is the answer and the position follows the scramble.
  const positionLetter = held.positionLetter;
  const highlight = useMemo(
    () => (card && positionLetter ? [letterToFacelet(positionLetter, card.pieceType)] : []),
    [card, positionLetter],
  );

  const summary = useMemo(() => summarizeSession(reps, targetMs), [reps, targetMs]);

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
      if (event.key === ' ') {
        event.preventDefault();
        togglePause();
        return;
      }
      if (paused || event.key.length !== 1) return;

      const letter = event.key.toUpperCase();
      // EVERY letter is an answer while a card is up — no command hotkeys here.
      if (!isSpeffzLetter(letter)) return;
      event.preventDefault();
      submit({
        correct: answerLetter !== null && letter === answerLetter,
        answerLetter: letter,
      });
    },
    [answerLetter, endSession, help, paused, submit, togglePause],
  );

  // `handleReserved: false` keeps this drill's own listener off Escape and `?`,
  // which are handled above instead. (`h` is free everywhere — see useDrillKeys.)
  useDrillKeys({ onKey, handleReserved: false, enabled: !help.open });

  const lastTone =
    drill.lastLatencyMs === null ? '' : drill.lastLatencyMs <= targetMs ? 'tone-good' : 'tone-bad';

  // No reps yet: show a dash, not a perfect score and a 0.00s time.
  const none = reps.length === 0;
  const stats: StatItem[] = [
    {
      label: 'cards',
      value: config.count === null ? reps.length : `${reps.length}/${config.count}`,
      mono: true,
    },
    {
      label: 'accuracy',
      value: none ? '–' : formatPercent(summary.accuracy),
      mono: true,
      tone: none ? 'muted' : summary.accuracy >= settings.weakCriteria.minAccuracy ? 'good' : 'bad',
    },
    { label: 'mean', value: none ? '–' : formatMs(summary.meanMs), mono: true },
    { label: 'median', value: none ? '–' : formatMs(summary.medianMs), mono: true },
    { label: 'target', value: formatMs(targetMs), mono: true, tone: 'muted' },
  ];

  return (
    <DrillShell
      title={TITLE}
      subtitle={
        <>
          {configSubtitle(config, drill.pool.length)}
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
        <span className="recog-progress">
          {drill.pool.length} cards in pool · {formatPercent(summary.underTargetRate)} under target
        </span>
      }
    >
      <div className="recog-drill">
        <div className="recog-drill__cube">
          <Cube3D
            facelets={held.facelets}
            highlight={highlight}
            orientToHighlight
            orientJitter
            dimNonHighlighted
            size={200}
            label={cubeLabel(config.cube, answerMode)}
          />
          {drill.correctFlashes > 0 ? (
            <span className="recog-flash" key={drill.correctFlashes} aria-hidden />
          ) : null}
          {paused ? (
            <div className="recog-pause">
              <strong>Paused</strong>
              <span className="dim">
                <Keycap small>Space</Keycap> to resume
              </span>
            </div>
          ) : null}
        </div>

        <div className="recog-feedback" aria-live="polite">
          {wrong ? (
            <>
              <span className="recog-feedback__main tone-bad">
                {wrong.correctLetter} — you pressed {wrong.answerLetter ?? '–'}
              </span>
              <span className="recog-feedback__sub">
                {answerMode === 'target' ? (
                  <>
                    {/* The card is frozen while the wrong answer is held, so the
                        held cube still describes the picture on screen. */}
                    the {pieceTypeLabel(wrong.card.pieceType)} sticker at{' '}
                    {positionLetter ?? wrong.card.letter} belongs at {wrong.correctLetter} —{' '}
                    <strong className="mono">
                      {stickerToPieceName(wrong.correctLetter, wrong.card.pieceType)}
                    </strong>{' '}
                    · {formatMs(wrong.latencyMs)}
                  </>
                ) : (
                  <>
                    {wrong.correctLetter} is{' '}
                    <strong className="mono">
                      {stickerToPieceName(wrong.correctLetter, wrong.card.pieceType)}
                    </strong>{' '}
                    ({pieceTypeLabel(wrong.card.pieceType)}) · {formatMs(wrong.latencyMs)}
                  </>
                )}
              </span>
            </>
          ) : (
            <>
              <span className={['recog-latency', lastTone].filter(Boolean).join(' ')}>
                {drill.lastLatencyMs === null ? '—' : formatMs(drill.lastLatencyMs)}
              </span>
              <span className="recog-feedback__sub">
                {card ? (
                  <>
                    {answerPrompt(config.cube, answerMode, card.pieceType)}
                    {config.pieceType === 'mixed' ? ' (mixed: watch the piece type)' : ''}
                  </>
                ) : (
                  'Session finished'
                )}
              </span>
            </>
          )}
        </div>
      </div>
    </DrillShell>
  );
}

// ---------------------------------------------------------------------------
// Screen switcher
// ---------------------------------------------------------------------------

type Screen = 'config' | 'drill' | 'summary' | 'stats';

/** Sticker → letter recognition. Rendered with no props (see the registry). */
export function StickerRecognition() {
  const route = useRoute();
  const settings = useSettings();

  const [config, setConfig] = useState<DrillConfig>(() => configFromParams(route.params));
  // A deep link (`?type=…&weak=1`) is an explicit request to drill: start now.
  const [screen, setScreen] = useState<Screen>(() =>
    hasDrillParams(route.params) ? 'drill' : 'config',
  );
  // Bumped to force a fresh drill mount for "again".
  const [run, setRun] = useState(0);
  const [reps, setReps] = useState<ReturnType<typeof useRecognitionDrill>['reps']>([]);

  const weak = useMemo(
    () => computeWeakSets(getRecognitionLogs(), settings.weakCriteria, MODE),
    // Recomputed whenever the setup screen is (re)shown or the criteria change.
    [settings.weakCriteria, screen, run],
  );

  const patch = useCallback((change: Partial<DrillConfig>) => {
    setConfig((previous) => ({ ...previous, ...change }));
  }, []);

  const start = useCallback(() => {
    setReps([]);
    setRun((n) => n + 1);
    setScreen('drill');
  }, []);

  const finished = useCallback((sessionReps: ReturnType<typeof useRecognitionDrill>['reps']) => {
    setReps(sessionReps);
    setScreen('summary');
  }, []);

  if (screen === 'stats') {
    return (
      <StatsView title={TITLE} mode={MODE} path={PATH} onBack={() => setScreen('config')} />
    );
  }

  if (screen === 'drill') {
    return (
      <StickerDrill
        key={run}
        config={config}
        onFinished={finished}
        onExit={() => setScreen('config')}
      />
    );
  }

  if (screen === 'summary') {
    return (
      <SessionSummary
        title={TITLE}
        config={config}
        reps={reps}
        targetMs={settings.recognitionTargetMs}
        criteria={settings.weakCriteria}
        onAgain={start}
        onReconfigure={() => setScreen('config')}
        onShowStats={() => setScreen('stats')}
      />
    );
  }

  return (
    <ConfigScreen
      title={TITLE}
      description="A single sticker lights up on the cube; type its Speffz letter. One keypress is the answer — there is no Enter."
      config={config}
      onChange={patch}
      onStart={start}
      onShowStats={() => setScreen('stats')}
      weak={weak}
      targetMs={settings.recognitionTargetMs}
      showCubeMode
    />
  );
}

export default StickerRecognition;
