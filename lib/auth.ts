import { SignJWT, jwtVerify } from "jose";

// Single-user gate: APP_PASSWORD unlocks a signed, HttpOnly session cookie.
// With no APP_PASSWORD set the gate is open locally, but closed on Vercel
// (fail closed: nobody can sign in until APP_PASSWORD is configured).

export const SESSION_COOKIE = "coach_session";
const MAX_AGE_DAYS = 30;

function secret(): Uint8Array {
  const s = process.env.AUTH_SECRET || process.env.APP_PASSWORD || "dev-only-secret";
  return new TextEncoder().encode(s);
}

export function authEnabled(): boolean {
  return Boolean(process.env.APP_PASSWORD) || Boolean(process.env.VERCEL);
}

export async function createSession(): Promise<string> {
  return new SignJWT({ sub: "owner" })
    .setProtectedHeader({ alg: "HS256" })
    .setIssuedAt()
    .setExpirationTime(`${MAX_AGE_DAYS}d`)
    .sign(secret());
}

export async function verifySession(token: string | undefined): Promise<boolean> {
  if (!token) return false;
  try {
    await jwtVerify(token, secret());
    return true;
  } catch {
    return false;
  }
}

/** Constant-time string comparison. */
export function safeEqual(a: string, b: string): boolean {
  const ea = new TextEncoder().encode(a);
  const eb = new TextEncoder().encode(b);
  let diff = ea.length ^ eb.length;
  const n = Math.max(ea.length, eb.length);
  for (let i = 0; i < n; i++) diff |= (ea[i] ?? 0) ^ (eb[i] ?? 0);
  return diff === 0;
}

export const cookieOptions = {
  httpOnly: true,
  sameSite: "lax" as const,
  secure: process.env.NODE_ENV === "production",
  path: "/",
  maxAge: MAX_AGE_DAYS * 24 * 3600,
};
