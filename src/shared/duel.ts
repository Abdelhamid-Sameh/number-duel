// One duel between two humans, as pure functions: old duel + event = new duel.
// The clock and random numbers are always passed in.
import { SECRET_TIME, TURN_LIMIT, TURN_TIME } from "./constants";
import { score, type ScoredGuess } from "./rules";

export type Side = 0 | 1;

export interface DuelSide {
  secret: string | null;
  /** The guess sent this turn, hidden from the opponent until the turn resolves. */
  pending: string | null;
  /** One entry per finished turn. null means the player ran out of time. */
  guesses: (ScoredGuess | null)[];
}

export type DuelReason = "cracked" | "turnLimit" | "left";

export interface DuelResult {
  winner: Side | null;
  reason: DuelReason;
}

export interface Duel {
  id: string;
  round: number;
  /** Seat ids of the two players. */
  seats: [string, string];
  /** 0 is the secret phase, 1 to 15 are guessing turns. */
  turn: number;
  deadline: number;
  sides: [DuelSide, DuelSide];
  result: DuelResult | null;
}

export function newDuel(id: string, round: number, seats: [string, string], now: number): Duel {
  const side = (): DuelSide => ({ secret: null, pending: null, guesses: [] });
  return { id, round, seats, turn: 0, deadline: now + SECRET_TIME, sides: [side(), side()], result: null };
}

function withSide(duel: Duel, side: Side, change: Partial<DuelSide>): Duel {
  const changed: DuelSide = { ...duel.sides[side], ...change };
  return { ...duel, sides: side === 0 ? [changed, duel.sides[1]] : [duel.sides[0], changed] };
}

/** Has this player already done what the current phase asks for? */
export function hasActed(duel: Duel, side: Side): boolean {
  const s = duel.sides[side];
  return duel.turn === 0 ? s.secret !== null : s.pending !== null;
}

/** Stores a secret or a guess that was already validated, and moves on once both players have acted. */
export function act(duel: Duel, side: Side, value: string, now: number): Duel {
  const next = withSide(duel, side, duel.turn === 0 ? { secret: value } : { pending: value });
  return hasActed(next, 0) && hasActed(next, 1) ? resolve(next, now) : next;
}

/** Time ran out. Missing secrets come from `fallback`; a missing guess is simply lost. */
export function expire(duel: Duel, fallback: [string, string], now: number): Duel {
  let next = duel;
  if (duel.turn === 0) {
    for (const side of [0, 1] as const) {
      if (next.sides[side].secret === null) next = withSide(next, side, { secret: fallback[side] });
    }
  }
  return resolve(next, now);
}

function resolve(duel: Duel, now: number): Duel {
  if (duel.turn === 0) return { ...duel, turn: 1, deadline: now + TURN_TIME };

  const finishTurn = (side: Side): DuelSide => {
    const own = duel.sides[side];
    const target = duel.sides[side === 0 ? 1 : 0].secret!;
    const guess = own.pending === null ? null : { value: own.pending, ...score(target, own.pending) };
    return { ...own, pending: null, guesses: [...own.guesses, guess] };
  };
  const sides: [DuelSide, DuelSide] = [finishTurn(0), finishTurn(1)];
  const cracked = sides.map((s, i) => s.guesses.at(-1)?.value === sides[1 - i]!.secret);

  let result: DuelResult | null = null;
  if (cracked[0] && cracked[1]) result = { winner: null, reason: "cracked" };
  else if (cracked[0]) result = { winner: 0, reason: "cracked" };
  else if (cracked[1]) result = { winner: 1, reason: "cracked" };
  else if (duel.turn === TURN_LIMIT) result = { winner: null, reason: "turnLimit" };

  if (result) return { ...duel, sides, result };
  return { ...duel, sides, turn: duel.turn + 1, deadline: now + TURN_TIME };
}

/** One or both players left for good. */
export function forfeit(duel: Duel, left: [boolean, boolean]): Duel {
  if (duel.result || (!left[0] && !left[1])) return duel;
  const winner: Side | null = left[0] && left[1] ? null : left[0] ? 1 : 0;
  return { ...duel, result: { winner, reason: "left" } };
}
