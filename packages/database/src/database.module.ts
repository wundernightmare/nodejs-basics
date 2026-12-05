import { type FactoryProvider, Global, Module } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";

import { buildDbRateLimiter, DbRateLimiter } from "@base/resilience";

import { DatabaseLifecycleService } from "./database.lifecycle.service.js";
import {
  PG_BREAKER,
  PG_CONFIG,
  PG_POOL,
  PG_POOL_READONLY,
  pgBreakerProvider,
  pgConfigProvider,
  pgPoolProvider,
  pgReadonlyPoolProvider,
} from "./pg-pool.provider.js";

const dbRateLimiterProvider: FactoryProvider<DbRateLimiter> = {
  provide: DbRateLimiter,
  inject: [ConfigService],
  useFactory: (config: ConfigService): DbRateLimiter =>
    new DbRateLimiter(buildDbRateLimiter(config)),
};

/** Provide pools and database safeguards; ORM integration remains application-owned. */
@Global()
@Module({
  providers: [
    pgConfigProvider,
    pgPoolProvider,
    pgReadonlyPoolProvider,
    pgBreakerProvider,
    dbRateLimiterProvider,
    DatabaseLifecycleService,
  ],
  exports: [PG_POOL, PG_POOL_READONLY, PG_CONFIG, PG_BREAKER, DbRateLimiter],
})
export class DatabaseModule {}
