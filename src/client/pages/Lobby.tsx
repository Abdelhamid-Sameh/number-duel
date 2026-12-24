import { useState } from "react";
import type { ClientMessage, PlayerView, RoomView } from "../../shared/protocol";
import { useText, type Dictionary } from "../i18n";

interface Props {
  code: string;
  view: RoomView;
  online: boolean;
  send: (message: ClientMessage) => void;
}

/** Only decides whether the button is enabled. The server checks again. */
function teamsReady(view: RoomView): boolean {
  const a = view.players.filter((p) => p.team === "A").length;
  return a > 0 && a * 2 === view.players.length && view.players.every((p) => p.ready);
}

function lobbyStatus(view: RoomView, isHost: boolean, text: Dictionary): string {
  if (view.players.length < 2) return text.waitingForPlayer;
  if (view.mode === "1v1") return text.startsWhenReady;
  if (!teamsReady(view)) return text.startNeeds;
  return isHost ? text.hostCanStart : text.waitingForHost;
}

interface PlayerListProps {
  view: RoomView;
  players: PlayerView[];
  online: boolean;
  send: (message: ClientMessage) => void;
}

function PlayerList({ view, players, online, send }: PlayerListProps) {
  const text = useText();
  const isHost = view.host === view.you;
  return (
    <ul className="players">
      {players.map((p) => {
        const isMe = p.id === view.you;
        const otherTeam = p.team === "A" ? "B" : "A";
        return (
          <li key={p.id}>
            <span>
              <bdi>{p.nickname}</bdi>
              {isMe && ` (${text.you})`}
              {p.id === view.host && ` · ${text.host}`}
            </span>
            <span className={p.ready ? "ready" : ""}>
              {!p.connected ? text.offline : p.ready ? text.ready : text.notReady}
            </span>
            {(isHost || (isMe && p.team)) && (
              <span className="row">
                {p.team && (
                  <button
                    disabled={!online}
                    aria-label={isMe ? text.switchTeam : text.switchTeamOf(p.nickname)}
                    onClick={() =>
                      send(
                        isMe
                          ? { t: "team", team: otherTeam }
                          : { t: "host", action: "move", seat: p.id, team: otherTeam },
                      )
                    }
                  >
                    {text.switchTeam}
                  </button>
                )}
                {isHost && !isMe && (
                  <button
                    disabled={!online}
                    aria-label={text.removePlayer(p.nickname)}
                    onClick={() => send({ t: "host", action: "kick", seat: p.id })}
                  >
                    {text.remove}
                  </button>
                )}
              </span>
            )}
          </li>
        );
      })}
    </ul>
  );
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
        {view.mode === "teams" ? (
          (["A", "B"] as const).map((team) => (
            <div key={team}>
              <h3>{team === "A" ? text.teamA : text.teamB}</h3>
              <PlayerList view={view} players={view.players.filter((p) => p.team === team)} online={online} send={send} />
            </div>
          ))
        ) : (
          <PlayerList view={view} players={view.players} online={online} send={send} />
        )}
        <p className="note" role="status">
          {lobbyStatus(view, isHost, text)}
        </p>
        <button className="go big" disabled={!online} onClick={() => send({ t: "ready", ready: !me?.ready })}>
          {me?.ready ? text.cancelReady : text.pressReady}
        </button>
        {view.mode === "teams" && isHost && (
          <div className="row">
            <button
              className="go"
              disabled={!online || !teamsReady(view)}
              onClick={() => send({ t: "host", action: "start" })}
            >
              {text.start}
            </button>
            <button disabled={!online} onClick={() => send({ t: "host", action: "shuffle" })}>
              {text.shuffle}
            </button>
          </div>
        )}
      </section>
    </div>
  );
}
