# Test Naming & Allure Manifest

- Write titles as behavior assertions: the precondition and the observable result.
  Use technical details only when they are part of the contract or needed to
  reproduce the failure. Do not narrate implementation steps, method names, or
  suite and harness names.
- State only non-obvious preconditions, edge cases, and failure modes. Do not
  repeat the file, Feature, Tags, or test layer in the title.
- Assign exactly one Feature per top-level suite. Do not add Epic hierarchies or
  directories that mirror an Allure taxonomy.
- Use Story to group related scenarios within a Feature, not as a second title
  or a per-test description. Related tests may share a Story, but never a case id.
- Use Tags for layers and optional test characteristics. Existing filenames and
  directories remain test-runner configuration, not an Allure hierarchy.
- Document stable guarantees, not mocks, selectors, or internal helper names.
  Update titles when behavior changes. Technical details such as an HTTP status,
  SQLSTATE, or TLS mode are allowed when they clarify the expected result.
- Keep each TestOps case id unique per test definition and stable across runs;
  parameterized variants of one test share its id. Use `meta()` once per suite
  and `testCase(id, story?)` at the start of each test. `pnpm check:test-metadata`
  enforces the structure and uniqueness.
- Add steps and attachments only when they materially reduce failure-triage time
  at a complex integration boundary. Delete any metadata that does not help.

## Features

- `api` — public HTTP endpoints, contracts, and problem details.
- `data` — Postgres, Valkey, migrations, stores, and idempotency.
- `messaging` — Kafka, outbox, jobs, and consumers.
- `resilience` — HTTP/gRPC clients, retries, breakers, and rate limits.
- `telemetry` — logs, metrics, traces, dashboards, and diagnostics.
- `runtime` — configuration, startup, shutdown, and process behavior.
- `security` — secrets, redaction, TLS, and authentication.
- `testing` — the test harness and its utilities.

## Tags

- Layers: `unit`, `integration`, `e2e`.
- Test characteristics: `contract`, `property`, `smoke`.
- Fault injection: `chaos`. Keep it at suite level only when every test in the
  suite injects faults; otherwise call `testTags("chaos")` in those tests only.

Do not add a Feature or Tag without first establishing why the existing values
cannot express the behavior. `near-e2e` and tool-specific Features are not used.

## Example

```ts
meta({ feature: "resilience", owner: "@team-platform", tags: ["integration"] });
await testCase("NB-1234", "database timeouts");
await testTags("chaos");
// Title: Payment returns 503 when the primary database times out
```
