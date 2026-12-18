# AGENTS.md

Guidance for AI agents working in this repo. Deep docs live in
[README.md](README.md) and each module's README; this file is only the
high-signal, easy-to-miss bits.

## Build & test

- Fresh clone → `just bootstrap` (mise trust/install, corepack pnpm, frozen
  install, config.yaml from the example, `just deps` = compose up + migrate).
- pnpm workspace (`packages/*`, `apps/*`, `e2e`). Workspace-wide:
  `pnpm check` (typecheck + lint + format), `pnpm test`, `pnpm build`, or the
  `just` recipes (`just check` / `just dev` / `just deps`).
- **Apps are built by Vite, packages by tsc.** `apps/<app>/vite.config.ts` →
  `vite.app.config.ts` (root): one ESM bundle `dist/main.js` per app, SWC
  transform (NestJS needs legacy decorators + `emitDecoratorMetadata`, which
  Vite's oxc transform does not emit), `@base/*` bundled from `src/` (the
  `source` condition — no package build needed), everything else external.
  Bare imports made *by a bundled package* are resolved from that package's
  own node_modules at build time and emitted as paths relative to dist/
  (pnpm's strict layout would not let the app resolve them) — with Node's
  resolution (`node`/`import`/`default` conditions, `main` field, never the
  bundler-only `module` field: @aws-sdk's `dist-es` is not loadable by Node).
  Packages still emit `dist/` with tsc for their declarations and the
  `import` condition. No Nest CLI, no nest-cli.json.
- **Watch mode**: `just dev` / `just dev-worker` = `scripts/dev.mjs`: `vite
  build --watch`, and on each finished build ("built in") the app is restarted
  through its graceful shutdown (not `node --watch-path`, which restarts on a
  half-written bundle) — a save anywhere in the app or a bundled package
  rebuilds in ~70 ms; a broken save keeps the last good build running.
  `just test-watch` / `test-watch-integration` for vitest.
- **Lint/format** are oxlint + oxfmt (Rust-based, fast). Each app/e2e package
  needs its own `.oxlintrc.json` extending the root — oxlint's `typeAware`
  option is only valid in the config it treats as the root, so a package run
  from its own dir must re-anchor to `../.oxlintrc.json` — a package config
  is that `extends` and nothing else; rules live in the root. Every `lint`
  script carries `--max-warnings=0`: fix a warning, or turn the rule off in
  the root with the reason it does not fit (an `oxlint-disable` comment
  for a single line). Turned off on purpose: `no-await-in-loop`
  (sequential I/O is the point: migrations, retries, relay batches),
  `no-inline-comments`, `no-useless-undefined`, `prefer-top-level-await`,
  `no-redeclare` (the `const X` + `type X` pair); `strict-boolean-expressions`
  allows a nullable string / boolean — an empty value is unset everywhere
  here. Specs and `*.mjs` (untyped) relax the type-aware rules in
  `overrides`. `import/no-cycle` is an error. The root `scripts/` and config
  files are linted/formatted by the root `lint:root` / `format:check`.
- **TypeScript** is `strict` plus `noUncheckedIndexedAccess`,
  `exactOptionalPropertyTypes` (an optional field the caller may pass as
  `undefined` says `?: T | undefined`), `noPropertyAccessFromIndexSignature`
  and `noImplicitReturns` — specs included, no relaxed test tsconfig.
- **Test names and Allure metadata** follow [TESTING.md](TESTING.md): one
  Feature per suite and a closed set of Tags.
- **Tests** are vitest with ONE root `vitest.config.ts` and two projects:
  `unit` (`*.spec.ts`, `pnpm test`) and `integration` (`*.integration.spec.ts`,
  `pnpm test:integration`, real services via `DATABASE_URL` / `VALKEY_URL` /
  `KAFKA_BROKERS` — a throwaway container per requested service whose variable
  is unset (`containers.global-setup.ts`, testcontainers), else what is set;
  `integration()` from `@base/testing` skips locally when there is no
  container runtime, fails on CI). Code written for a failing dependency (a
  timeout, a retry, a breaker, a fall-through) gets a chaos test through
  `proxied()` / `proxiedPort()` (Toxiproxy) and resets the proxy in
  `afterEach` — or, for Kafka, through `pause("kafka")` (the container is
  frozen; gate with `pausable()`); rootless Podman needs
  `TESTCONTAINERS_RYUK_DISABLED=true`. Every spec file ends with a leak check
  (`leaks.setup.ts`): close what a test starts — servers, clients, intervals —
  or the file fails; `LEAK_CHECK=trace` shows where a leaked handle was made. Import `describe`/`it`/`expect` from
  `vitest` (no globals); label suites with `meta()` and tests with
  `testCase("NB-<n>", story?)` — every test is an Allure test; related tests
  may share a Story, never an id (`pnpm check:test-metadata` enforces this). `@base/*`
  resolves to `src/` in tests through `resolve.conditions: ["source"]`.
- **Coverage is one merged number across unit + integration + e2e**
  (`scripts/cover.mjs`, gate in `scripts/cover.config.mjs`, per-package
  no-regression ratchet in CI). The e2e layer spawns the built api + worker
  under `NODE_V8_COVERAGE` (`E2E_SPAWN=1`) — Node flushes counters only when
  the process exits, so the harness waits for the SIGTERM shutdown to finish
  before `scripts/v8-to-istanbul.mjs` (ast-v8-to-istanbul + vite's parser)
  maps the bundles' ranges back to src/** — not c8, which drops a bundle's
  uncovered ranges. `just cov-all` is the only entry point that
  guarantees all three layers; `cov-check` gates on what it finds.
- **No retries** in any layer; a flake is reported (Allure), ticketed, fixed.
- **Property specs** (`*.prop.spec.ts`, fast-check) are unit tests: `pnpm test`
  runs them with 100 cases per property (`propertyRuns()` in `@base/testing`,
  driven by `FC_NUM_RUNS`), `pnpm fuzz` / `just fuzz` with 5000 (nightly `fuzz`
  job). Pin a found counterexample as an `examples:` entry.
- **Mutation testing** is StrykerJS scoped to `packages/resilient-client`
  (`stryker.config.mjs`, `pnpm mutate`, nightly `mutation` job, report in
  `reports/mutation/`). It mutates the tree **in place** (pnpm symlinks and the
  `source` condition do not survive Stryker's sandbox copy) — never run it
  concurrently with a formatter or another vitest run. `vitest.config.ts`
  drops Allure and the integration project when `STRYKER_MUTATOR_WORKER` is
  set; the runner plugin is named by path because Stryker's
  `@stryker-mutator/*` glob looks next to its own package under pnpm.
  `thresholds.break` is a ratchet. **vitest stays on 4.x until
  @stryker-mutator/vitest-runner supports vitest 5** — under 5.0.0 the runner
  reports nearly every mutant as survived.
- **Contracts are generated, never edited**: `api/tsp/*.tsp` is the source;
  `api/openapi3/tasks.openapi.yaml`, `api/jsonschema/*.json` (events.tsp,
  `@jsonSchema`) and `packages/contracts/src/{tasksapi,events}.gen.ts` are
  committed outputs (event types: api/scripts/event-types.mjs runs the JSON
  Schemas through openapi-typescript in a 3.1 wrapper — no second
  generator). Producer and consumer use the same `TaskCreatedEvent`.
  `createTasksClient` (openapi-fetch over `paths`) is the typed client — e2e
  uses it (Playwright resolves it to its source through `paths` in
  e2e/tsconfig.json — no package build); in a service pass
  `fetch: resilientFetch(resilientClient)` (passthrough4xx: true). Change
  the TypeSpec, run `just contracts`, commit the outputs; `just contracts-check` (CI `contracts` job) fails on stale outputs and
  on an oasdiff breaking change (waivers: `api/oasdiff-breaking.ignore`).
  `api/` (`@base/api-spec`) holds its own TypeScript 6 for openapi-typescript,
  which prints through the compiler API TypeScript 7 no longer ships. The
  app's zod DTOs mirror the document (`.strict()` ↔ sealed schemas, NUL
  pattern, code-point lengths, UUID `Idempotency-Key`); every error is a
  problem+json `Problem`, 405 (+`Allow`) for a known path with another method.
- **Schemathesis owns "bad input → 4xx"**: `just schemathesis` drives the built
  api from the document (100 examples/operation, `--checks all`); don't
  hand-write "empty title → 400" tests, add constraints to the TypeSpec so a
  schema-compliant request is always accepted and a non-compliant one is a
  400 problem, never a 500. The contract layer
  (`apps/api/src/app.contract.integration.spec.ts`, `loadOpenAPI` from
  `@base/testing`) validates every response of the real app in-process.
- AppSec: `just sec` (gitleaks + semgrep + osv-scanner + hadolint) +
  `just docker-scan-ci <app>` (grype `--fail-on high`). Transitive CVEs are
  pinned out via `overrides` in `pnpm-workspace.yaml` (pnpm 11+ no longer reads
  the `pnpm` field in package.json); waivers go in `osv-scanner.toml` /
  `.grype.yaml` / `minimumReleaseAgeExclude` with a documented removal trigger.

## Worktrees & the mise gotcha

- Multi-branch work can use a **bare-repo container** (see README "Worktrees"),
  matching the Go/Rust siblings: the repo root is a bare container, code lives
  in `master/` (or a branch worktree), and the `wt` helper at the container root
  wraps `git worktree add` + `mise trust` + `pnpm install` + secret linking.
- **The footgun:** a fresh worktree's `mise.toml` isn't trusted; mise-shimmed
  tools then fail with a misleading "error parsing config file". `wt` runs
  `mise trust`; otherwise run it yourself.
- pnpm's store is global + content-addressed → install reuse across worktrees is
  automatic. Docker `docker/deps.yml` is a singleton (fixed ports/project name).

## Conventions & gotchas

- **Config + telemetry first**: `apps/api/src/main.ts` imports
  `./instrumentation.js` before anything else, and that file's first import
  `./boot.js` runs `bootConfig()` (`@base/config/boot`: the `--help` /
  `--check-config` / `--config-reference` flags, then the load with the app's
  own `OTEL_SERVICE_NAME`; it imports nothing that reads env) — so modules that
  read `process.env` on load see `config.yaml`. Same in `apps/worker`.
  `env.registry.spec.ts` pins the order.
- **Comments carry what the code does not** — a reason, an invariant, or a
  contract. Follow AGENTS.md and the repository-specific rules in CONTRIBUTING.
- **Config values**: a new registry entry gets its `type` (+ `min`/`max`) and
  its `default` — the only one: read it with
  `readInt/readNumber/readBool/readJson/readString(config, KEY)` from
  `@base/config`, typed `T` when the key has a default (no `?? fallback` in
  code — the registry spec rejects one), `T | undefined` otherwise; the key is
  checked by the compiler. Never `Number(config.get(...))`. Unknown YAML keys,
  bad values and empty values (`KEY=` = unset) are handled at boot.
- **Metrics**: every instrument is an entry of `METRIC_REGISTRY`
  (`@base/observability/metrics-registry`, data only) with the same name,
  unit and description — `metrics.registry.spec.ts` enforces it; labels of
  bounded cardinality only. The names are the contract shared with
  golang-basics (README "Metrics"): the instrument name IS the Prometheus
  name (`http_request_duration_seconds`, unit `"s"`; the exporter appends no
  unit and setupTelemetry drops `otel_scope_*` / `target_info`), base units
  only. Nothing the broker or a server measures better (consumer lag, server
  state, queue depth) and nothing derivable from another metric. Tests read
  the real exposition with `captureMetrics()` + `metricValue()` from
  @base/testing (start the capture before constructing the code: instruments
  bind at creation). `--metrics-reference` prints it, `docs/RUNBOOK.md`
  says what to do about the `watch` ones; e2e checks every name the rules
  (`docker/prometheus/rules.yml`) and the dashboards read. Dashboards
  (`docker/grafana/dashboards/`: overview + runtime, same layout as
  golang-basics) scope every query by `$service` / `$instance` and window it
  with `$__rate_interval` — `dashboards.spec.ts` rejects a `job=` selector, a
  fixed `[1m]` or a name the registry does not list.
- **Logs as a contract**: the envelope is `docs/log-envelope.schema.json`
  (`logEnvelopeProblems()` from `@base/testing`; checked on the logger and on
  the spawned apps' output in e2e). A line meant for machines gets an
  `event.action` from `LOG_EVENTS` (`@base/logger/log-events`) —
  `log-events.spec.ts` rejects an uncatalogued one. Never put a dynamic value
  in `event.action`; use `event.reason`.
- **No patching instrumentations**: in the Vite bundle every import is loaded
  before instrumentation.ts runs, so `@opentelemetry/instrumentation-pg` /
  `-nestjs-core` / `-aws-sdk` / `-ioredis`… silently do nothing (checked in
  VictoriaTraces). Spans come from `@fastify/otel`, `UndiciInstrumentation`
  (diagnostics_channel) and explicit wrappers in the packages: `tracePgPool`
  (@base/database), `traceValkeyClient` (@base/cache),
  `KafkaProducerService.send` + `traceKafkaMessage` (@base/kafka, traceparent
  in record headers), `addTraced` + `traceJob` (@base/jobs, carrier in
  `opts.telemetry.metadata`). Use `KafkaProducerService.send()` — the raw producer is not exposed (it is replaced on reconnect).
  `setupTelemetry` must keep the AsyncLocalStorage context manager — without
  it every span is a root and logs lose `trace.id`. Test spans with
  `captureSpans()` from @base/testing.
- **Fastify 5**: pass a pre-built logger via `loggerInstance`, not `logger`
  (the latter only accepts a config object).
- **DI scope**: a provider declared only in `AppModule.providers` is NOT visible
  to feature modules. Cross-cutting bindings (e.g. `UNIT_OF_WORK`) live in a
  `@Global` module (`apps/api/src/unit-of-work.module.ts`).
- **Optional integrations**: Postgres is the api's core; Valkey / Kafka are on
  when `VALKEY_URL` / `KAFKA_BROKERS` is set — no flags, no default address in
  the registry (dev addresses live in config.example.yaml and the Justfile).
  `@base/config` integrations.ts: a new one is `{ key, prefix }`; a prefixed
  variable set without the key fails the boot. The module tree is composed
  from `integrationEnabled()` in `app.module.ts` — an integration that is off
  is not imported and its port gets the substitute (PgIdempotencyStore, outbox
  without relay); never register a provider that throws "not configured". An
  app lists what it cannot do without in `boot.ts` (`requires`).
- **Jobs** go through `JobQueue` (`@base/jobs`: `send(data, key)`,
  `work`, `waiting`, `ping`) — BullMQ when `VALKEY_URL` is set, pg-boss on
  `PG_POOL` otherwise (`JobsModule.forQueues`; README "Jobs: BullMQ or
  pg-boss"). pg-boss migrates its own `pgboss` schema on start — the one
  exception to "schema = migrations/". A new backend passes
  `job-queue.integration.spec.ts`.
- **Admin listener**: binds `ADMIN_HOST` (0.0.0.0); without `ADMIN_TOKEN`
  the loader fails the start unless the host is loopback or
  `ADMIN_INSECURE=true` (`LoadOptions.admin: false` for an app without one —
  migrate). Tests run with `ADMIN_HOST=127.0.0.1` and
  `HTTP_SHUTDOWN_DELAY_MS=0` (vitest.config.ts `test.env`, the e2e spawn
  harness, schemathesis.sh); `scripts/dev.mjs` sets `ADMIN_INSECURE=true`.
- **Readiness is cached and redacted**: checks run at boot and every
  `HEALTH_CHECK_INTERVAL_MS`; `/readyz` reads the snapshot and never calls a
  dependency per probe. Register with `ReadinessService.register({ name, check,
  optional })`; `optional: true` degrades without closing readiness.
- **Data services**: `apps/api` (Postgres + Valkey + Kafka) and `apps/worker`
  (Kafka consumer → jobs) need the backing services. `just deps` (or
  `just stack-up` for the whole thing in containers). The broker is **Redpanda**
  (Kafka API). Admin servers listen on 9090 in a container; on the host the
  api uses 9091 and the worker 9093 — `start:dev` passes `--admin-port` to
  scripts/dev.mjs and the stack publishes the same ports — so 9090 stays free
  (Cockpit on Fedora) and `docker/victoriametrics/scrape.yml`
  scrapes `host.docker.internal:9091/9093` in both modes.
- **Valkey topology is selected by `VALKEY_URL`**: repeated `addr=` selects a
  cluster, `master_set=` selects Sentinel, otherwise standalone. Cluster uses
  DB 0. `VALKEY_COMPARE_AND_SET=ifeq` (8.1+) or `lua` (older, needs EVAL) chooses
  the shared atomic replacement used by TierCache and CacheAside; BullMQ gets
  the same topology and must keep `maxRetriesPerRequest=null` for blocking work.
- **Log fields are masked by name** (`@base/logger` redact.ts, also
  `/admin/config`): a key containing `password|token|secret|auth|cert|dsn|
  cookie|credential|api_key|…` is written as `[redacted]` — do not name an
  ordinary field `auth_mode` or `token_count` (a number passes, a string does
  not). Credentials inside URLs / DSNs are masked in any string field; the
  message is never rewritten, so values go in fields.
- **Background work nobody awaits** (a timer loop, a reconnect) runs under
  `guardBackground(name, fn)` (`@base/logger`): expected failures are the
  task's own business, what escapes is counted
  (`background_panics_total{task}`), logged and stops the process in order.
- **Inbound rate limit** (`HTTP_RATE_*`, registerRateLimit in
  `@base/observability`) is off by default; `HTTP_TRUSTED_PROXIES` →
  Fastify `trustProxy` decides `request.ip`.
- **Postgres session timeouts are read back** on every new connection
  (pg-pool.provider.ts `verify`): one that is not in effect fails the
  checkout (`PgGuardRailOffError`) — never weaken that into a warning. Behind
  transaction-pooling PgBouncer they go on the role and the
  `DATABASE_*_TIMEOUT_MS` keys to 0 (README "Behind PgBouncer"; the suite
  starts a real one with `startPgBouncer` from `@base/testing`). Anything new
  that relies on session state (`SET`, session advisory locks, LISTEN) breaks
  there — use `SET LOCAL` / `pg_advisory_xact_lock`.
- **A credential in ENV_REGISTRY is marked `secret: true`**: the config
  snapshot (`/admin/config`) then holds its fingerprint and
  `--config-reference` prints `(secret)`, whatever the key is called.
- **Tail sampling** lives in `docker/otel-collector/config.yaml` (errors,
  slow, `debug.subject`, a baseline share; `OTEL_TAIL_*`), tested against a
  real collector + VictoriaTraces (`tail-sampling.integration.spec.ts`,
  `startCollector` / `startVictoriaTraces` in `@base/testing`). Changing the collector
  image or the file means running that suite; services head-sample at 1.0.
- **gRPC wiring passes grpc-js what it actually reads**: the service config's
  `timeout` in object form (the string form loses the fraction — "0.4s" is
  4 ns) and wait-for-ready as a metadata option (the service config's key is
  never read). Check a new service-config key against a real call, not only
  against the JSON (`grpc-clients.integration.spec.ts`, real servers via
  `startGrpcServer` / `startHttpGateway` / `createPki` in `@base/testing`).
- **Request budget**: `HTTP_REQUEST_TIMEOUT_MS` starts a deadline per request
  (registerRequestContext; `x-request-timeout-ms` can shorten it, not below
  `HTTP_REQUEST_TIMEOUT_MIN_MS`). Outbound
  calls honour it: Postgres (guardPgPool — ROLLBACK always passes; UoW sets
  `SET LOCAL statement_timeout`), Valkey (guardValkeyClient), HTTP
  (ResilientClient `getRemainingMs` → AbortSignal + header), gRPC
  (`GrpcClients` `getRemainingMs` → the call's deadline). Spent →
  `DeadlineExceededError` → 504. New dependency client → apply the budget the
  same way (`callBudgetMs` / `remainingMs` from @base/common).
- **Transactions**: repositories read the ambient client with
  `currentTransaction()` (`@base/database`). Never catch a DB error inside a
  transaction and carry on — Postgres aborted it, and `runInTransaction`
  rejects with `TransactionAbortedError` at COMMIT. Await everything inside
  (`TransactionEndedError` for code that outlives it).
- **Events go through the outbox**: `OutboxWriter.add()` inside
  `uow.runInTransaction` (same transaction as the write — it throws outside one), `OutboxRelay`
  publishes (SKIP LOCKED, at least once — consumers must be idempotent). Do
  not call `kafka.send()` from a request path for an event that must not be
  lost. The relay keeps the request's trace (context stored per row). Only a
  non-retryable `KafkaSendError` counts `attempts`; at `OUTBOX_MAX_ATTEMPTS`
  the row stays in the table (`outbox_dead` gauge). Retryable failures (outage,
  queue full) never count — never dead-letter an event for back-pressure.
- **Kafka (`@base/kafka`)** — the rules the code encodes; read its JSDoc first.
  - Produce with `KafkaProducerService.send()`: it connects in the background
    (retrying), replaces a client after a fatal error, and fails only with
    `KafkaSendError` — branch on `retryable` (registry: `KAFKA_SEND_ERRORS`,
    only `rejected` is not). Short back-pressure (`not_connected`, a
    single-message `queue_full`) is waited out for `waitMs` (5 s).
  - Consume with `KafkaConsumerRunner`: you write `handle()` — resolve =
    committed (offset + 1), throw = paused and retried with per-partition
    backoff, then after `KAFKA_CONSUMER_MAX_RETRIES` parked on
    `{topic}.dlq` (pass `producer`) and committed; `KafkaPermanentError` =
    parked at once (can never succeed); `KafkaBackpressureError` = "not
    now, the message is fine" (5 s cap, never parked — wrap a downstream
    outage in it, with `cause`); return = drop. Never commit with a bare
    `commitOffsets()` and never rethrow without a pause (a hot loop).
  - `Reconnect` owns connect retries: every client gets `kafkaJsConfig()`
    (`retry.retries: 0`) — since kafka-javascript 1.11 connect() otherwise
    retries by itself for ~80 s against a dead broker, and that loop outlives
    shutdown. The same knob drives the producer's message `retries` (the
    builder sets 5 back) and, unless set, `reconnect.backoff.*` (registry
    defaults 100 / 10000 keep librdkafka's). Never race a client's connect()
    against a timer: one attempt waits ~12 s for metadata and a disconnect
    under it waits for that; shutdown leaves a connecting client alone
    (`kafka-connect.integration.spec.ts`).
  - Config (README "Kafka" has the whole table): lz4, cooperative-sticky,
    `auto.offset.reset=earliest`; every buffer/message size is a named key the
    builder always sets (producer queue 64 MiB, consumer prefetch and fetch
    4 MiB) — `KAFKA_*_EXTRA_PROPERTIES` take anything else (e.g.
    `{"debug":"broker"}`) but are refused for an owned property
    (`reserved` in ENV_REGISTRY, exit 78). SASL_SSL with a private CA:
    `examples/kafka-sasl-ssl/` (`just kafka-sasl-ssl-up`). Topics are the
    broker's call: the runner asks for its topics before subscribing (a
    consumer subscribed to a missing topic notices it only at the next 5-min
    metadata refresh), a provisioned cluster answers "exists" or refuses; a
    missing topic on send is `not_provisioned`, retryable.
  - Metrics: the producer service and the runner count records
    (`kafka_producer_records_total`, `kafka_consumer_records_total{result}`);
    librdkafka statistics (`kafkaClientMetrics`) give what only the client
    sees — never a partition label, and no lag (the broker's number); logs
    go through `kafkaLogger`, repeats folded for 60 s.
- **Schema = migrations/*.sql**, applied by `apps/migrate` (forward-only,
  checksummed, advisory lock; `just migrate`, `just deps` runs it). Never
  create tables from app code or edit an applied file — add a new one.
  `migrations-safety.spec.ts` rejects DDL that breaks the running release
  (DROP/RENAME COLUMN, SET NOT NULL, CREATE INDEX without CONCURRENTLY on an
  existing table, …) unless the file says `-- migration-safety: reviewed`. The
  integration project migrates in its `globalSetup`, the e2e spawn harness
  and schemathesis.sh before starting the api, docker/stack.yml through the
  one-shot `migrate` service. Its image is a self-contained bundle
  (`nodeApp(dir, { selfContained: true })`: pg inlined, conditions without a
  forced `import` so CJS require()s get CJS builds) + the SQL files.
- **BullMQ connections** must NOT set `commandTimeout` (its blocking poll
  legitimately outlives any per-command timeout) — see `@base/cache`
  `toBullMqOptions`.
- **Docker images**: multi-stage distroless (`gcr.io/distroless/nodejs26-debian13`;
  builder `node:26.13.1-trixie`, the same glibc line for the native Kafka addon;
  pnpm via `corepack install` from `packageManager`). The build runs
  `pnpm build` (tsc for packages, Vite for the apps) and copies the whole
  workspace — the app bundle imports its externals by path relative to
  dist/, so the tree must move as one; `.dockerignore` must exclude
  `*.tsbuildinfo` (stale incremental state makes tsc skip emitting `dist`), and
  each `@base/*` package needs `files: ["dist"]`. `CMD ["dist/main.js"]`.

## Pipelines & security

- **CI reads mise.toml (and `packageManager` in package.json), never
  hard-codes versions.** Both pipelines have a `versions` job that runs
  `scripts/mise-pins.sh` (tool pins → GitHub step outputs / GitLab `dotenv`
  artifact, used even in `image:`). If you need a tool in CI, pin it in
  `mise.toml` and read it from there — a literal version in a workflow file
  is a bug waiting to drift. GitLab jobs opt in with `extends: .pins`.
- **Scanners run from version-pinned images on both sides** (gitleaks,
  semgrep, osv-scanner, hadolint, syft, grype) — no marketplace action with
  its own bundled binary, no `curl | sh`, no `:latest`. Local runs go through
  `mise exec --` at the same versions.
- **Every upstream host is a variable with the public default** (`DOCKER_HUB`,
  `GHCR`, `GCR`, `GRYPE_DB_UPDATE_URL`, `OSV_SCANNER_FLAGS`, `SEMGREP_CONFIG`,
  `npm_config_registry` / `COREPACK_NPM_REGISTRY`, …) — the repo is the
  template for closed networks behind a proxy. Never write a bare
  `image: alpine` / `curl https://…` / `apt-get install` into a CI job or
  compose file; prefix images with the registry variable and put new knobs in
  `.env.example` (loaded by `just` and mise) with the same name used as a CI
  variable.
- **`semgrep scan --metrics=off`, never `semgrep ci`** (it calls semgrep.dev).
- **GitHub Actions are pinned to a commit SHA** (`uses: owner/repo@<40-hex> # vX.Y.Z`),
  never a tag; `.github/dependabot.yml` moves the SHA and the comment
  together. `github.*` context never goes into `run:` text — pass it through
  `env:` and expand the variable in the script (shell injection). The `sast`
  job (`p/owasp-top-ten`) blocks both, in every workflow file.
- **pnpm supply-chain policy** lives in `pnpm-workspace.yaml`:
  `minimumReleaseAge: 10080` (7 days), `blockExoticSubdeps`, `trustPolicy:
  no-downgrade`, `allowBuilds` (pnpm 11+ fails the install on an unapproved
  build script) and `overrides` (CVE floors on transitive deps); `.npmrc`
  keeps `min-release-age=7` in step. A needed-now release goes into
  `minimumReleaseAgeExclude` with a `Remove after YYYY-MM-DD` line, like every
  dated waiver: `scripts/check-waivers.sh` (`just sec`, CI `sast`, nightly
  appsec run) fails once the date has passed. The docker workflow also runs
  weekly with `pull: true`, so a stale or newly vulnerable base image turns
  it red without a commit.
- **Signing is local-only**: `just docker-sign` / `docker-verify <image>` use
  cosign in key mode with `--tlog-upload=false` (`COSIGN_PRIVATE_KEY` from
  `.env`) on a *pushed* image reference — cosign cannot sign a local tag;
  CI builds, SBOMs (syft, 7-day artifact) and scans but does not push or sign.

---

## Comments

- Prefer clear names, types, structure, and tests over comments.
- Explain only non-obvious reasons, conditions that must remain true, promises to callers, or external limits. Never restate code, syntax, or change history.
- Put public API documentation at the declaration and local explanations beside the relevant code. Move long design discussions to design documents.
- Document only behavior callers need that types do not express: inputs, results, errors, resource ownership, concurrency, complexity, or units.
- Describe stable purpose and requirements, not incidental implementation details. Update documentation with any behavior change.
- Add detail only where hidden risk requires it, such as public APIs, unsafe code, hardware rules, or external protocols.
- Delete a comment if an expert reader would lose nothing without it.
