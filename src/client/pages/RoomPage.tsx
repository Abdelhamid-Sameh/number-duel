import { useEffect, useRef, useState } from "react";
import type { ClientMessage, ErrorCode, RoomView } from "../../shared/protocol";
import { joinRoom } from "../api";
import { FIRST_SNAPSHOT, RoomConnection, type RoomSnapshot } from "../connection";
import { useText } from "../i18n";
import { navigate } from "../navigation";
import { DuelScreen } from "./DuelScreen";
import { Lobby } from "./Lobby";
import { TeamBoard } from "./TeamBoard";

export function RoomPage({ code }: { code: string }) {
  const text = useText();
  const [snapshot, setSnapshot] = useState<RoomSnapshot>(FIRST_SNAPSHOT);
  const connection = useRef<RoomConnection | null>(null);
  const leaveDialog = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const room = new RoomConnection(code, setSnapshot);
    connection.current = room;
    room.start();
    return () => room.stop();
  }, [code]);

  const send = (message: ClientMessage): void => {
    connection.current?.send(message);
  };
  const { status, view, error, clockOffset } = snapshot;

  if (status === "join") return <JoinForm code={code} onJoined={() => connection.current?.open()} />;
  if (status === "ended") return <Notice message={text.errors.roomEnded} />;
  if (status === "removed") return <Notice message={text.removed} />;
  if (status === "quota") return <Notice message={text.errors.quota} />;
  if (status === "replaced") {
    return (
      <main className="narrow">
        <p className="status">{text.replaced}</p>
        <button className="go" onClick={() => connection.current?.open()}>
          {text.useHere}
        </button>
      </main>
    );
  }
  if (!view) {
    return (
      <main className="narrow">
        <p className="status" role="status">
          {text.connecting}
        </p>
      </main>
    );
  }

  return (
    <main key={view.duel?.id ?? "lobby"} className="page">
      <p className="banner" role="alert">
        {status === "reconnecting" ? text.reconnecting : error ? text.errors[error] : ""}
      </p>
      <Screen code={code} view={view} online={status === "open"} clockOffset={clockOffset} send={send} />
      <button className="quiet" onClick={() => leaveDialog.current?.showModal()}>
        {text.leave}
      </button>
      <dialog ref={leaveDialog} aria-labelledby="leave-title">
        <h2 id="leave-title">{text.leaveQuestion}</h2>
        <p>{view.mode === "teams" ? text.leaveWarningTeams : text.leaveWarning}</p>
        <form method="dialog" className="row">
          <button className="go">{text.stay}</button>
          <button
            onClick={() => {
              send({ t: "leave" });
              navigate("/");
            }}
          >
            {text.leave}
          </button>
        </form>
      </dialog>
    </main>
  );
}

interface ScreenProps {
  code: string;
  view: RoomView;
  online: boolean;
  clockOffset: number;
  send: (message: ClientMessage) => void;
}

function Screen({ code, view, online, clockOffset, send }: ScreenProps) {
  if (view.phase === "lobby" || !view.duel) return <Lobby code={code} view={view} online={online} send={send} />;
  const duel = <DuelScreen view={view} duel={view.duel} online={online} clockOffset={clockOffset} send={send} />;
  if (!view.teams) return duel;
  const board = (
    <TeamBoard view={view} teams={view.teams} online={online} clockOffset={clockOffset} send={send} />
  );
  // While playing, the duel comes first. Afterwards the team matters more.
  return view.duel.result ? (
    <>
      {board}
      {duel}
    </>
  ) : (
    duel
  );
}

function Notice({ message }: { message: string }) {
  const text = useText();
  return (
    <main className="narrow">
      <p className="status" role="status">
        {message}
      </p>
      <button className="go" onClick={() => navigate("/")}>
        {text.home}
      </button>
    </main>
  );
}

/** Opening a link never joins by itself: chat apps open links to build previews. */
function JoinForm({ code, onJoined }: { code: string; onJoined: () => void }) {
  const text = useText();
  const [nickname, setNickname] = useState(() => localStorage.getItem("nickname") ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ErrorCode | null>(null);

  const join = async () => {
    setBusy(true);
    const result = await joinRoom(code, nickname);
    setBusy(false);
    if (!result.ok) {
      setError(result.error);
      return;
    }
    localStorage.setItem("nickname", nickname);
    onJoined();
  };

  return (
    <main className="narrow">
      <p className="status">{text.invited}</p>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          void join();
        }}
      >
        <label htmlFor="nickname">{text.nickname}</label>
        <input
          id="nickname"
          required
          autoComplete="nickname"
          value={nickname}
          onChange={(event) => setNickname(event.target.value)}
        />
        <p className="error" role="alert">
          {error ? text.errors[error] : ""}
        </p>
        <button className="go big" disabled={busy}>
          {busy ? text.working : text.join}
        </button>
      </form>
    </main>
  );
}
