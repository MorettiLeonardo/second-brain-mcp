# Architecture

**Status:** Built and tested locally. Never deployed. What is still undecided is
under "Open decisions".

## Goal and decisions

A remote MCP server that gives approved AI clients access to the user's Markdown
notes.

**Decided by the user:**

- Hosted on **Cloudflare Workers**, replacing the earlier self-hosted plan.
- Built with **NestJS and TypeScript**, with Zod for runtime validation and the
  official MCP TypeScript SDK for protocol behavior.
- Notes are stored in **D1**, Cloudflare's SQLite database.
- Search is by keyword and **by meaning**. The user approved sending note text to
  Workers AI for it. It has to fit the Free plan, without a queue or a workflow.
- Login is **GitHub sign-in, restricted to the owner**.
- [YudiG12/second-brain-mcp](https://github.com/YudiG12/second-brain-mcp) is the
  feature and architecture reference. It uses a plain Worker without NestJS and
  keeps notes in Git, so it is adapted rather than copied.

**Chosen while building, for the user to confirm:**

- Notes have nested paths, such as `projects/acme.md`.
- Replacing a note requires the version that was last read, so an app can't
  overwrite a change it has not seen.
- Edit, move, and delete are included, because every change can be undone.
- Apps identify themselves with a metadata document on their own domain, which
  Claude and ChatGPT support. Open client registration is off.

Keep it small. Add Cloudflare products only when a feature needs them.

## Components

<img src="docs/architecture/v1.png" alt="Map of the whole system, explained part by part below." width="100%">

The [README](README.md#architecture) follows each flow step by step.

- **Entry point** (`src/index.ts`): creates the NestJS application once per
  isolate and routes requests. It answers only at `PUBLIC_URL`, which also
  refuses plain HTTP once deployed.
- **MCP** (`McpService`): `createMcpHandler` from the official SDK, stateless,
  with one server per request. It supports the 2026-07-28 protocol and the 2025
  versions. Tools validate, call `NotesService`, and return text.
- **Notes** (`NotesService`): all note operations and their SQL. It knows nothing
  about HTTP or MCP.
- **Meaning index** (`MeaningIndex`): keeps Vectorize up to date and searches it.
  `NotesService` merges its results with the keyword matches by position.
- **Auth** (`AuthController`): consent page, GitHub callback, and owner check.
  `@cloudflare/workers-oauth-provider` does the rest: tokens, discovery, PKCE,
  and tying each sign-in step to one browser.

## NestJS on Workers

Cloudflare documents Express on Workers but not NestJS. These constraints were
found by testing; breaking one usually shows up only at run time.

- **HTTP:** call `app.init()`, not `listen()`, and pass `app.getHttpServer()` to
  `httpServerHandler` from `cloudflare:node`. Needs the `nodejs_compat` flag.
- **Startup:** the application starts outside any request, where Workers allow
  no database, KV, or network access. Providers must not use them in
  constructors or lifecycle hooks.
- **Startup errors:** keep `abortOnError: false`. By default NestJS ends the
  process, which hides the error.
- **Optional packages:** the bundler fails on NestJS's optional imports, so
  `alias` in `wrangler.jsonc` points them at `src/empty.ts`.
- **Injection:** constructors need an explicit `@Inject(Token)`. The bundler does
  not emit the metadata NestJS uses to infer types. Without the token the
  application starts, but the dependency is `undefined`.

## Data and search

`migrations/0001_notes.sql` defines:

- `note_versions`: one row per version of a note. The server only adds rows, and
  only `npm run deleted -- erase` removes them. The newest row for a path is the
  note, and a row without content means it was deleted.
- `notes`: a view of the current notes.
- `notes_fts`: the keyword index, which ignores case and accents.
- `note_vectors` (`0002_note_vectors.sql`): how many vectors each version has in
  Vectorize.
- `revoked_access`: apps that were cut off.

Every change is one database transaction, so the note and the keyword index
succeed or fail together. A path can have each version only once, so when two apps change a
note at the same moment, the second one is refused.

Search by meaning is updated after the answer is sent, and every 15 minutes by a
Cron Trigger. The work left to do is the difference between `notes` and
`note_vectors`, so it needs no queue, and notes from before this feature are
added too. Rules to keep:

- A vector's ID is `<note_versions.id>-<passage>`, and nothing else is stored with
  it. Results always go through the `notes` view, which drops old versions.
- The `note_vectors` row is written before the vectors, so none is left behind.
- Row IDs can be reused after an erase, so `npm run deleted -- erase` refuses while
  the note still has vectors.
- Each run embeds at most 10 passages of one note, because of the CPU limit. A
  note with 100,000 characters has 56 passages and takes 6 runs.
- If Workers AI or Vectorize fails, saving and keyword search still work, and the
  app is told that the results are incomplete.

The model is `@cf/baai/bge-m3`, which is multilingual. Changing it means creating a
new Vectorize index and emptying `note_vectors`. The similarity limit in
`meaning-index.ts` is a guess that has not been tried on real notes.

The Free plan stores 5 million dimensions, about 4,800 passages. Beyond that, new
notes are only found by keyword.

Don't use triggers in migrations. Several people report that D1 rejects them when
a migration is applied to a deployed database, although they work locally
([issue](https://github.com/cloudflare/developer-platform/issues/113)).

Limits: 100,000 characters per note, 200 paths per list page, 50 search results,
and 1 MB per request. Paths ignore ASCII case, end in `.md`, and are always safe
file names, so notes can be exported as files.

## Authentication

1. The app opens `/authorize`. The server fetches the app's metadata document and
   refuses redirect addresses other than the owner's computer, Claude, and
   ChatGPT (`ALLOWED_REDIRECTS` in `src/auth/auth.controller.ts`).
2. A consent page shows the app's name, who published it, and where access goes.
3. GitHub confirms who is signing in. No permissions are requested, and the
   GitHub token is used once and dropped.
4. Only the owner's numeric GitHub ID gets a grant. Every MCP request checks that
   ID again, and that the app was not revoked. Revoked apps are listed in D1
   because KV takes a while to forget a deleted grant, and an app that renews its
   token in that time would bring it back.
5. Access tokens last 1 hour. An app that is not used for 30 days has to sign in
   again.

## Repository layout

```text
src/
  index.ts           # Worker entry point and routing
  app.module.ts
  config.ts          # Settings, validated at startup
  empty.ts           # Stands in for optional NestJS packages
  auth/              # Consent page, GitHub sign-in, owner check
  mcp/               # Tools
  notes/             # Note operations, path rules, SQL, search by meaning
  health/
migrations/          # D1 schema
scripts/             # Run locally; export notes; erase deleted ones; list and revoke access
test/                # Everything is tested through the running Worker
docs/architecture/   # The maps, and the scripts that draw them
docs/assets/         # The README's banner and overview
docs/decisions/
wrangler.jsonc
.dev.vars.example    # Placeholders only; never real secrets
```

The maps are drawn by `draw.py` and `draw_flows.py`, and the overview by
`docs/assets/build.py`. When the system changes, change them, run
`CHROME=<path to Chrome> docs/architecture/render.sh`, and look at every image.

## Measured

On 2026-12-23, on a development computer:

| What                             | Result | Limit on Workers Free |
| -------------------------------- | ------ | --------------------- |
| Bundle, uncompressed             | 4 MiB  | 64 MiB                |
| Startup                          | 0.23 s | 1 s                   |
| CPU, most requests               | 2–6 ms | 10 ms                 |
| CPU, search matching 1,000 notes | 10 ms  | 10 ms                 |

The CPU figures include the work of the local database, which is most of a search
and does not count on Cloudflare. Cloudflare's processors differ, so measure
again after deploying.

## Open decisions

1. **Cloudflare plan:** Free may be enough. It allows 10 ms of CPU per request
   and 1,000 KV writes per day (see "Known limits" in `SECURITY.md`). The CPU time
   has not been measured, with or without search by meaning.
2. **Backups:** how often to run the export, and where to keep it. D1 can also
   restore the database to any minute of the last 7 days on Free, or 30 on Paid.
3. **Clients:** Claude Code was tested against the local server. Claude on the
   web and ChatGPT can only be tested once it is deployed.
4. **Existing notes:** there is no import command yet.

Record a significant resolved decision here or in a short decision record under
`docs/decisions/`. Keep this document consistent with the implemented system.
