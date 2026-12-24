# Number duel: implementation spec

Version 1, 22 December 2026. This is the source of truth for building the online version.

**How to use it:** put this file and `reference-game.html` in the root of an empty repository, then tell Claude Code: "Read SPEC.md. Build stage 1 only, then stop and show me how to test it." Build one stage at a time. Do not start a stage until the previous one meets its "Done when" list.

`reference-game.html` is the working single-player version. Take the scoring, the computer opponent, the digit board behaviour and the visual style from it.

---

## 1. What we are building

A number-guessing duel. Each player writes a secret number, and both try to crack the other's.

- Runs in any modern browser on phones, tablets, laptops and PCs. Installable as a PWA. No app stores.
- Four ways to play: against the computer, 1v1 by link, teams by link, and tournaments (private or public).
- No accounts. A player is a nickname plus a seat in one room.
- English and Arabic, with full right-to-left layout.
- Runs on Cloudflare's free plan. Nothing in the design may require a paid plan.
- All game data is temporary and deletes itself.

**Not in scope:** accounts, permanent statistics, rankings, chat, prizes or money, native apps, ads, third-party analytics.

---

## 2. Game rules

### 2.1 Options
Chosen by the host before the start, and the same for every duel in the room.

| Option | Values | Default |
|---|---|---|
| Digits | 4 or 5 | 4 |
| Duplicates | allowed or not | not allowed |

Digits are 0-9 and a leading zero is allowed. A number is always handled as a **string**, never as an integer. The duplicates option applies to secrets and guesses alike.

### 2.2 Scoring a guess
- `correct`: how many digits the guess shares with the secret, counting repeats only as often as they appear in both.
- `placed`: how many of those are also in the right position. So `placed <= correct`.

Required test cases:

| Secret | Guess | correct | placed |
|---|---|---|---|
| 1234 | 1243 | 4 | 2 |
| 1123 | 1111 | 2 | 2 |
| 1223 | 2212 | 3 | 1 |
| 0567 | 1234 | 0 | 0 |

### 2.3 A duel (two humans)
Every online mode is made of duels.

1. **Secret phase, 60 seconds.** Both players write a secret. If the time runs out, the server picks a random valid secret for that player and counts one missed deadline.
2. **Turns, 60 seconds each.** Both players guess **at the same time**. The turn resolves when both have guessed or time runs out. A player who does not guess loses that turn's guess and gets one missed deadline.
3. **Resolve.** Both results are revealed together. Until then, the opponent is told only "has guessed", never the guess.
4. **End.** If exactly one player cracked the number, they win. If both crack it in the same turn, it is a draw. After turn 15 with no winner, it is a draw.
5. Both secrets are revealed to the two players when the duel ends.

A guess cannot be changed once sent. Every duel uses **new secrets**, so nothing learned in one duel helps in another.

### 2.4 Leaving and disconnecting

| Event | Result |
|---|---|
| Connection drops | The seat is kept and the turn timer keeps running. The player can return on the same browser |
| Disconnected for 2 minutes without a break | The player has left for good |
| Player presses Leave and confirms | The player has left for good |
| 3 missed deadlines in a row | The player has left for good |
| Player has left during a duel | The opponent wins that duel |
| Both players in a duel have left | Nobody scores |
| The host leaves | The longest-present connected player becomes host |

"Left for good" is final for that room. No substitutes and no late joining once a game has started. The missed-deadline count goes back to 0 whenever the player acts in time.

---

## 3. Modes

### 3.1 Against the computer
- Runs **entirely in the browser** and works offline once installed. It never contacts the server.
- Keep the rules of `reference-game.html`: the player goes first, turns alternate, no timers, first to crack wins.
- The computer picks at random from every number that fits all its past results.
- The 5-digit game with duplicates checks 100,000 candidates. If this visibly freezes a low-end phone, move it to a Web Worker. Do not move it to the server.

### 3.2 1v1 room
Create a room, share the link, both press Ready, play one duel. A Rematch button starts another in the same room when both press it.

### 3.3 Team room
- Two teams, A and B, **1 to 5 players each. 5v5 is the absolute maximum.**
- Players choose a team in the lobby. The host can move players, shuffle, remove a player and lock the room.
- Start is disabled unless both teams are the same size and everyone is Ready.
- **Full round robin:** every player meets every opponent once. With team size `n` there are `n` rounds. In round `r` (from 0), `A[i]` plays `B[(i + r) % n]`, and all duels of a round run at the same time.
  - For 2v2: round 1 is A1-B1 and A2-B2, round 2 is A1-B2 and A2-B1.
- The next round starts 10 seconds after the last duel of the round ends.
- **Leavers:** the opponent wins every remaining duel against a player who has left. The game carries on with whoever remains.
- **The game ends early only when one team has nobody left.** The other team wins outright.
- **Winner:** the team with the most duel wins. Draws count for neither team.
- **Tie-break:** fewest total guesses, added up **over the duels that team won**. (Both players in a duel take the same number of turns, so counting all duels would always tie.) A win by forfeit counts as 7 guesses. Still equal means the game is a draw.
- Players can watch their **own teammates'** duels: guesses and results of both sides, never secrets, and never a guess that is still pending. They cannot watch while their own duel is running. Nobody can watch the other team's view.

### 3.4 Tournament
- Single elimination, 3 to 32 players, seeded at random when the host starts it.
- **Byes:** the bracket size is the next power of two at or above the player count. The missing places are byes in round 1, and no two byes meet.
- The next round starts 20 seconds after every duel of the round has ended.
- **A duel cannot end in a draw.** Replay with new secrets, up to 2 replays. If still level, the player with the lower total thinking time across those duels, measured by the server, advances. If that is equal too, the server picks at random and says so on screen.
- If both players of a duel have left, their next opponent gets a bye.
- Everyone can see the bracket. Players who are out can read finished duels, but not live ones, so they cannot feed hints to anyone.
- **Private:** joined by link or code only, never listed.
- **Public:** also listed on the home page until it starts or fills up.

---

## 4. Platform

### 4.1 Stack

| Part | Choice |
|---|---|
| Language | TypeScript, `strict` on, for browser and server |
| Frontend | React + Vite, plain CSS with variables, no UI library |
| Backend | One Cloudflare Worker, plain `fetch` handler, no framework |
| Live rooms | Durable Objects, SQLite-backed (the only kind on the free plan) |
| Realtime | WebSockets with the **Hibernation API** |
| Bot check | Cloudflare Turnstile, free plan |
| Tests | Vitest, `@cloudflare/vitest-pool-workers`, Playwright |

The site and API are one Worker on one origin, so there is no CORS. Runtime dependencies are `react`, `react-dom` and self-hosted font packages. Adding any other needs a stated reason.

The owner knows Java best and is less fluent in TypeScript. Prefer explicit types and simple functions, and avoid clever type tricks.

### 4.2 Layout

```
src/
  shared/      pure rules, no I/O: score, validate, duel, schedule, bracket, protocol types
  client/      React app: pages, components, i18n/en.ts, i18n/ar.ts, solver
  server/      index.ts (routes), room.ts (Durable Object), lobby.ts (stage 4)
test/          unit, room and browser tests
public/        icons, manifest, _headers
wrangler.jsonc
```

`src/shared` is pure: state plus event gives new state. It never reads the clock or random numbers itself. They are passed in, so every rule can be tested without a server.

### 4.3 One room, one Durable Object
A single `Room` class serves 1v1, teams and tournaments. **A mode is only a different way of scheduling duels**, so do not write three room classes. A full tournament is 32 connections and 16 live duels, which one object should handle comfortably.

Rules for `Room`:
- Accept sockets with `ctx.acceptWebSocket()`, not `ws.accept()`. Implement `webSocketMessage` and `webSocketClose`.
- **Memory is wiped when the object hibernates.** Save every change to SQLite before broadcasting it. Keep only a seat id in the socket's `serializeAttachment()`.
- Never use `setTimeout` or `setInterval`, because they block hibernation. Use the object's single alarm, always set to the earliest upcoming deadline. Change it only when that deadline changes.
- Alarms can run up to a minute late. So the client also sends `timeUp` when its countdown hits zero, and the server resolves the turn if **its own clock** says the deadline has passed. Both paths call the same function, which must be safe to run twice.
- An unknown room code must return 404 **without writing anything**. Create the tables only when a room is created, never in the constructor.

### 4.4 Storage
Three tables per room, using bound `?` parameters only:

- `room`: one row with mode, options, phase, host, round, creation time, last activity, locked flag
- `seats`: id, token hash, nickname, team, ready, joined time, disconnected time, missed deadlines, left flag
- `duels`: id, round, both seat ids, and one JSON column with secrets, guesses, pending guesses, turn, deadline and result

Avoid extra indexes, because each index update counts as another written row.

### 4.5 Deletion
Data exists only so that a refresh, a hibernation or a restart does not break a running game.

| Situation | Delete after |
|---|---|
| Game finished | 15 minutes (long enough to read results or rematch) |
| Lobby with no activity | 30 minutes |
| Nobody connected | 10 minutes |
| Any room | 6 hours, whatever is happening |

Delete with `ctx.storage.deleteAll()` and close all sockets. Use a compatibility date of 2026-02-24 or later, so that `deleteAll()` also removes the alarm. After deletion the link shows "This room has ended".

There is no central database and no history.

### 4.6 Free plan budget
Daily free limits, which reset at 00:00 UTC:

| Resource | Limit per day |
|---|---|
| Worker requests | 100,000 (static files are free and unlimited) |
| Durable Object requests | 100,000 (20 incoming socket messages count as 1) |
| Durable Object active time | 13,000 GB-s, about 28 hours at 128 MB |
| SQLite rows written | 100,000 |
| Worker CPU | 10 ms per request |

**Rows written should run out first.** Measured for stage 1 (`npm test` prints it): a 7-turn 1v1 writes 39 rows, 17 before turn 1 and then about 3 per turn (two guesses and one alarm change). That is about 2,500 1v1 games a day. A 15-turn duel writes about 62. Measured for stage 2 with 10 simulated players: a full 5v5 with 7-turn duels writes 701 rows (88 of them in the lobby) and receives 411 messages, so about 140 such games a day. The largest view sent to a player was 5 KB.

**Hibernation:** measured on 22 December 2026 in Cloudflare's local runtime (workerd), the room hibernates between turns while its alarm is pending. After 20 silent seconds in a turn, the next message rebuilt the object and the game carried on. Active time on the real network is **not yet measured**. Read it from the Cloudflare dashboard after the first deployed games.

Past a limit, requests fail and nothing is charged. Show "The game is full for today, please come back tomorrow" and keep the computer mode working. The paid plan has a $5 monthly minimum and must be switched on by hand. **Never enable it automatically.** Set up billing notifications before ever upgrading.

---

## 5. API and protocol

### 5.1 HTTP

| Route | Purpose |
|---|---|
| `POST /api/rooms` | Create a room. Body: mode, options, nickname, Turnstile token, passcode if required. Returns the code and sets the seat cookie |
| `POST /api/rooms/:code/join` | Join. Body: nickname (and Turnstile token for public tournaments). Sets the seat cookie |
| `GET /api/rooms/:code/ws` | WebSocket upgrade, needs the seat cookie |
| `GET /api/tournaments` | Public list, stage 4 only |

Page routes are `/`, `/solo`, `/create` and `/r/:code`. Opening `/r/:code` never joins by itself, because chat apps open links to build previews. The player must press Join.

### 5.2 Room codes
- 8 characters from `0123456789ABCDEFGHJKMNPQRSTVWXYZ` (no I, L, O, U), made with `crypto.getRandomValues`. That is 40 bits.
- The link and the typed code are the same thing. Accept lower case, spaces and dashes when typed.
- The code lets someone **ask to join**. It never proves who they are. The seat token does that.

### 5.3 WebSocket messages
JSON, at most 1 KB from client to server. One shared file defines the types.

```ts
type ClientMessage =
  | { t: "ready"; ready: boolean }
  | { t: "team"; team: "A" | "B" }
  | { t: "host"; action: "start" | "lock" | "unlock" | "shuffle" }
  | { t: "host"; action: "kick"; seat: string }
  | { t: "host"; action: "move"; seat: string; team: "A" | "B" }
  | { t: "secret"; duel: string; value: string }
  | { t: "guess"; duel: string; turn: number; value: string }
  | { t: "timeUp"; duel: string; turn: number }
  | { t: "watch"; duel: string | null }
  | { t: "rematch" }
  | { t: "leave" };

type ServerMessage =
  | { t: "state"; now: number; view: RoomView }   // full view for this one player
  | { t: "error"; code: ErrorCode };              // a code, translated in the client
```

- The server sends the **whole view** after every change. Views are small, so skip diffs: this makes reconnecting the same as connecting.
- `now` lets the client correct its countdown for a wrong device clock.
- `turn` in a guess rejects late or repeated messages.
- On a lost connection the client retries after 1, 2, 4 and 8 seconds, then every 10, and shows "Reconnecting".

### 5.4 The view function
One function, `viewFor(state, seatId)`, builds everything a player may see. **It is the only path from state to the network.** Build the output from an explicit list of allowed fields. Never copy the state and delete fields.

A view never contains: the opponent's secret before the duel ends, a pending guess of the opponent's, any token or token hash, or a live duel the player may not watch.

---

## 6. Security

**Main rule: the server decides everything and the browser is never trusted.**

### 6.1 What we protect
Secret numbers during a duel, each player's seat, fair results, the game being available, the free quota, and players from abusive content.

### 6.2 Threats and layered defences

| # | Threat | Defences |
|---|---|---|
| T1 | Reading the opponent's secret | Secrets stay on the server. Only `viewFor` sends data. Tests search every message for the secret. Secrets are never logged |
| T2 | Seeing a guess before the turn resolves | Pending guesses are withheld. Results are revealed together |
| T3 | Fake scores, out-of-turn or invalid moves | The server validates the format, options, phase, turn and seat, then does all scoring |
| T4 | Taking over a seat | 128-bit random token per seat in an `HttpOnly` cookie. Only its SHA-256 hash is stored. It is never in a URL |
| T5 | Acting as host | The role is checked on the server for every host action |
| T6 | Another website acting as the player | Exact `Origin` check on every POST and WebSocket upgrade, plus `SameSite=Strict` |
| T7 | Guessing room codes | 40-bit codes, rate limits, rooms that expire, host lock and kick, same reply for unknown and expired rooms |
| T8 | Script injection through nicknames | Nickname rules (6.4), React escaping, no `dangerouslySetInnerHTML`, strict CSP |
| T9 | Mass room creation | Turnstile checked on the server, rate limits, automatic deletion, optional passcode |
| T10 | Message flooding | 1 KB limit, 10 messages a second per socket, then close. One socket per seat. At most 40 sockets per room |
| T11 | Quitting or stalling to avoid losing | Deadlines on the server clock, then forfeit |
| T12 | A stolen account or poisoned package | Two-factor on GitHub and Cloudflare, few dependencies, lockfile, `npm ci`, Dependabot, `npm audit` in CI |
| T13 | Leaked keys | Secrets only in `wrangler secret`. `.dev.vars` is git-ignored. GitHub secret scanning on |
| T14 | Personal data exposure | Only a nickname is stored. No IP addresses stored or logged by our code. Room data is deleted automatically |
| T15 | Offensive nicknames in public | Filter, report button, host kick (stage 4) |

### 6.3 Accepted risks
- **Solvers.** A player can run a solver on another device, and we cannot detect it. So tournaments are for fun, with no prizes.
- **Quota attacks.** A determined attacker can use up the free daily quota. The game stops until 00:00 UTC, but costs nothing.
- **Teammates or friends sharing hints** outside the game.

### 6.4 Exact settings
- **Cookie:** `__Host-seat-<code>`, with `Secure; HttpOnly; SameSite=Strict; Path=/; Max-Age=21600`. Compare token hashes in constant time.
- **Nickname:** normalise to NFC, trim, 2 to 16 characters. Allow letters, combining marks and digits of any language, space, `_` and `-`. Reject control, invisible and direction-changing characters. Unique in the room, ignoring case. Render inside `<bdi>`.
- **Second socket for a seat:** the new one replaces the old one.
- **Rate limits:** start with 5 room creations and 20 joins a minute per IP address. Many mobile users may share one IP address, so keep limits generous and raise them if real players are blocked. Cloudflare's rate limiting binding counts per location and is approximate, so it is one layer and not the only one. The free plan accepted the binding when this was deployed on 24 December 2026. If it is ever unavailable, rely on Turnstile and the limits inside `Room`.
- **Friends-only switch:** if the secret `CREATE_PASSCODE` is set, creating a room needs it. Joining does not. Launch with it on.
- **Errors:** the client gets a short code only. No stack traces.
- **Logs:** event type and error code only. Never secrets, guesses, tokens, cookies, nicknames or full room codes.

Headers on all pages (`public/_headers`) and all Worker responses:

```
Content-Security-Policy: default-src 'none'; script-src 'self' https://challenges.cloudflare.com; frame-src https://challenges.cloudflare.com; style-src 'self'; img-src 'self' data:; font-src 'self'; media-src 'self'; connect-src 'self' wss://YOUR-HOST; manifest-src 'self'; worker-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'
Strict-Transport-Security: max-age=31536000
X-Content-Type-Options: nosniff
Referrer-Policy: same-origin
Permissions-Policy: camera=(), microphone=(), geolocation=()
```

API responses also send `Cache-Control: no-store`.

---

## 7. Interface

### 7.1 Screens
1. **Home:** Play the computer, Create a room, Join with a code, How to play, language switch, sound switch
2. **Create:** mode, digits, duplicates, nickname
3. **Lobby:** link with Copy and Share buttons, code, players, teams, Ready, host controls
4. **Duel:** number builder, digit board, both guess lists, countdown, opponent status
5. **Between rounds:** scores, next pairings, teammates' duels to watch
6. **Bracket** (tournaments)
7. **Results:** winner, all duels, tie-break if used, Rematch or New room

### 7.2 Number builder and digit board
Keep the behaviour of the reference game:
- Slots are filled by tapping a digit or typing. Backspace erases and Enter submits.
- **Keep** holds a digit in its slot for the next guess.
- Each digit 0-9 can be marked **In** (circled) or **Out** (crossed out) by the player.
- **The game must never help.** It never sets, suggests, checks or blocks a mark, and never warns that a guess contradicts earlier results.
- Marks stay on the player's device, in `sessionStorage`, and clear when a new duel starts. They are never sent to the server.

### 7.3 Look
Keep the school exercise book: squared paper, blue cover, blue pen for digits, red pen for secrets and crossings, handwritten numerals. Then polish it:
- Digits appear as if written, circles and crossings draw themselves, results are stamped in, the page turns between rounds.
- Short sounds for writing, submitting, results and winning. Off until the player turns them on.
- Animations last under 300 ms, use only `transform` and `opacity` (plus SVG strokes for pen marks), never delay input, and are off under `prefers-reduced-motion`.
- Light and dark versions, following the device.

### 7.4 Languages
- Two typed dictionaries, `en.ts` and `ar.ts`, with the same keys, so a missing translation fails the build. No library.
- Use the browser's language at first, then the player's choice.
- Set `lang` and `dir` on `<html>`. Use CSS logical properties (`margin-inline-start`, not `margin-left`).
- **Numbers always read left to right**, in Arabic too. Give the slots, guesses and codes `dir="ltr"`, or players will read positions backwards.
- Show digits as 0-9 in both languages, but accept ٠-٩ from the keyboard and convert them.
- Use `Intl.PluralRules` for counted words, since Arabic has six plural forms.
- Use a handwriting font that covers Arabic, and self-host all fonts.
- A native Arabic speaker reviews all Arabic text.

### 7.5 Accessibility and devices
- Works from 320 px wide to desktop. During a duel on a phone, the builder and Guess button are visible without scrolling.
- Touch targets of at least 44 px, full keyboard control, visible focus.
- Turn results and time warnings are announced to screen readers. Never rely on colour alone.
- Latest two versions of Chrome, Edge, Firefox, Safari and Samsung Internet.

---

## 8. Build stages

### Stage 1: computer mode and 1v1
Project setup, shared rules, solo mode, 1v1 rooms, reconnecting, timers, deletion, both languages, PWA, **every defence in section 6 except T15**, CI, deployment to `workers.dev`.

Done when:
- [x] Two phones on different networks finish a 1v1 from a shared link
- [x] Refreshing in the middle of a turn restores the game
- [x] Solo mode works in flight mode after the first visit
- [x] A test proves no message contains the opponent's secret or pending guess before it should
- [x] Forged moves are rejected: wrong seat, wrong turn, wrong length, forbidden duplicate, wrong origin, no cookie
- [x] A finished room's storage is empty after its deletion time
- [ ] Rows written and active time for one duel are measured, and section 4.6 is corrected
- [x] It is confirmed that the object hibernates between turns while an alarm is pending. If it does not, record the effect on active time

### Stage 2: teams
Teams, lobby controls, round robin, leavers, scoring, tie-break, watching teammates.

Done when:
- [x] For every size from 1 to 5, a test proves each player meets each opponent exactly once
- [x] A 2v2 finishes correctly when one player leaves in round 1
- [x] The game ends at once when one team is empty
- [x] A 5v5 with 10 simulated players finishes, and its quota use is recorded

If a 5v5 uses too much of the free quota, reduce the writes first. Lower the maximum team size only if that fails.

### Stage 3: private tournaments
Bracket, byes, replays, bracket screen.

Done when:
- [ ] Tests cover every player count from 3 to 32
- [ ] 32 simulated players finish a tournament with some leaving at random
- [ ] Every duel produces exactly one winner, unless both players left

### Stage 4: public tournaments
One `Lobby` Durable Object listing open public tournaments, Turnstile on joining, a nickname filter in English and Arabic (including Arabic written in Latin letters), a report button, and an owner-only way to close a tournament.

**Do not launch this stage without someone who will act on reports.** Before launch, review which privacy rules apply, since strangers and possibly children will take part.

---

## 9. Testing
- **Unit tests** for all of `src/shared`: scoring, validation, duel outcomes, schedule, tie-break, bracket.
- **Room tests** in the Workers test environment: joining, permissions, deadlines, reconnecting, forfeits, deletion, `viewFor`.
- **Browser tests** with two separate browser contexts: a full 1v1 in English on desktop, and one in Arabic at phone size.
- **CI on every push:** type check, lint, tests, `npm audit --omit=dev`, build. Deploy from `main` only when all pass, using a Cloudflare API token with the narrowest permissions that can deploy.

---

## 10. Working rules for Claude Code
Copy this section into `CLAUDE.md`.

- Read `SPEC.md` first. If the spec and a request disagree, ask.
- Build only the current stage. Do not add features that are not in the spec.
- Rules live in `src/shared` as pure functions, with a test written alongside.
- Anything sent to a player goes through `viewFor`.
- Validate every message on the server, even if the client already did.
- Ask before adding a dependency, changing a security setting, deploying, or doing anything that could cost money.
- Check current Cloudflare documentation before using an API. Do not rely on memory.
- Keep the code simple and explicit, and explain TypeScript features that have no Java equivalent.

---

## 11. Defaults chosen here
These were not discussed with the owner. Change them freely; keep them in one constants file.

| Setting | Value |
|---|---|
| Secret time, and turn time outside tournaments | 60 seconds |
| Turn limit | 15 |
| Gone for good after | 2 minutes disconnected, or 3 missed deadlines |
| Guesses counted for a forfeit win | 7 |
| Break between rounds | 10 seconds (teams), 20 seconds (tournaments) |
| Tournament draws | 2 replays, then least thinking time |
| Results kept for | 15 minutes |

**Still open:** the final name (check whether "Number duel" is taken) and whether to buy a domain.

---

## 12. Sources
Checked 22 December 2026. Limits change, so check again before launch.

- Durable Objects limits and pricing: https://developers.cloudflare.com/durable-objects/platform/pricing/
- WebSocket hibernation: https://developers.cloudflare.com/durable-objects/best-practices/websockets/
- SQLite storage and `deleteAll()`: https://developers.cloudflare.com/durable-objects/api/sqlite-storage-api/
- Workers limits: https://developers.cloudflare.com/workers/platform/limits/
- Rate limiting binding: https://developers.cloudflare.com/workers/runtime-apis/bindings/rate-limit/
- Turnstile plans: https://developers.cloudflare.com/turnstile/plans/
- Vite plugin, React SPA tutorial (not yet read): https://developers.cloudflare.com/workers/vite-plugin/tutorial/
