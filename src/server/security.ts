import { COOKIE_MAX_AGE } from "../shared/constants";
import type { ErrorCode } from "../shared/protocol";

// Keep in step with public/_headers, which covers the static files. A test compares the two.
export const SECURITY_HEADERS: Record<string, string> = {
  "Content-Security-Policy":
    "default-src 'none'; script-src 'self' https://challenges.cloudflare.com; frame-src https://challenges.cloudflare.com; style-src 'self'; img-src 'self' data:; font-src 'self'; media-src 'self'; connect-src 'self'; manifest-src 'self'; worker-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'",
  "Strict-Transport-Security": "max-age=31536000",
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "same-origin",
  "Permissions-Policy": "camera=(), microphone=(), geolocation=()",
};

const STATUS: Record<ErrorCode, number> = {
  badRequest: 400,
  badOrigin: 403,
  rateLimited: 429,
  botCheck: 403,
  passcode: 403,
  nickname: 400,
  nicknameTaken: 409,
  roomEnded: 404,
  roomFull: 409,
  roomLocked: 409,
  teamFull: 409,
  noSeat: 401,
  notHost: 403,
  notNow: 409,
  badNumber: 400,
  quota: 503,
  server: 500,
};

export function json(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return Response.json(body, { status, headers: { ...SECURITY_HEADERS, "Cache-Control": "no-store", ...headers } });
}

export function errorResponse(code: ErrorCode): Response {
  return json({ error: code }, STATUS[code]);
}

/** Only event names and error codes may be logged: no secrets, guesses, tokens, nicknames or room codes. */
export function logEvent(event: string, code?: ErrorCode): void {
  console.log(JSON.stringify(code ? { event, code } : { event }));
}

export function randomHex(bytes: number): string {
  return toHex(crypto.getRandomValues(new Uint8Array(bytes)));
}

function toHex(bytes: Uint8Array): string {
  return [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export async function sha256(text: string): Promise<string> {
  return toHex(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text))));
}

/** Compares two hex hashes without revealing, through timing, where they differ. */
export function sameHash(a: string, b: string): boolean {
  const encoder = new TextEncoder();
  const x = encoder.encode(a);
  const y = encoder.encode(b);
  return x.byteLength === y.byteLength && crypto.subtle.timingSafeEqual(x, y);
}

export function seatCookie(code: string, token: string): string {
  return `__Host-seat-${code}=${token}; Secure; HttpOnly; SameSite=Strict; Path=/; Max-Age=${COOKIE_MAX_AGE}`;
}

export function readSeatToken(request: Request, code: string): string | null {
  const prefix = `__Host-seat-${code}=`;
  const cookies = (request.headers.get("Cookie") ?? "").split(";").map((c) => c.trim());
  const token = cookies.find((c) => c.startsWith(prefix))?.slice(prefix.length);
  return token && /^[0-9a-f]{32}$/.test(token) ? token : null;
}
