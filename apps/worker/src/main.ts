// Telemetry MUST be the first import so instrumentation registers before any
// application modules load.
import "./instrumentation.js";

import "reflect-metadata";

import { NestFactory } from "@nestjs/core";

import { AppLogger } from "@base/logger";

import { WorkerModule } from "./worker.module.js";

/** Start background providers without an application HTTP listener. */
async function bootstrap(): Promise<void> {
  const app = await NestFactory.createApplicationContext(WorkerModule, { bufferLogs: true });
  const logger = app.get(AppLogger);
  app.useLogger(logger);
  app.enableShutdownHooks();
  logger.log("Worker started — consuming tasks.events", "Bootstrap");
}

void bootstrap();
