"use client";

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import {
  initialSpeechSession,
  planSpeechEnd,
  planSpeechGiveUp,
  planSpeechStart,
  planSpeechStop,
  shouldAbortOnDispose,
  speechStartError,
  type SpeechSession,
} from "@/lib/speech-session";

// ---------- speech-to-text (browser Web Speech API, free) ----------

type Recognition = {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  start(): void;
  stop(): void;
  abort(): void;
  onresult: ((e: { resultIndex: number; results: ArrayLike<{ isFinal: boolean; 0: { transcript: string } }> }) => void) | null;
  onend: (() => void) | null;
  onerror: ((e: { error: string }) => void) | null;
};

function makeRecognition(): Recognition | null {
  if (typeof window === "undefined") return null;
  const w = window as unknown as { SpeechRecognition?: new () => Recognition; webkitSpeechRecognition?: new () => Recognition };
  const Ctor = w.SpeechRecognition ?? w.webkitSpeechRecognition;
  return Ctor ? new Ctor() : null;
}

const noopSubscribe = () => () => {};

const EDGE_VOICE_HINT =
  "Speech recognition can't run in this browser. Open this page in Microsoft Edge and allow the microphone, or type your answer.";

export function useSpeechToText() {
  const supported = useSyncExternalStore(noopSubscribe, () => Boolean(makeRecognition()), () => false);
  const [listening, setListening] = useState(false);
  const [finalText, setFinalText] = useState("");
  const [interim, setInterim] = useState("");
  const [error, setError] = useState("");
  const rec = useRef<Recognition | null>(null);
  const accept = useRef<Recognition | null>(null);
  const session = useRef<SpeechSession>(initialSpeechSession());
  const beginRef = useRef<() => void>(() => {});

  useEffect(() => {
    return () => {
      const current = rec.current;
      const abort = shouldAbortOnDispose(session.current);
      session.current = initialSpeechSession();
      rec.current = null;
      accept.current = null;
      if (abort) current?.abort();
    };
  }, []);

  beginRef.current = () => {
    const r = makeRecognition();
    if (!r) {
      session.current = initialSpeechSession();
      setListening(false);
      setError(EDGE_VOICE_HINT);
      return;
    }
    r.continuous = true;
    r.interimResults = true;
    r.lang = "en-US";
    r.onresult = (e) => {
      if (accept.current !== r) return;
      let interimNow = "";
      let finals = "";
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const res = e.results[i];
        if (res.isFinal) finals += res[0].transcript;
        else interimNow += res[0].transcript;
      }
      if (finals) setFinalText((t) => (t ? t + " " : "") + finals.trim());
      setInterim(interimNow);
    };
    r.onerror = (e) => {
      if (rec.current !== r || accept.current !== r) return;
      if (e.error === "not-allowed") {
        session.current = planSpeechGiveUp(session.current);
        setError("Microphone permission was denied. Allow it in the browser, or type your answer.");
        setListening(false);
      } else if (e.error === "network" || e.error === "service-not-allowed") {
        // Brave on a laptop reports this when its speech service is unreachable.
        // Do not restart recognition; Edge is the laptop path that works.
        session.current = planSpeechGiveUp(session.current);
        setListening(false);
        setInterim("");
        setError(EDGE_VOICE_HINT);
      } else if (e.error !== "no-speech" && e.error !== "aborted") {
        setError(`Speech recognition error: ${e.error}`);
      }
    };
    r.onend = () => {
      if (rec.current !== r) return;
      const end = planSpeechEnd(session.current);
      session.current = end.session;
      if (end.action === "restart-same") {
        try {
          r.start();
          accept.current = r;
          setListening(true);
        } catch (err) {
          session.current = initialSpeechSession();
          accept.current = null;
          setListening(false);
          setInterim("");
          setError(speechStartError(err));
        }
        return;
      }
      if (end.action === "start-new") {
        beginRef.current();
        return;
      }
      accept.current = null;
      setListening(false);
      setInterim("");
    };
    rec.current = r;
    accept.current = r;
    try {
      r.start();
      setListening(true);
    } catch (err) {
      session.current = initialSpeechSession();
      rec.current = null;
      accept.current = null;
      setListening(false);
      setError(speechStartError(err));
    }
  };

  const start = useCallback(() => {
    const plan = planSpeechStart(session.current);
    session.current = plan.session;
    setError("");
    if (plan.action === "wait-for-end") {
      // Drop late results from the session that is ending, and do not abort it.
      accept.current = null;
      if (plan.stopCurrent) {
        try {
          rec.current?.stop();
        } catch {
          // stop() can throw if the recognizer is already stopping.
        }
      }
      // onend can fire inside stop() and start the queued session immediately.
      if (session.current.queued) {
        setListening(false);
        setInterim("");
      }
      return;
    }
    beginRef.current();
  }, []);

  const stop = useCallback(() => {
    const plan = planSpeechStop(session.current);
    session.current = plan.session;
    accept.current = null;
    if (plan.callStop) {
      try {
        rec.current?.stop();
      } catch {
        // Already stopping. Wait for onend; do not abort.
      }
    }
    setListening(false);
    setInterim("");
  }, []);

  const reset = useCallback(() => {
    setFinalText("");
    setInterim("");
  }, []);

  return { supported, listening, text: finalText, interim, error, start, stop, reset, setText: setFinalText };
}

// ---------- text-to-speech ----------

let currentAudio: HTMLAudioElement | null = null;
let speakGeneration = 0;
let cachedVoices: SpeechSynthesisVoice[] = [];
let voicesReady: Promise<void> | null = null;

export function stopSpeaking() {
  speakGeneration += 1;
  currentAudio?.pause();
  currentAudio = null;
  if (typeof window !== "undefined") window.speechSynthesis?.cancel();
}

function englishVoices(voices: SpeechSynthesisVoice[]) {
  return voices.filter((v) => v.lang.toLowerCase().startsWith("en"));
}

/** English Microsoft voice whose name contains Natural or Online (Edge neural voices). */
function preferredMicrosoftVoice(voices: SpeechSynthesisVoice[]) {
  return englishVoices(voices).find((v) => /microsoft/i.test(v.name) && /natural|online/i.test(v.name));
}

/** A browser voice good enough to skip Google Cloud TTS. */
function naturalVoice(voices: SpeechSynthesisVoice[]) {
  return (
    preferredMicrosoftVoice(voices) ??
    englishVoices(voices).find((v) => /natural|online|neural/i.test(v.name))
  );
}

function fallbackVoice(voices: SpeechSynthesisVoice[]) {
  const english = englishVoices(voices);
  return english.find((v) => /Google US English/i.test(v.name)) ?? english.find((v) => v.lang.toLowerCase() === "en-us") ?? english[0];
}

/**
 * Wait until voiceschanged has a chance to run. Edge often loads local voices
 * first and Microsoft Online (Natural) voices on a later event.
 */
function ensureVoices(): Promise<SpeechSynthesisVoice[]> {
  const synth = typeof window !== "undefined" ? window.speechSynthesis : undefined;
  if (!synth) return Promise.resolve([]);
  if (!voicesReady) {
    voicesReady = new Promise<void>((resolve) => {
      let settled = false;
      let timer = 0;
      const finish = () => {
        if (settled) return;
        settled = true;
        window.clearTimeout(timer);
        cachedVoices = synth.getVoices();
        resolve();
      };
      const read = () => {
        cachedVoices = synth.getVoices();
        if (!settled && preferredMicrosoftVoice(cachedVoices)) finish();
      };
      synth.addEventListener("voiceschanged", read);
      read();
      if (!settled) timer = window.setTimeout(finish, cachedVoices.length ? 400 : 1000);
    });
  }
  return voicesReady.then(() => cachedVoices);
}

function speakBrowser(text: string, voice?: SpeechSynthesisVoice): Promise<void> {
  return new Promise((resolve) => {
    if (!("speechSynthesis" in window)) return resolve();
    const u = new SpeechSynthesisUtterance(text);
    const v = voice ?? fallbackVoice(window.speechSynthesis.getVoices());
    if (v) u.voice = v;
    u.rate = 1.02;
    u.onend = () => resolve();
    u.onerror = () => resolve();
    window.speechSynthesis.speak(u);
  });
}

async function speakCloud(text: string): Promise<boolean> {
  const res = await fetch("/api/tts", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ text }),
  });
  if (!res.ok || !res.headers.get("content-type")?.includes("audio")) return false;
  const url = URL.createObjectURL(await res.blob());
  const audio = new Audio(url);
  currentAudio = audio;
  await new Promise<void>((resolve) => {
    audio.onended = () => resolve();
    audio.onerror = () => resolve();
    audio.onpause = () => resolve();
    audio.play().catch(() => resolve());
  });
  URL.revokeObjectURL(url);
  return true;
}

/**
 * Speak with an English Microsoft Natural/Online voice when the browser has one.
 * Google Cloud TTS is only used when the browser has no natural or neural voice.
 */
export async function speak(text: string): Promise<void> {
  stopSpeaking();
  const generation = speakGeneration;
  let voice: SpeechSynthesisVoice | undefined;
  try {
    voice = naturalVoice(await ensureVoices());
  } catch {
    voice = undefined;
  }
  if (generation !== speakGeneration) return;
  if (voice) {
    await speakBrowser(text, voice);
    return;
  }
  try {
    if (await speakCloud(text)) return;
  } catch {
    // fall through to whatever browser voice exists
  }
  if (generation !== speakGeneration) return;
  await speakBrowser(text);
}
