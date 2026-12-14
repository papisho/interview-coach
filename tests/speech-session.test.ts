import { describe, expect, it } from "vitest";
import {
  initialSpeechSession,
  planSpeechEnd,
  planSpeechGiveUp,
  planSpeechStart,
  planSpeechStop,
  shouldAbortOnDispose,
  speechStartError,
} from "@/lib/speech-session";

describe("speech start queue", () => {
  it("starts immediately when nothing is running", () => {
    const plan = planSpeechStart(initialSpeechSession());
    expect(plan.action).toBe("start-now");
    expect(plan.session).toEqual({ phase: "listening", queued: false, wanted: true });
  });

  it("queues the next start until onend and does not touch a session that is already stopping", () => {
    const listening = planSpeechStart(initialSpeechSession()).session;
    const stopped = planSpeechStop(listening);
    expect(stopped.callStop).toBe(true);
    expect(stopped.session.phase).toBe("stopping");

    const queued = planSpeechStart(stopped.session);
    expect(queued.action).toBe("wait-for-end");
    if (queued.action !== "wait-for-end") return;
    expect(queued.stopCurrent).toBe(false);
    expect(queued.session).toEqual({ phase: "stopping", queued: true, wanted: true });

    const end = planSpeechEnd(queued.session);
    expect(end.action).toBe("start-new");
    expect(end.session.phase).toBe("listening");
    expect(shouldAbortOnDispose(stopped.session)).toBe(false);
  });

  it("restarts the same recognizer after a pause, and stays idle after a real stop", () => {
    const listening = planSpeechStart(initialSpeechSession()).session;
    expect(planSpeechEnd(listening).action).toBe("restart-same");

    const stopped = planSpeechStop(listening).session;
    expect(planSpeechEnd(stopped).action).toBe("idle");
    expect(planSpeechEnd(planSpeechGiveUp(listening)).action).toBe("idle");
  });

  it("stops a live session without aborting, and only aborts a live session on dispose", () => {
    const listening = planSpeechStart(initialSpeechSession()).session;
    expect(shouldAbortOnDispose(listening)).toBe(true);
    const again = planSpeechStart(listening);
    expect(again.action).toBe("wait-for-end");
    if (again.action !== "wait-for-end") return;
    expect(again.stopCurrent).toBe(true);
    expect(planSpeechStop(initialSpeechSession()).callStop).toBe(false);
  });

  it("surfaces a start failure instead of hiding it", () => {
    expect(speechStartError(new Error("InvalidStateError"))).toBe("Couldn't start speech recognition: InvalidStateError");
    expect(speechStartError("")).toBe("Couldn't start speech recognition.");
  });
});
