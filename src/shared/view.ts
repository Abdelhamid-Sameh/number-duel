import { hasActed, type Side } from "./duel";
import type { DuelView, RoomView, TeamsView, WatchedDuelView, WatchedSideView } from "./protocol";
import { canWatch, duelOf, lineup, pairsOfRound, sideOf, type RoomState } from "./room";
import { teamScore } from "./teams";

/**
 * Builds everything one player may see. This is the ONLY path from room state to the network.
 * Every field is listed by hand. Never copy the state and delete fields: a new secret field would leak.
 *
 * `watching` is the teammate's duel this player asked to follow. It is checked again here every time,
 * because the answer changes as soon as the player's own next duel starts.
 */
export function viewFor(state: RoomState, seatId: string, watching: string | null = null): RoomView {
  const { room, seats } = state;
  return {
    mode: room.mode,
    options: { digits: room.options.digits, duplicates: room.options.duplicates },
    phase: room.phase,
    locked: room.locked,
    you: seatId,
    host: room.host,
    players: seats.map((s) => ({
      id: s.id,
      nickname: s.nickname,
      team: s.team,
      ready: s.ready,
      connected: s.disconnectedAt === null,
      left: s.left,
    })),
    duel: duelViewFor(state, seatId),
    teams: room.mode === "teams" ? teamsViewFor(state, seatId, watching) : null,
  };
}

function duelViewFor(state: RoomState, seatId: string): DuelView | null {
  const duel = duelOf(state, seatId);
  const side = duel && sideOf(duel, seatId);
  if (!duel || side === null) return null;
  const otherSide: Side = side === 0 ? 1 : 0;
  const own = duel.sides[side];
  const other = duel.sides[otherSide];
  const result = duel.result;
  return {
    id: duel.id,
    turn: duel.turn,
    deadline: duel.deadline,
    own: { secret: own.secret, pending: own.pending, guesses: own.guesses },
    opponent: {
      secret: result ? other.secret : null,
      acted: hasActed(duel, otherSide),
      guesses: other.guesses,
    },
    opponentSeat: duel.seats[otherSide],
    result: result && {
      outcome: result.winner === null ? "draw" : result.winner === side ? "won" : "lost",
      reason: result.reason,
    },
  };
}

function teamsViewFor(state: RoomState, seatId: string, watching: string | null): TeamsView {
  const { room, duels } = state;
  return {
    round: room.round,
    rounds: lineup(state, "A").length,
    nextRoundAt: room.nextRoundAt,
    nextPairings: room.nextRoundAt === null ? [] : pairsOfRound(state, room.round + 1),
    duels: duels.map((d) => ({
      id: d.id,
      round: d.round,
      seats: d.seats,
      result: d.result && {
        winner: d.result.winner === null ? null : d.seats[d.result.winner],
        reason: d.result.reason,
        turns: d.turn,
      },
    })),
    score: { A: teamScore(duels, "A"), B: teamScore(duels, "B") },
    result: room.result && { winner: room.result.winner, reason: room.result.reason },
    watching: watching !== null && canWatch(state, seatId, watching) ? watchedViewFor(state, watching) : null,
  };
}

/** Finished guesses and results of both sides. Secrets are not included, not even after the duel. */
function watchedViewFor(state: RoomState, duelId: string): WatchedDuelView {
  const duel = state.duels.find((d) => d.id === duelId)!;
  const side = (i: Side): WatchedSideView => ({
    seat: duel.seats[i],
    acted: hasActed(duel, i),
    guesses: duel.sides[i].guesses,
  });
  return { id: duel.id, turn: duel.turn, sides: [side(0), side(1)] };
}
