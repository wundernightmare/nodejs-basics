/** Test the shipped collector image and config against real VictoriaTraces; startup refusal fails. */
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";

import {
  GenericContainer,
  getContainerRuntimeClient,
  type StartedTestContainer,
  Wait,
} from "testcontainers";

const DOCKER_HUB = process.env["DOCKER_HUB"] ?? "docker.io";
const ROOT = fileURLToPath(new URL("../../../", import.meta.url));

/** The collector config the repository ships, and the compose file that runs it. */
export const COLLECTOR_CONFIG_PATH = `${ROOT}docker/otel-collector/config.yaml`;
export const OBSERVABILITY_COMPOSE_PATH = `${ROOT}docker/observability.yml`;

/** The images of this fixture — the ones docker/observability.yml runs. */
export const COLLECTOR_IMAGE = "otel/opentelemetry-collector-contrib:0.162.0";
export const VICTORIA_TRACES_IMAGE = "victoriametrics/victoria-traces:v0.13.0";

const LABELS = { "nodejs-basics.role": "integration-test" };
const HOST_GATEWAY = [{ host: "host.docker.internal", ipAddress: "host-gateway" }];

/**
 * Whether a suite that starts its own containers can run. Locally a machine
 * without a container runtime skips such a suite; on CI (`CI` set) the answer
 * is always yes, so a missing runtime fails the suite instead of hiding it.
 */
export async function containerRuntimeAvailable(): Promise<boolean> {
  if (process.env["CI"]) return true;
  try {
    await getContainerRuntimeClient();
    return true;
  } catch {
    return false;
  }
}

export interface StoredSpan {
  /** The span's name. */
  operationName: string;
  /** Lowercase hex, as in a span context. */
  spanId: string;
  /** Lowercase hex; "" for a root. */
  parentSpanId: string;
  /** service.name of the resource that sent it. */
  service: string;
  /** Attributes by key; a value is whatever OTLP/JSON holds (stringValue, intValue, …) unwrapped. */
  attributes: Record<string, unknown>;
  /** Names of its events. */
  events: string[];
  /** W3C tracestate as it was exported; "" when there is none. */
  traceState: string;
}

export interface StoredTrace {
  /** Lowercase hex, as in a span context. */
  traceID: string;
  spans: StoredSpan[];
}

interface V1Tag {
  key: string;
  value: unknown;
}

interface V1Span {
  traceID: string;
  spanID: string;
  operationName: string;
  processID: string;
  references?: Array<{ refType: string; spanID: string }>;
  tags?: V1Tag[];
  logs?: Array<{ fields?: V1Tag[] }>;
}

interface V1Trace {
  traceID: string;
  processes: Record<string, { serviceName: string }>;
  spans: V1Span[];
}

function attributesOf(fields: V1Tag[] | undefined): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const { key, value } of fields ?? []) {
    if (value === "true") out[key] = true;
    else if (value === "false") out[key] = false;
    else if (typeof value === "string" && /^-?\d+(?:\.\d+)?$/u.test(value))
      out[key] = Number(value);
    else out[key] = value;
  }
  return out;
}

/** The traces in the data array of the Jaeger-compatible v1 API. */
function parseTraces(body: string): StoredTrace[] {
  const answer = JSON.parse(body) as { data?: V1Trace[] };
  return (answer.data ?? []).map((trace) => ({
    traceID: trace.traceID.toLowerCase(),
    spans: trace.spans.map((span) => {
      const attributes = attributesOf(span.tags);
      return {
        operationName: span.operationName,
        spanId: span.spanID.toLowerCase(),
        parentSpanId:
          span.references?.find((r) => r.refType === "CHILD_OF")?.spanID.toLowerCase() ?? "",
        service: trace.processes[span.processID]?.serviceName ?? "",
        attributes,
        events: (span.logs ?? []).map(
          (log) => log.fields?.find((field) => field.key === "event")?.value ?? "",
        ) as string[],
        traceState:
          typeof attributes["w3c.tracestate"] === "string" ? attributes["w3c.tracestate"] : "",
      };
    }),
  }));
}

export interface VictoriaTraces {
  /** The host port of its OTLP/gRPC receiver — where a collector exports to. */
  readonly otlpPort: number;
  /** Every trace of `service` it has stored. */
  traces(service: string): Promise<StoredTrace[]>;
  /** The spans it has stored of one trace (of every service); none when it has none. */
  trace(traceId: string): Promise<StoredSpan[]>;
  stop(): Promise<void>;
}

export async function startVictoriaTraces(): Promise<VictoriaTraces> {
  const container = await new GenericContainer(`${DOCKER_HUB}/${VICTORIA_TRACES_IMAGE}`)
    .withCommand([
      "-storageDataPath=/tmp/victoria-traces-data",
      "-otlpGRPCListenAddr=:4317",
      "-insert.indexFlushInterval=1s",
      "-search.latencyOffset=1s",
    ])
    .withExposedPorts(4317, 10428)
    .withLabels(LABELS)
    .withWaitStrategy(Wait.forHttp("/", 10428))
    .withStartupTimeout(90_000)
    .start();
  const query = `http://${container.getHost()}:${container.getMappedPort(10428)}/select/jaeger`;
  return {
    otlpPort: container.getMappedPort(4317),
    async traces(service) {
      const params = new URLSearchParams({ service, limit: "1000" });
      const res = await fetch(`${query}/api/traces?${params.toString()}`);
      if (res.status === 404) return [];
      if (!res.ok) throw new Error(`victoria-traces: ${res.status} ${await res.text()}`);
      return parseTraces(await res.text());
    },
    async trace(traceId) {
      const res = await fetch(`${query}/api/traces/${traceId}`);
      if (res.status === 404) return [];
      if (!res.ok) throw new Error(`victoria-traces: ${res.status} ${await res.text()}`);
      return parseTraces(await res.text()).flatMap((t) => t.spans);
    },
    async stop() {
      await container.stop({ timeout: 0 });
    },
  };
}

export interface Collector {
  /** `http://host:port` of its OTLP/gRPC receiver — OTEL_EXPORTER_OTLP_ENDPOINT for a service. */
  readonly otlpGrpc: string;
  stop(): Promise<void>;
}

export interface CollectorOptions {
  /** OTEL_TAIL_SAMPLING_PERCENTAGE: the share of otherwise uninteresting traces kept. */
  baselinePercent: number;
  /** OTEL_TAIL_DECISION_WAIT; the shipped default (10s) is sized for real traces. */
  decisionWait?: string;
}

export async function startCollector(
  traces: VictoriaTraces,
  options: CollectorOptions,
): Promise<Collector> {
  const config = await readFile(COLLECTOR_CONFIG_PATH, "utf8");
  let container: StartedTestContainer;
  const logs: string[] = [];
  try {
    container = await new GenericContainer(`${DOCKER_HUB}/${COLLECTOR_IMAGE}`)
      .withCommand(["--config=/etc/otelcol/config.yaml"])
      .withCopyContentToContainer([
        { content: config, target: "/etc/otelcol/config.yaml", mode: 0o644 },
      ])
      .withEnvironment({
        OTEL_TAIL_DECISION_WAIT: options.decisionWait ?? "1s",
        OTEL_TAIL_SAMPLING_PERCENTAGE: String(options.baselinePercent),
        // Through the host: no container network needed.
        OTEL_COLLECTOR_TRACES_ENDPOINT: `host.docker.internal:${traces.otlpPort}`,
      })
      .withExtraHosts(HOST_GATEWAY)
      .withExposedPorts(4317, 13133)
      .withLabels(LABELS)
      .withLogConsumer((stream) => {
        stream.on("data", (line: string) => {
          logs.push(line);
        });
      })
      // The image has no shell: health is asked from the host.
      .withWaitStrategy(Wait.forHttp("/", 13133))
      .withStartupTimeout(60_000)
      .start();
  } catch (err) {
    throw new Error(
      `the collector did not accept ${COLLECTOR_CONFIG_PATH}:\n${logs.join("").slice(-4000)}`,
      { cause: err },
    );
  }
  return {
    otlpGrpc: `http://${container.getHost()}:${container.getMappedPort(4317)}`,
    async stop() {
      await container.stop({ timeout: 0 });
    },
  };
}
