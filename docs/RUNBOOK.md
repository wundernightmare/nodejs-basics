# Runbook

For whoever runs the api and the worker. The reference lists come from the
binary itself, so they always match the deployed version:

```sh
node dist/main.js --config-reference    # every setting: env key, YAML path, type, default
node dist/main.js --metrics-reference   # every metric: labels, meaning, when to worry
node dist/main.js --log-events-reference # the log lines for alerts and audits (event.action)
node dist/main.js --check-config        # validate this deployment's env + config.yaml (exit 0 / 78)
```

Each pod has an admin listener (port `ADMIN_PORT`, 9090 in a container; keep
it off the ingress): `/livez`, `/readyz`, `/metrics`, `/version`,
`/admin/config`, `/admin/log-level`, `/debug/heapdump`, `/debug/cpu-profile`.
Everything under `/admin/` and `/debug/` — reads too — needs
`Authorization: Bearer $ADMIN_TOKEN`; a pod without a token
does not start (unless `ADMIN_INSECURE=true` — never in production).

## A pod does not start

It exits with **78** and one log line `"log.level":"fatal"` listing every
configuration problem (unknown key, bad value, missing required). Fix the
values, check them with `--check-config`, roll out again. Any other early exit
is in the same log line's `message`.

## A pod is not ready

`curl :9090/readyz` names the failing check (`db` and `valkey` on the api,
`kafka` and `jobs` on the worker; an integration whose address is unset has
none — the startup line `integrations.resolved` says what a pod runs with):
`503 not_ready` is a critical dependency down — the pod gets no traffic until
it recovers, no restart needed. `degraded` is an optional one.

A worker whose `kafka` check says `consumer has not joined its group yet` for
longer than a rebalance is kept out of its consumer group. The usual cause is
a rollout that changes the assignment strategy (eager `roundrobin` / `range` ↔
`cooperative-sticky`): the broker refuses the new pods while an old one is in
the group — `Inconsistent group protocol` in their logs. Finish it with a
recreate (scale the old release to zero first), or give the new release a new
`group.id` (it starts from `KAFKA_CONSUMER_AUTO_OFFSET_RESET`, `earliest`:
expect the retained backlog again — handlers are idempotent).

## Something is wrong — where to look

Logs are one JSON object per line (envelope: `docs/log-envelope.schema.json`);
`service.version` and `host.hostname` say which build and which pod.

Find the request: every error response carries `errorId` and `request_id`;
both are fields of the matching log line (`error.id`, `http.request.id`), and
the log line carries `trace.id` for the trace in VictoriaTraces. A line with
`trace.unsampled_id` instead belongs to a trace that was not sampled: search
the logs by that id (every service of the request has it), there is no trace
to open. A `warn` or `error` line normally has `trace.id` even at a low
sampling ratio — it exports its trace (retroactive sampling); when it does
not, `trace_retro_triggers_total{outcome="rate_limited"}` says why.

One request, traced and logged at debug through every service whatever the
ratio and the level: send it with `X-Debug-Token: $DEBUG_TOKEN` (the response
says `X-Debug-Logging: on`).

More detail for a while, without a restart:

```sh
curl -X PUT ':9090/admin/log-level?level=debug&ttl=30m' -H "Authorization: Bearer $ADMIN_TOKEN"
```

It reverts by itself (`LOG_LEVEL_MAX_TTL`). One request only: send it with
`X-Debug-Token: $DEBUG_TOKEN`. One tenant or user, on every replica you ask:

```sh
curl -X PUT ':9090/admin/debug-subjects/tenant-42?ttl=15m' -H "Authorization: Bearer $ADMIN_TOKEN"
```

Logs never show a credential: values under secret-looking keys are
`[redacted]`, passwords in URLs `xxxxx`. A field you expected and see
redacted has a name that looks like a secret (`auth…`, `…token…`).

## Queries fail with PgGuardRailOffError

A new Postgres connection was discarded because a configured session timeout
is not in effect on it (`pg.guard_rail_off` in the logs names the parameter).
Either the value is one the server refuses, or a pooler in transaction mode
sits in between: there the timeouts belong on the role (`ALTER ROLE … SET
statement_timeout = …`) with `DATABASE_STATEMENT_TIMEOUT_MS`,
`DATABASE_LOCK_TIMEOUT_MS` and `DATABASE_IDLE_IN_TRANSACTION_TIMEOUT_MS` set
to `0`.

## Clients get 429

The service's own limit (`HTTP_RATE_LIMIT`, `HTTP_RATE_LIMIT_PER_CLIENT`; off
unless set). `http_rate_limited_total{scope}` says which one: `global` — more
traffic than the service is allowed to take, scale or raise the limit;
`client` — single addresses over their share. If every request is refused as
one client behind a load balancer, `HTTP_TRUSTED_PROXIES` is missing: the
balancer's address is the client. `client.address` in the access log shows
who the service thinks is calling.

## A worker or relay stopped by itself

`background.panic` in the logs (with the stack) and
`background_panics_total{task}`: a bug escaped a background loop and the
process stopped in order to be restarted. The stack names the line.

## Signals

What each means is in `--metrics-reference` (`watch:`), the starter alerts
are `docker/prometheus/rules.yml`; what to do:

- **`outbox_dead` > 0** — events that will never be sent. `SELECT topic, key,
  attempts, last_error FROM outbox WHERE attempts >= <OUTBOX_MAX_ATTEMPTS>`;
  fix the cause, then `UPDATE outbox SET attempts = 0 …` to resend or delete
  the rows.
- **504s from the api** — a request ran out of its budget
  (`HTTP_REQUEST_TIMEOUT_MS`, or less when the caller sent
  `x-request-timeout-ms` — never below `HTTP_REQUEST_TIMEOUT_MIN_MS`, so a
  client cannot produce them on purpose): the trace shows which Postgres /
  Valkey / HTTP call took the time.
- **`http_unhandled_errors_total` rising** — a 500 nobody planned: the
  "Unhandled error" log line has the stack and the `error.id` the client got.
- **`outbox_oldest_age_seconds` over a minute** — Kafka is down or slow:
  `kafka_client_brokers_up`, `kafka_producer_records_total{result!="ok"}`, the
  relay's warn logs. Nothing is lost; it drains when Kafka is back.
- **Consumer lag growing** (the broker's
  `redpanda_kafka_consumer_group_lag_sum{redpanda_group="tasks-worker"}`) —
  the worker falls behind, the job queue is down (warn "Downstream
  unavailable"), or a message keeps failing while the dead-letter topic is
  missing (`kafka_consumer_records_total{result="failed"}`, warn "Could not
  dead-letter"). Scale the worker, fix the dependency, or provision
  `<topic>.dlq`; never move offsets by hand.
- **`kafka_consumer_records_total{result="dead_lettered"}` rising** — the
  worker gave up on messages and parked them on `<topic>.dlq` (log
  `kafka.dead_lettered`: the reason and the error; the record's `dlq_*`
  headers say where it came from). Fix the handler, then produce the parked
  records back to their source topic.
- **`kafka_producer_queue_bytes` near `kafka_producer_queue_max_bytes`, or
  send() failing `queue_full`** — the broker takes records slower than the app
  makes them (or is down). The queue is bounded on purpose (README "Kafka" →
  "Memory"): fix the broker side before raising
  `KAFKA_PRODUCER_QUEUE_MAX_KBYTES` together with the pod's memory limit.
- **`db_pool_pending_acquires` > 0 for minutes** — the Postgres pool is
  exhausted: slow queries (`db_query_duration_seconds` by `operation`,
  `pg_stat_activity` by `application_name`) or `DATABASE_POOL_MAX` too small
  for the load.
- **`job_runs_total{result="failed"}` rising** — jobs exhaust their attempts;
  the worker's error logs name the job.
- **`http_client_circuit_breaker_state` or
  `grpc_client_circuit_breaker_state` = 1** — a dependency failed enough to
  be cut off; calls fail fast until a probe succeeds (2 = probing). Look at
  the dependency (`*_client_requests_total` by `outcome` says how it failed).
- **`http_client_retry_budget_exhausted_total` growing** — a dependency fails
  often enough that the client stopped retrying it (the budget is `10 + 0.2 ×
  requests` per 10 s). Same place to look; do not raise the budget to make the
  number go away. `http_client_circuit_breaker_transitions_total` at a steady
  rate means the breaker flaps: the dependency recovers and fails again.
- **`nodejs_eventloop_delay_seconds{quantile="0.99"}` high, or
  `nodejs_heap_used_bytes` near `nodejs_heap_limit_bytes`** — take a heap
  snapshot before the pod is killed: `curl -X POST :9090/debug/heapdump -H
  "Authorization: Bearer $ADMIN_TOKEN"` (written to the pod, or to S3 when
  `HEAP_SNAPSHOT_S3_BUCKET` is set); open it in Chrome DevTools → Memory.
- **The pod is OOM-killed (exit code 137) with no "near OOM" warning and no
  heap snapshot** — the V8 heap limit is above what the container can hold, so
  the kernel kills it first. The service says so at boot ("V8 heap limit
  leaves no room in the container", with a suggested value) and
  `nodejs_heap_limit_bytes` sits above ~75 % of
  `nodejs_container_memory_limit_bytes`. Set `--max-old-space-size` (in
  `NODE_OPTIONS`) to the suggested value, next to the container's memory
  limit, and change the two together: the heap limit is fixed at start.
- **`tiercache_l2_bypassed_total` growing** — Valkey is failing and the
  two-level cache skips it: every miss goes to the source of truth. Reads keep
  working; look at Valkey. `tiercache_reads_total{result="stale_error"}` means
  the source itself fails and expired values are being served.
- **CPU high, latency up** — `curl -X POST -o cpu.cpuprofile
  ':9090/debug/cpu-profile?seconds=30' -H "Authorization: Bearer $ADMIN_TOKEN"`
  (1–60 s; open it in Chrome DevTools → Performance, or speedscope).

## Rotating a secret

A changed Secret is a rolling restart (Stakater Reloader or a Secret checksum
annotation); `*_PASSWORD_FILE` is read once at startup.
