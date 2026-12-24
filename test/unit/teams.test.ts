import { describe, expect, test } from "vitest";
import { TEAM_BREAK } from "../../src/shared/constants";
import type { ClientMessage } from "../../src/shared/protocol";
import * as room from "../../src/shared/room";
import type { RoomState } from "../../src/shared/room";
import { pairings, resultByScore, teamScore, type Team } from "../../src/shared/teams";
import { viewFor } from "../../src/shared/view";

const T0 = 1_000_000;
let ids = 0;
const inputs = (now = T0): room.Inputs => ({ now, randomInt: () => 0, newId: () => `d${++ids}` });

function must(outcome: room.Outcome): RoomState {
  if (outcome.error) throw new Error(outcome.error);
  return outcome.state!;
}
const send = (s: RoomState, seat: string, m: ClientMessage, now = T0) => must(room.handleMessage(s, seat, m, inputs(now)));
const errorOf = (s: RoomState, seat: string, m: ClientMessage) => room.handleMessage(s, seat, m, inputs()).error;

/** Players a1, b1, a2, b2 and so on. They join in that order, so they land in teams A and B in turn. */
function lobby(size: number): RoomState {
  const seat = (id: string) => ({ id, tokenHash: `hash-${id}`, nickname: `name ${id}` });
  let s = room.createRoom("teams", { digits: 4, duplicates: false }, seat("a1"), T0);
  for (let i = 1; i < 2 * size; i++) {
    s = must(room.join(s, seat(`${i % 2 ? "b" : "a"}${Math.floor(i / 2) + 1}`), T0 + i));
  }
  for (const p of s.seats) s = send(room.connect(s, p.id), p.id, { t: "ready", ready: true });
  return s;
}
const started = (size: number) => send(lobby(size), "a1", { t: "host", action: "start" });
const running = (s: RoomState) => s.duels.filter((d) => !d.result);

/** Plays one duel. The winner cracks it on turn `turns`. */
function play(s: RoomState, duelId: string, winner: "A" | "B" | "draw", turns = 1): RoomState {
  const duel = s.duels.find((d) => d.id === duelId)!;
  const [a, b] = duel.seats;
  s = send(s, a, { t: "secret", duel: duelId, value: "1234" });
  s = send(s, b, { t: "secret", duel: duelId, value: "5678" });
  for (let turn = 1; turn <= turns; turn++) {
    const last = turn === turns;
    s = send(s, a, { t: "guess", duel: duelId, turn, value: last && winner !== "B" ? "5678" : "9012" });
    s = send(s, b, { t: "guess", duel: duelId, turn, value: last && winner !== "A" ? "1234" : "9012" });
  }
  return s;
}
const nextRound = (s: RoomState) => room.tick(s, inputs(s.room.nextRoundAt!));

test.each([1, 2, 3, 4, 5])("with %i a side, everyone meets every opponent exactly once", (size) => {
  const a = Array.from({ length: size }, (_, i) => `a${i}`);
  const b = Array.from({ length: size }, (_, i) => `b${i}`);
  const met = new Set<string>();
  for (let round = 0; round < size; round++) {
    const pairs = pairings(a, b, round);
    expect(new Set(pairs.flat()).size).toBe(2 * size); // nobody plays twice in a round
    for (const pair of pairs) met.add(pair.join("-"));
  }
  expect(met.size).toBe(size * size);
});

test("2v2 follows the schedule in SPEC.md 3.3 and ends after two rounds", () => {
  let s = started(2);
  expect(s.duels.map((d) => d.seats)).toEqual([["a1", "b1"], ["a2", "b2"]]);
  s = play(s, s.duels[0]!.id, "A");
  expect(s.room.nextRoundAt).toBeNull(); // the other duel is still running
  s = play(s, s.duels[1]!.id, "B");
  expect(s.room.nextRoundAt).toBe(T0 + TEAM_BREAK);
  expect(room.nextDeadline(s)).toBe(T0 + TEAM_BREAK);
  expect(room.tick(s, inputs(T0 + TEAM_BREAK - 1)).room.round).toBe(1);
  s = nextRound(s);
  expect(running(s).map((d) => d.seats)).toEqual([["a1", "b2"], ["a2", "b1"]]);
  for (const d of running(s)) s = play(s, d.id, "A");
  expect(s.room.phase).toBe("over");
  expect(s.room.result).toEqual({ winner: "A", reason: "wins" });
});

describe("tie-break", () => {
  test("fewest guesses over the duels a team won", () => {
    let s = started(2);
    s = play(s, s.duels[0]!.id, "A", 3);
    s = play(s, s.duels[1]!.id, "B", 2);
    s = nextRound(s);
    const [first, second] = running(s);
    s = play(play(s, first!.id, "draw", 5), second!.id, "draw", 9);
    expect(teamScore(s.duels, "A")).toEqual({ wins: 1, guesses: 3 });
    expect(teamScore(s.duels, "B")).toEqual({ wins: 1, guesses: 2 });
    expect(s.room.result).toEqual({ winner: "B", reason: "tieBreak" });
  });

  test("still equal is a draw", () => {
    let s = started(1);
    s = play(s, s.duels[0]!.id, "draw");
    expect(s.room.result).toEqual({ winner: null, reason: "equal" });
  });

  test("a win by forfeit counts as 7 guesses", () => {
    let s = started(2);
    s = send(s, "b1", { t: "leave" });
    expect(teamScore(s.duels, "A")).toEqual({ wins: 1, guesses: 7 });
    expect(resultByScore(s.duels)).toEqual({ winner: "A", reason: "wins" });
  });
});

describe("leavers", () => {
  test("the opponent wins every remaining duel and the game carries on", () => {
    let s = started(2);
    s = send(s, "b2", { t: "leave" }); // in round 1
    expect(s.room.phase).toBe("playing");
    s = play(s, running(s)[0]!.id, "B");
    s = nextRound(s);
    expect(running(s).map((d) => d.seats)).toEqual([["a2", "b1"]]);
    s = play(s, running(s)[0]!.id, "B", 2);
    // A won both duels against b2, B won both others: 14 guesses against 3.
    expect(s.room.result).toEqual({ winner: "B", reason: "tieBreak" });
  });

  test("nobody scores when both players of a duel have left", () => {
    let s = started(2);
    s = send(send(s, "a2", { t: "leave" }), "b1", { t: "leave" });
    expect(s.duels.map((d) => d.result?.winner)).toEqual([0, 1]);
    s = nextRound(s);
    expect(s.duels.find((d) => d.seats.join() === "a2,b1")!.result).toEqual({ winner: null, reason: "left" });
  });

  test("the game ends at once when one team is empty, whatever the score", () => {
    let s = started(3);
    s = send(send(s, "a1", { t: "leave" }), "a2", { t: "leave" });
    expect(s.room.phase).toBe("playing");
    s = send(s, "a3", { t: "leave" });
    expect(s.room.phase).toBe("over");
    expect(s.room.result).toEqual({ winner: "B", reason: "left" });
    // Leaving afterwards does not change the result.
    s = send(send(send(s, "b1", { t: "leave" }), "b2", { t: "leave" }), "b3", { t: "leave" });
    expect(s.room.result).toEqual({ winner: "B", reason: "left" });
  });

  test("it also ends during the break", () => {
    let s = started(2);
    for (const d of running(s)) s = play(s, d.id, "A");
    s = send(send(s, "a1", { t: "leave" }), "a2", { t: "leave" });
    expect(s.room.result).toEqual({ winner: "B", reason: "left" });
    expect(s.room.nextRoundAt).toBeNull();
  });
});

describe("lobby", () => {
  const teamsOf = (s: RoomState): string => s.seats.map((x) => x.team).join("");

  test("new players fill the smaller team, and five a side is the limit", () => {
    const s = lobby(5);
    expect(teamsOf(s)).toBe("ABABABABAB");
    expect(room.join(s, { id: "x", tokenHash: "h", nickname: "late" }, T0).error).toBe("roomFull");
    expect(errorOf(s, "a1", { t: "team", team: "B" })).toBe("teamFull");
    const swapped = send(send(s, "b1", { t: "leave" }), "a2", { t: "team", team: "B" });
    expect(room.lineup(swapped, "B")).toContain("a2");
  });

  test("start needs equal teams and everyone ready", () => {
    const start: ClientMessage = { t: "host", action: "start" };
    const s = lobby(2);
    expect(s.room.phase).toBe("lobby"); // being ready is not enough
    expect(errorOf(send(s, "b2", { t: "ready", ready: false }), "a1", start)).toBe("notNow");
    expect(errorOf(send(s, "b2", { t: "team", team: "A" }), "a1", start)).toBe("notNow");
    expect(errorOf(send(s, "b2", { t: "leave" }), "a1", start)).toBe("notNow");
    expect(send(s, "a1", start).room.phase).toBe("playing");
  });

  test("only the host moves, shuffles and starts", () => {
    const s = lobby(2);
    for (const m of [
      { t: "host", action: "start" },
      { t: "host", action: "shuffle" },
      { t: "host", action: "move", seat: "a1", team: "B" },
    ] as ClientMessage[]) {
      expect(errorOf(s, "b1", m)).toBe("notHost");
      expect(errorOf(started(2), "a1", m)).toBe("notNow");
    }
    expect(room.lineup(send(s, "a1", { t: "host", action: "move", seat: "b1", team: "A" }), "A")).toContain("b1");
    const sizes = (team: Team) => room.lineup(send(s, "a1", { t: "host", action: "shuffle" }), team).length;
    expect([sizes("A"), sizes("B")]).toEqual([2, 2]);
  });
});

describe("watching", () => {
  test("only finished guesses of a teammate's duel, only after your own, never secrets", () => {
    let s = started(2);
    const [mine, other] = s.duels.map((d) => d.id) as [string, string];
    expect(errorOf(s, "a1", { t: "watch", duel: other })).toBe("notNow"); // own duel still running
    expect(viewFor(s, "a1", other).teams!.watching).toBeNull();

    s = play(s, mine, "A");
    s = send(s, "a2", { t: "secret", duel: other, value: "4071" });
    s = send(s, "b2", { t: "secret", duel: other, value: "9385" });
    s = send(s, "a2", { t: "guess", duel: other, turn: 1, value: "2468" });
    expect(errorOf(s, "a1", { t: "watch", duel: other })).toBeUndefined();
    const text = () => JSON.stringify(viewFor(s, "a1", other));
    expect(viewFor(s, "a1", other).teams!.watching!.sides[0]).toEqual({ seat: "a2", acted: true, guesses: [] });
    expect(text()).not.toMatch(/4071|9385|2468/);
    s = send(s, "b2", { t: "guess", duel: other, turn: 1, value: "4071" });
    expect(text()).toContain("2468"); // finished guesses are visible now
    expect(text()).not.toMatch(/"secret":"(4071|9385)"/);

    // The next round starts, so watching stops by itself.
    s = nextRound(s);
    expect(viewFor(s, "a1", other).teams!.watching).toBeNull();
  });

  test("a player who has left sees no live duel", () => {
    let s = started(3);
    s = send(s, "a1", { t: "leave" });
    expect(viewFor(s, "a1", s.duels[1]!.id).teams!.watching).toBeNull();
  });
});

test("a rematch needs everyone and starts from zero", () => {
  let s = started(1);
  s = play(s, s.duels[0]!.id, "A");
  s = send(send(s, "a1", { t: "rematch" }), "b1", { t: "rematch" });
  expect(s.room).toMatchObject({ phase: "playing", round: 1, result: null });
  expect(s.duels).toHaveLength(1);
  expect(s.duels[0]!.turn).toBe(0);
});
