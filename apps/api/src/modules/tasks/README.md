# Tasks module

Example domain split into `domain`, `application`, `infrastructure`, and `http`.
Copy the structure and replace the business logic.

## Rules

- Domain contains data, errors, and repository ports without framework imports.
- Application implements writes through `IUnitOfWork` and reads through query
  services. It throws domain errors, never HTTP exceptions.
- Infrastructure implements repository ports. HTTP depends on application
  services, not infrastructure.
- `tasks.module.ts` binds the repository port and configuration-derived values.
  The schema belongs to `migrations/`, not the module.

Writes and their outbox events share one transaction. Atomicity alone does not
prevent concurrent modification: the repository's `WHERE version = $expected`
predicate detects concurrent updates and deletes as optimistic-lock conflicts.

```ts
return this.uow.runInTransaction(async () => {
  const existing = await this.repo.findById(id);
  if (!existing) throw new TaskNotFoundError(id);
  return this.repo.update(id, expectedVersion, patch);
});
```

## Try it

```sh
just deps && just dev

curl -i -X POST http://localhost:3000/tasks \
  -H 'Idempotency-Key: 11111111-1111-1111-1111-111111111111' \
  -H 'Content-Type: application/json' \
  -d '{"title":"first","description":"hello"}'

curl http://localhost:3000/tasks

curl -X PATCH http://localhost:3000/tasks/<id> \
  -H 'Content-Type: application/json' \
  -d '{"title":"renamed","expectedVersion":0}'

curl -X POST http://localhost:3000/tasks/<id>/archive \
  -H 'Content-Type: application/json' \
  -d '{"expectedVersion":1}'
```

Repeating a create with the same key replays its response and sets
`X-Idempotent-Replayed: true`. A stale version returns a 409 problem.
