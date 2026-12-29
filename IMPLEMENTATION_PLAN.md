# Implementation plan

This plan follows `ARCHITECTURE.md`. It does not authorize deploying anything to
Cloudflare.

## Goal

Give approved MCP clients authenticated remote access to the user's Markdown
notes, through a NestJS and TypeScript application on Cloudflare Workers.

## Done

- **Phase 0 — Decisions:** storage and login decided. The rest are listed in
  `ARCHITECTURE.md` as chosen while building or still open.
- **Phase 1 — Bootstrap:** NestJS on Workers, strict TypeScript, validated
  settings, health route, README. The empty folders from the self-hosted design
  are gone.
- **Phase 2 — Notes and storage:** save, edit, read, list, search, move, delete,
  earlier versions, an export to files, and erasing a deleted note for good.
- **Phase 3 — MCP tools:** eight tools, tested with the official client.
- **Phase 4 — Authentication:** OAuth, consent page, GitHub sign-in, owner check,
  and a script to list and revoke access.
- **Phase 5 — Verify:** tests, type-check, and build pass. A full sign-in works
  in Chrome and with Claude Code against the local server.
- **Search by meaning:** Workers AI and Vectorize, updated after each change and on
  a schedule. Tested only with stand-ins.

## Phase 6 — Deploy

Only proceed after explicit approval. The Worker is reachable from the public
internet once deployed.

- Go through the deployment checklist in `SECURITY.md`.
- Follow the deployment steps in `README.md`, and correct them where needed.
- Measure CPU time per request against the plan's limit, also for saving a long
  note and for the schedule.
- Try search by meaning on real notes and adjust `MIN_SIMILARITY`.
- Connect the first client, and verify an export and a restore.

**Exit criteria:** unauthenticated access is rejected, the first client works, and
notes can be restored.
