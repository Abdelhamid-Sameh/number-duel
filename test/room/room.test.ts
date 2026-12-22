// These tests talk to the real Worker over HTTP and WebSockets, as an honest or a hostile browser would.
import { evictDurableObject, runDurableObjectAlarm, runInDurableObject } from "cloudflare:test";
import { env, exports } from "cloudflare:workers";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import headersFile from "../../public/_headers?raw";
import type { Env } from "../../src/server/env";
import type { Room } from "../../src/server/room";
import { SECURITY_HEADERS } from "../../src/server/security";
import { DELETE_FINISHED_AFTER, GONE_AFTER, MAX_MISSED, TURN_TIME } from "../../src/shared/constants";
import type { ClientMessage, RoomView, ServerMessage } from "../../src/shared/protocol";

const SITE = "https://duel.test";
const bindings = env as unknown as Env;
let address = 0;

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
const later = (ms: number) => vi.setSystemTime(Date.now() + ms);

function http(path: string, init: RequestInit = {}): Promise<Response> {
  const headers = new Headers(init.headers);
  headers.set("CF-Connecting-IP", `10.0.0.${address}`); // a fresh rate limit for every test
  return (exports as unknown as { default: Fetcher }).default.fetch(SITE + path, { ...init, headers });
}
function post(path: string, body: unknown, headers: Record<string, string> = { Origin: SITE }): Promise<Response> {
  return http(path, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...headers },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
}
const createBody = {
  mode: "1v1",
  options: { digits: 4, duplicates: false },
  nickname: "Ann",
  turnstile: "human",
};
async function errorOf(response: Response | Promise<Response>): Promise<string> {
  return ((await (await response).json()) as { error: string }).error;
}
const cookieOf = (response: Response) => response.headers.get("Set-Cookie")!.split(";")[0]!;

class Player {
  readonly inbox: string[] = [];
  closedWith: number | null = null;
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
  raw(data: string): void {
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

function openSocket(code: string, headers: Record<string, string>): Promise<Response> {
  return http(`/api/rooms/${code}/ws`, { headers: { Upgrade: "websocket", Origin: SITE, ...headers } });
}
async function makeRoom() {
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
type Game = Awaited<ReturnType<typeof makeRoom>>;

async function start(): Promise<Game & { duel: string }> {
  const game = await makeRoom();
  await game.a.send({ t: "ready", ready: true });
  await game.b.send({ t: "ready", ready: true });
  await game.a.until(() => game.a.view.phase === "playing");
  return { ...game, duel: game.a.view.duel!.id };
}
async function secrets(game: Game & { duel: string }, a = "4071", b = "9385"): Promise<void> {
  await game.a.send({ t: "secret", duel: game.duel, value: a });
  await game.b.send({ t: "secret", duel: game.duel, value: b });
  await game.a.until(() => game.a.view.duel!.turn === 1);
}
async function turn(game: Game & { duel: string }, n: number, a: string, b: string): Promise<void> {
  await game.a.send({ t: "guess", duel: game.duel, turn: n, value: a });
  await game.b.send({ t: "guess", duel: game.duel, turn: n, value: b });
  await game.a.until(() => game.a.view.duel!.own.guesses.length === n);
}
const stored = (stub: DurableObjectStub<Room>) =>
  runInDurableObject(stub, async (_room, ctx) => ({
    tables: ctx.storage.sql.exec("SELECT name FROM sqlite_master WHERE name NOT LIKE '\\_%' ESCAPE '\\'").toArray(),
    alarm: await ctx.storage.getAlarm(),
  }));

test("no message contains the opponent's secret or pending guess before it should", async () => {
  const game = await start();
  const { a, b, duel, cookies } = game;
  // A standalone number: not part of a timestamp or an id.
  const has = (inbox: string[], value: string) =>
    inbox.some((m) => new RegExp(`(?<![0-9a-f])${value}(?![0-9a-f])`).test(m));

  await a.send({ t: "secret", duel, value: "4071" });
  await b.until(() => b.view.duel!.opponent.acted);
  expect(has(b.inbox, "4071")).toBe(false);
  await b.send({ t: "secret", duel, value: "9385" });

  await a.send({ t: "guess", duel, turn: 1, value: "2468" });
  await b.until(() => b.view.duel!.opponent.acted);
  await b.send({ t: "timeUp", duel, turn: 1 }); // asking for time early must not reveal anything
  expect(b.view.duel!.turn).toBe(1);
  expect(has(b.inbox, "2468")).toBe(false);
  await b.send({ t: "guess", duel, turn: 1, value: "1357" });
  await a.until(() => a.view.duel!.turn === 2);
  expect(has(b.inbox, "2468")).toBe(true); // revealed together, once the turn is over
  expect(has(a.inbox, "1357")).toBe(true);

  expect(has(a.inbox, "9385")).toBe(false);
  expect(has(b.inbox, "4071")).toBe(false);
  await turn(game, 2, "9385", "1357");
  expect(a.view.duel!.result).toEqual({ outcome: "won", reason: "cracked" });
  expect(b.view.duel!.opponent.secret).toBe("4071"); // both secrets are shown at the end

  const everything = [...a.inbox, ...b.inbox].join();
  for (const cookie of Object.values(cookies)) expect(everything).not.toContain(cookie.split("=")[1]);
  expect(everything).not.toMatch(/token|hash/i);
});

describe("forged requests", () => {
  test("creating a room", async () => {
    expect(await errorOf(post("/api/rooms", createBody, {}))).toBe("badOrigin");
    expect(await errorOf(post("/api/rooms", createBody, { Origin: "https://evil.test" }))).toBe("badOrigin");
    expect(await errorOf(post("/api/rooms", { ...createBody, turnstile: "bot" }))).toBe("botCheck");
    expect(await errorOf(post("/api/rooms", { ...createBody, nickname: "<b>x</b>" }))).toBe("nickname");
    expect(await errorOf(post("/api/rooms", { ...createBody, options: { digits: 3, duplicates: true } }))).toBe(
      "badRequest",
    );
  });

  test("bodies that are broken or too large", async () => {
    expect(await errorOf(post("/api/rooms", "{"))).toBe("badRequest");
    expect(await errorOf(post("/api/rooms", { ...createBody, extra: "x".repeat(5000) }))).toBe("badRequest");
  });

  test("the friends-only passcode", async () => {
    bindings.CREATE_PASSCODE = "open sesame";
    try {
      expect(await errorOf(post("/api/rooms", createBody))).toBe("passcode");
      expect(await errorOf(post("/api/rooms", { ...createBody, passcode: "wrong" }))).toBe("passcode");
      expect((await post("/api/rooms", { ...createBody, passcode: "open sesame" })).status).toBe(201);
    } finally {
      bindings.CREATE_PASSCODE = "";
    }
  });

  test("too many rooms from one address", async () => {
    const results: number[] = [];
    for (let i = 0; i < 6; i++) results.push((await post("/api/rooms", createBody)).status);
    expect(results).toEqual([201, 201, 201, 201, 201, 429]);
  });

  test("sockets with a wrong origin, no cookie or a made-up cookie", async () => {
    const { code, cookies } = await makeRoom();
    expect(await errorOf(openSocket(code, { Cookie: cookies.a, Origin: "https://evil.test" }))).toBe("badOrigin");
    expect(await errorOf(openSocket(code, {}))).toBe("noSeat");
    expect(await errorOf(openSocket(code, { Cookie: `__Host-seat-${code}=${"0".repeat(32)}` }))).toBe("noSeat");
    expect(await errorOf(post(`/api/rooms/${code}/join`, { nickname: "Eve" }, {}))).toBe("badOrigin");
    expect(await errorOf(post(`/api/rooms/${code}/join`, { nickname: "Eve" }))).toBe("roomFull");
  });

  test("moves: wrong turn, wrong length, forbidden duplicate, wrong duel, nonsense", async () => {
    const game = await start();
    await secrets(game);
    const { a, b, duel } = game;
    const error = (code: string) => ({ t: "error", code });
    expect(await a.send({ t: "guess", duel, turn: 2, value: "1234" })).toEqual(error("notNow"));
    expect(await a.send({ t: "guess", duel, turn: 1, value: "12345" })).toEqual(error("badNumber"));
    expect(await a.send({ t: "guess", duel, turn: 1, value: "1123" })).toEqual(error("badNumber"));
    expect(await a.send({ t: "guess", duel: "other", turn: 1, value: "1234" })).toEqual(error("notNow"));
    expect(await a.send({ t: "secret", duel, value: "1234" })).toEqual(error("notNow"));
    expect(await b.send({ t: "host", action: "lock" })).toEqual(error("notHost"));
    for (const junk of ["{", "null", "[]", '{"t":"constructor"}', '{"t":"guess","turn":1}']) {
      b.raw(junk);
      await b.until(() => b.last.t === "error" && b.last.code === "badRequest");
    }
    expect(a.view.duel!.own.guesses).toEqual([]);
  });

  test("oversized and flooding sockets are closed", async () => {
    const { a, b } = await makeRoom();
    a.raw("x".repeat(1025));
    await a.until(() => a.closedWith === 1009);
    for (let i = 0; i < 12; i++) b.raw('{"t":"rematch"}');
    await b.until(() => b.closedWith === 4008);
  });
});

test("the seat cookie has every protection", async () => {
  const cookie = (await post("/api/rooms", createBody)).headers.get("Set-Cookie")!;
  expect(cookie).toMatch(
    /^__Host-seat-[0-9A-Z]{8}=[0-9a-f]{32}; Secure; HttpOnly; SameSite=Strict; Path=\/; Max-Age=21600$/,
  );
});

test("unknown rooms get a 404 and nothing is written", async () => {
  const response = await http("/api/rooms/ZZZZZZZZ/ws");
  expect(response.status).toBe(404);
  expect(await errorOf(response)).toBe("roomEnded");
  expect(await stored(bindings.ROOMS.getByName("ZZZZZZZZ"))).toEqual({ tables: [], alarm: null });
});

test("joining twice from one browser keeps the same seat", async () => {
  const { code, cookies } = await makeRoom();
  const again = await post(`/api/rooms/${code}/join`, { nickname: "Bob2" }, { Origin: SITE, Cookie: cookies.b });
  expect(again.status).toBe(200);
  expect(again.headers.get("Set-Cookie")).toBeNull();
});

test("reconnecting in the middle of a turn restores the game, even after hibernation", async () => {
  const game = await start();
  await secrets(game);
  await game.a.send({ t: "guess", duel: game.duel, turn: 1, value: "2468" });
  await evictDurableObject(game.stub); // wipes the memory, keeps the sockets, like hibernation
  await game.b.send({ t: "timeUp", duel: game.duel, turn: 1 }); // the old socket still works
  expect(game.b.view.duel!.opponent.acted).toBe(true);

  const second = await Player.connect(game.code, game.cookies.a);
  await game.a.until(() => game.a.closedWith === 4001); // the new socket replaces the old one
  expect(second.view.duel!.own).toEqual({ secret: "4071", pending: "2468", guesses: [] });
  expect(second.view.players.every((p) => p.connected)).toBe(true);
});

describe("deadlines", () => {
  test("timeUp counts only when the server's clock agrees", async () => {
    const game = await start();
    await secrets(game);
    await game.a.send({ t: "timeUp", duel: game.duel, turn: 1 });
    expect(game.a.view.duel!.turn).toBe(1);
    later(TURN_TIME);
    await game.a.send({ t: "timeUp", duel: game.duel, turn: 1 });
    await game.b.send({ t: "timeUp", duel: game.duel, turn: 1 }); // the second one must not end turn 2
    expect(game.a.view.duel!.turn).toBe(2);
    expect(game.b.view.duel!.turn).toBe(2);
  });

  test("the alarm alone resolves turns, and silent players forfeit", async () => {
    const game = await start();
    for (let i = 0; i < MAX_MISSED; i++) {
      later(TURN_TIME);
      expect(await runDurableObjectAlarm(game.stub)).toBe(true);
    }
    await game.a.until(() => game.a.view.phase === "over");
    expect(game.a.view.duel!.result).toEqual({ outcome: "draw", reason: "left" });
  });

  test("two minutes offline loses the duel", async () => {
    const game = await start();
    await secrets(game);
    game.b.close();
    await game.a.until(() => !game.a.view.players[1]!.connected);
    later(GONE_AFTER);
    await runDurableObjectAlarm(game.stub);
    await game.a.until(() => game.a.view.phase === "over");
    expect(game.a.view.duel!.result).toEqual({ outcome: "won", reason: "left" });
  });
});

test("a kicked player loses the seat", async () => {
  const { a, b, code, cookies } = await makeRoom();
  await a.send({ t: "host", action: "kick", seat: b.view.you });
  await b.until(() => b.closedWith === 4003);
  expect(await errorOf(openSocket(code, { Cookie: cookies.b }))).toBe("noSeat");
});

test("a finished room is completely deleted 15 minutes later", async () => {
  const game = await start();
  await secrets(game);
  await turn(game, 1, "9385", "1234");
  expect((await stored(game.stub)).tables.length).toBe(3);
  later(DELETE_FINISHED_AFTER);
  await runDurableObjectAlarm(game.stub);
  await game.a.until(() => game.a.closedWith === 4004);
  expect(await stored(game.stub)).toEqual({ tables: [], alarm: null });
  expect((await http(`/api/rooms/${game.code}/ws`, { headers: { Cookie: game.cookies.a } })).status).toBe(404);
});

test("rows written by a whole 1v1 stay within the budget in SPEC.md 4.6", async () => {
  const game = await start();
  await secrets(game);
  const rows = () => runInDurableObject(game.stub, (room) => room.rowsWritten);
  const lobby = await rows();
  for (let n = 1; n <= 6; n++) await turn(game, n, "1234", "1234");
  const six = await rows();
  await turn(game, 7, "9385", "1234");
  const total = await rows();
  console.log(`rows written: ${lobby} before turn 1, ${(six - lobby) / 6} per turn, ${total} for a 7-turn duel`);
  expect((six - lobby) / 6).toBeLessThanOrEqual(3);
  expect(total).toBeLessThanOrEqual(45);
});

test("API responses carry the same security headers as the static files", async () => {
  const response = await http("/api/rooms/ZZZZZZZZ/ws");
  for (const [name, value] of Object.entries(SECURITY_HEADERS)) {
    expect(response.headers.get(name)).toBe(value);
    expect(headersFile).toContain(`${name}: ${value}`);
  }
  expect(response.headers.get("Cache-Control")).toBe("no-store");
});
