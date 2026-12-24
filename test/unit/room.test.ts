import { describe, expect, test } from "vitest";
import {
  DELETE_EMPTY_AFTER,
  DELETE_FINISHED_AFTER,
  DELETE_IDLE_LOBBY_AFTER,
  GONE_AFTER,
  TURN_LIMIT,
  TURN_TIME,
} from "../../src/shared/constants";
import type { ClientMessage } from "../../src/shared/protocol";
import * as room from "../../src/shared/room";
import type { RoomState } from "../../src/shared/room";
import { viewFor } from "../../src/shared/view";

const T0 = 1_000_000;
const zero = () => 0;
const inputs = (now: number): room.Inputs => ({ now, randomInt: zero, newId: () => `duel-${now}` });

function must(outcome: room.Outcome): RoomState {
  if (outcome.error) throw new Error(outcome.error);
  return outcome.state!;
}
function send(state: RoomState, seat: string, message: ClientMessage, now = T0): RoomState {
  return must(room.handleMessage(state, seat, message, inputs(now)));
}
function errorOf(state: RoomState, seat: string, message: ClientMessage): string | undefined {
  return room.handleMessage(state, seat, message, inputs(T0)).error;
}

function lobby(): RoomState {
  const options = { digits: 4, duplicates: false } as const;
  let s = room.createRoom("1v1", options, { id: "a", tokenHash: "hash-a", nickname: "Ann" }, T0);
  s = room.connect(s, "a");
  s = must(room.join(s, { id: "b", tokenHash: "hash-b", nickname: "Bob" }, T0 + 1));
  return room.connect(s, "b");
}
function started(): RoomState {
  let s = send(lobby(), "a", { t: "ready", ready: true });
  expect(s.room.phase).toBe("lobby");
  s = send(s, "b", { t: "ready", ready: true });
  expect(s.room.phase).toBe("playing");
  return s;
}
/** a's secret is 1234, b's is 5678. */
function guessing(): RoomState {
  const s = started();
  const duel = s.duels[0]!.id;
  return send(send(s, "a", { t: "secret", duel, value: "1234" }), "b", { t: "secret", duel, value: "5678" });
}
function turn(state: RoomState, a: string, b: string): RoomState {
  const { id: duel, turn } = state.duels[0]!;
  return send(send(state, "a", { t: "guess", duel, turn, value: a }), "b", { t: "guess", duel, turn, value: b });
}

describe("duel", () => {
  test("one player cracks it and wins", () => {
    const s = turn(turn(guessing(), "9012", "9012"), "5678", "4321");
    expect(s.duels[0]!.result).toEqual({ winner: 0, reason: "cracked" });
    expect(s.room.phase).toBe("over");
    expect(viewFor(s, "a").duel!.result!.outcome).toBe("won");
    expect(viewFor(s, "b").duel!.result!.outcome).toBe("lost");
  });

  test("both cracking in the same turn is a draw", () => {
    expect(turn(guessing(), "5678", "1234").duels[0]!.result).toEqual({ winner: null, reason: "cracked" });
  });

  test("no winner after turn 15 is a draw", () => {
    let s = guessing();
    for (let i = 1; i <= TURN_LIMIT; i++) {
      expect(s.duels[0]!.result).toBeNull();
      expect(s.duels[0]!.turn).toBe(i);
      s = turn(s, "9012", "9012");
    }
    expect(s.duels[0]!.result).toEqual({ winner: null, reason: "turnLimit" });
  });

  test("cracking it on turn 15 still wins", () => {
    let s = guessing();
    for (let i = 1; i < TURN_LIMIT; i++) s = turn(s, "9012", "9012");
    expect(turn(s, "9012", "1234").duels[0]!.result).toEqual({ winner: 1, reason: "cracked" });
  });

  test("moves out of place are rejected", () => {
    const s = guessing();
    const duel = s.duels[0]!.id;
    expect(errorOf(s, "a", { t: "guess", duel, turn: 2, value: "5678" })).toBe("notNow");
    expect(errorOf(s, "a", { t: "guess", duel, turn: 0, value: "5678" })).toBe("notNow");
    expect(errorOf(s, "a", { t: "guess", duel: "old", turn: 1, value: "5678" })).toBe("notNow");
    expect(errorOf(s, "a", { t: "secret", duel, value: "9876" })).toBe("notNow");
    expect(errorOf(s, "a", { t: "guess", duel, turn: 1, value: "567" })).toBe("badNumber");
    expect(errorOf(s, "a", { t: "guess", duel, turn: 1, value: "5566" })).toBe("badNumber");
    expect(errorOf(s, "stranger", { t: "guess", duel, turn: 1, value: "5678" })).toBe("noSeat");
    const sent = send(s, "a", { t: "guess", duel, turn: 1, value: "9012" });
    expect(errorOf(sent, "a", { t: "guess", duel, turn: 1, value: "5678" })).toBe("notNow");
  });
});

describe("deadlines", () => {
  test("a missing secret is picked by the server and counts as missed", () => {
    let s = started();
    s = send(s, "a", { t: "secret", duel: s.duels[0]!.id, value: "1234" });
    const late = room.tick(s, inputs(s.duels[0]!.deadline));
    expect(late.duels[0]!.sides[0].secret).toBe("1234");
    expect(late.duels[0]!.sides[1].secret).toBe("0123");
    expect(late.duels[0]!.turn).toBe(1);
    expect(late.seats.map((x) => x.missed)).toEqual([0, 1]);
  });

  test("nothing happens early, and running it twice changes nothing more", () => {
    const s = guessing();
    expect(room.tick(s, inputs(s.duels[0]!.deadline - 1))).toEqual(s);
    const once = room.tick(s, inputs(s.duels[0]!.deadline));
    expect(once.duels[0]!.turn).toBe(2);
    expect(room.tick(once, inputs(s.duels[0]!.deadline))).toEqual(once);
  });

  test("three missed deadlines in a row lose; acting in time resets the count", () => {
    let s = guessing();
    const onlyA = () => {
      const now = s.duels[0]!.deadline;
      s = send(s, "a", { t: "guess", duel: s.duels[0]!.id, turn: s.duels[0]!.turn, value: "9012" }, now - 1);
      s = room.tick(s, inputs(now));
    };
    onlyA();
    onlyA();
    expect(s.seats[1]!.missed).toBe(2);
    s = send(s, "b", { t: "guess", duel: s.duels[0]!.id, turn: s.duels[0]!.turn, value: "9012" });
    expect(s.seats[1]!.missed).toBe(0);
    s = room.tick(s, inputs(s.duels[0]!.deadline)); // now a misses one
    onlyA();
    onlyA();
    expect(s.duels[0]!.result).toBeNull();
    onlyA();
    expect(s.duels[0]!.result).toEqual({ winner: 0, reason: "left" });
    expect(s.seats[1]!.left).toBe(true);
  });

  test("both missing three deadlines means nobody scores", () => {
    let s = started();
    for (let i = 0; i < 3; i++) s = room.tick(s, inputs(s.duels[0]!.deadline));
    expect(s.duels[0]!.result).toEqual({ winner: null, reason: "left" });
    expect(s.room.phase).toBe("over");
  });
});

describe("leaving", () => {
  test("two minutes without a connection is final", () => {
    const s = room.disconnect(guessing(), "a", T0);
    // Keep the turns going so that only the disconnection counts.
    const still = room.tick(s, inputs(T0 + GONE_AFTER - 1));
    expect(still.seats[0]!.left).toBe(false);
    const gone = room.tick(still, inputs(T0 + GONE_AFTER));
    expect(gone.duels[0]!.result).toEqual({ winner: 1, reason: "left" });
  });

  test("pressing Leave gives the duel to the opponent, and blocks a rematch", () => {
    const s = send(guessing(), "a", { t: "leave" });
    expect(s.duels[0]!.result).toEqual({ winner: 1, reason: "left" });
    expect(s.room.host).toBe("b");
    expect(errorOf(s, "b", { t: "rematch" })).toBe("notNow");
    expect(errorOf(s, "a", { t: "rematch" })).toBe("noSeat");
  });

  test("in the lobby the seat is freed and the host role moves on", () => {
    const s = send(lobby(), "a", { t: "leave" });
    expect(s.seats.map((x) => x.id)).toEqual(["b"]);
    expect(s.room.host).toBe("b");
  });

  test("time away in the lobby does not count once the game starts", () => {
    let s = send(lobby(), "a", { t: "ready", ready: true });
    s = room.disconnect(s, "a", T0);
    const now = T0 + GONE_AFTER * 2;
    s = send(s, "b", { t: "ready", ready: true }, now);
    expect(room.tick(s, inputs(now)).seats[0]!.left).toBe(false);
  });
});

describe("lobby", () => {
  test("joining rules", () => {
    const s = lobby();
    const seat = (nickname: string) => ({ id: "c", tokenHash: "h", nickname });
    expect(room.join(s, seat("Cat"), T0).error).toBe("roomFull");
    const alone = send(s, "b", { t: "leave" });
    expect(room.join(alone, seat("ANN"), T0).error).toBe("nicknameTaken");
    expect(room.join(alone, seat("<i>"), T0).error).toBe("nickname");
    const locked = send(alone, "a", { t: "host", action: "lock" });
    expect(room.join(locked, seat("Cat"), T0).error).toBe("roomLocked");
  });

  test("only the host may lock and kick", () => {
    const s = lobby();
    expect(errorOf(s, "b", { t: "host", action: "lock" })).toBe("notHost");
    expect(errorOf(s, "b", { t: "host", action: "kick", seat: "a" })).toBe("notHost");
    expect(errorOf(s, "a", { t: "host", action: "kick", seat: "a" })).toBe("badRequest");
    expect(send(s, "a", { t: "host", action: "kick", seat: "b" }).seats).toHaveLength(1);
    expect(errorOf(guessing(), "a", { t: "host", action: "kick", seat: "b" })).toBe("notNow");
  });
});

test("a rematch needs both players and uses a new duel with new secrets", () => {
  const over = turn(guessing(), "5678", "9012");
  const asked = send(over, "a", { t: "rematch" }, T0 + 5);
  expect(asked.room.phase).toBe("over");
  const again = send(asked, "b", { t: "rematch" }, T0 + 6);
  expect(again.room.phase).toBe("playing");
  expect(again.duels[0]!.id).not.toBe(over.duels[0]!.id);
  expect(again.duels[0]!.sides[0]).toEqual({ secret: null, pending: null, guesses: [] });
});

test("deletion times", () => {
  const s = lobby();
  expect(room.deleteAt(s)).toBe(T0 + 1 + DELETE_IDLE_LOBBY_AFTER);
  const empty = room.disconnect(room.disconnect(s, "a", T0 + 10), "b", T0 + 20);
  expect(room.deleteAt(empty)).toBe(T0 + 20 + DELETE_EMPTY_AFTER);
  const over = turn(guessing(), "5678", "9012");
  expect(room.deleteAt(over)).toBe(T0 + DELETE_FINISHED_AFTER);
  expect(room.nextDeadline(guessing())).toBe(T0 + TURN_TIME);
});
