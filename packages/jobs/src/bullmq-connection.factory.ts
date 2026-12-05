import type { ConfigService } from "@nestjs/config";
import type { ConnectionOptions } from "bullmq";

import { buildValkeyConfig, createValkeyClient, toBullMqOptions } from "@base/cache";

/** Build separate BullMQ connections with the settings its blocking commands require. */
export function createBullMQConnection(config: ConfigService): ConnectionOptions {
  const built = buildValkeyConfig(config);
  const options = toBullMqOptions(built);
  if (built.topology !== "cluster") return options;
  return createValkeyClient(built, options);
}
