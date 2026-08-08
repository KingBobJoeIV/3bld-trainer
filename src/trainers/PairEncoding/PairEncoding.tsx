/**
 * Pair encoding — the bridge from tracing to memo.
 *
 * Random pairs are fine for drilling the dictionary, but they are not what a
 * solve hands you. This drill scrambles a cube, traces it with the user's own
 * buffers, and shows the *real* letter sequence grouped into pairs. The skill
 * being trained is turning that sequence into images fast enough to hold it.
 *
 * The number that matters is seconds per pair, measured against
 * `settings.pairTargetMs` — the same target the letter-pair drills use, so the
 * two screens are directly comparable.
 */

import { useCallback, useMemo, useRef, useState } from 'react';
import {
  BigPrompt,
  DrillShell,
  Keycap,
  ResultsTable,
  StatBar,
  TimerDisplay,
  useDrillKeys,
  useTimer,
} from '../../components';
import type { ResultsRow, ShortcutHint } from '../../components';
import { formatMs } from '../../analytics';
import { paramCount, paramPieceType, useRoute } from '../../app/router';
import {
  addWeakPair,
  appendPairLogs,
  toggleWeakPair,
  usePairDictionary,
  useSettings,
  useWeakPairs,
} from '../../storage';
import { perPairLatency, wordFor } from '../LetterPairs/pairLogic';
import { PairReveal } from '../LetterPairs/PairReveal';
import type { RevealGroup } from '../LetterPairs/PairReveal';
import {
  PairSessionSummary,
  sessionStatItems,
  usePairSession,
  useStopTimerWhenFinished,
} from '../LetterPairs/session';
import '../LetterPairs/pairs.css';
import {
  DEFAULT_ROUND_COUNT,
  encodingRateSec,
  generateUsableRound,
  moveSelection,
  selectionForDigit,
} from './encodingLogic';
import type { EncodingRound, EncodingScope } from './encodingLogic';

const SCOPES: { id: EncodingScope; label: string }[] = [
  { id: 'corner', label: 'Corners' },
  { id: 'edge', label: 'Edges' },
  { id: 'full', label: 'Full memo' },
];

const SHORTCUTS: ShortcutHint[] = [
  { keys: 'Space', label: 'Encoded — reveal the words' },
  { keys: '1', label: 'All of it came back' },
  { keys: '2', label: 'Struggled' },
  { keys: ['←', '→'], label: 'Select a pair (after the reveal)' },
  { keys: 'Shift+1–9', label: 'Select the nth pair' },
  { keys: ['W', ','], label: 'Flag the selected pair weak' },
  { keys: 'X', label: 'Mark the selected pair missed' },
  { keys: 'A', label: 'Add a word for the selected pair' },
  { keys: 'R', label: 'Restart the session' },
];

/** One completed round, for the session breakdown. */
interface RoundRecord {
  index: number;
  scramble: string;
  pairCount: number;
  totalMs: number;
  allRecalled: boolean;
  missed: number;
}

/** `?type=corner|edge|mixed` — `mixed` means the full memo here. */
function scopeFromRoute(params: URLSearchParams): EncodingScope {
  const type = paramPieceType(params, 'corner');
  if (type === 'mixed') return 'full';
  return type;
}

export function PairEncoding() {
  const route = useRoute();
  const dictionary = usePairDictionary();
  const weakEntries = useWeakPairs();
  const settings = useSettings();
  const timer = useTimer();

  const targetMs = settings.pairTargetMs;
  const session = usePairSession(targetMs, 0);

  const [scope, setScope] = useState<EncodingScope>(() => scopeFromRoute(route.params));
  const [rounds, setRounds] = useState(() => paramCount(route.params, DEFAULT_ROUND_COUNT));
  const [started, setStarted] = useState(false);
  const [roundIndex, setRoundIndex] = useState(0);
  const [round, setRound] = useState<EncodingRound | null>(null);
  const [revealed, setRevealed] = useState(false);
  const [totalMs, setTotalMs] = useState(0);
  const [failed, setFailed] = useState<ReadonlySet<number>>(new Set());
  const [selected, setSelected] = useState<number | null>(null);
  const [addingIndex, setAddingIndex] = useState<number | null>(null);
  const history = useRef<RoundRecord[]>([]);
  const dictionaryRef = useRef(dictionary);
  dictionaryRef.current = dictionary;
  /**
   * Which tokens of the current round had a word when it was dealt.
   *
   * The reveal step lets the user write words for the gaps, so by grading time
   * the dictionary answers for pairs that had nothing to recall while the clock
   * was running. Logging those as timed reps hands a freshly written pair the
   * block time it took to *not* know it — see the same note in
   * `SequenceEncoding`.
   */
  const encodedAtDeal = useRef<ReadonlySet<string>>(new Set());

  const weakQueueSet = useMemo(
    () => new Set(weakEntries.map((e) => e.pair)),
    [weakEntries],
  );

  const deal = useCallback(() => {
    const next = generateUsableRound(scope, {
      cornerBuffer: settings.cornerBuffer,
      edgeBuffer: settings.edgeBuffer,
    });
    encodedAtDeal.current = new Set(
      next.tokens.filter((token) => wordFor(dictionaryRef.current, token) !== ''),
    );
    setRound(next);
    setRevealed(false);
    setTotalMs(0);
    setFailed(new Set());
    setSelected(null);
    setAddingIndex(null);
    timer.start();
  }, [scope, settings.cornerBuffer, settings.edgeBuffer, timer]);

  const start = useCallback(() => {
    history.current = [];
    session.restart();
    setRoundIndex(0);
    setStarted(true);
    deal();
  }, [session, deal]);

  const restart = useCallback(() => {
    setStarted(false);
    setRound(null);
    session.restart();
    history.current = [];
  }, [session]);

  const reveal = useCallback(() => {
    if (revealed || !round) return;
    setTotalMs(timer.stop());
    setRevealed(true);
    setSelected(round.tokens.findIndex((t) => t.length === 2));
  }, [revealed, round, timer]);

  /**
   * Log the round: one `PairLog` per real pair, with the block time split
   * evenly across them (no finer attribution is honest), then either deal the
   * next round or close the session.
   */
  const grade = useCallback(
    (allRecalled: boolean) => {
      if (!revealed || !round) return;
      const latencyMs = perPairLatency(totalMs, round.pairs.length);
      const reps = round.tokens
        .map((token, index) => ({ token, index }))
        .filter(({ token }) => token.length === 2)
        .map(({ token, index }) => ({
          pair: token,
          latencyMs,
          correct: failed.has(index) ? false : allRecalled,
          hadAssociation: encodedAtDeal.current.has(token),
        }));

      if (reps.length > 0) {
        appendPairLogs(reps.map((rep) => ({ ...rep, direction: 'encoding' as const })));
        for (const rep of reps) session.add(rep);
      }

      history.current = [
        ...history.current,
        {
          index: roundIndex + 1,
          scramble: round.scramble,
          pairCount: round.pairs.length,
          totalMs,
          allRecalled,
          missed: failed.size,
        },
      ];

      const next = roundIndex + 1;
      if (next >= rounds) {
        session.finish();
        setRound(null);
      } else {
        setRoundIndex(next);
        deal();
      }
    },
    [revealed, round, totalMs, failed, session, roundIndex, rounds, deal],
  );

  const flagWeakAt = useCallback(
    (index: number | null) => {
      if (!round) return;
      // A single-pair round needs no selection at all.
      const at = index ?? (round.pairs.length === 1 ? round.tokens.findIndex((t) => t.length === 2) : null);
      if (at === null || at < 0) return;
      const token = round.tokens[at];
      if (token && token.length === 2) addWeakPair(token, 'manual');
    },
    [round],
  );

  /** The clickable badge toggles, unlike the W key which only ever adds. */
  const toggleWeakAt = useCallback(
    (index: number) => {
      const token = round?.tokens[index];
      if (token && token.length === 2) toggleWeakPair(token, 'manual');
    },
    [round],
  );

  const toggleFailed = useCallback((index: number) => {
    setFailed((prev) => {
      const next = new Set(prev);
      if (next.has(index)) next.delete(index);
      else next.add(index);
      return next;
    });
  }, []);

  const onKey = useCallback(
    (event: KeyboardEvent) => {
      const key = event.key;

      if (!started) {
        if (key === 'Enter' || key === ' ') {
          event.preventDefault();
          start();
        }
        return;
      }
      // R always means "another session with the same config" — including from
      // the summary, where it matches the Again button.
      if (key === 'r' || key === 'R') {
        event.preventDefault();
        start();
        return;
      }
      if (session.finished || !round) return;

      if (!revealed) {
        if (key === ' ' || key === 'Enter') {
          event.preventDefault();
          reveal();
        }
        return;
      }

      // Reveal phase — nothing here is a text field, so letters are free.
      if (key === 'ArrowRight' || key === 'ArrowDown') {
        event.preventDefault();
        setSelected((prev) => moveSelection(round.tokens, prev, 1));
        return;
      }
      if (key === 'ArrowLeft' || key === 'ArrowUp') {
        event.preventDefault();
        setSelected((prev) => moveSelection(round.tokens, prev, -1));
        return;
      }
      if (key === 'w' || key === 'W' || key === ',') {
        event.preventDefault();
        flagWeakAt(selected);
        return;
      }
      if (key === 'x' || key === 'X') {
        event.preventDefault();
        if (selected !== null) toggleFailed(selected);
        return;
      }
      if (key === 'a' || key === 'A') {
        event.preventDefault();
        if (selected !== null) setAddingIndex(selected);
        return;
      }
      if (event.shiftKey) {
        const digit = ')!@#$%^&*('.indexOf(key);
        if (digit > 0) {
          const at = selectionForDigit(round.tokens, digit);
          if (at !== null) {
            event.preventDefault();
            setSelected(at);
            return;
          }
        }
      }
      if (key === '1') {
        event.preventDefault();
        grade(true);
        return;
      }
      if (key === '2') {
        event.preventDefault();
        grade(false);
      }
    },
    [
      started,
      start,
      session.finished,
      round,
      revealed,
      reveal,
      flagWeakAt,
      selected,
      toggleFailed,
      grade,
    ],
  );

  useDrillKeys({ onKey, enabled: addingIndex === null });
  useStopTimerWhenFinished(timer, session.finished);

  // Flat token index -> reveal groups, keeping corners and edges apart.
  const groups: RevealGroup[] = useMemo(() => {
    if (!round) return [];
    let cursor = 0;
    return round.groups.map((group) => {
      const items = group.tokens.map((token) => ({ index: cursor++, token }));
      return {
        key: group.kind,
        label: round.groups.length > 1 ? group.kind : undefined,
        items,
      };
    });
  }, [round]);

  const rateSec = round ? encodingRateSec(totalMs, round.pairs.length) : 0;
  const targetSec = targetMs / 1000;

  const stats = (
    <StatBar
      align="right"
      items={sessionStatItems(session.summary, targetMs, [
        { label: 'round', value: `${Math.min(roundIndex + 1, rounds)}/${rounds}`, tone: 'muted' },
      ])}
    >
      <TimerDisplay timer={timer} size="sm" />
    </StatBar>
  );

  const roundRows: ResultsRow[] = history.current.map((record) => ({
    key: `r${record.index}`,
    label: `#${record.index}`,
    sublabel: `${record.pairCount} pair${record.pairCount === 1 ? '' : 's'}`,
    count: record.pairCount,
    meanMs: perPairLatency(record.totalMs, record.pairCount),
    accuracy:
      record.pairCount === 0
        ? null
        : (record.pairCount - (record.allRecalled ? record.missed : record.pairCount)) /
          record.pairCount,
    extra: <span className="dim mono">{formatMs(record.totalMs)}</span>,
  }));

  // -------------------------------------------------------------------------

  if (!started) {
    return (
      <DrillShell
        title="Pair encoding"
        subtitle="real traced sequences, encoded into your words"
        shortcuts={[{ keys: ['Enter', 'Space'], label: 'Start' }]}
      >
        <div className="enc__config panel">
          <h2 className="panel__title">Configure</h2>
          <p className="panel__note">
            Every round scrambles a cube and traces it with your buffers (
            <span className="mono">{settings.cornerBuffer}</span> corners,{' '}
            <span className="mono">{settings.edgeBuffer}</span> edges), then asks you to encode the
            sequence it produces.
          </p>

          <div className="field">
            <span className="field__label">scope</span>
            <div className="enc__options">
              {SCOPES.map((option) => (
                <button
                  key={option.id}
                  type="button"
                  className={['btn', scope === option.id ? 'btn--primary' : ''].join(' ')}
                  onClick={() => setScope(option.id)}
                >
                  {option.label}
                </button>
              ))}
            </div>
          </div>

          <label className="field">
            <span className="field__label">rounds</span>
            <input
              className="input mono"
              type="number"
              min={1}
              max={50}
              value={rounds}
              onChange={(e) => {
                const n = Number.parseInt(e.target.value, 10);
                if (Number.isFinite(n)) setRounds(Math.min(50, Math.max(1, n)));
              }}
            />
          </label>

          <div className="pairsummary__actions">
            <button type="button" className="btn btn--primary" onClick={start}>
              Start <Keycap small>↵</Keycap>
            </button>
          </div>
        </div>
      </DrillShell>
    );
  }

  return (
    <DrillShell
      title="Pair encoding"
      subtitle={`${scope === 'full' ? 'corners + edges' : scope}s · ${rounds} round${
        rounds === 1 ? '' : 's'
      }`}
      stats={stats}
      shortcuts={SHORTCUTS}
      onExit={() => {
        if (!session.finished && session.reps.length > 0) session.finish();
        else restart();
      }}
    >
      {session.finished || !round ? (
        <PairSessionSummary
          session={session}
          targetMs={targetMs}
          dictionary={dictionary}
          weak={weakQueueSet}
          onRestart={start}
          onExit={restart}
        >
          <ResultsTable
            rows={roundRows}
            caption="per round — time is per pair"
            headings={{ label: 'round', count: 'pairs', meanMs: 'per pair', accuracy: 'recalled' }}
            emptyMessage="No rounds completed."
          />
        </PairSessionSummary>
      ) : (
        <div className="enc">
          <BigPrompt
            size="md"
            label={revealed ? 'the sequence was' : 'encode this sequence'}
            tone={revealed ? 'muted' : 'default'}
            sub={
              revealed ? (
                <span className="dim">
                  {formatMs(totalMs)} for {round.pairs.length} pair
                  {round.pairs.length === 1 ? '' : 's'}
                </span>
              ) : (
                <span className="dim">
                  <Keycap small>Space</Keycap> when it is encoded
                </span>
              )
            }
          >
            <span className="enc__sequence">
              {round.groups.map((group) => (
                <span className="enc__block" key={group.kind}>
                  <span className="enc__blocktokens">
                    {group.tokens.map((token, j) => (
                      <span key={`${group.kind}-${j}`}>{token}</span>
                    ))}
                  </span>
                  {round.groups.length > 1 ? (
                    <span className="enc__blocklabel">{group.kind}</span>
                  ) : null}
                </span>
              ))}
            </span>
          </BigPrompt>

          {revealed ? (
            <>
              <div className="enc__rate">
                <span className={rateSec <= targetSec ? 'tone-good' : 'tone-bad'}>
                  {rateSec.toFixed(2)}s
                </span>
                <span className="dim"> per pair vs {targetSec.toFixed(2)}s target</span>
              </div>

              <PairReveal
                groups={groups}
                dictionary={dictionary}
                weak={weakQueueSet}
                failed={failed}
                selected={selected}
                addingIndex={addingIndex}
                onSelect={setSelected}
                onToggleFailed={toggleFailed}
                onToggleWeak={toggleWeakAt}
                onStartAdd={setAddingIndex}
                onAddDone={() => setAddingIndex(null)}
              />

              <div className="pairdrill__grade">
                <button type="button" className="btn btn--primary" onClick={() => grade(true)}>
                  All of it <Keycap small>1</Keycap>
                </button>
                <button type="button" className="btn" onClick={() => grade(false)}>
                  Struggled <Keycap small>2</Keycap>
                </button>
                {failed.size > 0 ? (
                  <span className="dim">
                    {failed.size} marked missed
                  </span>
                ) : null}
              </div>

              {settings.debugMode ? <p className="enc__scramble">{round.scramble}</p> : null}
            </>
          ) : (
            <p className="dim pairdrill__note">
              {round.singles.length > 0
                ? 'The trailing single letter is parity — hold it on its own.'
                : `${round.pairs.length} pairs.`}
            </p>
          )}
        </div>
      )}
    </DrillShell>
  );
}

export default PairEncoding;
