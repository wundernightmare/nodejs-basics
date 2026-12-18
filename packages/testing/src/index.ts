/** Shared test-only harness for metadata, integration services, telemetry, and properties. */
export {
  contractPath,
  loadOpenAPI,
  toJsonSchema,
  workspaceRoot,
  type OpenAPIContract,
  type ResolvedOperation,
  type ResponseHeaders,
} from "./contracts.js";
export { logEnvelopeProblems } from "./log-envelope.js";
export { captureLogs, type LogCapture } from "./logs.js";
export {
  meta,
  severity,
  Severity,
  testCase,
  testTags,
  type Feature,
  type Meta,
  type Tag,
} from "./meta.js";
export { metricValue } from "./metrics.js";
export { captureMetrics, type MetricsCapture } from "./metrics-capture.js";
export { propertyRuns } from "./property.js";
export { captureSpans, type SpanCapture } from "./spans.js";
export {
  integration,
  S3_TEST_CREDENTIALS,
  unique,
  type Integration,
  type Service,
} from "./services.js";
export { pausable, pause, PROXY_PORTS, proxied, proxiedPort } from "./chaos.js";
export { createPki, type Pki } from "./pki.js";
export {
  countSpans,
  EXPORT_METHOD,
  type ExportOptions,
  exportRequest,
  FIND_TRACES_METHOD,
  findTracesRequest,
  GATEWAY_ANSWERS,
  type GrpcServer,
  type HttpGateway,
  startGrpcServer,
  startHttpGateway,
} from "./grpc-stack.js";
export {
  BLOB_SHA256,
  BLOB_SIZE,
  type HttpStack,
  KAFKA_JSON,
  KAFKA_V2,
  startHttpStack,
} from "./http-stack.js";
export { type PgBouncer, type PgBouncerOptions, startPgBouncer } from "./pgbouncer.js";
export {
  type Collector,
  COLLECTOR_CONFIG_PATH,
  COLLECTOR_IMAGE,
  containerRuntimeAvailable,
  type CollectorOptions,
  type VictoriaTraces,
  VICTORIA_TRACES_IMAGE,
  OBSERVABILITY_COMPOSE_PATH,
  startCollector,
  startVictoriaTraces,
  type StoredSpan,
  type StoredTrace,
} from "./otel-collector.js";
export type { PausableService, ProxiedService, Proxy, ServiceProxy } from "./chaos.js";
