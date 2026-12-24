import type { ScoredGuess } from "../../shared/rules";
import { useText } from "../i18n";

export interface ListProps {
  title: string;
  /** Left out for a duel that is only watched: secrets are never shown there. */
  numberTitle?: string;
  secret?: string;
  guesses: (ScoredGuess | null)[];
}

export function GuessList({ title, numberTitle, secret, guesses }: ListProps) {
  const text = useText();
  return (
    <div>
      {secret !== undefined && (
        <>
          <p>{numberTitle}</p>
          <p className="secret num" dir="ltr">
            {secret}
          </p>
        </>
      )}
      <h2>{title}</h2>
      <ol>
        {guesses
          .map((g, i) => (
            <li key={i}>
              <span>{i + 1}.</span>
              {g ? (
                <>
                  <span className="num" dir="ltr">
                    {g.value}
                  </span>
                  <span className="stamp">{text.result(g.correct, g.placed)}</span>
                </>
              ) : (
                <span className="stamp">{text.noGuess}</span>
              )}
            </li>
          ))
          .reverse()}
      </ol>
    </div>
  );
}

interface Props {
  opponent: string;
  ownSecret: string;
  opponentSecret: string;
  ownGuesses: (ScoredGuess | null)[];
  opponentGuesses: (ScoredGuess | null)[];
}

export function GuessLists({ opponent, ownSecret, opponentSecret, ownGuesses, opponentGuesses }: Props) {
  const text = useText();
  return (
    <section className="logs">
      <GuessList
        title={text.yourGuesses}
        numberTitle={text.theirNumber(opponent)}
        secret={opponentSecret}
        guesses={ownGuesses}
      />
      <GuessList
        title={text.theirGuesses(opponent)}
        numberTitle={text.yourNumber}
        secret={ownSecret}
        guesses={opponentGuesses}
      />
    </section>
  );
}
