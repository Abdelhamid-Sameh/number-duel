// All room rules as pure functions: old state + event = new state.
// A rule that is broken returns an error code and leaves the state alone.
import {
  DELETE_ALWAYS_AFTER,
  DELETE_EMPTY_AFTER,
  DELETE_FINISHED_AFTER,
  DELETE_IDLE_LOBBY_AFTER,
  GONE_AFTER,
  MAX_MISSED,
} from "./constants";
import { act, expire, forfeit, hasActed, newDuel, type Duel, type Side } from "./duel";
import { normaliseNickname, sameNickname } from "./names";
import type { ClientMessage, ErrorCode, RoomPhase } from "./protocol";
import { isValidNumber, randomNumber, type Options, type RandomInt } from "./rules";

export interface Room {
  mode: "1v1";
  options: Options;
  phase: RoomPhase;
  host: string;
  round: number;
  createdAt: number;
  /** Last lobby action, or the moment the game finished. */
  activityAt: number;
  locked: boolean;
}

export interface Seat {
  id: string;
  tokenHash: string;
  nickname: string;
  /** In the lobby: ready to start. After a game: wants a rematch. */
  ready: boolean;
  joinedAt: number;
  /** null while connected. */
  disconnectedAt: number | null;
  missed: number;
  left: boolean;
}

export interface RoomState {
  room: Room;
  seats: Seat[];
  duel: Duel | null;
}

export type Outcome = { state: RoomState; error?: undefined } | { state?: undefined; error: ErrorCode };

const SEATS_1V1 = 2;

export interface NewSeat {
  id: string;
  tokenHash: string;
  nickname: string;
}

function makeSeat(seat: NewSeat, now: number): Seat {
  // A seat counts as disconnected until its first socket opens.
  return { ...seat, ready: false, joinedAt: now, disconnectedAt: now, missed: 0, left: false };
}

export function createRoom(options: Options, host: NewSeat, now: number): RoomState {
  return {
    room: {
      mode: "1v1",
      options,
      phase: "lobby",
      host: host.id,
      round: 0,
      createdAt: now,
      activityAt: now,
      locked: false,
    },
    seats: [makeSeat(host, now)],
    duel: null,
  };
}

export function join(state: RoomState, seat: NewSeat, now: number): Outcome {
  const nickname = normaliseNickname(seat.nickname);
  if (nickname === null) return { error: "nickname" };
  if (state.room.phase !== "lobby" || state.seats.length >= SEATS_1V1) return { error: "roomFull" };
  if (state.room.locked) return { error: "roomLocked" };
  if (state.seats.some((s) => sameNickname(s.nickname, nickname))) return { error: "nicknameTaken" };
  const joined: RoomState = {
    ...state,
    room: { ...state.room, activityAt: now },
    seats: [...state.seats, makeSeat({ ...seat, nickname }, now)],
  };
  return { state: electHost(joined) };
}

function updateSeat(state: RoomState, id: string, change: Partial<Seat>): RoomState {
  return { ...state, seats: state.seats.map((s) => (s.id === id ? { ...s, ...change } : s)) };
}

/** Keeps the host if they are still here, otherwise picks the longest-present connected player. */
function electHost(state: RoomState): RoomState {
  const present = state.seats.filter((s) => !s.left);
  if (present.length === 0 || present.some((s) => s.id === state.room.host)) return state;
  const connected = present.filter((s) => s.disconnectedAt === null);
  const pool = connected.length > 0 ? connected : present;
  const next = pool.reduce((a, b) => (b.joinedAt < a.joinedAt ? b : a));
  return { ...state, room: { ...state.room, host: next.id } };
}

export function connect(state: RoomState, seatId: string): RoomState {
  return updateSeat(state, seatId, { disconnectedAt: null });
}

export function disconnect(state: RoomState, seatId: string, now: number): RoomState {
  return updateSeat(state, seatId, { disconnectedAt: now });
}

/** The player is gone for good. In the lobby the seat is freed; later it stays, marked as left. */
function leave(state: RoomState, seatIds: string[], now: number): RoomState {
  if (seatIds.length === 0) return state;
  if (state.room.phase === "lobby") {
    const seats = state.seats.filter((s) => !seatIds.includes(s.id)).map((s) => ({ ...s, ready: false }));
    return electHost({ ...state, room: { ...state.room, activityAt: now }, seats });
  }
  const seats = state.seats.map((s) => (seatIds.includes(s.id) ? { ...s, left: true, ready: false } : s));
  let next: RoomState = { ...state, seats };
  if (next.duel) {
    const gone = (side: Side) => next.seats.some((s) => s.id === next.duel!.seats[side] && s.left);
    next = { ...next, duel: forfeit(next.duel, [gone(0), gone(1)]) };
  }
  return finishIfOver(electHost(next), now);
}

function finishIfOver(state: RoomState, now: number): RoomState {
  if (state.room.phase !== "playing" || !state.duel?.result) return state;
  return { ...state, room: { ...state.room, phase: "over", activityAt: now } };
}

function startIfReady(state: RoomState, duelId: string, now: number): RoomState {
  const players = state.seats.filter((s) => !s.left);
  if (players.length !== SEATS_1V1 || !players.every((s) => s.ready)) return state;
  const round = state.room.round + 1;
  return {
    room: { ...state.room, phase: "playing", round },
    // The two-minute rule counts from the start of the game, not from time spent away in the lobby.
    seats: state.seats.map((s) => ({
      ...s,
      ready: false,
      missed: 0,
      disconnectedAt: s.disconnectedAt === null ? null : now,
    })),
    duel: newDuel(duelId, round, [players[0]!.id, players[1]!.id], now),
  };
}

/** Values the pure functions may not make themselves. */
export interface Inputs {
  now: number;
  randomInt: RandomInt;
  /** Used only if this event starts a new duel. */
  newDuelId: string;
}

export function handleMessage(state: RoomState, seatId: string, message: ClientMessage, inputs: Inputs): Outcome {
  const { now } = inputs;
  const seat = state.seats.find((s) => s.id === seatId);
  if (!seat || seat.left) return { error: "noSeat" };
  const { room, duel } = state;

  switch (message.t) {
    case "ready": {
      if (room.phase !== "lobby") return { error: "notNow" };
      const next = updateSeat({ ...state, room: { ...room, activityAt: now } }, seatId, { ready: message.ready });
      return { state: startIfReady(next, inputs.newDuelId, now) };
    }
    case "rematch": {
      if (room.phase !== "over" || state.seats.some((s) => s.left)) return { error: "notNow" };
      return { state: startIfReady(updateSeat(state, seatId, { ready: true }), inputs.newDuelId, now) };
    }
    case "host": {
      if (room.host !== seatId) return { error: "notHost" };
      if (room.phase !== "lobby") return { error: "notNow" };
      if (message.action === "kick") {
        const target = message.seat;
        if (target === seatId || !state.seats.some((s) => s.id === target)) return { error: "badRequest" };
        return { state: leave(state, [target], now) };
      }
      return { state: { ...state, room: { ...room, locked: message.action === "lock", activityAt: now } } };
    }
    case "secret":
    case "guess": {
      if (room.phase !== "playing" || !duel || duel.id !== message.duel) return { error: "notNow" };
      const turn = message.t === "secret" ? 0 : message.turn;
      if (turn !== duel.turn || (message.t === "guess" && turn === 0)) return { error: "notNow" };
      const side = sideOf(duel, seatId);
      if (side === null) return { error: "noSeat" };
      if (hasActed(duel, side)) return { error: "notNow" };
      if (!isValidNumber(message.value, room.options)) return { error: "badNumber" };
      const next = updateSeat({ ...state, duel: act(duel, side, message.value, now) }, seatId, { missed: 0 });
      return { state: finishIfOver(next, now) };
    }
    case "timeUp":
      // The server has already called tick() with its own clock, so there is nothing left to do.
      return { state };
    case "leave":
      return { state: leave(state, [seatId], now) };
  }
}

export function sideOf(duel: Duel, seatId: string): Side | null {
  if (duel.seats[0] === seatId) return 0;
  return duel.seats[1] === seatId ? 1 : null;
}

/** Applies everything the clock has made due. Safe to call at any time and any number of times. */
export function tick(state: RoomState, now: number, randomInt: RandomInt): RoomState {
  if (state.room.phase !== "playing" || !state.duel) return state;
  let next = state;
  const duel = state.duel;
  if (now >= duel.deadline) {
    const options = state.room.options;
    const late = ([0, 1] as const).filter((side) => !hasActed(duel, side)).map((side) => duel.seats[side]);
    next = {
      ...next,
      duel: expire(duel, [randomNumber(options, randomInt), randomNumber(options, randomInt)], now),
      seats: next.seats.map((s) => (late.includes(s.id) ? { ...s, missed: s.missed + 1 } : s)),
    };
  }
  const gone = next.seats.filter(
    (s) =>
      !s.left && (s.missed >= MAX_MISSED || (s.disconnectedAt !== null && now >= s.disconnectedAt + GONE_AFTER)),
  );
  return finishIfOver(leave(next, gone.map((s) => s.id), now), now);
}

/** When the whole room must be deleted, if nothing else happens. */
export function deleteAt(state: RoomState): number {
  const { room, seats } = state;
  const times = [room.createdAt + DELETE_ALWAYS_AFTER];
  if (room.phase === "over") times.push(room.activityAt + DELETE_FINISHED_AFTER);
  if (room.phase === "lobby") times.push(room.activityAt + DELETE_IDLE_LOBBY_AFTER);
  if (seats.every((s) => s.disconnectedAt !== null)) {
    const lastSeen = Math.max(...seats.map((s) => s.disconnectedAt!), seats.length === 0 ? room.activityAt : 0);
    times.push(lastSeen + DELETE_EMPTY_AFTER);
  }
  return Math.min(...times);
}

/** The next moment the server has to wake up. The room's single alarm is always set to this. */
export function nextDeadline(state: RoomState): number {
  const times = [deleteAt(state)];
  if (state.room.phase === "playing" && state.duel) {
    times.push(state.duel.deadline);
    for (const s of state.seats) if (!s.left && s.disconnectedAt !== null) times.push(s.disconnectedAt + GONE_AFTER);
  }
  return Math.min(...times);
}
