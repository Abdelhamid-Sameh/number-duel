// The messages between browser and server. Both sides import this file.
import type { DuelReason } from "./duel";
import type { Options, ScoredGuess } from "./rules";
import type { Team, TeamResult, TeamScore } from "./teams";

export type Mode = "1v1" | "teams";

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
  | "teamFull"
  | "noSeat"
  | "notHost"
  | "notNow"
  | "badNumber"
  | "quota"
  | "server";

export type ClientMessage =
  | { t: "ready"; ready: boolean }
  | { t: "team"; team: Team }
  | { t: "host"; action: "start" | "lock" | "unlock" | "shuffle" }
  | { t: "host"; action: "kick"; seat: string }
  | { t: "host"; action: "move"; seat: string; team: Team }
  | { t: "secret"; duel: string; value: string }
  | { t: "guess"; duel: string; turn: number; value: string }
  | { t: "timeUp"; duel: string; turn: number }
  | { t: "watch"; duel: string | null }
  | { t: "rematch" }
  | { t: "leave" };

export interface PlayerView {
  id: string;
  nickname: string;
  /** null in a 1v1. */
  team: Team | null;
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

/** One duel of a team game as everybody may see it: who met, and how it ended. */
export interface DuelSummary {
  id: string;
  round: number;
  /** Seat ids: team A first, then team B. */
  seats: [string, string];
  /** null while it is running. */
  result: { winner: string | null; reason: DuelReason; turns: number } | null;
}

/** A teammate's duel. It never holds secrets, nor a guess that is still pending. */
export interface WatchedDuelView {
  id: string;
  turn: number;
  /** In the same order as `seats` in DuelSummary. */
  sides: [WatchedSideView, WatchedSideView];
}

export interface WatchedSideView {
  seat: string;
  acted: boolean;
  guesses: (ScoredGuess | null)[];
}

export interface TeamsView {
  /** Counted from 1. 0 in the lobby. */
  round: number;
  rounds: number;
  /** Server time at which the next round starts, during a break. */
  nextRoundAt: number | null;
  nextPairings: [string, string][];
  duels: DuelSummary[];
  score: { A: TeamScore; B: TeamScore };
  result: TeamResult | null;
  watching: WatchedDuelView | null;
}

export interface RoomView {
  mode: Mode;
  options: Options;
  phase: RoomPhase;
  locked: boolean;
  you: string;
  host: string;
  players: PlayerView[];
  /** This player's own latest duel. */
  duel: DuelView | null;
  /** null in a 1v1. */
  teams: TeamsView | null;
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

function isTeam(value: unknown): value is Team {
  return value === "A" || value === "B";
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
    case "team":
      return isTeam(m.team) ? { t: "team", team: m.team } : null;
    case "host":
      switch (m.action) {
        case "start":
        case "lock":
        case "unlock":
        case "shuffle":
          return { t: "host", action: m.action };
        case "kick":
          return isId(m.seat) ? { t: "host", action: "kick", seat: m.seat } : null;
        case "move":
          return isId(m.seat) && isTeam(m.team) ? { t: "host", action: "move", seat: m.seat, team: m.team } : null;
        default:
          return null;
      }
    case "secret":
      return isId(m.duel) && typeof m.value === "string" ? { t: "secret", duel: m.duel, value: m.value } : null;
    case "guess":
      return isId(m.duel) && Number.isInteger(m.turn) && typeof m.value === "string"
        ? { t: "guess", duel: m.duel, turn: m.turn as number, value: m.value }
        : null;
    case "timeUp":
      return isId(m.duel) && Number.isInteger(m.turn) ? { t: "timeUp", duel: m.duel, turn: m.turn as number } : null;
    case "watch":
      return m.duel === null || isId(m.duel) ? { t: "watch", duel: m.duel } : null;
    case "rematch":
      return { t: "rematch" };
    case "leave":
      return { t: "leave" };
    default:
      return null;
  }
}
