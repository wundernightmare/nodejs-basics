/** Initialize telemetry first; worker spans come from explicit Kafka and job tracing. */
// Must stay the first import: the service name default and the configuration.
import "./boot.js";

import { UndiciInstrumentation } from "@opentelemetry/instrumentation-undici";

import { setupTelemetry, type TelemetryHandle } from "@base/observability";

export const telemetry: TelemetryHandle = setupTelemetry({
  instrumentations: [new UndiciInstrumentation()],
});
