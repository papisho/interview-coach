"use client";

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";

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

export function useSpeechToText() {
  const supported = useSyncExternalStore(noopSubscribe, () => Boolean(makeRecognition()), () => false);
  const [listening, setListening] = useState(false);
  const [finalText, setFinalText] = useState("");
  const [interim, setInterim] = useState("");
  const [error, setError] = useState("");
  const rec = useRef<Recognition | null>(null);
  const wanted = useRef(false);

  useEffect(() => {
    return () => {
      wanted.current = false;
      rec.current?.abort();
    };
  }, []);

  const start = useCallback(() => {
    const r = makeRecognition();
    if (!r) return;
    setError("");
    r.continuous = true;
    r.interimResults = true;
    r.lang = "en-US";
    r.onresult = (e) => {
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
      if (e.error === "not-allowed") {
        setError("Microphone permission was denied. Allow it in the browser, or type your answer.");
        wanted.current = false;
      } else if (e.error !== "no-speech" && e.error !== "aborted") {
        setError(`Speech recognition error: ${e.error}`);
      }
    };
    // Chrome ends recognition after a pause; restart while the user still wants to talk.
    r.onend = () => {
      if (wanted.current) {
        try {
          r.start();
        } catch {
          setListening(false);
        }
      } else {
        setListening(false);
        setInterim("");
      }
    };
    rec.current = r;
    wanted.current = true;
    r.start();
    setListening(true);
  }, []);

  const stop = useCallback(() => {
    wanted.current = false;
    rec.current?.stop();
    setListening(false);
  }, []);

  const reset = useCallback(() => {
    setFinalText("");
    setInterim("");
  }, []);

  return { supported, listening, text: finalText, interim, error, start, stop, reset, setText: setFinalText };
}

// ---------- text-to-speech ----------

let currentAudio: HTMLAudioElement | null = null;

export function stopSpeaking() {
  currentAudio?.pause();
  currentAudio = null;
  if (typeof window !== "undefined") window.speechSynthesis?.cancel();
}

function pickBrowserVoice(): SpeechSynthesisVoice | undefined {
  const voices = window.speechSynthesis.getVoices().filter((v) => v.lang.startsWith("en"));
  return (
    voices.find((v) => /Natural|Neural/i.test(v.name)) ??
    voices.find((v) => /Google US English/i.test(v.name)) ??
    voices.find((v) => v.lang === "en-US") ??
    voices[0]
  );
}

function speakBrowser(text: string): Promise<void> {
  return new Promise((resolve) => {
    if (!("speechSynthesis" in window)) return resolve();
    const u = new SpeechSynthesisUtterance(text);
    const v = pickBrowserVoice();
    if (v) u.voice = v;
    u.rate = 1.02;
    u.onend = () => resolve();
    u.onerror = () => resolve();
    window.speechSynthesis.speak(u);
  });
}

/** Speak with Google Cloud TTS when configured, otherwise the browser voice. */
export async function speak(text: string): Promise<void> {
  stopSpeaking();
  try {
    const res = await fetch("/api/tts", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text }),
    });
    if (res.ok && res.headers.get("content-type")?.includes("audio")) {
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
      return;
    }
  } catch {
    // fall through to browser voice
  }
  await speakBrowser(text);
}
