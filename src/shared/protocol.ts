// The messages between browser and server. Both sides import this file.
import type { DuelReason } from "./duel";
import type { Options, ScoredGuess } from "./rules";

export type RoomPhase = "lobby" | "playing" | "over";

export type ErrorCode =
  | "badRequest"
  | "badOrigin"
  | "rateLimited"
  | "botCheck"
  | "passcode"
  | "nickname"
  | "nicknameTaken"
  | "roomEnded"
  | "roomFull"
  | "roomLocked"
  | "noSeat"
  | "notHost"
  | "notNow"
  | "badNumber"
  | "quota"
  | "server";

export type ClientMessage =
  | { t: "ready"; ready: boolean }
  | { t: "host"; action: "lock" | "unlock" }
  | { t: "host"; action: "kick"; seat: string }
  | { t: "secret"; duel: string; value: string }
  | { t: "guess"; duel: string; turn: number; value: string }
  | { t: "timeUp"; duel: string; turn: number }
  | { t: "rematch" }
  | { t: "leave" };

export interface PlayerView {
  id: string;
  nickname: string;
  ready: boolean;
  connected: boolean;
  left: boolean;
}

export interface OwnSideView {
  secret: string | null;
  pending: string | null;
  guesses: (ScoredGuess | null)[];
}

export interface OpponentSideView {
  /** Only filled in after the duel has ended. */
  secret: string | null;
  /** "Has written a secret" or "has guessed". The guess itself is never sent early. */
  acted: boolean;
  guesses: (ScoredGuess | null)[];
}

export interface DuelView {
  id: string;
  turn: number;
  deadline: number;
  own: OwnSideView;
  opponent: OpponentSideView;
  opponentSeat: string;
  result: { outcome: "won" | "lost" | "draw"; reason: DuelReason } | null;
}

export interface RoomView {
  mode: "1v1";
  options: Options;
  phase: RoomPhase;
  locked: boolean;
  you: string;
  host: string;
  players: PlayerView[];
  duel: DuelView | null;
}

export type ServerMessage =
  | { t: "state"; now: number; view: RoomView }
  | { t: "error"; code: ErrorCode };

/** WebSocket close codes the client reacts to. Anything else means "try again". */
export const CLOSE_REPLACED = 4001;
export const CLOSE_REMOVED = 4003;
export const CLOSE_ENDED = 4004;
export const CLOSE_FLOOD = 4008;

function isId(value: unknown): value is string {
  return typeof value === "string" && value.length > 0 && value.length <= 40;
}

/** Checks the shape of a message. Returns null for anything unexpected. The rules are checked in room.ts. */
export function parseClientMessage(text: string): ClientMessage | null {
  let m: Record<string, unknown>;
  try {
    const parsed: unknown = JSON.parse(text);
    if (typeof parsed !== "object" || parsed === null) return null;
    m = parsed as Record<string, unknown>;
  } catch {
    return null;
  }
  switch (m.t) {
    case "ready":
      return typeof m.ready === "boolean" ? { t: "ready", ready: m.ready } : null;
    case "host":
      if (m.action === "lock" || m.action === "unlock") return { t: "host", action: m.action };
      return m.action === "kick" && isId(m.seat) ? { t: "host", action: "kick", seat: m.seat } : null;
    case "secret":
      return isId(m.duel) && typeof m.value === "string" ? { t: "secret", duel: m.duel, value: m.value } : null;
    case "guess":
      return isId(m.duel) && Number.isInteger(m.turn) && typeof m.value === "string"
        ? { t: "guess", duel: m.duel, turn: m.turn as number, value: m.value }
        : null;
    case "timeUp":
      return isId(m.duel) && Number.isInteger(m.turn) ? { t: "timeUp", duel: m.duel, turn: m.turn as number } : null;
    case "rematch":
      return { t: "rematch" };
    case "leave":
      return { t: "leave" };
    default:
      return null;
  }
}
