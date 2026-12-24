// All room rules as pure functions: old state + event = new state.
// A rule that is broken returns an error code and leaves the state alone.
import {
  DELETE_ALWAYS_AFTER,
  DELETE_EMPTY_AFTER,
  DELETE_FINISHED_AFTER,
  DELETE_IDLE_LOBBY_AFTER,
  GONE_AFTER,
  MAX_MISSED,
  MAX_TEAM_SIZE,
  TEAM_BREAK,
} from "./constants";
import { act, expire, forfeit, hasActed, newDuel, type Duel, type Side } from "./duel";
import { normaliseNickname, sameNickname } from "./names";
import type { ClientMessage, ErrorCode, Mode, RoomPhase } from "./protocol";
import { isValidNumber, randomNumber, type Options, type RandomInt } from "./rules";
import { pairings, resultByScore, type Team, type TeamResult } from "./teams";

export interface Room {
  mode: Mode;
  options: Options;
  phase: RoomPhase;
  host: string;
  /** The round being played, counted from 1. 0 before the first game. */
  round: number;
  createdAt: number;
  /** Last lobby action, or the moment the game finished. */
  activityAt: number;
  locked: boolean;
  /** Team games: when the next round starts, during a break. */
  nextRoundAt: number | null;
  /** Team games: decided once, so that people leaving afterwards cannot change it. */
  result: TeamResult | null;
}

export interface Seat {
  id: string;
  tokenHash: string;
  nickname: string;
  /** null in a 1v1. */
  team: Team | null;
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
  /** Every duel of the current game, or of the last one until a rematch starts. */
  duels: Duel[];
}

export type Outcome = { state: RoomState; error?: undefined } | { state?: undefined; error: ErrorCode };

export interface NewSeat {
  id: string;
  tokenHash: string;
  nickname: string;
}

/** Values the pure functions may not make themselves. */
export interface Inputs {
  now: number;
  randomInt: RandomInt;
  /** Returns a new unique id for a duel. */
  newId: () => string;
}

// ---- seats ----

function makeSeat(seat: NewSeat, team: Team | null, now: number): Seat {
  // A seat counts as disconnected until its first socket opens.
  return { ...seat, team, ready: false, joinedAt: now, disconnectedAt: now, missed: 0, left: false };
}

export function createRoom(mode: Mode, options: Options, host: NewSeat, now: number): RoomState {
  return {
    room: {
      mode,
      options,
      phase: "lobby",
      host: host.id,
      round: 0,
      createdAt: now,
      activityAt: now,
      locked: false,
      nextRoundAt: null,
      result: null,
    },
    seats: [makeSeat(host, mode === "teams" ? "A" : null, now)],
    duels: [],
  };
}

export function join(state: RoomState, seat: NewSeat, now: number): Outcome {
  const { room, seats } = state;
  const nickname = normaliseNickname(seat.nickname);
  if (nickname === null) return { error: "nickname" };
  const places = room.mode === "teams" ? 2 * MAX_TEAM_SIZE : 2;
  if (room.phase !== "lobby" || seats.length >= places) return { error: "roomFull" };
  if (room.locked) return { error: "roomLocked" };
  if (seats.some((s) => sameNickname(s.nickname, nickname))) return { error: "nicknameTaken" };
  // New players fill the smaller team. They can switch afterwards.
  const smaller: Team = lineup(state, "B").length < lineup(state, "A").length ? "B" : "A";
  const team = room.mode === "teams" ? smaller : null;
  const joined: RoomState = {
    ...state,
    room: { ...room, activityAt: now },
    seats: [...seats, makeSeat({ ...seat, nickname }, team, now)],
  };
  return { state: electHost(joined) };
}

function updateSeat(state: RoomState, id: string, change: Partial<Seat>): RoomState {
  return { ...state, seats: state.seats.map((s) => (s.id === id ? { ...s, ...change } : s)) };
}

/** The seat ids of one team in playing order, including players who left. Always the same order for one game. */
export function lineup(state: RoomState, team: Team): string[] {
  return state.seats
    .filter((s) => s.team === team)
    .sort((x, y) => x.joinedAt - y.joinedAt || (x.id < y.id ? -1 : 1))
    .map((s) => s.id);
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
function leave(state: RoomState, seatIds: string[], inputs: Inputs): RoomState {
  if (seatIds.length === 0) return state;
  if (state.room.phase === "lobby") {
    const seats = state.seats
      .filter((s) => !seatIds.includes(s.id))
      // A 1v1 starts by itself, so the next opponent must not meet a player who was ready for someone else.
      .map((s) => (state.room.mode === "1v1" ? { ...s, ready: false } : s));
    return electHost({ ...state, room: { ...state.room, activityAt: inputs.now }, seats });
  }
  const seats = state.seats.map((s) => (seatIds.includes(s.id) ? { ...s, left: true, ready: false } : s));
  const next: RoomState = { ...state, seats, duels: state.duels.map((d) => forfeitIfLeft(d, seats)) };
  return advance(electHost(next), inputs);
}

function forfeitIfLeft(duel: Duel, seats: Seat[]): Duel {
  const gone = (side: Side) => seats.some((s) => s.id === duel.seats[side] && s.left);
  return forfeit(duel, [gone(0), gone(1)]);
}

// ---- the course of a game ----

/** Moves the game on if the current round, or the whole game, is over. Changes nothing otherwise. */
function advance(state: RoomState, inputs: Inputs): RoomState {
  const { room, seats, duels } = state;
  if (room.phase !== "playing") return state;
  if (room.mode === "1v1") return duels.every((d) => d.result) ? finish(state, null, inputs.now) : state;

  const present = (team: Team) => seats.some((s) => s.team === team && !s.left);
  if (!present("A") || !present("B")) {
    const winner = present("A") ? "A" : present("B") ? "B" : null;
    return finish(state, { winner, reason: "left" }, inputs.now);
  }
  if (room.nextRoundAt !== null || duels.some((d) => !d.result)) return state;
  if (room.round === lineup(state, "A").length) return finish(state, resultByScore(duels), inputs.now);
  return { ...state, room: { ...room, nextRoundAt: inputs.now + TEAM_BREAK } };
}

function finish(state: RoomState, result: TeamResult | null, now: number): RoomState {
  return { ...state, room: { ...state.room, phase: "over", activityAt: now, nextRoundAt: null, result } };
}

function startGame(state: RoomState, inputs: Inputs): RoomState {
  return startRound(
    {
      room: { ...state.room, phase: "playing", round: 0, result: null },
      // The two-minute rule counts from the start of the game, not from time spent away in the lobby.
      seats: state.seats.map((s) => ({
        ...s,
        ready: false,
        missed: 0,
        disconnectedAt: s.disconnectedAt === null ? null : inputs.now,
      })),
      duels: [],
    },
    inputs,
  );
}

function startRound(state: RoomState, inputs: Inputs): RoomState {
  const round = state.room.round + 1;
  const pairs = pairsOfRound(state, round);
  const started = pairs.map((pair) => newDuel(inputs.newId(), round, pair, inputs.now));
  const next: RoomState = {
    ...state,
    room: { ...state.room, round, nextRoundAt: null },
    // A player who has left loses the rest of their duels at once.
    duels: [...state.duels, ...started.map((d) => forfeitIfLeft(d, state.seats))],
  };
  return advance(next, inputs);
}

/** Rounds are counted from 1 here. */
export function pairsOfRound(state: RoomState, round: number): [string, string][] {
  if (state.room.mode === "1v1") return [[state.seats[0]!.id, state.seats[1]!.id]];
  return pairings(lineup(state, "A"), lineup(state, "B"), round - 1);
}

/** Everyone is here, everyone is ready, and the sides are equal. */
export function canStart(state: RoomState): boolean {
  const { room, seats } = state;
  if (!seats.every((s) => s.ready && !s.left)) return false;
  if (room.mode === "1v1") return seats.length === 2;
  const size = lineup(state, "A").length;
  return size > 0 && size === lineup(state, "B").length;
}

/** The latest duel of a player. */
export function duelOf(state: RoomState, seatId: string): Duel | null {
  return state.duels.filter((d) => sideOf(d, seatId) !== null).reduce<Duel | null>((a, b) => (a && a.round > b.round ? a : b), null);
}

export function sideOf(duel: Duel, seatId: string): Side | null {
  if (duel.seats[0] === seatId) return 0;
  return duel.seats[1] === seatId ? 1 : null;
}

/** Players may follow a teammate's duel of this round (any round once the game is over), but not while their own runs. */
export function canWatch(state: RoomState, seatId: string, duelId: string): boolean {
  const seat = state.seats.find((s) => s.id === seatId);
  const duel = state.duels.find((d) => d.id === duelId);
  if (!seat || seat.left || !seat.team || !duel) return false;
  if (duel.round !== state.room.round && state.room.phase !== "over") return false;
  const own = duelOf(state, seatId);
  if (own && !own.result) return false;
  return sideOf(duel, seatId) === null; // every duel of the game has a teammate in it
}

// ---- events ----

export function handleMessage(state: RoomState, seatId: string, message: ClientMessage, inputs: Inputs): Outcome {
  const { now } = inputs;
  const seat = state.seats.find((s) => s.id === seatId);
  if (!seat || seat.left) return { error: "noSeat" };
  const { room } = state;
  const active: Room = { ...room, activityAt: now };

  switch (message.t) {
    case "ready": {
      if (room.phase !== "lobby") return { error: "notNow" };
      const next = updateSeat({ ...state, room: active }, seatId, { ready: message.ready });
      // A team game waits for the host to press Start.
      return { state: room.mode === "1v1" && canStart(next) ? startGame(next, inputs) : next };
    }
    case "rematch": {
      if (room.phase !== "over" || state.seats.some((s) => s.left)) return { error: "notNow" };
      const next = updateSeat(state, seatId, { ready: true });
      return { state: canStart(next) ? startGame(next, inputs) : next };
    }
    case "team":
      if (room.phase !== "lobby" || room.mode !== "teams") return { error: "notNow" };
      return moveTo({ ...state, room: active }, seatId, message.team);
    case "host": {
      if (room.host !== seatId) return { error: "notHost" };
      if (room.phase !== "lobby") return { error: "notNow" };
      return handleHost({ ...state, room: active }, message, inputs);
    }
    case "secret":
    case "guess": {
      const duel = state.duels.find((d) => d.id === message.duel);
      if (room.phase !== "playing" || !duel || duel.result) return { error: "notNow" };
      const turn = message.t === "secret" ? 0 : message.turn;
      if (turn !== duel.turn || (message.t === "guess" && turn === 0)) return { error: "notNow" };
      const side = sideOf(duel, seatId);
      if (side === null) return { error: "noSeat" };
      if (hasActed(duel, side)) return { error: "notNow" };
      if (!isValidNumber(message.value, room.options)) return { error: "badNumber" };
      const played = act(duel, side, message.value, now);
      const duels = state.duels.map((d) => (d === duel ? played : d));
      return { state: advance(updateSeat({ ...state, duels }, seatId, { missed: 0 }), inputs) };
    }
    case "watch":
      // Which duel a player watches belongs to their connection, not to the room, so nothing changes here.
      return message.duel === null || canWatch(state, seatId, message.duel) ? { state } : { error: "notNow" };
    case "timeUp":
      // The server has already called tick() with its own clock, so there is nothing left to do.
      return { state };
    case "leave":
      return { state: leave(state, [seatId], inputs) };
  }
}

function moveTo(state: RoomState, seatId: string, team: Team): Outcome {
  const others = lineup(state, team).filter((id) => id !== seatId);
  if (others.length >= MAX_TEAM_SIZE) return { error: "teamFull" };
  return { state: updateSeat(state, seatId, { team }) };
}

type HostMessage = Extract<ClientMessage, { t: "host" }>; // the "host" variants of ClientMessage

function handleHost(state: RoomState, message: HostMessage, inputs: Inputs): Outcome {
  const { room, seats } = state;
  switch (message.action) {
    case "lock":
    case "unlock":
      return { state: { ...state, room: { ...room, locked: message.action === "lock" } } };
    case "kick":
      if (message.seat === room.host || !seats.some((s) => s.id === message.seat)) return { error: "badRequest" };
      return { state: leave(state, [message.seat], inputs) };
  }
  if (room.mode !== "teams") return { error: "notNow" };
  switch (message.action) {
    case "start":
      return canStart(state) ? { state: startGame(state, inputs) } : { error: "notNow" };
    case "move":
      if (!seats.some((s) => s.id === message.seat)) return { error: "badRequest" };
      return moveTo(state, message.seat, message.team);
    case "shuffle":
      return { state: shuffle(state, inputs.randomInt) };
  }
}

/** Draws players one by one at random and deals them to A and B in turn. */
function shuffle(state: RoomState, randomInt: RandomInt): RoomState {
  const waiting = state.seats.map((s) => s.id);
  const teams = new Map<string, Team>();
  while (waiting.length > 0) {
    const drawn = waiting.splice(randomInt(waiting.length), 1)[0]!;
    teams.set(drawn, teams.size % 2 === 0 ? "A" : "B");
  }
  return { ...state, seats: state.seats.map((s) => ({ ...s, team: teams.get(s.id)! })) };
}

/** Applies everything the clock has made due. Safe to call at any time and any number of times. */
export function tick(state: RoomState, inputs: Inputs): RoomState {
  const { now, randomInt } = inputs;
  if (state.room.phase !== "playing") return state;
  const options = state.room.options;

  const late: string[] = [];
  const duels = state.duels.map((duel) => {
    if (duel.result || now < duel.deadline) return duel;
    for (const side of [0, 1] as const) if (!hasActed(duel, side)) late.push(duel.seats[side]);
    return expire(duel, [randomNumber(options, randomInt), randomNumber(options, randomInt)], now);
  });
  const seats = state.seats.map((s) => (late.includes(s.id) ? { ...s, missed: s.missed + 1 } : s));
  const gone = seats.filter(
    (s) =>
      !s.left && (s.missed >= MAX_MISSED || (s.disconnectedAt !== null && now >= s.disconnectedAt + GONE_AFTER)),
  );
  const next = advance(leave({ ...state, seats, duels }, gone.map((s) => s.id), inputs), inputs);
  const { phase, nextRoundAt } = next.room;
  return phase === "playing" && nextRoundAt !== null && now >= nextRoundAt ? startRound(next, inputs) : next;
}

// ---- deadlines ----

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
  if (state.room.phase === "playing") {
    for (const d of state.duels) if (!d.result) times.push(d.deadline);
    if (state.room.nextRoundAt !== null) times.push(state.room.nextRoundAt);
    for (const s of state.seats) if (!s.left && s.disconnectedAt !== null) times.push(s.disconnectedAt + GONE_AFTER);
  }
  return Math.min(...times);
}
