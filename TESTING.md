# Testing

Tests should verify observable behavior and protect user notes from accidental
loss or disclosure.

## Test layers

- **Unit tests:** note operations, validation, search behavior, and error
  handling without network access.
- **Filesystem tests:** use a unique temporary directory; never read, overwrite,
  or delete the user's real notes.
- **MCP contract tests:** exercise tool schemas and results through the official
  SDK where practical.
- **Worker tests:** verify BullMQ job dispatch, result delivery, validation,
  and retry/restart behavior using isolated test storage and a test-only local
  Redis instance.
- **HTTP integration tests:** verify initialization/session behavior,
  authentication, request validation, and health checks without binding a
  publicly reachable interface.

## Expectations

- Add focused tests for behavior introduced or fixed, including meaningful
  boundary cases.
- Include negative tests for invalid tool arguments, missing notes, unsafe
  identifiers, and unauthenticated requests where applicable.
- Test worker failures and repeated jobs according to the agreed queue
  semantics.
- Tests must not require production credentials, a live external service, or
  internet access.
- Use deterministic fixtures and clean up temporary files even when a test
  fails.
- Do not assert on incidental implementation details when an observable
  behavior can be tested instead.

## Validation

Once scripts are established, run the smallest relevant test set, followed by
the project's type-check and build for application changes. Record the exact
commands in the README or package scripts; do not document commands that have
not been verified.
