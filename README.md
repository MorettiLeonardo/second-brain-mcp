<img src="docs/assets/banner.png" alt="Second Brain MCP. Your notes, inside Claude and ChatGPT. Only you can sign in." width="100%">

# Second Brain MCP

Your Markdown notes, available to Claude, ChatGPT and other AI apps through a
server that only you can sign in to. It runs on Cloudflare Workers and is built
with NestJS and TypeScript.

Connected apps can search by keyword or by meaning, list, read, write, edit, move
and delete notes. Every
change keeps the previous version, so an overwritten or deleted note can be
brought back.

<img src="docs/assets/hld-light.png" alt="Claude and ChatGPT, and you when you sign in, reach one Worker on Cloudflare. The Worker uses D1 for your notes, KV for who has access, and GitHub to know who you are." width="720">

**Status:** works on your computer. It has not been deployed yet.

[Run it](#run-it-on-your-computer) · [Deploy](#deploy) ·
[Look after your notes](#look-after-your-notes) · [Architecture](#architecture) ·
[Develop](#develop)

## Run it on your computer

You need Node.js 24 or later and a GitHub account.

1. [Create a GitHub OAuth app](https://github.com/settings/developers) with the
   homepage `http://localhost:8787` and the callback URL
   `http://localhost:8787/callback`. Generate a client secret for it.
2. Install the project and create your settings file. The comments in
   `.dev.vars` explain each value.

   ```sh
   npm ci
   cp .dev.vars.example .dev.vars
   ```

3. Start the server. The first time, it asks before creating the tables; answer
   yes.

   ```sh
   npm run dev
   ```

4. In another terminal, connect Claude Code:

   ```sh
   claude mcp add --transport http second-brain http://localhost:8787/mcp
   claude mcp login second-brain
   ```

Search is by keyword only here. Search by meaning uses Workers AI and Vectorize,
which only exist at Cloudflare, so `npm run dev` leaves them out and your local
notes stay on your computer.

These notes live in `.wrangler/`. Deleting that folder deletes them. Claude on
the web and ChatGPT can't reach your computer, so they need the deployed server.

If sign-in fails at the GitHub step, the terminal running the server shows
GitHub's reason.

## Deploy

**These steps have not been run yet.** Once deployed, the server is reachable
from the internet, so go through the checklist in [SECURITY.md](SECURITY.md)
first.

1. Sign in to Cloudflare with `npx wrangler login`.
2. Work out the server's address:
   `https://second-brain-mcp.<your-subdomain>.workers.dev`. The Cloudflare
   dashboard shows your subdomain under Workers & Pages.
3. Create a second GitHub OAuth app for that address, with the callback URL
   `<address>/callback`.
4. Run `cp .dev.vars.example .prod.vars` and fill it in for that address and
   OAuth app.
5. Create the index for search by meaning, deploy, then create the tables:

   ```sh
   npx wrangler vectorize create second-brain --dimensions=1024 --metric=cosine
   npx wrangler deploy --secrets-file .prod.vars
   npx wrangler d1 migrations apply DB --remote
   ```

   The second command also creates the database and the token store, and writes
   their IDs to `wrangler.jsonc`. The IDs are not secret; commit them.
6. Add `<address>/mcp` as a custom connector in Claude or ChatGPT.

## Look after your notes

| To                         | Run                                 |
| -------------------------- | ----------------------------------- |
| Save every note as a file  | `npm run export -- <new folder>`    |
| See which apps have access | `npm run access`                    |
| Cut an app off             | `npm run access -- revoke <id>`     |
| See the deleted notes      | `npm run deleted`                   |
| Erase one of them for good | `npm run deleted -- erase <number>` |

These work on the deployed server. Add `--local` at the end for the one on your
computer, for example `npm run access -- --local`.

Use this export for backups. It never replaces a file, so give it a new folder
each time. Cloudflare's own `wrangler d1 export` does not support databases with
a search index.

## Architecture

One Cloudflare Worker answers every request. It keeps the notes in D1, a SQLite
database, and who has access in KV, a key-value store. Workers AI and Vectorize,
also at Cloudflare, find notes by meaning. GitHub only says who is signing in. It
never sees a note.

<img src="docs/architecture/v1.png" alt="Map of the whole system. Your browser reaches the sign-in pages, which ask the app's website and GitHub who is there and save a grant. The AI app gets its tokens from the token service, which keeps them in KV. Each request then passes the token check, the MCP tools and the notes service, and reaches D1. The notes service also uses the meaning index, which reaches Workers AI and Vectorize and is run by a schedule every 15 minutes. Your terminal reaches KV and D1 through Wrangler, without the Worker." width="100%">

| Part          | Its job                                                                                         | Code                               |
| ------------- | ----------------------------------------------------------------------------------------------- | ---------------------------------- |
| Entry point   | Refuses any other address, then sends each path to its part                                     | `src/index.ts`                     |
| Token check   | On every request: is the token valid, is it the owner's, and was the app cut off?               | `src/index.ts`                     |
| MCP tools     | The eight things an app can ask for. Checks what the app sent and answers in text               | `src/mcp/`                         |
| Notes service | Every rule about notes, and all their SQL                                                       | `src/notes/`                       |
| Meaning index | Keeps the vectors for search by meaning up to date, and searches them                           | `src/notes/meaning-index.ts`       |
| Sign-in pages | Ask you whether you agree, ask GitHub who you are, and refuse anyone else                       | `src/auth/`                        |
| Token service | Gives out, renews and checks access tokens. Cloudflare's OAuth library does the work            | `src/auth/authorization-server.ts` |

### Connect an app

You do this once for each app.

<img src="docs/architecture/flows/1-connect.png" alt="Flow 1. The app opens /authorize in your browser. The server reads the app's website to know who it is. You agree on the consent page. GitHub says who you are. If you are the owner, a grant is saved and a one-time code goes back to the app through your browser. The app swaps the code for tokens, and they are stored in KV." width="100%">

An app chooses its own name, so the consent page also shows which website it
comes from and where access will go. Whatever the app asks for, the server only
sends access to your computer, Claude or ChatGPT.

The access token lasts one hour, and the app renews it by itself. An app that is
not used for 30 days has to sign in again.

### Use a tool

<img src="docs/architecture/flows/2-use-a-tool.png" alt="Flow 2. The app sends the tool it wants and its token. The token check asks KV whether the token is valid and the owner's, and asks D1 whether the app was cut off. Then the MCP tool runs, the notes service queries D1, and text goes back to the app." width="100%">

Signing in once is not enough. The three checks run again on every request,
before any tool does. Then Zod checks what the app sent, and the notes service
applies its own rules.

### Save a change

Saving never replaces anything. It adds a row to `note_versions`, and the newest
row for a path is the note:

| path              | version | content                 | What happened                       |
| ----------------- | ------- | ----------------------- | ----------------------------------- |
| `ideas/garden.md` | 1       | `Plant tomatoes`        | created                             |
| `ideas/garden.md` | 2       | `Plant tomatoes in May` | edited                              |
| `ideas/garden.md` | 3       | none                    | deleted                             |
| `ideas/garden.md` | 4       | `Plant tomatoes in May` | restored by writing version 2 again |

To replace a note, an app has to say which version it read. A path can have each
version only once, so when two apps read the same version, only one of them can
write the next.

<img src="docs/architecture/flows/3-save-a-change.png" alt="Flow 3. Claude and ChatGPT both read version 3. Claude writes first, and D1 adds version 4 and updates the search index in one transaction. ChatGPT writes second and is refused: read it again." width="100%">

The row and the keyword index change in one transaction. Either both are saved or
neither is, so keyword search never disagrees with the notes.

### Search by meaning

A search for "puppy" can find a note that only says "cachorro". Workers AI turns
each passage of a note into a vector, a list of numbers that stands for its
meaning. Vectorize finds the vectors closest to the question.

<img src="docs/architecture/flows/5-index-by-meaning.png" alt="Flow 5. The app saves a note, D1 stores it with its keywords, and the app gets its answer. Afterwards the meaning index asks D1 which note is left to do, sends its text to Workers AI, and adds the new vectors to Vectorize and removes the old ones. A schedule tries again every 15 minutes." width="100%">

This happens after the app gets its answer, so a new note can take a few minutes
to be found by meaning. Keyword search finds it at once. There is no queue: D1
knows which notes have no vectors yet, and each run does a small part. A long note
takes several runs.

<img src="docs/architecture/flows/6-search.png" alt="Flow 6. The app asks a question. The notes service searches the keyword index in D1, and at the same time the meaning index turns the question into a vector, asks Vectorize for the closest ones, and asks D1 which of them belong to a current note. The app gets one list." width="100%">

Vectorize holds only numbers and IDs. The text comes from D1, which also has the
last word on whether a note is current, so an old or deleted one is never found.

### Cut an app off

<img src="docs/architecture/flows/4-cut-an-app-off.png" alt="Flow 4. Your terminal adds the app to a list in D1, then deletes its grants from KV. When the app tries again, the token check finds it on the list and refuses it." width="100%">

An app gets a grant each time it signs in. Cutting it off removes all of them.

KV can take a while to forget a deleted grant, and an app that renews its token
in that time would bring it back. That is why the list in D1 comes first and has
the last word.

### Why it is built this way

| Decision                               | Why                                                             | What it costs                                 |
| -------------------------------------- | --------------------------------------------------------------- | --------------------------------------------- |
| No queue, only a schedule              | D1 already knows which notes are left to add to the index       | A failed update waits up to 15 minutes        |
| Notes in D1, not in files              | Search and all-or-nothing changes come with the database        | To get files, you run the export              |
| Every version is kept                  | Any change can be undone                                        | The database grows with every edit            |
| Replacing needs the version last read  | An app can't erase a change it has not seen                     | An app has to read a note before replacing it |
| GitHub sign-in with one owner ID       | There are no passwords to keep                                  | Only one person can use it                    |
| Search by keyword and by meaning       | Finds exact names, and notes that use other words               | Workers AI processes the text of every note   |
| NestJS on Workers                      | Each part has its place and is handed what it needs             | Some features need care, see ARCHITECTURE.md  |

### Read the code

In this order, each file builds on the one before:

1. `migrations/0001_notes.sql`: what is stored.
2. `src/notes/notes.service.ts`: the rules. Start with `save`.
3. `src/notes/meaning-index.ts`: search by meaning.
4. `src/mcp/mcp.service.ts`: what an app can ask for.
5. `src/index.ts`: where every request enters, and the token check.
6. `src/auth/auth.controller.ts`: sign-in, one method for each step.
7. `test/`: what must never break.

[ARCHITECTURE.md](ARCHITECTURE.md) has the rest: running NestJS on Workers,
limits, measurements and what is still open.

## Develop

```sh
npm test            # sign-in, notes and scripts, in the local Workers runtime
npm run typecheck
npm run build       # bundles the Worker without deploying it
```

[TESTING.md](TESTING.md) says how it is tested, and [SECURITY.md](SECURITY.md)
what has to stay true.
