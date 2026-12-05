import { type DynamicModule, Global, Module, type Provider } from "@nestjs/common";

import { IdempotencyInterceptor } from "./idempotency.interceptor.js";
import { valkeyIdempotencyStoreProvider } from "./idempotency.store.js";

/** Use Valkey by default or supply a Postgres or custom store provider. */
@Global()
@Module({})
export class IdempotencyModule {
  static forRoot(options: { storeProvider?: Provider } = {}): DynamicModule {
    const storeProvider = options.storeProvider ?? valkeyIdempotencyStoreProvider;
    return {
      module: IdempotencyModule,
      providers: [storeProvider, IdempotencyInterceptor],
      exports: [IdempotencyInterceptor, storeProvider],
    };
  }
}
