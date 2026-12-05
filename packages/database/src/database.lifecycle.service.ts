import { Inject, Injectable, type OnApplicationShutdown } from "@nestjs/common";
import { type Pool } from "pg";

import { ecsError, pinoLogger } from "@base/logger";

import { PG_POOL, PG_POOL_READONLY } from "./pg-pool.provider.js";

const logger = pinoLogger.child({ "log.logger": "DatabaseLifecycle" });

/** Close distinct pools after shutdown hooks that may still use them; safe to repeat. */
@Injectable()
export class DatabaseLifecycleService implements OnApplicationShutdown {
  private closed = false;

  constructor(
    @Inject(PG_POOL) private readonly primary: Pool,
    @Inject(PG_POOL_READONLY) private readonly readonly: Pool,
  ) {}

  async onApplicationShutdown(): Promise<void> {
    if (this.closed) return;
    this.closed = true;
    const pools = this.readonly === this.primary ? [this.primary] : [this.primary, this.readonly];
    const results = await Promise.allSettled(pools.map((pool) => pool.end()));
    for (const r of results) {
      if (r.status === "rejected")
        logger.warn({ ...ecsError(r.reason) }, "Postgres pool end failed");
    }
  }
}
