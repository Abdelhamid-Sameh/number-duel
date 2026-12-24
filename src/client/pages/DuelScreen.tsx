import { useEffect } from "react";
import { TURN_LIMIT } from "../../shared/constants";
import type { ClientMessage, DuelView, RoomView } from "../../shared/protocol";
import { Countdown } from "../components/Countdown";
import { GuessLists } from "../components/GuessLists";
import { NumberBuilder } from "../components/NumberBuilder";
import { useText, type Dictionary } from "../i18n";
import { navigate } from "../navigation";
import { play } from "../sound";

interface Props {
  view: RoomView;
  duel: DuelView;
  online: boolean;
  clockOffset: number;
  send: (message: ClientMessage) => void;
}

/** What the player should do now. */
function instruction(duel: DuelView, name: string, text: Dictionary): string {
  if (duel.turn === 0) return duel.own.secret === null ? text.writeSecret(name) : text.secretSent(name);
  if (duel.own.pending !== null) return text.guessSent(duel.own.pending, name);
  const last = duel.own.guesses.at(-1);
  if (last === undefined) return text.makeGuess;
  return `${last ? text.lastTurn(last.correct, last.placed) : text.missedTurn} ${text.makeGuess}`;
}

function resultTexts(duel: DuelView, name: string, text: Dictionary): { title: string; detail: string } {
  const { outcome, reason } = duel.result!;
  const ownCount = duel.own.guesses.filter((g) => g !== null).length;
  const theirCount = duel.opponent.guesses.filter((g) => g !== null).length;
  if (outcome === "won") {
    return { title: text.won, detail: reason === "left" ? text.wonLeft(name) : text.wonCracked(ownCount) };
  }
  if (outcome === "lost") {
    return { title: text.lost, detail: reason === "left" ? text.lostLeft : text.lostCracked(name, theirCount) };
  }
  const details = { cracked: text.drawCracked, turnLimit: text.drawLimit(TURN_LIMIT), left: text.drawLeft };
  return { title: text.draw, detail: details[reason] };
}

export function DuelScreen({ view, duel, online, clockOffset, send }: Props) {
  const text = useText();
  const opponent = view.players.find((p) => p.id === duel.opponentSeat);
  const name = opponent?.nickname ?? "";
  const { own, result } = duel;
  const hidden = "?".repeat(view.options.digits);
  const finishedTurns = own.guesses.length;
  const won = result?.outcome === "won";

  useEffect(() => {
    if (won) play("win");
    else if (finishedTurns > 0) play("result");
  }, [finishedTurns, won]);

  const submit = (value: string) => {
    if (duel.turn === 0) send({ t: "secret", duel: duel.id, value });
    else send({ t: "guess", duel: duel.id, turn: duel.turn, value });
  };
  const waiting = duel.turn === 0 ? own.secret !== null : own.pending !== null;

  return (
    <>
      {result ? (
        <Result view={view} duel={duel} name={name} online={online} send={send} />
      ) : (
        <div>
          <div className="turnbar">
            {view.teams && <span>{text.round(view.teams.round, view.teams.rounds)}</span>}
            <span>{duel.turn > 0 && text.turn(duel.turn, TURN_LIMIT)}</span>
            <span>
              {!opponent?.connected
                ? text.opponentOffline(name)
                : duel.opponent.acted
                  ? text.opponentActed(name)
                  : text.opponentThinking(name)}
            </span>
            <Countdown
              deadline={duel.deadline}
              clockOffset={clockOffset}
              onTimeUp={() => send({ t: "timeUp", duel: duel.id, turn: duel.turn })}
            />
          </div>
          <p className="status" role="status">
            {instruction(duel, name, text)}
          </p>
        </div>
      )}
      <div className="duel">
        {!result && !(duel.turn === 0 && waiting) && (
          <NumberBuilder
            key={duel.turn === 0 ? "secret" : "guess"}
            options={view.options}
            duelId={duel.id}
            secret={duel.turn === 0}
            submitLabel={duel.turn === 0 ? text.lockSecret : text.guess}
            canSubmit={online && !waiting}
            onSubmit={submit}
            accepted={own.guesses.filter((g) => g !== null).length + (own.pending === null ? 0 : 1)}
          />
        )}
        {/* A duel against someone who had already left was never played: nothing to list. */}
        {duel.turn > 0 && (
          <GuessLists
            opponent={name}
            ownSecret={own.secret ?? hidden}
            opponentSecret={duel.opponent.secret ?? hidden}
            ownGuesses={own.guesses}
            opponentGuesses={duel.opponent.guesses}
          />
        )}
      </div>
    </>
  );
}

interface ResultProps {
  view: RoomView;
  duel: DuelView;
  name: string;
  online: boolean;
  send: (message: ClientMessage) => void;
}

function Result({ view, duel, name, online, send }: ResultProps) {
  const text = useText();
  const { title, detail } = resultTexts(duel, name, text);
  const me = view.players.find((p) => p.id === view.you);
  const opponent = view.players.find((p) => p.id === duel.opponentSeat);
  // In a team game the team board has these buttons.
  const isTeams = view.mode === "teams";
  const canRematch = !isTeams && !me?.left && !opponent?.left;
  return (
    <section>
      <div role="status">
        <p className={isTeams ? "status num" : "outcome num"}>
          <span className="stamp">{title}</span>
        </p>
        <p className="status">{detail}</p>
        {canRematch && me?.ready && <p>{text.rematchWaiting(name)}</p>}
        {canRematch && opponent?.ready && <p>{text.rematchOffered(name)}</p>}
      </div>
      {!isTeams && <div className="row">
        {canRematch && (
          <button className="go" disabled={!online || me?.ready} onClick={() => send({ t: "rematch" })}>
            {text.rematch}
          </button>
        )}
        <button onClick={() => navigate("/create")}>{text.newRoom}</button>
      </div>}
    </section>
  );
}
