import type { ErrorCode, Mode } from "../shared/protocol";
import type { Options } from "../shared/rules";

export type ApiResult<T> = { ok: true; data: T } | { ok: false; error: ErrorCode };

async function call<T>(path: string, body?: unknown): Promise<ApiResult<T>> {
  let response: Response;
  try {
    response = await fetch(path, {
      method: body === undefined ? "GET" : "POST",
      headers: body === undefined ? {} : { "Content-Type": "application/json" },
      body: body === undefined ? null : JSON.stringify(body),
    });
  } catch {
    return { ok: false, error: "server" };
  }
  if (!response.headers.get("Content-Type")?.startsWith("application/json")) {
    // Past the daily limit Cloudflare answers with its own page, before our code runs.
    return { ok: false, error: response.status === 429 ? "quota" : "server" };
  }
  const data: unknown = await response.json();
  return response.ok ? { ok: true, data: data as T } : { ok: false, error: (data as { error: ErrorCode }).error };
}

export interface CreateRequest {
  mode: Mode;
  options: Options;
  nickname: string;
  passcode?: string;
  turnstile: string;
}

export function createRoom(request: CreateRequest): Promise<ApiResult<{ code: string }>> {
  return call("/api/rooms", request);
}

export function joinRoom(code: string, nickname: string): Promise<ApiResult<unknown>> {
  return call(`/api/rooms/${code}/join`, { nickname });
}

/** Browsers hide why a WebSocket failed. The same address without an upgrade tells us. */
export function checkRoom(code: string): Promise<ApiResult<unknown>> {
  return call(`/api/rooms/${code}/ws`);
}
