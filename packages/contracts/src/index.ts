/** Generated HTTP and event contracts plus their typed client and validators. */
export type { components, operations, paths } from "./tasksapi.gen.js";
export { createTasksClient, type TasksClient } from "./client.js";

import type { components } from "./tasksapi.gen.js";

type Schemas = components["schemas"];

/** A single to-do item (GET /tasks/{id}, and the body of every write). */
export type Task = Schemas["Task"];
/** Lifecycle state of a task. */
export type TaskStatus = Schemas["TaskStatus"];
/** One row of GET /tasks. */
export type TaskListItem = Schemas["TaskListItem"];
/** Body of GET /tasks. */
export type TaskListPage = Schemas["TaskListPage"];
/** Body of POST /tasks. */
export type CreateTask = Schemas["CreateTask"];
/** Body of PATCH /tasks/{id}. */
export type UpdateTask = Schemas["UpdateTask"];
/** Body of POST /tasks/{id}/archive. */
export type ArchiveTask = Schemas["ArchiveTask"];
/** RFC 9457 problem details — every error response. */
export type Problem = Schemas["Problem"];
/** Body of GET /health. */
export type HealthStatus = Schemas["HealthStatus"];

export { isTaskCreatedEvent, type TaskCreatedEvent } from "./events.js";

/** Kafka topic of the task lifecycle events (a topic is not part of a JSON Schema). */
export const TASK_EVENTS_TOPIC = "tasks.events";
