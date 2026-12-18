/**
 * =============================================================================
 * Reverse recognition — a letter is shown, click the sticker
 * =============================================================================
 *
 * The other half of the recognition reflex. A Speffz letter is shown with its
 * piece type (a letter alone is ambiguous: corner `A` is UBL, edge `A` is UB),
 * and the answer is a click on the solved cube — either of the two views, all
 * 54 stickers live.
 *
 * KEY MAP (drill)
 * ---------------
 *   click    answer
 *   Space    pause / resume
 *   Escape   end the session (straight to the summary if anything was answered)
 *   ?        help
 *
 * `R` (again) exists only on the config and summary screens, never mid-drill —
 * the same rule as the sticker trainer, so the two never disagree.
 *
 * Config, summary and the all-time stats view are the shared ones from
 * `../StickerRecognition`, so both trainers stay in step by construction.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { RefObject } from 'react';
import { formatMs, formatPercent } from '../../analytics';
import {
  BigPrompt,
  Cube3D,
  DrillShell,
  Keycap,
  SOLVED_FACELETS,
  StatBar,
  useDrillKeys,
  useHelp,
} from '../../components';
import type { StatItem } from '../../components';
import { letterToFacelet, stickerToPieceName } from '../../cube';
import { useRoute } from '../../app/router';
import { getRecognitionLogs, useSettings } from '../../storage';
import type { DrillConfig } from '../StickerRecognition/shared';
import {
  computeWeakSets,
  configFromParams,
  configSubtitle,
  hasDrillParams,
  pieceTypeLabel,
  summarizeSession,
} from '../StickerRecognition/shared';
import { useRecognitionDrill } from '../StickerRecognition/useRecognitionDrill';
import { ConfigScreen } from '../StickerRecognition/SharedConfig';
import { SessionSummary } from '../StickerRecognition/SharedSummary';
import { StatsView } from '../StickerRecognition/SharedStats';
import { describeClick, gradeClick } from './logic';
import '../StickerRecognition/recognition.css';

const MODE = 'reverse-recognition';
const PATH = '/reverse-recognition';
const TITLE = 'Reverse recognition';

/** How long the correct sticker is shown after a wrong click, in ms. */
const WRONG_HOLD_MS = 800;

// Escape / `?` are listed by DrillShell itself, so they are not repeated here.
const SHORTCUTS = [
  { keys: 'Click', label: 'Answer by clicking the sticker' },
  { keys: 'Space', label: 'Pause / resume' },
];

/**
 * Mark the sticker that was clicked in error.
 *
 * `Cube3D` takes a highlight list but has no notion of a "wrong" sticker, and
 * it is a shared component this module must not change — so the class is added
 * to the DOM node directly. The mapping is the documented one (facelet
 * `9*face + cell`, faces in `FACE_ORDER`, both views), and if the markup ever
 * moves the effect simply finds nothing and does nothing.
 */
function useWrongStickerMark(ref: RefObject<HTMLDivElement | null>, facelet: number | null): void {
  useEffect(() => {
    const root = ref.current;
    if (!root || facelet === null || facelet < 0) return;
    const face = Math.floor(facelet / 9);
    const cell = facelet % 9;
    const marked: Element[] = [];
    for (const view of root.querySelectorAll('.cube3d__view')) {
      const element = view.querySelectorAll('.cube3d__face')[face]?.children[cell];
      if (element) {
        element.classList.add('recog-sticker--wrong');
        marked.push(element);
      }
    }
    return () => {
      for (const element of marked) element.classList.remove('recog-sticker--wrong');
    };
  }, [ref, facelet]);
}

// ---------------------------------------------------------------------------
// The drill
// ---------------------------------------------------------------------------

interface DrillProps {
  config: DrillConfig;
  onFinished: (reps: ReturnType<typeof useRecognitionDrill>['reps']) => void;
  onExit: () => void;
}

function ReverseDrill({ config, onFinished, onExit }: DrillProps) {
  const settings = useSettings();
  const help = useHelp();
  const targetMs = settings.recognitionTargetMs;
  const cubeRef = useRef<HTMLDivElement>(null);

  const [weak] = useState(() =>
    computeWeakSets(getRecognitionLogs(), settings.weakCriteria, MODE),
  );

  const drill = useRecognitionDrill({ mode: MODE, config, weak, wrongHoldMs: WRONG_HOLD_MS });
  const { card, reps, wrong, paused, done, submit, togglePause } = drill;

  const repsRef = useRef(reps);
  repsRef.current = reps;
  useEffect(() => {
    if (done) onFinished(repsRef.current);
  }, [done, onFinished]);

  // Nothing is highlighted while the question stands — the whole point is that
  // the user finds the sticker. The answer is revealed only when it was missed.
  const highlight = useMemo(
    () => (wrong ? [letterToFacelet(wrong.card.letter, wrong.card.pieceType)] : []),
    [wrong],
  );
  useWrongStickerMark(cubeRef, wrong?.answerFacelet ?? null);

  const summary = useMemo(() => summarizeSession(reps, targetMs), [reps, targetMs]);

  const onStickerClick = useCallback(
    (faceletIndex: number) => {
      if (!card || paused) return;
      const answer = gradeClick(faceletIndex, card);
      submit({
        correct: answer.correct,
        answerFacelet: faceletIndex,
        ...(answer.answerLetter ? { answerLetter: answer.answerLetter } : {}),
        ...(answer.answerPieceType ? { answerPieceType: answer.answerPieceType } : {}),
      });
    },
    [card, paused, submit],
  );

  const endSession = useCallback(() => {
    if (reps.length > 0) drill.finish();
    else onExit();
  }, [drill, onExit, reps.length]);

  const onKey = useCallback(
    (event: KeyboardEvent) => {
      if (event.key === ' ') {
        event.preventDefault();
        togglePause();
      }
    },
    [togglePause],
  );

  // Escape and `?` are DrillShell's (no letter key is an answer here, so there
  // is no collision to dodge); this hook only adds Space.
  useDrillKeys({ onKey, enabled: !help.open });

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

  const shown = card ?? wrong?.card ?? null;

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
      shortcuts={SHORTCUTS}
      footer={
        <span className="recog-progress">
          {drill.pool.length} cards in pool · {formatPercent(summary.underTargetRate)} under target
        </span>
      }
    >
      <div className="recog-drill">
        <BigPrompt
          label="Click this sticker"
          sub={
            shown ? (
              <>
                {pieceTypeLabel(shown.pieceType)} sticker
                {wrong ? (
                  <>
                    {' · '}
                    <span className="mono">
                      {stickerToPieceName(shown.letter, shown.pieceType)}
                    </span>
                  </>
                ) : null}
              </>
            ) : (
              'session finished'
            )
          }
          size="xl"
          tone={wrong ? 'wrong' : 'default'}
        >
          {shown ? shown.letter : '—'}
        </BigPrompt>

        <div className="recog-drill__cube" ref={cubeRef}>
          <Cube3D
            facelets={SOLVED_FACELETS}
            highlight={highlight}
            dimNonHighlighted={wrong !== null}
            onStickerClick={paused ? undefined : onStickerClick}
            size={200}
            label="Click the sticker that has this letter"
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
                {wrong.card.letter} is{' '}
                {stickerToPieceName(wrong.card.letter, wrong.card.pieceType)} — you clicked{' '}
                {describeClick({
                  correct: false,
                  facelet: wrong.answerFacelet ?? -1,
                  answerLetter: wrong.answerLetter,
                  answerPieceType: wrong.answerPieceType,
                  targetFacelet: letterToFacelet(wrong.card.letter, wrong.card.pieceType),
                })}
              </span>
              <span className="recog-feedback__sub">
                The correct sticker is glowing; your click is ringed in red ·{' '}
                {formatMs(wrong.latencyMs)}
              </span>
            </>
          ) : (
            <>
              <span className={['recog-latency', lastTone].filter(Boolean).join(' ')}>
                {drill.lastLatencyMs === null ? '—' : formatMs(drill.lastLatencyMs)}
              </span>
              <span className="recog-feedback__sub">
                Both views are live — the sticker may be on the rear cube.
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

/** Letter → sticker recognition. Rendered with no props (see the registry). */
export function ReverseRecognition() {
  const route = useRoute();
  const settings = useSettings();

  const [config, setConfig] = useState<DrillConfig>(() => configFromParams(route.params));
  const [screen, setScreen] = useState<Screen>(() =>
    hasDrillParams(route.params) ? 'drill' : 'config',
  );
  const [run, setRun] = useState(0);
  const [reps, setReps] = useState<ReturnType<typeof useRecognitionDrill>['reps']>([]);

  const weak = useMemo(
    () => computeWeakSets(getRecognitionLogs(), settings.weakCriteria, MODE),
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
    return <StatsView title={TITLE} mode={MODE} path={PATH} onBack={() => setScreen('config')} />;
  }

  if (screen === 'drill') {
    return (
      <ReverseDrill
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
      description="A Speffz letter is shown with its piece type; click that sticker on the solved cube. Both views are live, so the answer may be on the rear one."
      config={config}
      onChange={patch}
      onStart={start}
      onShowStats={() => setScreen('stats')}
      weak={weak}
      targetMs={settings.recognitionTargetMs}
    />
  );
}

export default ReverseRecognition;
