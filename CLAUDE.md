# Number duel: working rules

- Read `SPEC.md` first. If the spec and a request disagree, ask.
- Build only the current stage. Do not add features that are not in the spec.
- Rules live in `src/shared` as pure functions, with a test written alongside.
- Anything sent to a player goes through `viewFor`.
- Validate every message on the server, even if the client already did.
- Ask before adding a dependency, changing a security setting, deploying, or doing anything that could cost money.
- Check current Cloudflare documentation before using an API. Do not rely on memory.
- Keep the code simple and explicit, and explain TypeScript features that have no Java equivalent.
