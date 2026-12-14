// Edge allows one SpeechRecognition session. start() while the previous
// recognizer is still shutting down throws, so the next start waits for onend.
// A session that is already stopping is left alone — do not abort it.

export type SpeechPhase = "idle" | "listening" | "stopping";

export interface SpeechSession {
  phase: SpeechPhase;
  /** A start was requested and should run when the current recognizer fires onend. */
  queued: boolean;
  /** The user wants recognition running, including Chrome's pause restart. */
  wanted: boolean;
}

export function initialSpeechSession(): SpeechSession {
  return { phase: "idle", queued: false, wanted: false };
}

export type StartPlan =
  | { action: "start-now"; session: SpeechSession }
  | { action: "wait-for-end"; session: SpeechSession; stopCurrent: boolean };

/**
 * Request a listening session.
 * If one is still up, wait for its onend. stopCurrent is true only when that
 * session is actively listening, so the caller can call stop() — not abort().
 * A session that is already stopping is not stopped again and is not aborted.
 */
export function planSpeechStart(session: SpeechSession): StartPlan {
  if (session.phase === "idle") {
    return { action: "start-now", session: { phase: "listening", queued: false, wanted: true } };
  }
  const stopCurrent = session.phase === "listening";
  return {
    action: "wait-for-end",
    stopCurrent,
    session: { phase: "stopping", queued: true, wanted: true },
  };
}

export function planSpeechStop(session: SpeechSession): { session: SpeechSession; callStop: boolean } {
  if (session.phase === "listening") {
    return { session: { phase: "stopping", queued: false, wanted: false }, callStop: true };
  }
  return {
    session: { phase: session.phase === "stopping" ? "stopping" : "idle", queued: false, wanted: false },
    callStop: false,
  };
}

/** The browser rejected recognition. Do not restart when onend arrives. */
export function planSpeechGiveUp(session: SpeechSession): SpeechSession {
  return { phase: session.phase === "idle" ? "idle" : "stopping", queued: false, wanted: false };
}

export type EndPlan =
  | { action: "start-new"; session: SpeechSession }
  | { action: "restart-same"; session: SpeechSession }
  | { action: "idle"; session: SpeechSession };

/** What to do when the current recognizer fires onend. */
export function planSpeechEnd(session: SpeechSession): EndPlan {
  if (session.queued && session.wanted) {
    return { action: "start-new", session: { phase: "listening", queued: false, wanted: true } };
  }
  // Chrome ends a continuous session after a pause. Restart that same recognizer.
  if (session.wanted && session.phase !== "stopping") {
    return { action: "restart-same", session: { phase: "listening", queued: false, wanted: true } };
  }
  return { action: "idle", session: { phase: "idle", queued: false, wanted: false } };
}

/** Unmount may abort a live session. A session that is already stopping must not be aborted. */
export function shouldAbortOnDispose(session: SpeechSession): boolean {
  return session.phase === "listening";
}

export function speechStartError(err: unknown): string {
  const detail = err instanceof Error && err.message ? err.message : typeof err === "string" && err.trim() ? err.trim() : "";
  return detail ? `Couldn't start speech recognition: ${detail}` : "Couldn't start speech recognition.";
}
