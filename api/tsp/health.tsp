import "@typespec/http";

using TypeSpec.Http;

namespace Tasks;

/** Public process status; Kubernetes probes use the admin listener instead. */
model HealthStatus {
  /** Always "ok" — the process answered. */
  status: "ok";
  /** Service name (OTEL_SERVICE_NAME; "app" when unset). */
  service: string;
  /** NODE_ENV of the process ("development" when unset). */
  env: string;
  /** Whole seconds since the process started. */
  @minValue(0)
  uptimeSeconds: int32;
  /** Time of the answer, RFC 3339 UTC. */
  timestamp: utcDateTime;
}

@route("/health")
interface HealthOps {
  /** Report that the API process is up. */
  @get
  health(): HealthStatus;
}
