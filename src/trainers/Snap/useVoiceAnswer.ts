/**
 * =============================================================================
 * useVoiceAnswer — spoken answers via the Web Speech API
 * =============================================================================
 *
 * Keeps one long-lived `SpeechRecognition` running for the whole session and
 * calls back with a Speffz letter the moment one is heard.
 *
 * MEASURING THE LATENCY HONESTLY
 * ------------------------------
 * The `result` event is useless as a clock: it arrives after the utterance has
 * ended *and* after the service has thought about it, which is hundreds of
 * milliseconds of overhead that has nothing to do with how fast you recognised
 * the sticker. So the two halves are taken from different events:
 *
 *   WHEN  the `speechstart` event — the instant the engine heard you open your
 *         mouth. Its `timeStamp` is a `DOMHighResTimeStamp` on the same clock
 *         as `performance.now()`, so it is directly comparable to the moment
 *         the sticker was painted.
 *   WHAT  the first `result` (interim results included) that resolves to a
 *         letter.
 *
 * That still is not free — the engine needs a moment of audio before it calls
 * it speech — but it is a small, roughly constant offset rather than a variable
 * one, which is what a latency you are trying to improve has to be. Voice reps
 * are logged under the same `snap` mode as typed ones and the drill records
 * which input produced each rep, so a session can be read back either way.
 *
 * INTERIM RESULTS
 * ---------------
 * `interimResults` is on so a letter resolves as early as the engine will admit
 * to one. The caller is expected to accept exactly one answer per card and
 * ignore the rest, which is also what makes "R… no, A" score as `R`.
 *
 * REALITY CHECK
 * -------------
 * This is Chrome-only in practice, it needs microphone permission, and in
 * Chrome it is not local: audio goes to Google's speech service, so it needs a
 * network connection. The drill says so on the config screen, and keyboard
 * answers keep working throughout — this is an alternative input, never a
 * requirement.
 */

import { useEffect, useRef, useState } from 'react';
import type { SpeffzLetter } from '../../cube';
import { letterFromAlternatives } from './voice';

// ---------------------------------------------------------------------------
// The bits of the Web Speech API this uses
// ---------------------------------------------------------------------------
//
// Declared locally: `SpeechRecognition` is not in the DOM lib, and the vendor-
// prefixed constructor is what actually exists in Chrome.

interface SpeechAlternative {
  transcript: string;
  confidence: number;
}

interface SpeechResult {
  readonly length: number;
  readonly isFinal: boolean;
  [index: number]: SpeechAlternative;
}

interface SpeechResultList {
  readonly length: number;
  [index: number]: SpeechResult;
}

interface SpeechResultEvent extends Event {
  readonly resultIndex: number;
  readonly results: SpeechResultList;
}

interface SpeechErrorEvent extends Event {
  readonly error: string;
  readonly message?: string;
}

interface SpeechRecognizer extends EventTarget {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  maxAlternatives: number;
  start(): void;
  stop(): void;
  abort(): void;
  onresult: ((event: SpeechResultEvent) => void) | null;
  onerror: ((event: SpeechErrorEvent) => void) | null;
  onend: (() => void) | null;
  onstart: (() => void) | null;
  onspeechstart: ((event: Event) => void) | null;
}

type SpeechRecognizerCtor = new () => SpeechRecognizer;

function recognizerCtor(): SpeechRecognizerCtor | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as {
    SpeechRecognition?: SpeechRecognizerCtor;
    webkitSpeechRecognition?: SpeechRecognizerCtor;
  };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

/** True when this browser can take spoken answers at all. */
export function voiceSupported(): boolean {
  return recognizerCtor() !== null;
}

// ---------------------------------------------------------------------------
// Hook
// ---------------------------------------------------------------------------

/** What the microphone is currently doing. */
export type VoiceState =
  /** Not asked for, or switched off. */
  | 'off'
  /** Told to start; waiting for the browser (permission prompt lives here). */
  | 'starting'
  /** Running and listening. */
  | 'listening'
  /** Permission refused — nothing more will happen until the user changes it. */
  | 'denied'
  /** Something else went wrong; `message` says what. */
  | 'error'
  /** The browser has no Web Speech API. */
  | 'unsupported';

export interface VoiceAnswer {
  state: VoiceState;
  /** Human-readable detail for `error`/`denied`, else `null`. */
  message: string | null;
  /** The most recent transcript, letter or not — shown so misfires are visible. */
  heard: string;
  supported: boolean;
}

export interface UseVoiceAnswerOptions {
  /** Run the microphone. Flipping to false stops it. */
  enabled: boolean;
  /**
   * A letter was heard.
   *
   * `onsetMs` is on the `performance.now()` clock and marks when SPEECH began,
   * not when the transcript arrived — compare it against the moment the card
   * was shown. Callers must ignore answers whose onset predates the card: those
   * are the tail of the previous one.
   */
  onLetter: (letter: SpeffzLetter, onsetMs: number) => void;
}

/**
 * Restart delay after the engine stops on its own, in ms. Chrome ends a
 * recognition after a stretch of silence; a session has plenty of those.
 */
const RESTART_MS = 150;

/** Give up after this many restarts that produced nothing but another end. */
const MAX_RESTART_FAILURES = 5;

export function useVoiceAnswer({ enabled, onLetter }: UseVoiceAnswerOptions): VoiceAnswer {
  const [state, setState] = useState<VoiceState>('off');
  const [message, setMessage] = useState<string | null>(null);
  const [heard, setHeard] = useState('');

  const onLetterRef = useRef(onLetter);
  onLetterRef.current = onLetter;

  useEffect(() => {
    if (!enabled) {
      setState('off');
      setMessage(null);
      return;
    }

    const Ctor = recognizerCtor();
    if (!Ctor) {
      setState('unsupported');
      setMessage('This browser has no Web Speech API. Chrome has it; Safari and Firefox do not.');
      return;
    }

    const recognition = new Ctor();
    recognition.lang = 'en-US';
    recognition.continuous = true;
    recognition.interimResults = true;
    // A spoken letter is short and ambiguous, so the top reading is often a
    // word ("hmm") while the letter sits just behind it. `letterFromAlternatives`
    // takes the most confident reading that IS a letter.
    recognition.maxAlternatives = 5;

    let live = true;
    let restartTimer: ReturnType<typeof setTimeout> | null = null;
    let failures = 0;
    /** The `speechstart` of the utterance being transcribed right now. */
    let onsetMs: number | null = null;

    const start = () => {
      if (!live) return;
      try {
        recognition.start();
        setState('starting');
      } catch {
        // Already running (React re-entry, or an end that had not landed yet):
        // there is nothing to fix, the existing session is the one we want.
      }
    };

    recognition.onstart = () => {
      if (!live) return;
      failures = 0;
      setState('listening');
      setMessage(null);
    };

    recognition.onspeechstart = (event: Event) => {
      // `Event.timeStamp` shares its origin with `performance.now()`; a 0 (or a
      // synthetic event without one) falls back to "now", which is late by the
      // handler's own dispatch but never wrong by much.
      const stamp = typeof event.timeStamp === 'number' && event.timeStamp > 0
        ? event.timeStamp
        : performance.now();
      onsetMs = stamp;
    };

    recognition.onresult = (event: SpeechResultEvent) => {
      if (!live) return;
      failures = 0;
      const at = onsetMs ?? performance.now();
      for (let i = event.resultIndex; i < event.results.length; i++) {
        const result = event.results[i];
        const alternatives: string[] = [];
        for (let j = 0; j < result.length; j++) alternatives.push(result[j].transcript);
        if (alternatives.length > 0) setHeard(alternatives[0].trim());
        const letter = letterFromAlternatives(alternatives);
        if (letter) {
          // One answer per utterance: clearing the onset means a later chunk of
          // the same breath cannot be timed against a stale start.
          onsetMs = null;
          onLetterRef.current(letter, at);
          return;
        }
      }
    };

    recognition.onerror = (event: SpeechErrorEvent) => {
      if (!live) return;
      const kind = event.error;
      if (kind === 'not-allowed' || kind === 'service-not-allowed') {
        live = false;
        setState('denied');
        setMessage(
          'Microphone blocked. Allow it for this page in the browser’s site settings, then switch voice back on.',
        );
        return;
      }
      if (kind === 'no-speech' || kind === 'aborted') return; // `onend` restarts
      if (kind === 'network') {
        setMessage('Speech service unreachable — Chrome transcribes in the cloud, so this needs a connection.');
        return;
      }
      setMessage(`Speech recognition error: ${event.message || kind}`);
    };

    recognition.onend = () => {
      if (!live) return;
      // Chrome ends a recognition after silence, which a drill produces
      // constantly. Restart until it starts failing outright.
      failures += 1;
      if (failures > MAX_RESTART_FAILURES) {
        setState('error');
        setMessage('The microphone kept stopping. Switch voice off and on to try again.');
        return;
      }
      restartTimer = setTimeout(start, RESTART_MS);
    };

    start();

    return () => {
      live = false;
      if (restartTimer !== null) clearTimeout(restartTimer);
      recognition.onresult = null;
      recognition.onerror = null;
      recognition.onend = null;
      recognition.onstart = null;
      recognition.onspeechstart = null;
      try {
        recognition.abort();
      } catch {
        // Never started; nothing to abort.
      }
      setState('off');
    };
  }, [enabled]);

  return { state, message, heard, supported: voiceSupported() };
}
