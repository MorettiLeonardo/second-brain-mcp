# Architecture

**Status:** Draft baseline; confirm the open decisions before building dependent
behavior.

## Goal and constraints

- Run as a NestJS and TypeScript service on the user's existing Ubuntu
  notebook. Use Zod for runtime validation at external boundaries.
- Keep the application, note files, and any background worker processes on
  that same notebook; do not offload workers to a cloud service or another
  machine.
- Let MCP clients connect remotely over HTTP.
- Keep notes in a user-controlled local directory in a portable format.
- Keep the initial system small enough to operate and back up on one machine.

The initial design does not assume Cloudflare, a browser UI, Git-based note
storage, a hosted database, or an external embedding/search service.

## Application structure

Use NestJS for application composition, dependency injection, configuration,
and the HTTP lifecycle. Use the official MCP TypeScript SDK for MCP protocol
and session behavior, and Zod for validating MCP tool inputs and runtime
configuration. Do not duplicate validation with a second schema system.

Organize code around a small number of cohesive Nest modules:

- **MCP module:** protocol integration, tool registration, and MCP transport
  boundary.
- **Notes module:** note operations and storage provider.
- **Worker process:** local background process for note-file jobs, running on
  the same notebook as the NestJS application.
- **Job queue:** BullMQ backed by a Redis service on the same notebook. Redis
  must listen only on the local host and must not be exposed to the LAN or
  internet.
- **Health module:** minimal liveness endpoint.
- **App/configuration:** application composition and validated configuration.

Keep note operations independent of Nest and MCP so they can be tested without
starting the HTTP server. Keep filesystem access behind a storage boundary.
The NestJS application validates MCP requests and hands note-file work to the
local worker; the worker owns filesystem operations. Avoid adding modules or
abstractions that do not clarify ownership.

## File storage and processing

- Store one Markdown file per note under a configured `NOTES_DIR` on the Ubuntu
  notebook. Keep this data directory separate from the application source and
  deployment files.
- The directory layout (flat titles or nested paths) remains open; either way,
  validate note identifiers and constrain every operation to the configured
  root.
- For the MVP, run the NestJS application and a dedicated worker process on the
  same Ubuntu notebook. The worker performs the Markdown file operations;
  NestJS submits jobs through BullMQ and returns the completed result to the MCP
  request.
- BullMQ and Redis run locally on the notebook. Redis is an internal dependency,
  not a remote endpoint. Configure job results, timeouts, retries, and duplicate
  job behavior explicitly.

## Proposed component boundaries

```text
MCP client
    |
    | Streamable HTTP (authenticated)
    v
NestJS HTTP lifecycle, transport, and authentication
    |
    | official MCP SDK
    v
MCP tool handlers with Zod input schemas
    |
    v
NestJS Notes module (validates and dispatches BullMQ jobs)
    |
    v
BullMQ queue on local Redis
    |
    v
Worker process on the same notebook
    |
    v
Note storage adapter
    |
    v
Markdown files in the configured notes directory
```

- **Framework and validation:** Use NestJS with TypeScript and Zod. Keep
  transport-specific MCP handling at the Nest boundary and use Zod as the
  runtime validation source of truth.
- **Transport:** Use the official MCP TypeScript SDK and Streamable HTTP for
  remote clients. Keep protocol/session details in the SDK transport layer;
  do not implement MCP framing or sessions by hand.
- **Authentication:** Protect every MCP request. Keep credentials outside
  source control and compare/validate them in one boundary layer. Do not expose
  the server publicly until the chosen authentication and TLS setup is ready.
- **Tools:** Expose narrowly scoped, validated MCP tools. Candidate MVP
  operations are saving, reading, listing, and keyword-searching notes; confirm
  the exact tool set and write semantics before implementation.
- **Operations:** Keep note behavior independent of NestJS, HTTP, and MCP so it
  can be tested without a running server. The API validates and dispatches
  BullMQ jobs; a separate local worker performs the storage work.
- **Queue:** Use BullMQ with Redis on the notebook. Do not use a hosted Redis or
  cloud queue. Keep Redis bound to localhost and define retries, timeouts,
  idempotency, and result retention.
- **Storage:** Hide filesystem details behind a small storage boundary. Keep
  note files under one configured root and make writes atomic where practical.
  Do not couple application behavior to the process working directory.
- **Configuration:** Read deployment-specific values from environment
  variables or a documented configuration file. Never hard-code secrets,
  machine-specific paths, or public hostnames.

## Proposed repository layout

Create this layout during the project bootstrap. Names may be adjusted to match
NestJS CLI conventions, but keep the API, worker, queue, and storage
responsibilities separate:

```text
second-brain/
  src/
    main.ts                        # NestJS HTTP/MCP application entry point
    worker.main.ts                 # Separate NestJS worker entry point
    app.module.ts
    config/
      config.module.ts
      config.schema.ts             # Zod environment/config validation
    mcp/
      mcp.module.ts
      mcp.controller.ts            # Streamable HTTP endpoint
      mcp.service.ts               # MCP SDK integration and tool registration
    notes/
      notes.module.ts
      notes.service.ts             # Validate operations and submit queue jobs
      notes.schemas.ts             # Zod tool/input schemas
      notes.types.ts
    queue/
      queue.module.ts
      note-jobs.constants.ts
      note-jobs.schema.ts          # Validate worker job payloads
      note-jobs.types.ts
    worker/
      worker.module.ts
      note-jobs.processor.ts       # BullMQ processors
    storage/
      storage.module.ts
      markdown-note.store.ts       # Filesystem operations used by the worker
    health/
      health.module.ts
      health.controller.ts
  test/
    mcp.e2e-spec.ts
    worker.e2e-spec.ts
  scripts/
  deploy/
    systemd/                       # Service definitions for API and worker
  docs/
    decisions/
  package.json
  tsconfig.json
  .env.example                     # Placeholders only; never real secrets

Runtime data (outside the repository):
  $NOTES_DIR/                      # Markdown notes, configured on the notebook
```

Keep unit tests beside their implementation as `*.spec.ts`; use `test/` for
end-to-end tests. Do not commit note files, Redis data, credentials, or
machine-specific configuration. The actual `NOTES_DIR` is a runtime path on the
notebook, not a checked-in project directory.

## Data and search

The portable source of truth is one Markdown file per note, stored under the
configured notes directory on the Ubuntu notebook. The local worker performs
keyword search for the MVP. Ranking, semantic search, metadata formats,
directory layout, and Git history are open product decisions, not assumed
requirements.

Every file operation must remain inside the configured notes directory.
Validate note identifiers, handle symbolic links safely, and avoid returning
absolute server paths to clients.

## Open decisions

Resolve these with the user before implementing dependent behavior:

1. **Authentication:** shared bearer token, OAuth, or another client-compatible
   method.
2. **Network exposure:** private LAN/VPN only, or public access behind a
   specified TLS reverse proxy and access-control layer.
3. **Note model:** flat titles or nested paths; overwrite behavior and any
   deletion/rename tools.
4. **Search:** keyword-only MVP or semantic/hybrid search later.
5. **Backups and history:** backup format/frequency and whether Git history is
   wanted.
6. **Client compatibility:** the first MCP clients to support and their HTTP
   authentication requirements.
7. **Worker behavior:** exact retry limits, idempotency rules, job timeouts,
   result retention, and behavior when Redis or the worker is unavailable.

Record a significant resolved decision in this document or in a short
architecture decision record under `docs/decisions/`. Keep this document
consistent with the implemented system.
