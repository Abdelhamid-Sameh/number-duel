import { useState } from "react";
import type { ClientMessage, RoomView } from "../../shared/protocol";
import { useText } from "../i18n";

interface Props {
  code: string;
  view: RoomView;
  online: boolean;
  send: (message: ClientMessage) => void;
}

export function Lobby({ code, view, online, send }: Props) {
  const text = useText();
  const [copied, setCopied] = useState(false);
  const link = `${location.origin}/r/${code}`;
  const isHost = view.host === view.you;
  const me = view.players.find((p) => p.id === view.you);

  const copy = async () => {
    await navigator.clipboard.writeText(link);
    setCopied(true);
  };
  const share = () => {
    // The promise fails when the player closes the share sheet. That is not an error.
    navigator.share({ title: text.title, text: text.shareText, url: link }).catch(() => undefined);
  };

  return (
    <div className="lobby">
      <section>
        <h2>{text.roomLink}</h2>
        <p className="code-large num" dir="ltr">
          {code.slice(0, 4)}-{code.slice(4)}
        </p>
        <p className="link" dir="ltr">
          {link}
        </p>
        <div className="row">
          <button className="go" onClick={() => void copy()}>
            <span role="status">{copied ? text.copied : text.copy}</span>
          </button>
          {"share" in navigator && <button onClick={share}>{text.share}</button>}
          {isHost && (
            <button disabled={!online} onClick={() => send({ t: "host", action: view.locked ? "unlock" : "lock" })}>
              {view.locked ? text.unlock : text.lock}
            </button>
          )}
        </div>
        <p className="note">
          {text.digitCount(view.options.digits)} · {view.options.duplicates ? text.duplicates : text.noDuplicates}
        </p>
      </section>
      <section>
        <h2>{text.players}</h2>
        <ul className="players">
          {view.players.map((p) => (
            <li key={p.id}>
              <span>
                <bdi>{p.nickname}</bdi>
                {p.id === view.you && ` (${text.you})`}
                {p.id === view.host && ` · ${text.host}`}
              </span>
              <span className={p.ready ? "ready" : ""}>
                {!p.connected ? text.offline : p.ready ? text.ready : text.notReady}
              </span>
              {isHost && p.id !== view.you && (
                <button disabled={!online} onClick={() => send({ t: "host", action: "kick", seat: p.id })}>
                  {text.remove}
                </button>
              )}
            </li>
          ))}
        </ul>
        <p className="note" role="status">
          {view.players.length < 2 ? text.waitingForPlayer : text.startsWhenReady}
        </p>
        <button className="go big" disabled={!online} onClick={() => send({ t: "ready", ready: !me?.ready })}>
          {me?.ready ? text.cancelReady : text.pressReady}
        </button>
      </section>
    </div>
  );
}
