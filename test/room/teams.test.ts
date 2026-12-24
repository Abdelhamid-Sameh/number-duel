// Whole team games over real sockets.
import { evictDurableObject, runDurableObjectAlarm, runInDurableObject } from "cloudflare:test";
import { expect, test } from "vitest";
import { TEAM_BREAK } from "../../src/shared/constants";
import { bindings, cookieOf, createBody, later, Player, post, setUp } from "./helpers";

setUp();

async function startTeams(size: number) {
  const created = await post("/api/rooms", { ...createBody, mode: "teams", nickname: "P0" });
  const { code } = (await created.json()) as { code: string };
  const players = [await Player.connect(code, cookieOf(created))];
  for (let i = 1; i < 2 * size; i++) {
    const joined = await post(`/api/rooms/${code}/join`, { nickname: `P${i}` });
    players.push(await Player.connect(code, cookieOf(joined)));
  }
  for (const p of players) await p.send({ t: "ready", ready: true });
  await players[0]!.send({ t: "host", action: "start" });
  const stub = bindings.ROOMS.getByName(code);
  const rows = () => runInDurableObject(stub, (room) => room.rowsWritten);
  return { players, stub, rows };
}
type Game = Awaited<ReturnType<typeof startTeams>>;

const isPlaying = (p: Player) => p.view.phase === "playing" && p.view.duel !== null && p.view.duel.result === null;

/** Everyone who has a duel plays it. Player P0 wins on `turns`, and so does the rest of team A. */
async function playRound({ players }: Game, turns: number): Promise<void> {
  const active = players.filter(isPlaying);
  for (const p of active) {
    await p.send({ t: "secret", duel: p.view.duel!.id, value: p.team === "A" ? "4071" : "9385" });
  }
  for (let turn = 1; turn <= turns; turn++) {
    for (const p of active) {
      const value = p.team === "A" && turn === turns ? "9385" : "1234";
      await p.send({ t: "guess", duel: p.view.duel!.id, turn, value });
    }
  }
  for (const p of active) await p.until(() => !isPlaying(p));
}
async function nextRound({ stub, players }: Game): Promise<void> {
  const round = players[0]!.view.teams!.round;
  later(TEAM_BREAK);
  await runDurableObjectAlarm(stub);
  await players[0]!.until(() => players[0]!.view.teams!.round === round + 1);
}

test("a 2v2 finishes correctly when one player leaves in round 1", async () => {
  const game = await startTeams(2);
  const [a1, b1, a2, b2] = game.players as [Player, Player, Player, Player];
  await b2.send({ t: "leave" });
  await a2.until(() => !isPlaying(a2));
  expect(a2.view.duel!.result).toEqual({ outcome: "won", reason: "left" });
  await playRound(game, 1);
  await evictDurableObject(game.stub); // the break and the schedule survive hibernation
  await nextRound(game);
  expect(isPlaying(a1)).toBe(false); // meets the player who left
  expect(isPlaying(a2) && isPlaying(b1)).toBe(true);
  await playRound(game, 1);
  await a1.until(() => a1.view.phase === "over");
  expect(a1.view.teams!.score).toEqual({ A: { wins: 4, guesses: 16 }, B: { wins: 0, guesses: 0 } });
  expect(a1.view.teams!.result).toEqual({ winner: "A", reason: "wins" });
});

test("the game ends at once when one team is empty", async () => {
  const { players } = await startTeams(2);
  await players[1]!.send({ t: "leave" });
  await players[3]!.send({ t: "leave" });
  await players[0]!.until(() => players[0]!.view.phase === "over");
  expect(players[0]!.view.teams!.result).toEqual({ winner: "A", reason: "left" });
});

test("no player ever receives the secret of a duel that is not theirs, even while watching", async () => {
  const game = await startTeams(2);
  const [a1, b1, a2, b2] = game.players as [Player, Player, Player, Player];
  const own = a1.view.duel!.id;
  const other = a2.view.duel!.id;
  await a1.send({ t: "secret", duel: own, value: "4071" });
  await b1.send({ t: "secret", duel: own, value: "9385" });
  await a2.send({ t: "secret", duel: other, value: "2609" });
  await b2.send({ t: "secret", duel: other, value: "7513" });
  expect(await a1.send({ t: "watch", duel: other })).toEqual({ t: "error", code: "notNow" });
  await a1.send({ t: "guess", duel: own, turn: 1, value: "9385" });
  await b1.send({ t: "guess", duel: own, turn: 1, value: "1234" });
  await a1.until(() => !isPlaying(a1));

  await a1.send({ t: "watch", duel: other });
  await a2.send({ t: "guess", duel: other, turn: 1, value: "8642" });
  await a1.until(() => a1.view.teams!.watching!.sides[0].acted);
  expect(a1.inbox.join()).not.toContain("8642");
  await b2.send({ t: "guess", duel: other, turn: 1, value: "1357" });
  await a1.until(() => a1.view.teams!.watching!.turn === 2);
  expect(a1.inbox.join()).toContain('"8642"');
  for (const p of [a1, b1]) expect(p.inbox.join()).not.toMatch(/"(2609|7513)"/);
  for (const p of [a2, b2]) expect(p.inbox.join()).not.toMatch(/"(4071|9385)"/);
});

test("a full 5v5 with 10 players finishes, and its use of the free quota is known", async () => {
  const game = await startTeams(5);
  const before = await game.rows();
  for (let round = 1; round <= 5; round++) {
    if (round > 1) await nextRound(game);
    await playRound(game, 7);
  }
  await game.players[0]!.until(() => game.players[0]!.view.phase === "over");
  expect(game.players[0]!.view.teams!.score.A).toEqual({ wins: 25, guesses: 175 });
  const total = await game.rows();
  const sent = game.players.reduce((sum, p) => sum + p.sent, 0);
  const largest = Math.max(...game.players.flatMap((p) => p.inbox.map((m) => m.length)));
  console.log(`5v5, 7 turns per duel: ${total} rows written (${before} before round 1), ${sent} messages in, largest view ${largest} bytes`);
  expect(total).toBeLessThanOrEqual(750);
}, 60_000);
