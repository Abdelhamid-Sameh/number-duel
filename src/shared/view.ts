import { hasActed, type Side } from "./duel";
import type { DuelView, RoomView } from "./protocol";
import { sideOf, type RoomState } from "./room";

/**
 * Builds everything one player may see. This is the ONLY path from room state to the network.
 * Every field is listed by hand. Never copy the state and delete fields: a new secret field would leak.
 */
export function viewFor(state: RoomState, seatId: string): RoomView {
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
      ready: s.ready,
      connected: s.disconnectedAt === null,
      left: s.left,
    })),
    duel: duelViewFor(state, seatId),
  };
}

function duelViewFor(state: RoomState, seatId: string): DuelView | null {
  const duel = state.duel;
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
