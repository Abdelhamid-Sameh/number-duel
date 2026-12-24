// Rules that exist only in team games: who meets whom, and who won.
import { FORFEIT_GUESSES } from "./constants";
import type { Duel } from "./duel";

export type Team = "A" | "B";

/**
 * Who meets in one round (counted from 0). Player i of team A meets player (i + round) % size of team B,
 * so after `size` rounds everyone has met every opponent exactly once.
 */
export function pairings(teamA: string[], teamB: string[], round: number): [string, string][] {
  return teamA.map((seat, i) => [seat, teamB[(i + round) % teamB.length]!]);
}

export interface TeamResult {
  winner: Team | null;
  /** "left": a team had nobody left. "tieBreak": equal wins, decided by the number of guesses. */
  reason: "wins" | "tieBreak" | "equal" | "left";
}

export interface TeamScore {
  wins: number;
  /** Guesses used in the duels this team WON. Both players of a duel take equally many turns. */
  guesses: number;
}

/** In a team game seat 0 of every duel belongs to team A and seat 1 to team B. */
export function teamScore(duels: Duel[], team: Team): TeamScore {
  const won = duels.filter((d) => d.result?.winner === (team === "A" ? 0 : 1));
  const guesses = won.map((d) => (d.result!.reason === "left" ? FORFEIT_GUESSES : d.turn));
  return { wins: won.length, guesses: guesses.reduce((sum, n) => sum + n, 0) };
}

export function resultByScore(duels: Duel[]): TeamResult {
  const a = teamScore(duels, "A");
  const b = teamScore(duels, "B");
  if (a.wins !== b.wins) return { winner: a.wins > b.wins ? "A" : "B", reason: "wins" };
  if (a.guesses !== b.guesses) return { winner: a.guesses < b.guesses ? "A" : "B", reason: "tieBreak" };
  return { winner: null, reason: "equal" };
}
