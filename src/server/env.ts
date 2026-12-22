import type { Room } from "./room";

export interface Env {
  ROOMS: DurableObjectNamespace<Room>;
  // Optional on purpose: Cloudflare does not state whether the free plan includes this binding.
  // Without it, Turnstile and the limits inside Room still apply.
  CREATE_LIMITER?: RateLimit;
  JOIN_LIMITER?: RateLimit;
  SOCKET_LIMITER?: RateLimit;
  /** Set with `wrangler secret put`. Creating rooms fails if it is missing. */
  TURNSTILE_SECRET_KEY?: string;
  /** Friends-only switch. If set, creating a room needs it. */
  CREATE_PASSCODE?: string;
}
