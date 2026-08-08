/**
 * The no-derivation half of the config screen: the two thresholds that split
 * recall from derivation, and how long the answer is shown when you miss.
 * Rendered inside the shared recognition `ConfigScreen` (which owns pieces,
 * letters, count and weakness) through its `extra` slot.
 */

import type { ReactNode } from 'react';
import { formatMs } from '../../analytics';
import type { NoDerivationConfig } from './noDerivation';
import { DEADLINE_CHOICES, INSTANT_MS_CHOICES, REVEAL_MS_CHOICES } from './noDerivation';
import './noDerivation.css';

interface Choice<T> {
  value: T;
  label: ReactNode;
  title?: string;
}

function Choices<T extends string | number>({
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

/**
 * The presets, plus the current value when it is not one of them.
 *
 * The instant threshold defaults to the user's own per-sticker goal from
 * Settings, and a deep link can carry any of the three — without this, a
 * perfectly valid session would render with no button lit and no way to see
 * what it was set to.
 */
function options(choices: readonly number[], current: number, title: (ms: string) => string) {
  const values = choices.includes(current) ? [...choices] : [...choices, current].sort((a, b) => a - b);
  return values.map<Choice<number>>((ms) => ({
    value: ms,
    label: formatMs(ms, 2),
    title: title(formatMs(ms, 2)),
  }));
}

export interface NoDerivationConfigPanelProps {
  config: NoDerivationConfig;
  onChange: (patch: Partial<NoDerivationConfig>) => void;
}

export function NoDerivationConfigPanel({ config, onChange }: NoDerivationConfigPanelProps) {
  const deadlines = options(
    DEADLINE_CHOICES,
    config.deadlineMs,
    (ms) => `A card with nothing pressed by ${ms} reveals its answer and scores as a timeout`,
  );
  const instants = options(
    INSTANT_MS_CHOICES,
    config.instantMs,
    (ms) => `Correct answers at or under ${ms} are counted as automatic`,
  );
  const reveals = options(
    REVEAL_MS_CHOICES,
    config.revealMs,
    (ms) => `The answer stays up for ${ms} after a pass, a timeout or a wrong answer`,
  );

  return (
    <>
      <section className="panel">
        <h2 className="panel__title">The rule</h2>
        <p className="panel__note">
          Do not reason during this drill. If the letter does not arrive on its own within the
          deadline, press <strong className="mono">Space</strong> and read the answer — that is a
          successful rep, not a failure. You already know you can derive it; there is nothing left to
          test there, and every derivation you practise is a derivation you keep.
        </p>
        <p className="panel__note">
          A wrong <em>guess</em> is worse than a pass: it writes a false association into the memory
          this drill is building. If you would have to think about it, pass.
        </p>

        <Choices
          label="Deadline"
          hint="The hard limit. Nothing pressed by then reveals the answer and scores as a timeout — so a slow derivation can never be banked as a success."
          value={config.deadlineMs}
          choices={deadlines}
          onChange={(deadlineMs) => onChange({ deadlineMs })}
        />

        <Choices
          label="Automatic under"
          hint="Splits direct recall into automatic and merely-recalled. Both count as recall; this is the line you push once the direct rate is above 90%."
          value={config.instantMs}
          choices={instants}
          onChange={(instantMs) => onChange({ instantMs })}
        />

        <Choices
          label="Reveal for"
          hint="Long enough to look at the sticker and say the letter out loud. Longer than that and you start reconstructing it again."
          value={config.revealMs}
          choices={reveals}
          onChange={(revealMs) => onChange({ revealMs })}
        />
      </section>

      <section className="panel">
        <h2 className="panel__title">What happens to a miss</h2>
        <p className="panel__note">
          A card you passed, timed out or got wrong comes back <strong>twice</strong>: once within
          the next few prompts, and once ten to twenty prompts later. Seeing a sticker once and then
          not again for five minutes is why the last round of practice did not stick.
        </p>
        <p className="panel__note">
          Pressed the wrong key by accident? <strong className="mono">`</strong> discards the last
          rep completely — it is deleted, not filed as a confusion — and queues that sticker to come
          back shortly. Use it freely; a fat-fingered <span className="mono">K</span> for{' '}
          <span className="mono">L</span> is not something to learn from.
        </p>
      </section>
    </>
  );
}

export default NoDerivationConfigPanel;
