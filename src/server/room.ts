import { DurableObject } from "cloudflare:workers";
import { secureRandomInt } from "../random";
import { MAX_MESSAGE_BYTES, MAX_MESSAGES_PER_SECOND, MAX_SOCKETS } from "../shared/constants";
import type { Duel } from "../shared/duel";
import {
  CLOSE_ENDED,
  CLOSE_FLOOD,
  CLOSE_REMOVED,
  CLOSE_REPLACED,
  parseClientMessage,
  type ErrorCode,
  type Mode,
  type ServerMessage,
} from "../shared/protocol";
import * as rules from "../shared/room";
import type { Options } from "../shared/rules";
import { viewFor } from "../shared/view";
import type { Team, TeamResult } from "../shared/teams";
import type { Env } from "./env";
import { errorResponse, logEvent, randomHex, sameHash } from "./security";

/** Kept with each socket, because memory is wiped when the object hibernates. */
interface Attachment {
  seat: string;
  /** The teammate's duel this player is watching. */
  watching: string | null;
}

/**
 * One room. This class only does input and output: storage, sockets and the alarm.
 * All rules are pure functions in src/shared/room.ts.
 *
 * Memory is wiped whenever the object hibernates, so SQLite is the truth and `state` is a cache.
 * Never use setTimeout or setInterval here: they block hibernation.
 */
export class Room extends DurableObject<Env> {
  private state: rules.RoomState | null = null;
  /** The last saved text of every row, so only rows that really changed are written. */
  private saved = new Map<string, string>();
  /** Message counters for the flood limit. Losing them on hibernation is fine: a flood keeps us awake. */
  private readonly counters = new WeakMap<WebSocket, { second: number; count: number }>();
  /** Billed rows since waking up. Read by the quota test. */
  rowsWritten = 0;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    // Seen in `wrangler tail`: a new "room.wake" in the middle of a duel proves that it hibernated.
    logEvent("room.wake");
  }

  // ---- called by the Worker (src/server/index.ts) ----

  async create(mode: Mode, options: Options, nickname: string, tokenHash: string): Promise<boolean> {
    if (this.load()) return false;
    this.ctx.storage.sql.exec(`
      CREATE TABLE room (id INTEGER PRIMARY KEY, mode TEXT, options TEXT, phase TEXT, host TEXT, round INTEGER,
        createdAt INTEGER, activityAt INTEGER, locked INTEGER, nextRoundAt INTEGER, result TEXT);
      CREATE TABLE seats (id TEXT PRIMARY KEY, tokenHash TEXT, nickname TEXT, team TEXT, ready INTEGER, joinedAt INTEGER,
        disconnectedAt INTEGER, missed INTEGER, left INTEGER) WITHOUT ROWID;
      CREATE TABLE duels (id TEXT PRIMARY KEY, round INTEGER, seatA TEXT, seatB TEXT, data TEXT) WITHOUT ROWID;
    `);
    const host = { id: randomHex(4), nickname, tokenHash };
    await this.commit(rules.createRoom(mode, options, host, Date.now()));
    return true;
  }

  async join(
    nickname: string,
    tokenHash: string,
    oldTokenHash: string | null,
  ): Promise<"joined" | "alreadySeated" | ErrorCode> {
    const state = await this.loadCurrent();
    if (!state) return "roomEnded";
    if (oldTokenHash && this.findSeat(state, oldTokenHash)) return "alreadySeated";
    const outcome = rules.join(state, { id: randomHex(4), nickname, tokenHash }, Date.now());
    if (outcome.error) return outcome.error;
    await this.commit(outcome.state);
    return "joined";
  }

  /** Why this browser could not open a socket, or null if it could. */
  async check(tokenHash: string): Promise<ErrorCode | null> {
    const state = await this.loadCurrent();
    if (!state) return "roomEnded";
    return this.findSeat(state, tokenHash) ? null : "noSeat";
  }

  override async fetch(request: Request): Promise<Response> {
    const state = await this.loadCurrent();
    if (!state) return errorResponse("roomEnded");
    const seat = this.findSeat(state, request.headers.get("X-Seat-Hash") ?? "");
    if (!seat) return errorResponse("noSeat");
    if (this.ctx.getWebSockets().length >= MAX_SOCKETS) return errorResponse("rateLimited");

    for (const old of this.socketsOf(seat.id)) {
      old.serializeAttachment(null); // so that closing it does not mark the seat as disconnected
      old.close(CLOSE_REPLACED, "replaced");
    }
    const { 0: client, 1: server } = new WebSocketPair();
    this.ctx.acceptWebSocket(server);
    server.serializeAttachment({ seat: seat.id, watching: null } satisfies Attachment);
    const changed = await this.commit(rules.connect(state, seat.id));
    if (!changed) this.sendState(server, seat.id);
    return new Response(null, { status: 101, webSocket: client });
  }

  // ---- called by the runtime ----

  override async webSocketMessage(ws: WebSocket, data: string | ArrayBuffer): Promise<void> {
    if (typeof data !== "string" || new TextEncoder().encode(data).byteLength > MAX_MESSAGE_BYTES) {
      return this.dropSocket(ws, 1009, "too large");
    }
    if (this.isFlooding(ws)) return this.dropSocket(ws, CLOSE_FLOOD, "too fast");

    const seatId = attachmentOf(ws)?.seat;
    const state = await this.loadCurrent();
    if (!state || !seatId) return;

    const message = parseClientMessage(data);
    if (!message) return this.send(ws, { t: "error", code: "badRequest" });
    const outcome = rules.handleMessage(state, seatId, message, inputs());
    if (outcome.error) return this.send(ws, { t: "error", code: outcome.error });
    if (message.t === "watch") {
      ws.serializeAttachment({ seat: seatId, watching: message.duel } satisfies Attachment);
    }
    const changed = await this.commit(outcome.state);
    // Always answer, so the client can tell a quiet room from a dead connection.
    if (!changed) this.sendState(ws, seatId);
  }

  override async webSocketClose(ws: WebSocket): Promise<void> {
    await this.dropSocket(ws, 1000, "");
  }

  override async webSocketError(ws: WebSocket): Promise<void> {
    await this.dropSocket(ws, 1011, "");
  }

  override async alarm(): Promise<void> {
    const state = await this.loadCurrent();
    if (state) await this.setAlarm(state);
  }

  // ---- helpers ----

  /** Loads the room and applies everything the clock has made due. Returns null if there is no room. */
  private async loadCurrent(): Promise<rules.RoomState | null> {
    if (!this.state && this.isOutdated()) await this.deleteRoom();
    const state = this.load();
    if (!state) return null;
    if (Date.now() >= rules.deleteAt(state)) {
      await this.deleteRoom();
      return null;
    }
    await this.commit(rules.tick(state, inputs()));
    return this.state;
  }

  /** True for a room made before team games existed. Its tables lack columns, so it is ended instead of read. */
  private isOutdated(): boolean {
    return (
      this.ctx.storage.sql
        .exec("SELECT 1 FROM sqlite_master WHERE name = ? AND sql NOT LIKE ?", "room", "%nextRoundAt%")
        .toArray().length > 0
    );
  }

  /** Reads the room from SQLite. Writes nothing, so asking for unknown codes costs no quota. */
  private load(): rules.RoomState | null {
    if (this.state) return this.state;
    const sql = this.ctx.storage.sql;
    if (sql.exec("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?", "room").toArray().length === 0) {
      return null;
    }
    const row = sql.exec("SELECT * FROM room").toArray()[0];
    if (!row) return null;
    const room: rules.Room = {
      mode: row.mode as Mode,
      options: JSON.parse(row.options as string) as Options,
      phase: row.phase as rules.Room["phase"],
      host: row.host as string,
      round: row.round as number,
      createdAt: row.createdAt as number,
      activityAt: row.activityAt as number,
      locked: row.locked === 1,
      nextRoundAt: row.nextRoundAt as number | null,
      result: row.result === null ? null : (JSON.parse(row.result as string) as TeamResult),
    };
    const seats = sql
      .exec("SELECT * FROM seats ORDER BY joinedAt, id")
      .toArray()
      .map(
        (s): rules.Seat => ({
          id: s.id as string,
          tokenHash: s.tokenHash as string,
          nickname: s.nickname as string,
          team: s.team as Team | null,
          ready: s.ready === 1,
          joinedAt: s.joinedAt as number,
          disconnectedAt: s.disconnectedAt as number | null,
          missed: s.missed as number,
          left: s.left === 1,
        }),
      );
    const duels = sql
      .exec("SELECT data FROM duels ORDER BY round, id")
      .toArray()
      .map((d) => JSON.parse(d.data as string) as Duel);
    this.state = { room, seats, duels };
    this.saved = new Map(rowsOf(this.state).map((r) => [r.key, JSON.stringify(r.values)]));

    // A restart can drop sockets without a close event. Those players are disconnected as of now.
    for (const s of seats) {
      if (s.disconnectedAt === null && this.socketsOf(s.id).length === 0) {
        this.state = rules.disconnect(this.state, s.id, Date.now());
      }
    }
    return this.state;
  }

  /** Saves first, then tells everyone. Returns false if nothing had changed. */
  private async commit(next: rules.RoomState): Promise<boolean> {
    this.state = next;
    const rows = rowsOf(next);
    const keys = new Set(rows.map((r) => r.key));
    let changed = false;
    try {
      this.ctx.storage.transactionSync(() => {
        for (const row of rows) {
          const text = JSON.stringify(row.values);
          if (this.saved.get(row.key) === text) continue;
          this.write(row.sql, ...row.values);
          this.saved.set(row.key, text);
          changed = true;
        }
        for (const key of this.saved.keys()) {
          if (keys.has(key)) continue;
          // A freed seat, or a duel of the previous game after a rematch.
          const [kind, id] = key.split(":") as [string, string];
          this.write(kind === "seat" ? "DELETE FROM seats WHERE id = ?" : "DELETE FROM duels WHERE id = ?", id);
          this.saved.delete(key);
          changed = true;
        }
      });
    } catch (error) {
      // Nothing was stored (for example, the daily quota ran out). Forget the cache and reload next time.
      this.state = null;
      this.saved.clear();
      throw error;
    }
    if (!changed) return false;
    await this.setAlarm(next);
    this.broadcast(next);
    return true;
  }

  private write(query: string, ...values: SqlStorageValue[]): void {
    this.rowsWritten += this.ctx.storage.sql.exec(query, ...values).rowsWritten;
  }

  /** Every setAlarm() is billed as a written row, so change it only when the earliest deadline changes. */
  private async setAlarm(state: rules.RoomState): Promise<void> {
    const at = rules.nextDeadline(state);
    if ((await this.ctx.storage.getAlarm()) === at) return;
    await this.ctx.storage.setAlarm(at);
    this.rowsWritten++;
  }

  private broadcast(state: rules.RoomState): void {
    for (const ws of this.ctx.getWebSockets()) {
      const seatId = attachmentOf(ws)?.seat;
      if (!seatId) continue;
      const seat = state.seats.find((s) => s.id === seatId);
      if (seat) {
        this.sendState(ws, seatId);
      } else {
        ws.serializeAttachment(null);
        ws.close(CLOSE_REMOVED, "removed");
      }
    }
  }

  private sendState(ws: WebSocket, seatId: string): void {
    const watching = attachmentOf(ws)?.watching ?? null;
    if (this.state) this.send(ws, { t: "state", now: Date.now(), view: viewFor(this.state, seatId, watching) });
  }

  private send(ws: WebSocket, message: ServerMessage): void {
    if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(message));
  }

  private isFlooding(ws: WebSocket): boolean {
    const second = Math.floor(Date.now() / 1000);
    const counter = this.counters.get(ws);
    if (!counter || counter.second !== second) {
      this.counters.set(ws, { second, count: 1 });
      return false;
    }
    return ++counter.count > MAX_MESSAGES_PER_SECOND;
  }

  private findSeat(state: rules.RoomState, tokenHash: string): rules.Seat | undefined {
    return state.seats.find((s) => sameHash(s.tokenHash, tokenHash));
  }

  private socketsOf(seatId: string): WebSocket[] {
    return this.ctx
      .getWebSockets()
      .filter((ws) => ws.readyState === WebSocket.OPEN && attachmentOf(ws)?.seat === seatId);
  }

  /** Closes a socket, whoever started it, and starts the two-minute clock for its seat. */
  private async dropSocket(ws: WebSocket, code: number, reason: string): Promise<void> {
    const seatId = attachmentOf(ws)?.seat;
    ws.serializeAttachment(null);
    ws.close(code, reason);
    const state = await this.loadCurrent();
    const seat = state?.seats.find((s) => s.id === seatId);
    if (!state || !seat || seat.disconnectedAt !== null) return;
    await this.commit(rules.disconnect(state, seat.id, Date.now()));
  }

  private async deleteRoom(): Promise<void> {
    this.state = null;
    this.saved.clear();
    for (const ws of this.ctx.getWebSockets()) {
      ws.serializeAttachment(null);
      ws.close(CLOSE_ENDED, "ended");
    }
    await this.ctx.storage.deleteAll(); // also removes the alarm
    logEvent("room.deleted");
  }
}

function attachmentOf(ws: WebSocket): Attachment | null {
  return ws.deserializeAttachment() as Attachment | null;
}

/** The clock and random values for the pure rules. */
function inputs(): rules.Inputs {
  return { now: Date.now(), randomInt: secureRandomInt, newId: () => randomHex(4) };
}

interface Row {
  key: string;
  sql: string;
  values: SqlStorageValue[];
}

function rowsOf(state: rules.RoomState): Row[] {
  const { room, seats, duels } = state;
  const rows: Row[] = [
    {
      key: "room",
      sql: "INSERT OR REPLACE INTO room VALUES (1, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
      values: [
        room.mode,
        JSON.stringify(room.options),
        room.phase,
        room.host,
        room.round,
        room.createdAt,
        room.activityAt,
        room.locked ? 1 : 0,
        room.nextRoundAt,
        room.result && JSON.stringify(room.result),
      ],
    },
  ];
  for (const s of seats) {
    rows.push({
      key: `seat:${s.id}`,
      sql: "INSERT OR REPLACE INTO seats VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
      values: [
        s.id,
        s.tokenHash,
        s.nickname,
        s.team,
        s.ready ? 1 : 0,
        s.joinedAt,
        s.disconnectedAt,
        s.missed,
        s.left ? 1 : 0,
      ],
    });
  }
  for (const duel of duels) {
    rows.push({
      key: `duel:${duel.id}`,
      sql: "INSERT OR REPLACE INTO duels VALUES (?, ?, ?, ?, ?)",
      values: [duel.id, duel.round, duel.seats[0], duel.seats[1], JSON.stringify(duel)],
    });
  }
  return rows;
}
