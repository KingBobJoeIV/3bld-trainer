/**
 * The snap-only half of the config screen: the two thresholds that define a
 * snap, how the next card is released, and how you answer it. Rendered inside
 * the shared recognition `ConfigScreen` (which owns pieces, letters, count and
 * weakness) through its `extra` slot.
 */

import type { ReactNode } from 'react';
import { formatMs } from '../../analytics';
import type { SnapConfig, SnapGate, SnapInput } from './snap';
import { DEADLINE_CHOICES, SNAP_MS_CHOICES } from './snap';
import { voiceSupported } from './useVoiceAnswer';
import './snap.css';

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
}: {
  label: string;
  hint?: ReactNode;
  value: T;
  choices: readonly Choice<T>[];
  onChange: (value: T) => void;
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
      </div>
      {hint ? <span className="field__hint">{hint}</span> : null}
    </div>
  );
}

const SNAP_CHOICES: Choice<number>[] = SNAP_MS_CHOICES.map((ms) => ({
  value: ms,
  label: formatMs(ms, 2),
}));

const DEADLINE_OPTIONS: Choice<number | null>[] = DEADLINE_CHOICES.map((ms) => ({
  value: ms,
  label: ms === null ? 'None' : formatMs(ms, 2),
  title:
    ms === null
      ? 'No deadline: a card waits forever. Useful while you are still learning the 24.'
      : `A card with no answer by ${formatMs(ms, 2)} is scored as a miss`,
}));

const GATE_CHOICES: Choice<SnapGate>[] = [
  { value: 'space', label: 'Space', title: 'You release each sticker yourself' },
  {
    value: 'auto',
    label: 'Automatic',
    title: 'The blank screen times itself out — hands-free, for voice sessions',
  },
];

const INPUT_CHOICES: Choice<SnapInput>[] = [
  { value: 'key', label: 'Keyboard', title: 'One keypress. No Enter, no take-backs.' },
  { value: 'voice', label: 'Voice', title: 'Say the letter. Chrome only, and it needs the mic.' },
];

export interface SnapConfigPanelProps {
  config: SnapConfig;
  onChange: (patch: Partial<SnapConfig>) => void;
}

export function SnapConfigPanel({ config, onChange }: SnapConfigPanelProps) {
  const canSpeak = voiceSupported();

  return (
    <>
      <section className="panel">
        <h2 className="panel__title">What counts as a snap</h2>
        <p className="panel__note">
          Only an instant, correct answer is a success. A correct answer slower than the snap
          threshold is scored separately as <strong>too slow</strong> — you derived it rather than
          knowing it, and counting that as a pass is how a deduction habit survives.
        </p>

        <Choices
          label="Snap threshold"
          hint="At or under this, correct answers are snaps. Above it they still count as correct, but not as recognition."
          value={config.snapMs}
          choices={SNAP_CHOICES}
          onChange={(snapMs) => onChange({ snapMs })}
        />

        <Choices
          label="Deadline"
          hint="Nothing by this point is a miss. It is what stops you spending three seconds reasoning your way to a right answer."
          value={config.deadlineMs}
          choices={DEADLINE_OPTIONS}
          onChange={(deadlineMs) => onChange({ deadlineMs })}
        />
      </section>

      <section className="panel">
        <h2 className="panel__title">The loop</h2>

        <Choices
          label="Next sticker"
          hint="The screen is blank between cards either way — that blank is the point, so nothing can be pre-scanned."
          value={config.gate}
          choices={GATE_CHOICES}
          onChange={(gate) => onChange({ gate })}
        />

        <Choices
          label="Answer with"
          hint={
            config.input === 'voice' ? (
              canSpeak ? (
                <>
                  Say the letter — “bee”, “see”, “double u” all resolve, and so do the NATO words
                  (“sierra”) for letters that keep getting misheard. Timed from when you start
                  speaking, not when the transcript lands. Chrome sends the audio to Google’s speech
                  service, so this needs the microphone and a connection. Keys keep working.
                </>
              ) : (
                <>
                  This browser has no Web Speech API — Chrome does, Safari and Firefox do not. The
                  drill will run on the keyboard.
                </>
              )
            ) : (
              'One keypress, taken as final the instant it lands.'
            )
          }
          value={config.input}
          choices={INPUT_CHOICES}
          onChange={(input) =>
            // Voice with a Space gate means keeping a hand on the keyboard for
            // no reason, so picking voice picks the hands-free gate with it —
            // visibly, since the control is right here.
            onChange(
              input === 'voice' && config.gate === 'space'
                ? { input, gate: 'auto' }
                : { input },
            )
          }
        />
      </section>
    </>
  );
}

export default SnapConfigPanel;
