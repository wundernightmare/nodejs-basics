/**
 * Initialize telemetry first. In the Vite bundle, module-patching
 * instrumentations load too late; use framework plugins, diagnostics_channel,
 * and explicit package spans instead.
 */
// Must stay the first import: the service name default and the configuration.
import "./boot.js";

import { FastifyOtelInstrumentation } from "@fastify/otel";
import { UndiciInstrumentation } from "@opentelemetry/instrumentation-undici";

import { setupTelemetry, type TelemetryHandle } from "@base/observability";

export const fastifyOtelInstrumentation = new FastifyOtelInstrumentation({
  requestHook(span, request) {
    // HTTP semconv span name `{method} {route}` instead of plain "request".
    const route = request.routeOptions.url;
    if (route !== undefined) span.updateName(`${request.method} ${route}`);
    const requestId = request.headers["x-request-id"];
    if (requestId !== null && requestId !== undefined) {
      span.setAttribute("http.request.id", String(requestId));
    }
  },
});

export const telemetry: TelemetryHandle = setupTelemetry({
  instrumentations: [fastifyOtelInstrumentation, new UndiciInstrumentation()],
});
