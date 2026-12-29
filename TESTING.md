# Testing

Tests should verify observable behavior and protect user notes from accidental
loss or disclosure.

## Commands

```sh
npm test                           # everything
node --test test/notes.spec.ts     # one file
npm run typecheck
npm run build
```

`npm run typecheck` also regenerates `worker-configuration.d.ts`, which editors
need to understand `env`.

## How it works

The tests start the bundle that would be deployed, in the local Workers runtime,
with a temporary database. They use Node's test runner and Wrangler's test
harness, and talk to the server the way an app or a browser does. NestJS must be
tested there, because some mistakes only fail in the Workers runtime.

- `test/auth.spec.ts`: sign-in, token checks, revoked and expired access, other
  GitHub accounts, redirect addresses, and wrong settings.
- `test/notes.spec.ts`: every tool, through the official MCP client.
- `test/meaning.spec.ts`: search by meaning, its updates, and what happens when it
  fails.
- `test/scripts.spec.ts`: every script, on temporary local data.
- `test/cloudflare-ai.ts`: a stand-in for Workers AI and Vectorize, which have no
  local version. It can't tell how good the real search is.
- `test/support.ts`: the harness, a minimal browser, and stand-ins for GitHub and
  the connecting app. Any other outbound request fails the test.

## Expectations

- Add focused tests for behavior introduced or fixed, including meaningful
  boundary cases.
- Include negative tests for invalid tool arguments, missing notes, unsafe
  paths, and unauthenticated requests where applicable.
- Test conflicting overwrites and recovery of previous note versions.
- When a test guards against data loss or unauthorized access, break the code on
  purpose once and check that the test fails.
- Tests must not require production credentials, a live external service, or
  internet access. Never run them against the deployed server or real notes.
- Use deterministic fixtures and clean up temporary data even when a test
  fails.
- Do not assert on incidental implementation details when an observable
  behavior can be tested instead.

Run the smallest relevant test set, followed by the type-check and build for
application changes. Do not document commands that have not been verified, or say
so next to them.
