# Number duel

Write a secret number. Crack your opponent's before they crack yours.

Number duel is a browser game for phones and computers, in English and Arabic, drawn like a school exercise book. It is a two-sided relative of Bulls and Cows and Mastermind. There are no accounts, no ads and no tracking.

![A game against the computer: number slots, the digit board, and both lists of guesses](docs/screenshot.png)

## How to play

Each player writes a secret number of 4 or 5 digits. It may start with 0. Repeated digits are off unless you allow them.

After every guess you learn two things:

- **Correct:** how many digits of your guess are in the secret.
- **Placed:** how many of those are also in the right position.

| Secret | Guess | Correct | Placed | Why |
|---|---|---|---|---|
| 1234 | 1243 | 4 | 2 | All four digits are there, but only 1 and 2 are in position |
| 1123 | 1111 | 2 | 2 | The secret has only two 1s, so only two count |
| 0567 | 1234 | 0 | 0 | Nothing matches, which rules out four digits at once |

The first player to guess the whole number wins.

To help you think, **Keep** holds a digit in place for your next guess, and you can mark each digit **In** or **Out**. The marks are your own notes. The game never checks them or gives hints.

### Ways to play

- **Against the computer:** you go first, then take turns with no time limit. Once the site has loaded, this works offline too.
- **Against a friend:** create a room and share its link. Both players guess at the same time, with 60 seconds per turn. If you both crack it in the same turn, or nobody has after 15 turns, it is a draw. Refreshing the page or losing the connection for a moment does not lose the game, but two minutes away does.

Team matches and tournaments are planned but not built yet.

## How it is built

TypeScript and React in the browser, and one Cloudflare Worker with a Durable Object per room. It is designed to run on Cloudflare's free plan. The server makes every decision, so a player's browser never receives the opponent's secret before the duel ends. Rooms delete themselves after the game.

The rules live in `src/shared`, the browser app in `src/client` and the server in `src/server`. [SPEC.md](SPEC.md) is the full design.

## Run it

You need **Node 24 or newer**.

```
npm ci
cp .dev.vars.example .dev.vars
npm run dev
```

Open http://localhost:5173. For a second player, use a private window: a normal second tab shares the first player's seat.

Online play needs `localhost` or HTTPS, because the seat cookie is only sent over a secure connection. A phone that opens your computer's `http://192.168...` address can load the page but not play online. Deploy to test on phones.

## Check it

```
npx playwright install chromium   # once
npm run check                     # types, lint, unit, room and browser tests
```

## Deploy it (free plan)

1. In the Cloudflare dashboard, create a Turnstile widget for your `number-duel.<account>.workers.dev` host.
2. Put its **site key** in `.env.local`: `VITE_TURNSTILE_SITE_KEY=...` (it is public).
3. `npx wrangler login`, then `npm run deploy`.
4. Set the secrets. Until the first one is set, nobody can create a room.
   ```
   npx wrangler secret put TURNSTILE_SECRET_KEY
   npx wrangler secret put CREATE_PASSCODE
   ```
   Keep `CREATE_PASSCODE` set at launch: only people who know it can create rooms. Joining never needs it.

If the deployment refuses the `ratelimits` block in `wrangler.jsonc`, delete the block. The code works without it.

To see hibernation on the real network, run `npx wrangler tail` during a duel and stay silent for 20 seconds. A new `room.wake` with your next guess proves it.

## Automatic deployment

CI checks every push. It deploys `main` only after you set, in the GitHub repository settings, the variables `CLOUDFLARE_DEPLOY=true` and `VITE_TURNSTILE_SITE_KEY`, and the secrets `CLOUDFLARE_API_TOKEN` (narrowest permissions: edit Workers on this account) and `CLOUDFLARE_ACCOUNT_ID`.

## Licence

[MIT](LICENSE)
