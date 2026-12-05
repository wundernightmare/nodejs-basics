/** Typed fetch client; supply resilientFetch with passthrough4xx inside services. */
import createClient, { type Client, type ClientOptions } from "openapi-fetch";

import type { paths } from "./tasksapi.gen.js";

export type TasksClient = Client<paths>;

export function createTasksClient(options: ClientOptions & { baseUrl: string }): TasksClient {
  return createClient<paths>(options);
}
