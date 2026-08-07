/**
 * The huge centred monospace prompt: the letter, pair or target sequence the
 * user is being asked about. Deliberately animation-free.
 */

import type { ReactNode } from 'react';

/** Visual state of the prompt, used for instant right/wrong feedback. */
export type PromptTone = 'default' | 'correct' | 'wrong' | 'muted';

export interface BigPromptProps {
  /** The thing being drilled. Kept monospace and uppercase-friendly. */
  children: ReactNode;
  /** Small caption above the prompt ("corner", "type the letter", …). */
  label?: ReactNode;
  /** Small caption below (the answer, a hint, a word). */
  sub?: ReactNode;
  /** `'md'` ≈ 4rem, `'lg'` ≈ 7rem (default), `'xl'` ≈ 11rem for single letters. */
  size?: 'md' | 'lg' | 'xl';
  tone?: PromptTone;
  className?: string;
}

/**
 * ```tsx
 * <BigPrompt label="corner" tone={wrong ? 'wrong' : 'default'} sub={word}>KR</BigPrompt>
 * ```
 */
export function BigPrompt({
  children,
  label,
  sub,
  size = 'lg',
  tone = 'default',
  className,
}: BigPromptProps) {
  return (
    <div
      className={['prompt', `prompt--${size}`, `prompt--${tone}`, className]
        .filter(Boolean)
        .join(' ')}
    >
      {label ? <div className="prompt__label">{label}</div> : null}
      <div className="prompt__value mono">{children}</div>
      {sub ? <div className="prompt__sub">{sub}</div> : null}
    </div>
  );
}

export default BigPrompt;
