/**
 * The "what did each of those pairs mean?" list.
 *
 * Shared by Mode D (random sequences) and the Pair-encoding trainer (real
 * traced sequences). Each token shows its word, or a flagged gap with an
 * inline add form one key away. Parity leftovers (single letters) are shown
 * as-is and are never selectable, gradeable or weak-queueable — half a pair
 * has no association.
 */

import type { PairDictionary } from '../../storage';
import { InlineAddForm } from './InlineAddForm';

/** One token in the reveal, addressed by its index in the flat token list. */
export interface RevealItem {
  index: number;
  token: string;
}

/** A visually separated block (corners vs edges, or just one unlabelled block). */
export interface RevealGroup {
  key: string;
  label?: string;
  items: RevealItem[];
}

export interface PairRevealProps {
  groups: RevealGroup[];
  dictionary: PairDictionary;
  /** Pairs currently flagged weak, for the badge. */
  weak: ReadonlySet<string>;
  /** Token indices the user marked as missed. */
  failed: ReadonlySet<number>;
  /** Keyboard selection cursor, as a token index. */
  selected: number | null;
  /** Token index whose inline add form is open, if any. */
  addingIndex: number | null;
  onSelect: (index: number) => void;
  onToggleFailed: (index: number) => void;
  onToggleWeak: (index: number) => void;
  onStartAdd: (index: number) => void;
  /** Called when the inline form saved or was skipped. */
  onAddDone: () => void;
}

/** The reveal list. Purely presentational — the drill owns all the state. */
export function PairReveal({
  groups,
  dictionary,
  weak,
  failed,
  selected,
  addingIndex,
  onSelect,
  onToggleFailed,
  onToggleWeak,
  onStartAdd,
  onAddDone,
}: PairRevealProps) {
  return (
    <div className="reveal">
      {groups.map((group) => (
        <section className="reveal__group" key={group.key}>
          {group.label ? <h3 className="reveal__grouptitle">{group.label}</h3> : null}
          <ul className="reveal__list">
            {group.items.map(({ index, token }) => {
              const isPair = token.length === 2;
              const entry = isPair ? dictionary[token] : undefined;
              const word = entry?.word?.trim() ?? '';
              const missing = isPair && word === '';
              const classes = [
                'reveal__item',
                isPair ? '' : 'is-single',
                missing ? 'is-missing' : '',
                failed.has(index) ? 'is-failed' : '',
                selected === index ? 'is-selected' : '',
              ]
                .filter(Boolean)
                .join(' ');

              return (
                <li className={classes} key={`${token}-${index}`}>
                  <div className="reveal__row">
                    <button
                      type="button"
                      className="reveal__token mono"
                      onClick={() => {
                        onSelect(index);
                        if (isPair) onToggleFailed(index);
                      }}
                      title={isPair ? 'Click to mark this pair missed' : 'Parity leftover'}
                    >
                      {token}
                    </button>

                    <span className="reveal__word">
                      {isPair ? (
                        missing ? (
                          <em className="reveal__gap">— no association</em>
                        ) : (
                          word
                        )
                      ) : (
                        <em className="reveal__gap">parity — single letter</em>
                      )}
                      {entry?.note ? <span className="reveal__note">{entry.note}</span> : null}
                    </span>

                    <span className="reveal__flags">
                      {failed.has(index) ? <span className="badge badge--bad">missed</span> : null}
                      {isPair && weak.has(token) ? (
                        <span className="badge badge--warn">weak</span>
                      ) : null}
                      {isPair && missing && addingIndex !== index ? (
                        <button
                          type="button"
                          className="btn btn--ghost btn--tiny"
                          onClick={() => onStartAdd(index)}
                        >
                          add word
                        </button>
                      ) : null}
                      {isPair ? (
                        <button
                          type="button"
                          className="btn btn--ghost btn--tiny"
                          onClick={() => onToggleWeak(index)}
                        >
                          {weak.has(token) ? 'unweak' : 'weak'}
                        </button>
                      ) : null}
                    </span>
                  </div>

                  {addingIndex === index && isPair ? (
                    <InlineAddForm
                      pair={token}
                      initialWord={word}
                      onSaved={onAddDone}
                      onSkip={onAddDone}
                    />
                  ) : null}
                </li>
              );
            })}
          </ul>
        </section>
      ))}
    </div>
  );
}

export default PairReveal;
