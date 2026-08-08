/**
 * =============================================================================
 * The recognition config screen — shared by both recognition trainers
 * =============================================================================
 *
 * One screen, one keystroke to start. Everything is reachable from the
 * keyboard: the choices are real buttons (Tab / Enter), Space or Enter starts
 * the session from anywhere, `S` opens the all-time stats and Escape goes home.
 *
 * Deep links (`#/sticker-recognition?type=edge&weak=1`) skip this screen
 * entirely — see the trainers — but the same {@link DrillConfig} is what they
 * hand to the drill, so a link and a hand-made session behave identically.
 */

import { useCallback, useMemo } from 'react';
import type { ReactNode } from 'react';
import type { SpeffzLetter } from '../../cube';
import { Keycap, useDrillKeys, useHelp } from '../../components';
import { navigateHome } from '../../app/router';
import type { DrillPieceType } from '../../app/router';
import type { AnswerMode, CubeMode, DrillConfig, PoolPreset, WeakSets } from './shared';
import { COUNT_CHOICES, MIN_WEAK_POOL, WEAK_WEIGHT, buildCardPool, configLetters, customIsEmpty, effectiveAnswerMode, isWeakCard } from './shared';
import './recognition.css';

// ---------------------------------------------------------------------------
// Choice row
// ---------------------------------------------------------------------------

interface Choice<T> {
  value: T;
  label: ReactNode;
  title?: string;
}

function Choices<T extends string | number | null>({
  label,
  hint,
  value,
  choices,
  onChange,
  children,
}: {
  label: string;
  hint?: ReactNode;
  value: T;
  choices: readonly Choice<T>[];
  onChange: (value: T) => void;
  children?: ReactNode;
}) {
  return (
    <div className="field">
      <span className="field__label">{label}</span>
      <div className="recog-choices">
        {choices.map((choice) => (
          <button
            key={String(choice.value)}
            type="button"
            title={choice.title}
            aria-pressed={choice.value === value}
            className={['btn', 'recog-choice', choice.value === value ? 'is-on' : '']
              .filter(Boolean)
              .join(' ')}
            onClick={() => onChange(choice.value)}
          >
            {choice.label}
          </button>
        ))}
        {children}
      </div>
      {hint ? <span className="field__hint">{hint}</span> : null}
    </div>
  );
}

const PIECE_CHOICES: Choice<DrillPieceType>[] = [
  { value: 'corner', label: 'Corners' },
  { value: 'edge', label: 'Edges' },
  { value: 'mixed', label: 'Mixed', title: 'Corner and edge stickers in the same session' },
];

const PRESET_CHOICES: Choice<PoolPreset>[] = [
  { value: 'all', label: 'All A–X' },
  { value: 'a-l', label: 'A–L' },
  { value: 'm-x', label: 'M–X' },
  { value: 'custom', label: 'Custom' },
];

const COUNT_OPTIONS: Choice<number | null>[] = [
  { value: null, label: 'Endless' },
  ...COUNT_CHOICES.map((n) => ({ value: n as number | null, label: String(n) })),
];

const CUBE_CHOICES: Choice<CubeMode>[] = [
  { value: 'solved', label: 'Solved', title: 'One sticker lit on a solved cube' },
  {
    value: 'scrambled',
    label: 'Scrambled',
    title: 'A fresh random scramble behind every card',
  },
];

const ANSWER_CHOICES: Choice<AnswerMode>[] = [
  {
    value: 'position',
    label: 'Position letter',
    title: 'The letter of the highlighted position — same answer as on a solved cube',
  },
  {
    value: 'target',
    label: 'Where it belongs',
    title: 'Trace the single sticker: the letter of where it belongs',
  },
];

// ---------------------------------------------------------------------------
// Config screen
// ---------------------------------------------------------------------------

export interface ConfigScreenProps {
  title: string;
  /** How answers are given in this trainer ("type the letter" / "click it"). */
  description: string;
  config: DrillConfig;
  onChange: (patch: Partial<DrillConfig>) => void;
  onStart: () => void;
  onShowStats: () => void;
  /** Weak letters for THIS trainer's mode, per piece type. */
  weak: WeakSets;
  /** The per-sticker goal, for the blurb. */
  targetMs: number;
  /**
   * Offer the solved / scrambled cube choice (and, when scrambled, what the
   * card asks for). Only sticker recognition renders a cube the user reads —
   * reverse recognition clicks on a solved one — so it is opt-in. Default false.
   */
  showCubeMode?: boolean;
  /**
   * Extra panels, rendered between the cube section and the weakness section.
   * A trainer built on top of this config (snap recognition) puts its own
   * settings here rather than forking the whole screen.
   */
  extra?: ReactNode;
}

export function ConfigScreen({
  title,
  description,
  config,
  onChange,
  onStart,
  onShowStats,
  weak,
  targetMs,
  showCubeMode = false,
  extra,
}: ConfigScreenProps) {
  const help = useHelp();
  const letters = useMemo(() => configLetters(config), [config]);
  const pool = useMemo(() => buildCardPool(config.pieceType, letters), [config.pieceType, letters]);
  const weakInPool = useMemo(() => pool.filter((c) => isWeakCard(c, weak)).length, [pool, weak]);

  const onKey = useCallback(
    (event: KeyboardEvent) => {
      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        onStart();
        return;
      }
      if (event.key === 's' || event.key === 'S') {
        event.preventDefault();
        onShowStats();
      }
    },
    [onShowStats, onStart],
  );

  useDrillKeys({
    onKey,
    onExit: navigateHome,
    onHelp: () => help.setOpen(true),
    enabled: !help.open,
  });

  const notEnoughWeak = config.weakOnly && weakInPool < MIN_WEAK_POOL;
  const emptyCustom = customIsEmpty(config);

  return (
    <div className="page">
      <header className="page__head">
        <button type="button" className="btn btn--ghost" onClick={navigateHome}>
          ← Menu
        </button>
        <h1 className="page__title">{title}</h1>
        <button type="button" className="btn btn--ghost" onClick={onShowStats}>
          Stats <Keycap small>S</Keycap>
        </button>
      </header>

      <p className="panel__note">
        {description} Goal: <strong className="mono">{(targetMs / 1000).toFixed(2)}s</strong> per
        sticker.
      </p>

      <section className="panel">
        <h2 className="panel__title">Session</h2>

        <Choices
          label="Pieces"
          hint="A letter means a different sticker on a corner than on an edge — mixed drills both."
          value={config.pieceType}
          choices={PIECE_CHOICES}
          onChange={(pieceType) => onChange({ pieceType })}
        />

        <Choices
          label="Letters"
          hint={
            emptyCustom
              ? 'No letters recognised — all 24 will be used. Try "A-L", "ANQS" or "A,N,Q".'
              : 'The letters you have to say. Ranges ("A-L"), runs ("ANQS") and lists ("A,N,Q") all work.'
          }
          value={config.preset}
          choices={PRESET_CHOICES}
          onChange={(preset) => onChange({ preset })}
        >
          {config.preset === 'custom' ? (
            <input
              className="input mono recog-custom"
              type="text"
              autoFocus
              spellCheck={false}
              placeholder="A-L, ANQS…"
              value={config.custom}
              onChange={(event) => onChange({ custom: event.target.value })}
            />
          ) : null}
        </Choices>

        <div className="recog-pool" aria-label="Letter pool">
          {letters.map((letter: SpeffzLetter) => {
            const weakHere =
              (config.pieceType !== 'edge' && weak.corner.has(letter)) ||
              (config.pieceType !== 'corner' && weak.edge.has(letter));
            return (
              <span
                key={letter}
                className={['recog-pool__letter', weakHere ? 'is-weak' : ''].filter(Boolean).join(' ')}
                title={weakHere ? 'weak' : undefined}
              >
                {letter}
              </span>
            );
          })}
        </div>

        <Choices
          label="Cards"
          hint="Endless runs until you stop it; a fixed count ends in a summary."
          value={config.count}
          choices={COUNT_OPTIONS}
          onChange={(count) => onChange({ count })}
        />
      </section>

      {showCubeMode ? (
        <section className="panel">
          <h2 className="panel__title">Cube</h2>

          <Choices
            label="Cube"
            hint="Scrambled shows a real scramble behind the highlight — the same recognition, without the solved cube's free colour cues."
            value={config.cube}
            choices={CUBE_CHOICES}
            onChange={(cube) => onChange({ cube })}
          />

          {config.cube === 'scrambled' ? (
            <Choices
              label="Answer"
              hint={
                effectiveAnswerMode(config) === 'target'
                  ? 'Trace the lit sticker: type the letter of where it belongs. The scramble picks which sticker to light so the answer stays inside your letters.'
                  : 'Type the letter of the lit position — letters never move, so the scramble is only noise.'
              }
              value={effectiveAnswerMode(config)}
              choices={ANSWER_CHOICES}
              onChange={(answer) => onChange({ answer })}
            />
          ) : null}
        </section>
      ) : null}

      {extra}

      <section className="panel">
        <h2 className="panel__title">Weakness</h2>
        <label className="field field--toggle">
          <input
            type="checkbox"
            checked={config.weakOnly}
            onChange={(event) => onChange({ weakOnly: event.target.checked })}
          />
          <span>
            <span className="field__label">Weak stickers only</span>
            <span className="field__hint">
              {weakInPool} of {pool.length} cards in this pool are currently weak.
              {notEnoughWeak
                ? ` Fewer than ${MIN_WEAK_POOL} — the whole pool will be drilled instead until there is more data.`
                : ''}
            </span>
          </span>
        </label>
        <label className="field field--toggle">
          <input
            type="checkbox"
            checked={config.weighted}
            onChange={(event) => onChange({ weighted: event.target.checked })}
          />
          <span>
            <span className="field__label">Weight weak stickers ×{WEAK_WEIGHT}</span>
            <span className="field__hint">
              Weak letters come up about {WEAK_WEIGHT} times as often as the rest.
            </span>
          </span>
        </label>
      </section>

      <div className="recog-start">
        <button type="button" className="btn btn--primary" onClick={onStart}>
          Start
        </button>
        <span className="dim">
          <Keycap small>Space</Keycap> or <Keycap small>Enter</Keycap> to start ·{' '}
          <Keycap small>S</Keycap> stats · <Keycap small>Esc</Keycap> menu
        </span>
      </div>
    </div>
  );
}

export default ConfigScreen;
