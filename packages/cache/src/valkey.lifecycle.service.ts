import { Inject, Injectable, OnApplicationShutdown } from "@nestjs/common";
import type { Redis as Valkey } from "iovalkey";

import type { ValkeyMetricsHandle } from "./valkey-metrics.js";

import { VALKEY_CLIENT, VALKEY_METRICS } from "./valkey.provider.js";

/** Disconnect cleanly and unregister metrics before the client becomes unusable. */
@Injectable()
export class ValkeyLifecycleService implements OnApplicationShutdown {
  constructor(
    @Inject(VALKEY_CLIENT) private readonly valkey: Valkey,
    @Inject(VALKEY_METRICS) private readonly metrics: ValkeyMetricsHandle,
  ) {}

  async onApplicationShutdown(): Promise<void> {
    this.metrics.dispose();
    await this.valkey.quit();
  }
}
