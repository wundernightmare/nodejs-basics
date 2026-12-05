import { type DynamicModule, Global, Module } from "@nestjs/common";

import { OutboxRelay } from "./outbox.relay.js";
import { OutboxWriter } from "./outbox.writer.js";

/** Provide transactional writes and optional Kafka relay; the schema comes from migrations. */
@Global()
@Module({})
export class OutboxModule {
  /**
   * `relay: false` — the writer alone, no Kafka: events stay in the table
   * until a process with the relay runs.
   */
  static forRoot(options: { relay: boolean }): DynamicModule {
    return {
      module: OutboxModule,
      providers: [OutboxWriter, ...(options.relay ? [OutboxRelay] : [])],
      exports: [OutboxWriter],
    };
  }
}
