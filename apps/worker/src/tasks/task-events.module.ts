import { Module } from "@nestjs/common";

import { integrationEnabled } from "@base/config";
import { DatabaseModule } from "@base/database";
import { JobsModule } from "@base/jobs";
import { KafkaModule } from "@base/kafka";

import { TASK_JOBS, TaskEventsConsumer } from "./task-events.consumer.js";
import { TaskEventsProcessor } from "./task-events.processor.js";

/** Connect the consumer and processor through the configured job backend. */
@Module({
  imports: [
    ...(integrationEnabled("valkey") ? [] : [DatabaseModule]),
    JobsModule.forQueues([TASK_JOBS]),
    KafkaModule,
  ],
  providers: [TaskEventsConsumer, TaskEventsProcessor],
})
export class TaskEventsModule {}
