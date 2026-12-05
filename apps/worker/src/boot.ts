/**
 * Load configuration and CLI flags before other modules read process.env.
 * This module must not import anything that reads the environment itself.
 */
import { bootConfig } from "@base/config/boot";
import { logEventsReference } from "@base/logger/log-events";
import { metricsReference } from "@base/observability/metrics-registry";

bootConfig({
  name: "nodejs-basics-worker",
  defaults: { OTEL_SERVICE_NAME: "nodejs-basics-worker" },
  // Kafka → jobs: without Kafka there is nothing to do — exit 78. Jobs run on
  // BullMQ with VALKEY_URL, else on pg-boss in Postgres.
  requires: ["kafka"],
  references: {
    "metrics-reference": {
      help: "every metric: name, instrument, unit, labels, meaning, when to worry",
      text: metricsReference,
    },
    "log-events-reference": {
      help: "the log lines meant for machines (event.action): meaning and fields",
      text: logEventsReference,
    },
  },
});
