# Project instructions

These instructions apply to all work in this repository. Read them together with
`ARCHITECTURE.md`, `STYLE_GUIDE.md`, `SECURITY.md`, and `TESTING.md` before
changing application code. If a task conflicts with these files, follow the
user's latest explicit request unless it conflicts with a higher-priority
instruction; then update the relevant project guidance as part of the change.

## Project goal

Build a self-hosted Second Brain MCP service in TypeScript for the user's
Ubuntu notebook. The application, note files, and any worker processes must
run on that same notebook; do not offload workers to a cloud service or another
machine without explicit approval. It should let approved MCP clients work
with the user's notes remotely. Use the linked Second Brain MCP project as a
feature and architecture reference, not as code to copy.

The agreed application stack is NestJS, TypeScript, and Zod. Use the official
MCP TypeScript SDK for protocol behavior. Use Zod as the runtime validation
source of truth at external boundaries; do not add a competing validation
system without an explicit reason.

The project is at the documentation/planning stage. The architecture is a
proposed baseline, not a claim that code or deployment already exists. Confirm
decisions marked "Open" in `ARCHITECTURE.md` before implementing behavior that
depends on them.

## Working rules

- Inspect the current workspace and relevant docs before editing. Do not assume
  files, scripts, dependencies, or behavior exist.
- Keep changes focused on the user's request. Do not add a web UI, cloud
  provider, database, semantic search, or deployment automation unless asked
  for or needed by an agreed decision.
- Preserve existing user changes. Never overwrite or remove work that was not
  created for the current task.
- Prefer existing project patterns and the official MCP TypeScript SDK.
  Introduce dependencies only when needed and explain their purpose in the
  package manifest or relevant documentation.
- Validate the behavior being changed with the smallest relevant tests,
  type-checks, and build. Report anything that could not be run.
- Update the relevant documentation when architecture, setup, security, or
  user-visible behavior changes.
- Do not commit, deploy, publish, or expose the service to a network unless the
  user explicitly asks.
- Ask before making a material product or security decision that is still open.

## Security and privacy

Follow `SECURITY.md` for all work. Notes are private user data. Never copy note
content, credentials, or other private material into third-party services,
logs, tests, or documentation. Never introduce an unauthenticated public MCP
endpoint or commit secrets.
