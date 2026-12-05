import { Global, Module } from "@nestjs/common";

import { AppLogger } from "./app-logger.service.js";

/** Import once to provide AppLogger throughout the module graph. */
@Global()
@Module({
  providers: [AppLogger],
  exports: [AppLogger],
})
export class LoggerModule {}
