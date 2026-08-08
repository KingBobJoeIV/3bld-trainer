/**
 * =============================================================================
 * useDrillSession — stamp every rep with the setup it was drilled under
 * =============================================================================
 *
 * A recognition rep on its own is ambiguous. `letter: 'C', correct: true` could
 * be an A–L warm-up on a solved cube or a single-sticker trace on a scrambled
 * one — in `scrambled` + `target` mode the rep is even filed under the *target*
 * letter, so it is byte-identical to an ordinary position rep. This hook is what
 * makes the difference recoverable: one {@link RecognitionSession} record per
 * session, and every rep carrying its id.
 *
 * WRITTEN LAZILY
 * --------------
 * The record is created by the FIRST call to the returned function — i.e. by the
 * first rep — not when the drill mounts. Opening a drill and walking away before
 * answering anything should not leave a session behind, and a session with no
 * reps is not a session.
 *
 * ONE PER RUN
 * -----------
 * Pass whatever value the drill rebuilds its deck from as `resetKey` (the pool
 * memo). When it changes — a restart, a new config — the id is dropped and the
 * next rep opens a fresh session, which is exactly the boundary a reader would
 * draw.
 */

import { useCallback, useRef } from 'react';
import type { NewLog, RecognitionSession } from '../../storage';
import { appendRecognitionSession } from '../../storage';

/**
 * Returns a function that yields the current session's id, creating and
 * persisting the session record on first call.
 *
 * `build` is read through a ref, so it may be a fresh closure every render
 * without churning the returned callback — which drills hold in `useCallback`
 * dependency lists.
 */
export function useDrillSession(
  build: () => NewLog<RecognitionSession>,
  resetKey: unknown,
): () => string {
  const buildRef = useRef(build);
  buildRef.current = build;

  const idRef = useRef<string | null>(null);
  const keyRef = useRef(resetKey);

  // Adjusted during render rather than in an effect: a rep can be answered in
  // the same commit the new deck arrives in, and it must not be filed against
  // the previous session. Nothing is written here — only the id is forgotten.
  if (keyRef.current !== resetKey) {
    keyRef.current = resetKey;
    idRef.current = null;
  }

  return useCallback(() => {
    if (idRef.current === null) {
      idRef.current = appendRecognitionSession(buildRef.current()).id;
    }
    return idRef.current;
  }, []);
}
