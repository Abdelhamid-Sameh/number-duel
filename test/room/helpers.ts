// A small honest or hostile "browser" for tests that talk to the real Worker over HTTP and WebSockets.
import { env, exports } from "cloudflare:workers";
import { afterEach, beforeEach, expect, vi } from "vitest";
import type { Env } from "../../src/server/env";
import type { ClientMessage, RoomView, ServerMessage } from "../../src/shared/protocol";

export const SITE = "https://duel.test";
export const bindings = env as unknown as Env;
let address = 0;

/** Call once at the top of a test file. */
export function setUp(): void {
  beforeEach(() => {
    // Only Date is faked, so tests can jump past deadlines while sockets work as usual.
    vi.useFakeTimers({ toFake: ["Date"], now: Date.now() });
    address++;
    vi.spyOn(globalThis, "fetch").mockImplementation(async (_url, init) => {
      const { response } = JSON.parse(init!.body as string) as { response: string };
      return Response.json({ success: response === "human" });
    });
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });
}
export const later = (ms: number) => vi.setSystemTime(Date.now() + ms);

export function http(path: string, init: RequestInit = {}): Promise<Response> {
  const headers = new Headers(init.headers);
  headers.set("CF-Connecting-IP", `10.0.0.${address}`); // a fresh rate limit for every test
  return (exports as unknown as { default: Fetcher }).default.fetch(SITE + path, { ...init, headers });
}
export function post(path: string, body: unknown, headers: Record<string, string> = { Origin: SITE }): Promise<Response> {
  return http(path, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...headers },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
}
export const createBody = {
  mode: "1v1",
  options: { digits: 4, duplicates: false },
  nickname: "Ann",
  turnstile: "human",
};
export async function errorOf(response: Response | Promise<Response>): Promise<string> {
  return ((await (await response).json()) as { error: string }).error;
}
export const cookieOf = (response: Response) => response.headers.get("Set-Cookie")!.split(";")[0]!;

export class Player {
  readonly inbox: string[] = [];
  closedWith: number | null = null;
  sent = 0;
  private constructor(private readonly socket: WebSocket) {
    socket.addEventListener("message", (event) => {
      this.inbox.push(event.data as string);
    });
    socket.addEventListener("close", (event) => {
      this.closedWith = event.code;
    });
    socket.accept();
  }
  static async connect(code: string, cookie: string): Promise<Player> {
    const response = await openSocket(code, { Cookie: cookie });
    expect(response.status).toBe(101);
    const player = new Player(response.webSocket!);
    await player.until(() => player.inbox.length > 0);
    return player;
  }
  get last(): ServerMessage {
    return JSON.parse(this.inbox.at(-1)!) as ServerMessage;
  }
  get view(): RoomView {
    const states = this.inbox.map((m) => JSON.parse(m) as ServerMessage).filter((m) => m.t === "state");
    return states.at(-1)!.view;
  }
  until(check: () => boolean): Promise<void> {
    return vi.waitFor(() => expect(check()).toBe(true), { timeout: 3000, interval: 5 });
  }
  get team(): string | null {
    return this.view.players.find((p) => p.id === this.view.you)!.team;
  }
  raw(data: string): void {
    this.sent++;
    this.socket.send(data);
  }
  /** Sends a message and waits for the server's answer. */
  async send(message: ClientMessage): Promise<ServerMessage> {
    const before = this.inbox.length;
    this.raw(JSON.stringify(message));
    await this.until(() => this.inbox.length > before);
    return this.last;
  }
  close(): void {
    this.socket.close(1000);
  }
}

export function openSocket(code: string, headers: Record<string, string>): Promise<Response> {
  return http(`/api/rooms/${code}/ws`, { headers: { Upgrade: "websocket", Origin: SITE, ...headers } });
}
export async function makeRoom() {
  const created = await post("/api/rooms", createBody);
  expect(created.status).toBe(201);
  const { code } = (await created.json()) as { code: string };
  const joined = await post(`/api/rooms/${code}/join`, { nickname: "Bob" });
  expect(joined.status).toBe(200);
  const cookies = { a: cookieOf(created), b: cookieOf(joined) };
  const stub = bindings.ROOMS.getByName(code);
  const a = await Player.connect(code, cookies.a);
  const b = await Player.connect(code, cookies.b);
  return { code, cookies, stub, a, b };
}
