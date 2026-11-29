# Implementation plan

This plan follows the draft in `ARCHITECTURE.md`. It is a sequence for building
the self-hosted TypeScript MCP service on the Ubuntu notebook; it does not
authorize deploying or exposing it. Complete the decision gate before coding
features that depend on those choices.

## Goal

Provide approved MCP clients authenticated remote access to the user's
Markdown-based notes, stored on the user's Ubuntu notebook. The NestJS
application, notes, and any worker processes must all run on that notebook.
Build with TypeScript and use Zod for runtime validation. Keep the first version
small, testable, backed up, and independent of cloud services.

### Candidate MVP

- Save and update a note.
- Read a note.
- List notes.
- Search note titles and contents by keyword.
- Connect over authenticated Streamable HTTP.
- Store one Markdown file per note under a configured directory on the Ubuntu
  notebook.
- Run a dedicated worker process on the same notebook to handle note-file
  operations delegated by NestJS.
- Use BullMQ with Redis running on that notebook for the local job queue.

The exact tools and note semantics remain subject to the decisions below.

## Phase 0 — Confirm product and security decisions

Resolve and record these in `ARCHITECTURE.md` before implementing dependent
behavior:

- Which MCP client(s) must work first, and what authentication they support.
- Whether access is private through a VPN/LAN or public behind a specified
  TLS-enabled reverse proxy.
- Whether note identifiers are flat titles or nested paths.
- Whether saving an existing title overwrites it; whether rename and delete
  operations are in the MVP.
- Whether search is keyword-only initially.
- Whether Git history is required, and how notes will be backed up and restored.
- How jobs behave when Redis or the worker is unavailable, including retries,
  timeouts, idempotency, and result retention.

**Exit criteria:** decisions are recorded; no public endpoint is planned without
an agreed authentication and TLS/access-control approach.

## Phase 1 — Bootstrap the NestJS application

- Scaffold a NestJS application with TypeScript, strict type checking, and a
  dependency lock file.
- Create the proposed layout from `ARCHITECTURE.md`, with distinct entry
  points/modules for the HTTP/MCP app, BullMQ worker, queue contracts, note
  storage, configuration, tests, and systemd deployment files.
- Add Zod for validating environment configuration and external inputs. Avoid
  maintaining duplicate validation rules in a second schema system.
- Add the official MCP TypeScript SDK and only the other dependencies needed
  for the agreed features and tests.
- Add the NestJS BullMQ integration and BullMQ for the local worker queue.
- Add scripts for development, build, type-check, and tests.
- Add environment configuration validation and safe example configuration.
- Set up ignores so local secrets, generated files, and note data are not
  committed.
- Keep `NOTES_DIR` outside the repository; do not create or commit runtime note
  files as part of the source tree.
- Document supported Node.js version and local setup.

**Exit criteria:** the NestJS application starts locally; a clean dependency
install, type-check, build, and test run work on a developer machine; no secret
values are required in source control.

## Phase 2 — Implement note operations and storage

- Define note identifier, content, and result types based on Phase 0.
- Organize note operations and the storage provider in a cohesive NestJS Notes
  module, without making the operations depend on NestJS.
- Define Zod schemas for untrusted note inputs at the application boundary.
- Store one Markdown file per note under a configured `NOTES_DIR`, kept
  separate from the application source and deployment files.
- Implement a dedicated worker process on the same Ubuntu notebook. It performs
  note filesystem operations; NestJS submits validated jobs and returns the
  worker's result to the MCP client.
- Dispatch note-file jobs through BullMQ/Redis on the notebook. Define result
  delivery, timeouts, retries, and duplicate-job handling before
  implementation; do not use a cloud queue or another host.
- Keep filesystem behavior behind a small storage boundary.
- Prevent path traversal and symlink escape; keep all reads and writes within
  the configured notes directory.
- Make writes atomic where practical; define and test overwrite behavior.
- Keep listing and search bounded; confirm whether titles use flat or nested
  paths in Phase 0.

**Exit criteria:** focused unit and temporary-directory tests cover normal
operations, invalid identifiers, missing notes, overwrite behavior, and
filesystem boundaries. Tests never touch the user's real notes. The worker
processes save/read/list/search jobs against the configured notes directory,
and results reach the requesting MCP call according to the agreed local job
contract.

## Phase 3 — Add MCP tools and worker communication

- Create the MCP integration in a NestJS MCP module using the official
  TypeScript SDK.
- Add only the agreed MVP tools, with descriptions and validated input schemas.
- Use Zod schemas as the validation source of truth for MCP tool inputs.
- Return bounded, predictable results without exposing host filesystem paths.
- Keep tool handlers thin: validate, submit a local worker job, and map its
  result or failure to the MCP response.
- Implement and test BullMQ job submission, completion/result delivery, and
  the worker lifecycle.

**Exit criteria:** MCP-level tests verify tool discovery and tool results;
worker tests cover job dispatch, result delivery, expected failures, and the
agreed restart/retry behavior.

## Phase 4 — Add the protected HTTP transport

- Integrate Streamable HTTP with NestJS using the official MCP SDK; do not
  hand-roll MCP framing or session management.
- Implement the agreed authentication mechanism for every MCP request.
- Default to loopback binding. Make any LAN binding an explicit configuration.
- Bound request sizes and return non-sensitive HTTP errors.
- Add a minimal health endpoint that reveals no secrets or note data.
- Ensure logs omit tokens, authorization headers, and note contents.

**Exit criteria:** integration tests cover valid and invalid credentials,
missing credentials, session initialization and follow-up requests, malformed
or oversized requests, and health responses.

## Phase 5 — Verify end-to-end behavior

- Run unit, MCP contract, and HTTP integration tests.
- Run the project type-check and production build.
- Exercise save → list/search → read → restart → read to verify persistence.
- Review dependency changes, error handling, logs, and the security checklist.
- Update setup and client-connection documentation to match verified behavior.

**Exit criteria:** all required checks pass and documented commands match the
actual scripts.

## Phase 6 — Prepare and deploy to the Ubuntu notebook

Only proceed after explicit deployment approval. The notebook hosts the NestJS
application, its notes directory, the dedicated worker process, and Redis.

- Choose a dedicated service account and restrict its access to the app and
  notes directory.
- Install the supported Node.js runtime and production dependencies.
- Configure secrets outside the repository and restrict access to them.
- Configure systemd for startup, restart behavior, and controlled shutdown of
  both application and worker services.
- Bind Redis to localhost only; configure its persistence and access controls.
- Run the application and worker with only the filesystem permissions they
  need.
- Configure the agreed VPN or TLS reverse proxy, firewall, and allowed clients.
- Configure a backup schedule and verify a restore from backup.
- Start the service and verify health and MCP connectivity from an approved
  client.

**Exit criteria:** service survives a restart, unauthorized access is rejected,
approved access works over the agreed network path, and notes can be restored.

## Dependencies and gates

```text
Phase 0 decisions
      |
      v
Phase 1 bootstrap
      |
      v
Phase 2 storage and operations
      |
      v
Phase 3 MCP tools
      |
      v
Phase 4 authenticated HTTP
      |
      v
Phase 5 end-to-end verification
      |
      v
Phase 6 deployment (explicit approval required)
```

Storage and MCP tool tests can be developed before deployment details are
settled. Authentication and public network configuration must not be guessed.
Keep the worker and Redis/BullMQ queue on the notebook; do not route note data
through an external job service.

## Completion criteria

The MVP is complete when the NestJS application and agreed tools work from the
first approved client, notes persist as portable files on the Ubuntu notebook,
invalid and unauthenticated requests are safely rejected,
tests/type-check/build pass, and setup plus backup/restore instructions are
verified.
