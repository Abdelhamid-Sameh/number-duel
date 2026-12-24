import { useState } from "react";
import type { ErrorCode, Mode } from "../../shared/protocol";
import type { Options } from "../../shared/rules";
import { createRoom } from "../api";
import { OptionsFields } from "../components/OptionsFields";
import { Turnstile } from "../components/Turnstile";
import { useText } from "../i18n";
import { navigate } from "../navigation";

export function Create() {
  const text = useText();
  const [mode, setMode] = useState<Mode>("1v1");
  const [options, setOptions] = useState<Options>({ digits: 4, duplicates: false });
  const [nickname, setNickname] = useState(() => localStorage.getItem("nickname") ?? "");
  const [passcode, setPasscode] = useState("");
  const [askPasscode, setAskPasscode] = useState(false);
  const [token, setToken] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ErrorCode | null>(null);

  const create = async () => {
    if (!token) return;
    setBusy(true);
    setError(null);
    const request = { mode, options, nickname, turnstile: token };
    const result = await createRoom(passcode ? { ...request, passcode } : request);
    if (result.ok) {
      localStorage.setItem("nickname", nickname);
      navigate(`/r/${result.data.code}`);
      return;
    }
    if (result.error === "passcode") setAskPasscode(true);
    setError(result.error);
    setBusy(false);
    // A bot-check token works only once, so get a fresh one for the next try.
    setToken(null);
    setAttempt((n) => n + 1);
  };

  return (
    <main className="narrow">
      <h2>{text.createRoom}</h2>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          void create();
        }}
      >
        <fieldset className="options">
          <legend>{text.mode}</legend>
          {(["1v1", "teams"] as const).map((m) => (
            <label key={m}>
              <input type="radio" name="mode" checked={mode === m} onChange={() => setMode(m)} />
              {m === "1v1" ? text.mode1v1 : text.modeTeams}
            </label>
          ))}
        </fieldset>
        {mode === "teams" && <p className="note">{text.teamsRule}</p>}
        <OptionsFields options={options} onChange={setOptions} />
        <label htmlFor="nickname">{text.nickname}</label>
        <input
          id="nickname"
          required
          autoComplete="nickname"
          value={nickname}
          onChange={(event) => setNickname(event.target.value)}
        />
        {askPasscode && (
          <>
            <label htmlFor="passcode">{text.passcode}</label>
            <input
              id="passcode"
              type="password"
              required
              value={passcode}
              onChange={(event) => setPasscode(event.target.value)}
            />
          </>
        )}
        <Turnstile
          key={attempt}
          language={text.language}
          onToken={setToken}
          onFail={() => setError("botCheck")}
        />
        <p className="error" role="alert">
          {error ? text.errors[error] : ""}
        </p>
        <button className="go big" disabled={busy || !token}>
          {busy || !token ? text.working : text.create}
        </button>
      </form>
    </main>
  );
}
