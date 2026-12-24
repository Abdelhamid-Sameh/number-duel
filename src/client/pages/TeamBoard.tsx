import type { ClientMessage, DuelSummary, RoomView, TeamsView, WatchedDuelView } from "../../shared/protocol";
import { Countdown } from "../components/Countdown";
import { GuessList } from "../components/GuessLists";
import { useText, type Dictionary } from "../i18n";
import { navigate } from "../navigation";

interface Props {
  view: RoomView;
  teams: TeamsView;
  online: boolean;
  clockOffset: number;
  send: (message: ClientMessage) => void;
}

/** Shown to players whose own duel is over: score, pairings, teammates to watch, and the final result. */
export function TeamBoard({ view, teams, online, clockOffset, send }: Props) {
  const text = useText();
  const nameOf = (seat: string): string => view.players.find((p) => p.id === seat)?.nickname ?? "";
  const me = view.players.find((p) => p.id === view.you);
  const { result, watching } = teams;
  // During the game only this round matters. The results show every duel.
  const shown = teams.duels.filter((d) => result || d.round === teams.round);
  const rounds = [...new Set(shown.map((d) => d.round))].sort((a, b) => a - b);

  return (
    <section className="team-board">
      {result && <TeamOutcome view={view} teams={teams} online={online} send={send} />}
      <h2>{text.score}</h2>
      <div className="score">
        {(["A", "B"] as const).map((team) => (
          <p key={team}>
            <span>
              {team === "A" ? text.teamA : text.teamB}
              {me?.team === team && ` (${text.yourTeam})`}
            </span>
            <span className="num">{teams.score[team].wins}</span>
          </p>
        ))}
      </div>

      {!result && teams.nextRoundAt === null && (
        <p className="status" role="status">
          {text.waitingForDuels}
        </p>
      )}
      {teams.nextRoundAt !== null && (
        <div>
          <div className="turnbar">
            <h2>{text.nextRoundIn}</h2>
            <Countdown
              deadline={teams.nextRoundAt}
              clockOffset={clockOffset}
              onTimeUp={() => send({ t: "timeUp", duel: teams.duels[0]!.id, turn: 0 })}
            />
          </div>
          <ul className="players">
            {teams.nextPairings.map(([a, b]) => (
              <li key={a}>
                <Pair a={nameOf(a)} b={nameOf(b)} />
              </li>
            ))}
          </ul>
        </div>
      )}

      {rounds.map((round) => (
        <div key={round}>
          <h2>{text.round(round, teams.rounds)}</h2>
          <ul className="players">
            {shown
              .filter((d) => d.round === round)
              .map((d) => (
                <li key={d.id}>
                  <Pair a={nameOf(d.seats[0])} b={nameOf(d.seats[1])} />
                  <span>{describe(d, nameOf, text)}</span>
                  {!me?.left && !d.seats.includes(view.you) && (
                    <button
                      disabled={!online}
                      aria-pressed={watching?.id === d.id}
                      aria-label={watching?.id === d.id ? text.stopWatching : text.watchDuel(nameOf(d.seats[0]), nameOf(d.seats[1]))}
                      onClick={() => send({ t: "watch", duel: watching?.id === d.id ? null : d.id })}
                    >
                      {watching?.id === d.id ? text.stopWatching : text.watch}
                    </button>
                  )}
                  {watching?.id === d.id && <WatchedDuel duel={watching} nameOf={nameOf} />}
                </li>
              ))}
          </ul>
        </div>
      ))}
    </section>
  );
}

function Pair({ a, b }: { a: string; b: string }) {
  return (
    <span>
      <bdi>{a}</bdi> – <bdi>{b}</bdi>
    </span>
  );
}

function describe(duel: DuelSummary, nameOf: (seat: string) => string, text: Dictionary): string {
  if (!duel.result) return text.duelRunning;
  const { winner, reason, turns } = duel.result;
  if (winner === null) return reason === "left" ? text.duelBothLeft : text.duelDraw;
  return reason === "left" ? text.duelForfeit(nameOf(winner)) : text.duelWon(nameOf(winner), turns);
}

function WatchedDuel({ duel, nameOf }: { duel: WatchedDuelView; nameOf: (seat: string) => string }) {
  const text = useText();
  return (
    <div className="logs watched">
      {duel.sides.map((side) => (
        <GuessList key={side.seat} title={text.theirGuesses(nameOf(side.seat))} guesses={side.guesses} />
      ))}
    </div>
  );
}

function TeamOutcome({ view, teams, online, send }: Omit<Props, "clockOffset">) {
  const text = useText();
  const { winner, reason } = teams.result!;
  const me = view.players.find((p) => p.id === view.you);
  const canRematch = !view.players.some((p) => p.left);
  const details = {
    wins: text.teamByWins,
    tieBreak: text.teamByTieBreak(teams.score.A.guesses, teams.score.B.guesses),
    equal: text.teamByNothing(teams.score.A.guesses),
    left: winner ? text.teamByLeft : text.teamAllLeft,
  };
  return (
    <div>
      <div role="status">
        <p className="outcome num">
          <span className="stamp">
            {winner ? text.teamWon(winner === "A" ? text.teamA : text.teamB) : text.teamsEqual}
          </span>
        </p>
        {winner && <p className="status">{winner === me?.team ? text.yourTeamWon : text.yourTeamLost}</p>}
        <p>{details[reason]}</p>
        {canRematch && (
          <p>{text.rematchCount(view.players.filter((p) => p.ready).length, view.players.length)}</p>
        )}
      </div>
      <div className="row">
        {canRematch && (
          <button className="go" disabled={!online || me?.ready} onClick={() => send({ t: "rematch" })}>
            {text.rematch}
          </button>
        )}
        <button onClick={() => navigate("/create")}>{text.newRoom}</button>
      </div>
    </div>
  );
}
