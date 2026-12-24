import { MAX_BODY_BYTES } from "../shared/constants";
import { CODE_ALPHABET, normaliseCode, normaliseNickname } from "../shared/names";
import type { ErrorCode } from "../shared/protocol";
import type { Options } from "../shared/rules";
import type { Env } from "./env";
import { errorResponse, json, logEvent, randomHex, readSeatToken, sameHash, seatCookie, sha256 } from "./security";

export { Room } from "./room";

export default {
  async fetch(request, env): Promise<Response> {
    try {
      return await route(request, env);
    } catch (error) {
      // Cloudflare's own message once the free daily quota of Durable Objects is used up.
      const code: ErrorCode = /exceeded allowed/i.test(String(error)) ? "quota" : "server";
      logEvent("request.failed", code);
      return errorResponse(code);
    }
  },
} satisfies ExportedHandler<Env>;

async function route(request: Request, env: Env): Promise<Response> {
  const url = new URL(request.url);
  const method = request.method;

  if (url.pathname === "/api/rooms" && method === "POST") return createRoom(request, env);

  const match = /^\/api\/rooms\/([^/]{8})\/(join|ws)$/.exec(url.pathname);
  // Only the canonical form of a code is accepted here; the client tidies up what people type.
  const code = match && normaliseCode(match[1]!) === match[1] ? match[1] : null;
  if (!match || !code) return errorResponse("roomEnded");
  if (match[2] === "join" && method === "POST") return joinRoom(request, env, code);
  if (match[2] === "ws" && method === "GET") return openSocket(request, env, code);
  return errorResponse("badRequest");
}

function hasExactOrigin(request: Request): boolean {
  return request.headers.get("Origin") === new URL(request.url).origin;
}

async function withinLimit(limiter: RateLimit | undefined, request: Request): Promise<boolean> {
  if (!limiter) return true;
  // The address is only a counter key inside Cloudflare. It is never stored or logged by this code.
  const { success } = await limiter.limit({ key: request.headers.get("CF-Connecting-IP") ?? "local" });
  return success;
}

/** Reads a small JSON object. Stops reading as soon as the body is too large. */
async function readBody(request: Request): Promise<Record<string, unknown> | null> {
  if (!request.headers.get("Content-Type")?.startsWith("application/json") || !request.body) return null;
  const decoder = new TextDecoder();
  let size = 0;
  let text = "";
  for await (const chunk of request.body as ReadableStream<Uint8Array>) {
    size += chunk.byteLength;
    if (size > MAX_BODY_BYTES) return null;
    text += decoder.decode(chunk, { stream: true });
  }
  try {
    const body: unknown = JSON.parse(text + decoder.decode());
    return typeof body === "object" && body !== null ? (body as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

function parseOptions(value: unknown): Options | null {
  if (typeof value !== "object" || value === null) return null;
  const { digits, duplicates } = value as Record<string, unknown>;
  if ((digits !== 4 && digits !== 5) || typeof duplicates !== "boolean") return null;
  return { digits, duplicates };
}

async function passedTurnstile(token: unknown, secret: string | undefined): Promise<boolean> {
  if (!secret || typeof token !== "string" || token.length === 0 || token.length > 2048) return false;
  const response = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ secret, response: token }),
  });
  const result: { success?: boolean } = await response.json();
  return result.success === true;
}

async function createRoom(request: Request, env: Env): Promise<Response> {
  if (!hasExactOrigin(request)) return errorResponse("badOrigin");
  if (!(await withinLimit(env.CREATE_LIMITER, request))) return errorResponse("rateLimited");
  const body = await readBody(request);
  const options = parseOptions(body?.options);
  const mode = body?.mode;
  if (!body || !options || (mode !== "1v1" && mode !== "teams")) return errorResponse("badRequest");
  const nickname = normaliseNickname(body.nickname);
  if (nickname === null) return errorResponse("nickname");
  // Before the passcode, so that a script cannot try passcodes without passing the bot check each time.
  if (!(await passedTurnstile(body.turnstile, env.TURNSTILE_SECRET_KEY))) return errorResponse("botCheck");
  if (env.CREATE_PASSCODE) {
    const given = typeof body.passcode === "string" ? body.passcode : "";
    if (!sameHash(await sha256(given), await sha256(env.CREATE_PASSCODE))) return errorResponse("passcode");
  }

  const token = randomHex(16);
  const tokenHash = await sha256(token);
  // A clash of two 40-bit codes is very unlikely, but it would hand over someone else's room.
  for (let attempt = 0; attempt < 3; attempt++) {
    const code = [...crypto.getRandomValues(new Uint8Array(8))].map((b) => CODE_ALPHABET[b & 31]).join("");
    if (await env.ROOMS.getByName(code).create(mode, options, nickname, tokenHash)) {
      logEvent("room.created");
      return json({ code }, 201, { "Set-Cookie": seatCookie(code, token) });
    }
  }
  return errorResponse("server");
}

async function joinRoom(request: Request, env: Env, code: string): Promise<Response> {
  if (!hasExactOrigin(request)) return errorResponse("badOrigin");
  if (!(await withinLimit(env.JOIN_LIMITER, request))) return errorResponse("rateLimited");
  const body = await readBody(request);
  if (!body) return errorResponse("badRequest");
  const nickname = normaliseNickname(body.nickname);
  if (nickname === null) return errorResponse("nickname");

  const token = randomHex(16);
  const oldToken = readSeatToken(request, code);
  const result = await env.ROOMS.getByName(code).join(
    nickname,
    await sha256(token),
    oldToken && (await sha256(oldToken)),
  );
  if (result === "alreadySeated") return json({ ok: true });
  if (result !== "joined") return errorResponse(result);
  return json({ ok: true }, 200, { "Set-Cookie": seatCookie(code, token) });
}

/**
 * Opens the WebSocket. A plain GET (no Upgrade header) answers why a socket would fail:
 * browsers hide the status of a failed WebSocket, so the client asks this way.
 */
async function openSocket(request: Request, env: Env, code: string): Promise<Response> {
  const upgrade = request.headers.get("Upgrade")?.toLowerCase() === "websocket";
  if (upgrade && !hasExactOrigin(request)) return errorResponse("badOrigin");
  if (!(await withinLimit(env.SOCKET_LIMITER, request))) return errorResponse("rateLimited");
  const token = readSeatToken(request, code);
  const room = env.ROOMS.getByName(code);
  const tokenHash = token ? await sha256(token) : "";
  if (upgrade) return room.fetch("https://room/ws", { headers: { Upgrade: "websocket", "X-Seat-Hash": tokenHash } });
  const problem = await room.check(tokenHash);
  return problem ? errorResponse(problem) : json({ ok: true });
}
