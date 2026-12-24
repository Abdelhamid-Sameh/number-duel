// Every tunable setting from SPEC.md sections 3, 4.5, 6.4 and 11 lives here.
const SECOND = 1000;
const MINUTE = 60 * SECOND;

export const SECRET_TIME = 60 * SECOND;
export const TURN_TIME = 60 * SECOND;
export const TURN_LIMIT = 15;
export const GONE_AFTER = 2 * MINUTE;
export const MAX_MISSED = 3;

export const MAX_TEAM_SIZE = 5;
export const TEAM_BREAK = 10 * SECOND;
/** A win because the opponent left counts as this many guesses in the tie-break. */
export const FORFEIT_GUESSES = 7;

export const DELETE_FINISHED_AFTER = 15 * MINUTE;
export const DELETE_IDLE_LOBBY_AFTER = 30 * MINUTE;
export const DELETE_EMPTY_AFTER = 10 * MINUTE;
export const DELETE_ALWAYS_AFTER = 6 * 60 * MINUTE;

export const MAX_MESSAGE_BYTES = 1024;
export const MAX_MESSAGES_PER_SECOND = 10;
export const MAX_SOCKETS = 40;
export const MAX_BODY_BYTES = 4096;
export const COOKIE_MAX_AGE = 21600;
