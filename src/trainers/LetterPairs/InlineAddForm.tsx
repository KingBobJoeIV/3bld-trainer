/**
 * The two-keystroke escape hatch that grows the dictionary.
 *
 * Whenever a drill shows a pair the user has no word for, this form appears
 * with the pair already filled in. Type the word and press Enter to save, or
 * press Escape to move on — skipping must never cost more than one key, or the
 * user will stop drilling unsaved pairs at all.
 *
 * SUGGESTIONS
 * -----------
 * `suggestions` (see `pairSuggestions.ts`) are offered as chips under the field
 * and cycled into it with ↓ / ↑. They are only ever a starting point: nothing is
 * pre-filled and nothing is saved without an explicit Enter, because an
 * association that is not yours does not work. Arrow keys were chosen over Tab
 * so Tab still moves to the note field.
 *
 * Every key here `stopPropagation()`s, so the drill's own Space/1/2/W handling
 * and `DrillShell`'s Escape-to-exit never fire while the user is typing.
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
  /**
   * Candidate words to offer, best first. Never written without the user
   * picking one — see the note at the top of the file.
   */
  suggestions?: readonly string[];
  /** Called after the association is written. */
  onSaved?: (pair: string, word: string) => void;
  /** Called when the user skips (Escape) or saves nothing. */
  onSkip?: () => void;
  /** Text before the input. Default: a nudge about phonetics. */
  hint?: ReactNode;
  /** Offer a note field too. */
  withNote?: boolean;
  autoFocus?: boolean;
}

/**
 * ```tsx
 * <InlineAddForm pair="KR" suggestions={suggestedWords('KR', dict)} onSaved={next} />
 * ```
 */
export function InlineAddForm({
  pair,
  initialWord = '',
  initialNote = '',
  suggestions = [],
  onSaved,
  onSkip,
  hint,
  withNote = false,
  autoFocus = true,
}: InlineAddFormProps) {
  const [word, setWord] = useState(initialWord);
  const [note, setNote] = useState(initialNote);
  /** Which suggestion the arrows last pulled in; -1 while the word is the user's own. */
  const [picked, setPicked] = useState(-1);
  const inputRef = useRef<HTMLInputElement>(null);

  // Re-prefill when the drill moves on to a different pair without unmounting.
  useEffect(() => {
    setWord(initialWord);
    setNote(initialNote);
    setPicked(-1);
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

  /** Pull suggestion `index` into the field, keeping the caret at the end. */
  const take = useCallback(
    (index: number) => {
      if (suggestions.length === 0) return;
      const next = ((index % suggestions.length) + suggestions.length) % suggestions.length;
      setPicked(next);
      setWord(suggestions[next]);
      inputRef.current?.focus({ preventScroll: true });
    },
    [suggestions],
  );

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
        return;
      }
      // Arrows cycle the suggestions in; Tab is left alone so it still reaches
      // the note field.
      if (event.key === 'ArrowDown' && suggestions.length > 0) {
        event.preventDefault();
        event.stopPropagation();
        take(picked + 1);
        return;
      }
      if (event.key === 'ArrowUp' && suggestions.length > 0) {
        event.preventDefault();
        event.stopPropagation();
        take(picked - 1);
      }
    },
    [save, onSkip, picked, suggestions.length, take],
  );

  return (
    <div className="pairadd" onKeyDown={onKeyDown}>
      <div className="pairadd__row">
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
          onChange={(e) => {
            setWord(e.target.value);
            setPicked(-1);
          }}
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
      </div>

      {suggestions.length > 0 ? (
        <div className="pairadd__suggest">
          <span className="pairadd__suggest-label">
            suggestions <Keycap small>↓</Keycap>
          </span>
          {suggestions.map((suggestion, index) => (
            <button
              key={suggestion}
              type="button"
              tabIndex={-1}
              aria-pressed={index === picked}
              className={['pairadd__chip', index === picked ? 'is-on' : ''].filter(Boolean).join(' ')}
              onClick={() => take(index)}
            >
              {suggestion}
            </button>
          ))}
          <span className="pairadd__suggest-note">yours always beats mine — type over it</span>
        </div>
      ) : null}

      {hint === undefined ? null : <span className="pairadd__hint">{hint}</span>}
    </div>
  );
}

export default InlineAddForm;
