/**
 * The two-keystroke escape hatch that grows the dictionary.
 *
 * Whenever a drill shows a pair the user has no word for, this form appears
 * with the pair already filled in. Type the word and press Enter to save, or
 * press Escape to move on — skipping must never cost more than one key, or the
 * user will stop drilling unsaved pairs at all.
 *
 * Both keys `stopPropagation()`, so the drill's own Space/1/2/W handling and
 * `DrillShell`'s Escape-to-exit never fire while the user is typing here.
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import type { KeyboardEvent as ReactKeyboardEvent, ReactNode } from 'react';
import { Keycap } from '../../components';
import { setPairAssociation } from '../../storage';

export interface InlineAddFormProps {
  /** The pair being defined. Shown, not editable — the drill chose it. */
  pair: string;
  /** Prefilled word, for editing rather than creating. */
  initialWord?: string;
  /** Prefilled note. */
  initialNote?: string;
  /** Called after the association is written. */
  onSaved?: (pair: string, word: string) => void;
  /** Called when the user skips (Escape) or saves nothing. */
  onSkip?: () => void;
  /** Text before the input. Default: a nudge about phonetics. */
  hint?: ReactNode;
  /** Offer a note field too. Off by default — speed matters more here. */
  withNote?: boolean;
  autoFocus?: boolean;
}

/**
 * ```tsx
 * <InlineAddForm pair="KR" onSaved={next} onSkip={next} />
 * ```
 */
export function InlineAddForm({
  pair,
  initialWord = '',
  initialNote = '',
  onSaved,
  onSkip,
  hint,
  withNote = false,
  autoFocus = true,
}: InlineAddFormProps) {
  const [word, setWord] = useState(initialWord);
  const [note, setNote] = useState(initialNote);
  const inputRef = useRef<HTMLInputElement>(null);

  // Re-prefill when the drill moves on to a different pair without unmounting.
  useEffect(() => {
    setWord(initialWord);
    setNote(initialNote);
  }, [pair, initialWord, initialNote]);

  useEffect(() => {
    if (autoFocus) inputRef.current?.focus({ preventScroll: true });
  }, [autoFocus, pair]);

  const save = useCallback(() => {
    const trimmed = word.trim();
    if (trimmed === '') {
      onSkip?.();
      return;
    }
    const trimmedNote = note.trim();
    setPairAssociation(pair, trimmed, trimmedNote === '' ? undefined : trimmedNote);
    onSaved?.(pair, trimmed);
  }, [word, note, pair, onSaved, onSkip]);

  const onKeyDown = useCallback(
    (event: ReactKeyboardEvent<HTMLElement>) => {
      if (event.key === 'Enter') {
        event.preventDefault();
        event.stopPropagation();
        save();
        return;
      }
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        onSkip?.();
      }
    },
    [save, onSkip],
  );

  return (
    <div className="pairadd" onKeyDown={onKeyDown}>
      <span className="pairadd__pair mono">{pair}</span>
      <input
        ref={inputRef}
        className="input pairadd__word"
        type="text"
        value={word}
        placeholder="word or image…"
        aria-label={`Memo word for ${pair}`}
        autoComplete="off"
        spellCheck={false}
        onChange={(e) => setWord(e.target.value)}
      />
      {withNote ? (
        <input
          className="input pairadd__note"
          type="text"
          value={note}
          placeholder="note (optional)"
          aria-label={`Note for ${pair}`}
          autoComplete="off"
          onChange={(e) => setNote(e.target.value)}
        />
      ) : null}
      <span className="pairadd__keys">
        <Keycap small>↵</Keycap> save <Keycap small>Esc</Keycap> skip
      </span>
      {hint === undefined ? null : <span className="pairadd__hint">{hint}</span>}
    </div>
  );
}

export default InlineAddForm;
