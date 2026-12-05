/** Domain errors carry no HTTP semantics; ERROR_MAP defines their transport status. */
import { DomainError } from "@base/common";

export class TaskNotFoundError extends DomainError {
  readonly _tag = "TaskNotFoundError" as const;
  constructor(id: string) {
    super(`Task ${id} not found`);
  }
}

export class TaskAlreadyArchivedError extends DomainError {
  readonly _tag = "TaskAlreadyArchivedError" as const;
  constructor(id: string) {
    super(`Task ${id} is already archived`);
  }
}
