import { useState } from "react";
import { normaliseCode } from "../../shared/names";
import { useText } from "../i18n";
import { navigate } from "../navigation";

export function Home({ badCode = false }: { badCode?: boolean }) {
  const text = useText();
  const [typed, setTyped] = useState("");
  const [wrong, setWrong] = useState(badCode);

  const join = () => {
    // A pasted link works too: the code is its last part.
    const code = normaliseCode(typed.trim().split("/").at(-1)!);
    if (code) navigate(`/r/${code}`);
    else setWrong(true);
  };

  return (
    <main className="narrow">
      <p className="status">{text.tagline}</p>
      <button className="go big" onClick={() => navigate("/solo")}>
        {text.playComputer}
      </button>
      <button className="big" onClick={() => navigate("/create")}>
        {text.createRoom}
      </button>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          join();
        }}
      >
        <label htmlFor="code">{text.joinWithCode}</label>
        <div className="row">
          <input
            id="code"
            className="code"
            dir="ltr"
            autoComplete="off"
            autoCapitalize="characters"
            spellCheck={false}
            aria-label={text.roomCode}
            aria-describedby="code-error"
            value={typed}
            onChange={(event) => {
              setTyped(event.target.value);
              setWrong(false);
            }}
          />
          <button>{text.join}</button>
        </div>
        <p id="code-error" className="error" role="alert">
          {wrong ? text.badCode : ""}
        </p>
      </form>
      <details>
        <summary>{text.howToPlay}</summary>
        <ul>
          {text.howTo.map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>
      </details>
    </main>
  );
}
