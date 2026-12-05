import "@typespec/json-schema";
import "./tasks.tsp";

using TypeSpec.JsonSchema;

/**
 * Kafka event contract shared by producer and consumer. Add fields only as
 * optional; never remove fields or change their types.
 */
@jsonSchema
namespace TasksEvents;

/** Published to the `tasks.events` topic when a task is created; record key = task id. */
model TaskCreatedEvent {
  /** Event type; one topic may carry several. */
  type: "task.created";

  /** The task's id (also the record key). */
  id: Tasks.TaskId;

  /** Title at creation time. */
  title: string;

  /** Creation time, RFC 3339 UTC. */
  createdAt: utcDateTime;
}
