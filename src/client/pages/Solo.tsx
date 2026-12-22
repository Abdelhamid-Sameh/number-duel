import { useEffect, useState } from "react";
import { secureRandomInt } from "../../random";
import { candidates, randomNumber, score, type Options, type ScoredGuess } from "../../shared/rules";
import { GuessLists } from "../components/GuessLists";
import { NumberBuilder } from "../components/NumberBuilder";
import { OptionsFields } from "../components/OptionsFields";
import { useText, type Dictionary } from "../i18n";
import { play } from "../sound";

interface Game {
  id: string;
  options: Options;
  /** Empty until the player has written it. */
  mine: string;
  theirs: string;
  you: ScoredGuess[];
  computer: ScoredGuess[];
  turn: "you" | "computer";
  winner: "you" | "computer" | null;
}

const newGame = (options: Options): Game => ({
  id: crypto.randomUUID(),
  options,
  mine: "",
  theirs: "",
  you: [],
  computer: [],
  turn: "you",
  winner: null,
});

/** The computer sees only its own past guesses and their results, never the player's number. */
function computerGuess(options: Options, history: ScoredGuess[]): string {
  const list = candidates(options, history);
  return list[secureRandomInt(list.length)]!;
}

function statusOf(game: Game, text: Dictionary): string {
  if (!game.mine) return text.soloWrite;
  if (game.winner === "you") return text.soloWon(game.you.length);
  if (game.winner === "computer") return text.soloLost(game.computer.length);
  if (game.turn === "computer") return text.soloThinking;
  const last = game.computer.at(-1);
  return last ? text.soloTurn(last.value, last.correct, last.placed) : text.soloFirst;
}

/** Runs entirely in the browser and never contacts the server. */
export function Solo() {
  const text = useText();
  const [game, setGame] = useState<Game>(() => newGame({ digits: 4, duplicates: false }));
  const { options, mine, theirs, you, computer, turn, winner } = game;

  useEffect(() => {
    if (turn !== "computer") return;
    const timer = setTimeout(() => {
      const value = computerGuess(options, computer);
      play("result");
      setGame({
        ...game,
        computer: [...computer, { value, ...score(mine, value) }],
        turn: "you",
        winner: value === mine ? "computer" : null,
      });
    }, 900);
    return () => clearTimeout(timer);
  }, [game, turn, options, computer, mine]);

  const submit = (value: string) => {
    if (!mine) {
      setGame({ ...game, mine: value, theirs: randomNumber(options, secureRandomInt) });
      return;
    }
    const won = value === theirs;
    if (won) play("win");
    setGame({
      ...game,
      you: [...you, { value, ...score(theirs, value) }],
      turn: won ? "you" : "computer",
      winner: won ? "you" : null,
    });
  };

  return (
    <main key={game.id} className="page">
      <p className="status" role="status">
        {statusOf(game, text)}
      </p>
      <div className="duel">
        {winner ? (
          <section>
            <button className="go big" onClick={() => setGame(newGame(options))}>
              {text.playAgain}
            </button>
          </section>
        ) : (
          <div>
            {!mine && <OptionsFields options={options} onChange={(next) => setGame(newGame(next))} />}
            <NumberBuilder
              key={mine ? "guess" : "secret"}
              options={options}
              duelId={game.id}
              secret={!mine}
              submitLabel={mine ? text.guess : text.startGame}
              canSubmit={turn === "you"}
              onSubmit={submit}
              accepted={you.length}
            />
          </div>
        )}
        {mine && (
          <div>
            <GuessLists
              opponent={text.computer}
              ownSecret={mine}
              opponentSecret={winner ? theirs : "?".repeat(options.digits)}
              ownGuesses={you}
              opponentGuesses={computer}
            />
            {!winner && (
              <button className="quiet" onClick={() => setGame(newGame(options))}>
                {text.newGame}
              </button>
            )}
          </div>
        )}
      </div>
    </main>
  );
}
