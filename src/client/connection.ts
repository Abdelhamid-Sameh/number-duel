import {
  CLOSE_ENDED,
  CLOSE_REMOVED,
  CLOSE_REPLACED,
  type ClientMessage,
  type ErrorCode,
  type RoomView,
  type ServerMessage,
} from "../shared/protocol";
import { checkRoom } from "./api";

export type RoomStatus =
  | "connecting"
  | "join"
  | "open"
  | "reconnecting"
  | "ended"
  | "replaced"
  | "removed"
  | "quota";

export interface RoomSnapshot {
  status: RoomStatus;
  view: RoomView | null;
  /** Server clock minus device clock, so a wrong device clock does not matter. */
  clockOffset: number;
  error: ErrorCode | null;
}

export const FIRST_SNAPSHOT: RoomSnapshot = { status: "connecting", view: null, clockOffset: 0, error: null };

const RETRY_SECONDS = [1, 2, 4, 8, 10];
/** The server answers every message. Silence for this long means the connection is dead. */
const ANSWER_TIMEOUT = 5000;

/** Keeps one room connected, whatever the network does. */
export class RoomConnection {
  private snapshot = FIRST_SNAPSHOT;
  private socket: WebSocket | null = null;
  private retries = 0;
  private retryTimer: number | undefined;
  private answerTimer: number | undefined;
  private stopped = false;

  constructor(
    private readonly code: string,
    private readonly onChange: (snapshot: RoomSnapshot) => void,
  ) {}

  start(): void {
    window.addEventListener("offline", this.lost);
    window.addEventListener("online", this.retryNow);
    document.addEventListener("visibilitychange", this.retryNow);
    void this.diagnose();
  }

  stop(): void {
    this.stopped = true;
    window.removeEventListener("offline", this.lost);
    window.removeEventListener("online", this.retryNow);
    document.removeEventListener("visibilitychange", this.retryNow);
    this.closeSocket();
    clearTimeout(this.retryTimer);
  }

  /** Returns false if there is no working connection, so the caller can keep the player's input. */
  send(message: ClientMessage): boolean {
    if (this.socket?.readyState !== WebSocket.OPEN) return false;
    this.socket.send(JSON.stringify(message));
    clearTimeout(this.answerTimer);
    this.answerTimer = window.setTimeout(this.lost, ANSWER_TIMEOUT);
    this.update({ error: null });
    return true;
  }

  open(): void {
    this.closeSocket();
    const url = `${location.origin.replace(/^http/, "ws")}/api/rooms/${this.code}/ws`;
    const socket = new WebSocket(url);
    this.socket = socket;
    this.answerTimer = window.setTimeout(this.lost, 2 * ANSWER_TIMEOUT);
    socket.onmessage = (event) => {
      clearTimeout(this.answerTimer);
      this.receive(JSON.parse(event.data as string) as ServerMessage);
    };
    socket.onclose = (event) => {
      this.closeSocket();
      if (event.code === CLOSE_REPLACED) this.update({ status: "replaced" });
      else if (event.code === CLOSE_REMOVED) this.update({ status: "removed" });
      else if (event.code === CLOSE_ENDED) this.update({ status: "ended" });
      else void this.diagnose();
    };
  }

  private receive(message: ServerMessage): void {
    if (message.t === "error") {
      this.update({ error: message.code });
      return;
    }
    this.retries = 0;
    this.update({ status: "open", view: message.view, clockOffset: message.now - Date.now(), error: null });
  }

  /** Asks the server whether it is worth connecting, and does so. */
  private async diagnose(): Promise<void> {
    if (this.snapshot.view) this.update({ status: "reconnecting" });
    const result = await checkRoom(this.code);
    if (this.stopped || this.socket) return;
    if (result.ok) {
      // The room is fine. After a failed attempt wait a little, so a flapping socket does not spin.
      if (this.retries === 0) {
        this.retries = 1;
        this.open();
      } else this.scheduleRetry();
    } else if (result.error === "roomEnded") this.update({ status: "ended" });
    else if (result.error === "noSeat") this.update({ status: "join" });
    else if (result.error === "quota") this.update({ status: "quota" });
    else this.scheduleRetry();
  }

  private scheduleRetry(): void {
    const seconds = RETRY_SECONDS[Math.min(this.retries, RETRY_SECONDS.length - 1)]!;
    this.retries++;
    this.update({ status: this.snapshot.view ? "reconnecting" : "connecting" });
    clearTimeout(this.retryTimer);
    this.retryTimer = window.setTimeout(() => this.open(), seconds * 1000);
  }

  private readonly lost = (): void => {
    if (!this.socket) return;
    this.closeSocket();
    this.scheduleRetry();
  };

  private readonly retryNow = (): void => {
    if (this.snapshot.status !== "reconnecting" || this.socket || document.hidden) return;
    clearTimeout(this.retryTimer);
    this.open();
  };

  /** Drops the socket without waiting: closing a dead connection can take a minute. */
  private closeSocket(): void {
    clearTimeout(this.answerTimer);
    if (!this.socket) return;
    this.socket.onmessage = null;
    this.socket.onclose = null;
    this.socket.close();
    this.socket = null;
  }

  private update(change: Partial<RoomSnapshot>): void {
    this.snapshot = { ...this.snapshot, ...change };
    if (!this.stopped) this.onChange(this.snapshot);
  }
}
