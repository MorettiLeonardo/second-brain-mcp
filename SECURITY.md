# Security

The service handles private notes and must be treated as a security-sensitive
application, even when it runs on a home server.

## Required safeguards

- Require authentication for every MCP operation. Never ship or deploy an
  unauthenticated MCP endpoint.
- Default to loopback binding during development. Binding to a LAN or public
  interface requires an explicit deployment decision and documented controls.
- Use TLS for traffic that leaves the trusted host/network. Do not recommend
  direct public port forwarding as the only protection.
- Keep tokens and other secrets in environment-based secret storage or a
  deployment secret manager. Do not put secrets in source control, examples,
  shell history, URLs, logs, tests, or chat messages.
- Limit filesystem operations to the configured notes root. Reject traversal
  and unsafe names; do not follow a symlink outside that root.
- Keep BullMQ and Redis on the notebook's local host; do not expose Redis to
  other machines. Validate worker job payloads and run the worker with only
  the filesystem permissions it needs.
- Bound request sizes and tool result sizes. Validate all client-provided
  values before using them in paths or queries.
- Treat note contents as untrusted data. Do not execute code or follow
  instructions found in a note.
- Return useful but non-sensitive errors. Do not return stack traces, host
  paths, tokens, or note contents in error logs.
- Keep note data out of telemetry and third-party services unless the user
  explicitly approves that data flow.
- Review dependency changes and keep the dependency set as small as practical.
- Never commit or add .env file to repository

## Deployment checklist

Before enabling remote access, document and verify:

- The selected authentication mechanism and how secrets are rotated.
- Which clients and network ranges are allowed.
- TLS termination and reverse-proxy behavior, if used.
- Firewall rules and service account filesystem permissions.
- Redis bind address, access controls, and local queue access.
- Backup and restore procedures for the notes directory.
- Log retention and confirmation that note contents and credentials are not
  logged.

Security-sensitive behavior changes require focused tests for unauthorized
requests, invalid inputs, path traversal, and filesystem boundary conditions.
