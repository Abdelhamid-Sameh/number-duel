# Number duel

[![CI](https://github.com/Abdelhamid-Sameh/number-duel/actions/workflows/ci.yml/badge.svg)](https://github.com/Abdelhamid-Sameh/number-duel/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

Write a secret number. Crack your opponent's before they crack yours.

**[Play it in your browser](https://number-duel.meowlana.workers.dev)** on a phone or computer, in English or Arabic. There is nothing to install and no account, and there are no ads or tracking.

![A game against the computer: number slots, digits marked In and Out, and both lists of guesses](docs/screenshot.png)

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

## Ways to play

- **Against the computer:** open to everyone. You go first, then take turns with no time limit. After your first visit it works offline too.
- **Against a friend:** create a room and share its link. Both players guess at the same time, with 60 seconds per turn. If you both crack it in the same turn, or nobody has after 15 turns, it is a draw. You can refresh the page or lose the connection for a moment without losing the game.
- **In teams:** two teams of 1 to 5 players. Everyone plays every opponent once, several duels at a time, and the team with the most wins takes the game. When your own duel is over you can follow your teammates.

Creating a room on the site above currently needs a passcode while the game is being tested. Joining a friend's room does not.

Tournaments are planned.

<details>
<summary>The Arabic version on a phone</summary>

<img src="docs/phone-arabic.png" width="320" alt="The same game in Arabic on a phone, laid out from right to left">

</details>

## How it works

- **The server decides everything.** Your browser never receives your opponent's secret or unfinished guess, so opening the developer tools reveals nothing. A test checks every message for leaks.
- **Nothing is kept.** The only personal detail stored is your nickname, and a room is deleted 15 minutes after its game ends.
- **It fits a free plan.** Each room is one Cloudflare Durable Object that sleeps between turns.

It is written in TypeScript, with React in the browser and a single Cloudflare Worker as the server.

| Folder | Contents |
|---|---|
| `src/shared` | The rules, as pure functions with no input or output |
| `src/client` | The browser app |
| `src/server` | The API and the rooms |
| `test` | Unit, room and browser tests |

[SPEC.md](SPEC.md) is the full design, including the security model.

## Run it yourself

You need [Node](https://nodejs.org) 24 or newer.

```
git clone https://github.com/Abdelhamid-Sameh/number-duel.git
cd number-duel
npm ci
cp .dev.vars.example .dev.vars
npm run dev
```

Open http://localhost:5173. To play both sides, open the room link in a private window: a normal second tab shares the first player's seat.

Run every check with:

```
npx playwright install chromium   # once
npm run check
```

To put your own copy online, see [docs/DEPLOY.md](docs/DEPLOY.md).

## Feedback

Found a bug or a mistake in a translation? Please [open an issue](https://github.com/Abdelhamid-Sameh/number-duel/issues).

## License

[MIT](LICENSE)
