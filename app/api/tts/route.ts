import { NextResponse } from "next/server";
import { cacheGet, cacheSet } from "@/lib/store";

// Google Cloud Text-to-Speech. Free tier is 1M chars/month for Neural2 voices;
// we stop at TTS_MONTHLY_CHAR_CAP (default 900k) so this stays $0. Past the
// cap, or with no key, the client falls back to the browser's own voice.

export async function POST(request: Request) {
  const key = process.env.GOOGLE_TTS_API_KEY;
  if (!key) return NextResponse.json({ error: "TTS not configured", code: "no_tts" }, { status: 501 });

  const { text } = (await request.json().catch(() => ({}))) as { text?: string };
  const clean = (text ?? "").slice(0, 1500).trim();
  if (!clean) return NextResponse.json({ error: "No text" }, { status: 400 });

  const month = new Date().toISOString().slice(0, 7);
  const usageKey = `tts-usage:${month}`;
  const used = (await cacheGet<number>(usageKey)) ?? 0;
  const cap = Number(process.env.TTS_MONTHLY_CHAR_CAP || 900_000);
  if (used + clean.length > cap) {
    return NextResponse.json({ error: "Monthly TTS cap reached", code: "tts_cap" }, { status: 503 });
  }

  const voice = process.env.TTS_VOICE || "en-US-Neural2-F";
  const res = await fetch(`https://texttospeech.googleapis.com/v1/text:synthesize?key=${encodeURIComponent(key)}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      input: { text: clean },
      voice: { languageCode: voice.split("-").slice(0, 2).join("-"), name: voice },
      audioConfig: { audioEncoding: "MP3", speakingRate: 1.03 },
    }),
  });
  if (!res.ok) {
    console.error("TTS error", res.status, await res.text());
    return NextResponse.json({ error: "TTS failed", code: "tts_error" }, { status: 502 });
  }
  const { audioContent } = (await res.json()) as { audioContent: string };
  await cacheSet(usageKey, used + clean.length);
  return new Response(Buffer.from(audioContent, "base64"), {
    headers: { "Content-Type": "audio/mpeg", "Cache-Control": "no-store" },
  });
}
