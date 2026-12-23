# Style guide

These conventions apply to application code and project documentation.

## TypeScript

- Use NestJS for application composition and dependency injection, TypeScript
  with strict checking for implementation, and Zod for runtime validation.
- Use Nest providers/modules to express real ownership and dependencies; avoid
  unnecessary global modules or framework wrappers.
- Inject dependencies with an explicit `@Inject(Token)`. The Workers bundler does
  not emit the metadata NestJS needs to infer constructor types.
- Use native ECMAScript modules.
- Prefer explicit domain types, narrow unions, and validated inputs over
  `any`, type assertions, and unchecked data.
- Keep functions focused. Separate MCP protocol handling, note operations,
  storage access, and configuration.
- Prefer built-in Web and Workers APIs, then Node.js APIs and existing
  dependencies. Add a dependency only when it meaningfully reduces complexity or
  risk.
- Validate values at external boundaries: MCP tool inputs, HTTP requests,
  environment variables, and database rows where their shape is not guaranteed.
- Keep one Zod schema as the source of truth when the same external input is
  validated in multiple layers; avoid duplicate schemas with drifting rules.
- Handle expected errors explicitly. Do not turn failures into success-shaped
  fallback values or silently ignore them.
- Use `async`/`await` for asynchronous storage and network operations.
- Avoid logging note bodies, credentials, authorization headers, or other
  private data.

## Naming and files

- Use `camelCase` for variables and functions, `PascalCase` for types and
  classes, and `UPPER_SNAKE_CASE` only for true constants.
- Name files after their primary responsibility, using lowercase kebab-case
  where practical.
- Keep modules cohesive; avoid generic utility modules that collect unrelated
  functions.
- Keep configuration and secrets out of source code.

## Formatting and comments

- Follow the formatter and linter configuration once established; do not
  introduce a competing style or formatter.
- Use readable, conventional formatting and avoid unnecessary cleverness.
- Comment only when a non-obvious decision or invariant is not clear from the
  code. Prefer clear names and structure over narrating statements.
- Keep documentation factual and mark proposed or undecided behavior as such.

## MCP tools and errors

- Give every tool a specific verb-based name, a concise description, and a
  schema that documents constraints.
- Return predictable, bounded results. Do not expose internal identifiers.
- Distinguish invalid input, missing notes, authorization failures, and
  unexpected server errors according to the MCP/HTTP contract.
- Preserve protocol behavior through the official SDK instead of implementing
  MCP framing or session rules by hand.
