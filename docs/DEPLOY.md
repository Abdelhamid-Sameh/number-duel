# Deploying your own copy

This runs on Cloudflare's free plan. Past a daily limit the game stops until the next day; nothing is charged.

1. In the Cloudflare dashboard, create a Turnstile widget for your `number-duel.<account>.workers.dev` host.
2. Replace the **site key** in `.env.deploy` with yours (it is public, but works only for its own host). Local play and tests keep using the test key in `.env`.
3. `npx wrangler login`, then `npm run deploy`.
4. Set the secrets. Until the first one is set, nobody can create a room.
   ```
   npx wrangler secret put TURNSTILE_SECRET_KEY
   npx wrangler secret put CREATE_PASSCODE
   ```
   Keep `CREATE_PASSCODE` set at launch: only people who know it can create rooms. Joining never needs it.

Online play needs `localhost` or HTTPS, because the seat cookie is only sent over a secure connection. To test on phones, use the deployed address, not your computer's `http://192.168...` address.

To see hibernation on the real network, run `npx wrangler tail` during a duel and stay silent for 20 seconds. A new `room.wake` with your next guess proves it.

## Automatic deployment

CI checks every push. It deploys `main` only after you set, in the GitHub repository settings, the variable `CLOUDFLARE_DEPLOY=true` and the secrets `CLOUDFLARE_API_TOKEN` (narrowest permissions: edit Workers on this account) and `CLOUDFLARE_ACCOUNT_ID`.
