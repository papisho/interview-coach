import "server-only";
import { lookup } from "node:dns/promises";

export class ResumeLinkError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ResumeLinkError";
  }
}

/** Resumes are small. Reject anything larger before it is stored. */
export const MAX_RESUME_BYTES = 8 * 1024 * 1024;

const PRIVATE_HOSTS = new Set(["localhost", "metadata.google.internal"]);

export function isPrivateAddress(address: string): boolean {
  let host = address.trim().toLowerCase().replace(/^\[|\]$/g, "");
  if (host.startsWith("::ffff:")) host = host.slice("::ffff:".length);
  if (host === "::1" || host === "0:0:0:0:0:0:0:1") return true;
  if (host.startsWith("fe80:") || host.startsWith("fc") || host.startsWith("fd")) return true;
  const parts = host.split(".");
  if (parts.length !== 4 || parts.some((part) => !/^\d{1,3}$/.test(part))) return false;
  const nums = parts.map(Number);
  if (nums.some((n) => n > 255)) return true;
  const [a, b] = nums;
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 100 && b >= 64 && b <= 127) return true;
  return false;
}

export function isBlockedHostname(hostname: string): boolean {
  const host = hostname.trim().toLowerCase().replace(/^\[|\]$/g, "").replace(/\.$/, "");
  if (!host) return true;
  if (PRIVATE_HOSTS.has(host) || host.endsWith(".localhost") || host.endsWith(".local")) return true;
  if (/^\d+$/.test(host)) return true;
  return isPrivateAddress(host);
}

function assertHttpUrl(url: URL) {
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new ResumeLinkError("Only http and https links are allowed.");
  }
  if (url.username || url.password) {
    throw new ResumeLinkError("Links with a username or password are not allowed.");
  }
  if (isBlockedHostname(url.hostname)) {
    throw new ResumeLinkError("That link points at a private address.");
  }
}

function driveFileId(url: URL): string | null {
  const fromPath = url.pathname.match(/\/file\/d\/([a-zA-Z0-9_-]+)/);
  const id = fromPath?.[1] ?? url.searchParams.get("id") ?? "";
  return /^[a-zA-Z0-9_-]{10,}$/.test(id) ? id : null;
}

/**
 * Turn a public Google Drive file link into a direct download URL.
 * Other http(s) links are returned unchanged. Private Drive files are not supported.
 */
export function resumeFetchUrl(input: string): string {
  const trimmed = input.trim();
  if (!trimmed) throw new ResumeLinkError("Paste a public http or https link to a PDF.");
  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    throw new ResumeLinkError("That link is not a valid URL.");
  }
  assertHttpUrl(url);
  const host = url.hostname.replace(/^www\./, "").toLowerCase();
  if (host === "drive.google.com") {
    const id = driveFileId(url);
    if (!id) {
      throw new ResumeLinkError("That Drive link is not a file. Use a file link set to anyone with the link.");
    }
    return `https://drive.google.com/uc?export=download&id=${encodeURIComponent(id)}`;
  }
  if (host === "docs.google.com") {
    const doc = url.pathname.match(/\/document\/d\/([a-zA-Z0-9_-]+)/);
    if (!doc) {
      throw new ResumeLinkError("That Google link is not a document. Use a public Drive file or a PDF link.");
    }
    return `https://docs.google.com/document/d/${doc[1]}/export?format=pdf`;
  }
  return url.toString();
}

export function isPdf(bytes: Uint8Array): boolean {
  return bytes.length >= 5 && bytes[0] === 0x25 && bytes[1] === 0x50 && bytes[2] === 0x44 && bytes[3] === 0x46;
}

export async function readCapped(response: Response, maxBytes: number): Promise<Uint8Array> {
  const declared = Number(response.headers.get("content-length") ?? "");
  if (Number.isFinite(declared) && declared > maxBytes) {
    await response.body?.cancel();
    throw new ResumeLinkError(`That file is too large. The limit is ${Math.round(maxBytes / (1024 * 1024))} MB.`);
  }
  const reader = response.body?.getReader();
  if (!reader) {
    const buf = new Uint8Array(await response.arrayBuffer());
    if (buf.byteLength > maxBytes) {
      throw new ResumeLinkError(`That file is too large. The limit is ${Math.round(maxBytes / (1024 * 1024))} MB.`);
    }
    return buf;
  }
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel();
      throw new ResumeLinkError(`That file is too large. The limit is ${Math.round(maxBytes / (1024 * 1024))} MB.`);
    }
    chunks.push(value);
  }
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out;
}

function looksLikePrivateDrive(html: string): boolean {
  return /accounts\.google\.com|ServiceLogin|accounts\.google/i.test(html);
}

function driveConfirmUrl(html: string, current: URL): URL | null {
  const href = html.match(/href="([^"]*confirm=[^"]+)"/i)?.[1];
  if (href) {
    try {
      return new URL(href.replace(/&amp;/g, "&"), current);
    } catch {
      return null;
    }
  }
  const token = html.match(/confirm=([0-9A-Za-z_-]+)/)?.[1];
  const id = current.searchParams.get("id");
  if (token && id) return new URL(`https://drive.google.com/uc?export=download&confirm=${encodeURIComponent(token)}&id=${encodeURIComponent(id)}`);
  return null;
}

export interface ResumeFetchDeps {
  fetch?: typeof fetch;
  lookup?: (hostname: string) => Promise<string[]>;
}

async function defaultLookup(hostname: string): Promise<string[]> {
  const host = hostname.replace(/^\[|\]$/g, "");
  if (isPrivateAddress(host) || isBlockedHostname(host)) return [host];
  const records = await lookup(host, { all: true });
  return records.map((record) => record.address);
}

async function assertResolvedPublic(hostname: string, lookupHost: (hostname: string) => Promise<string[]>) {
  if (isBlockedHostname(hostname)) throw new ResumeLinkError("That link points at a private address.");
  let addresses: string[];
  try {
    addresses = await lookupHost(hostname);
  } catch {
    throw new ResumeLinkError("Couldn't resolve that link.");
  }
  if (addresses.length === 0 || addresses.some((address) => isPrivateAddress(address) || isBlockedHostname(address))) {
    throw new ResumeLinkError("That link points at a private address.");
  }
}

/** Download a public PDF, following a limited number of http(s) redirects. */
export async function downloadResumePdf(input: string, deps: ResumeFetchDeps = {}): Promise<Uint8Array> {
  const fetchImpl = deps.fetch ?? fetch;
  const lookupHost = deps.lookup ?? defaultLookup;
  let current = resumeFetchUrl(input);
  let confirmRetried = false;
  for (let hop = 0; hop < 6; hop++) {
    const url = new URL(current);
    assertHttpUrl(url);
    await assertResolvedPublic(url.hostname, lookupHost);
    const res = await fetchImpl(current, {
      redirect: "manual",
      signal: AbortSignal.timeout(20_000),
      headers: { "user-agent": "interview-coach", accept: "application/pdf,*/*" },
    });
    if (res.status >= 300 && res.status < 400) {
      const location = res.headers.get("location");
      await res.body?.cancel();
      if (!location) throw new ResumeLinkError("That link redirected without a destination.");
      let next: URL;
      try {
        next = new URL(location, current);
      } catch {
        throw new ResumeLinkError("That link redirected to an invalid URL.");
      }
      assertHttpUrl(next);
      current = next.toString();
      continue;
    }
    if (!res.ok) {
      await res.body?.cancel();
      throw new ResumeLinkError(
        res.status === 401 || res.status === 403
          ? "That file isn't public. Set a Drive file to anyone with the link, or upload the PDF."
          : `Couldn't download that link (${res.status}).`,
      );
    }
    const bytes = await readCapped(res, MAX_RESUME_BYTES);
    if (isPdf(bytes)) return bytes;
    const html = new TextDecoder().decode(bytes.slice(0, 20_000));
    if (looksLikePrivateDrive(html)) {
      throw new ResumeLinkError("That Drive file isn't public. Set it to anyone with the link, or upload the PDF.");
    }
    if (!confirmRetried) {
      const next = driveConfirmUrl(html, url);
      if (next) {
        confirmRetried = true;
        assertHttpUrl(next);
        current = next.toString();
        continue;
      }
    }
    throw new ResumeLinkError("That link did not return a PDF. Upload a PDF, or use a public Drive file link.");
  }
  throw new ResumeLinkError("That link redirected too many times.");
}
