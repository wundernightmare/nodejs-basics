/**
 * Enforce request budgets before sending and through SET LOCAL in transactions.
 * ROLLBACK always proceeds. SQLSTATE 57014 under a deadline maps to
 * DeadlineExceededError. Client-side query_timeout is unsafe because the
 * server continues executing on that connection.
 */
import { DeadlineExceededError, remainingMs } from "@base/common";
import type { Pool, PoolClient } from "pg";

type QueryFn = (...args: unknown[]) => unknown;

const QUERY_CANCELED = "57014";
/**
 * Cleanup always goes out, budget or not: blocking a ROLLBACK after a
 * cancelled statement would hand the connection back to the pool inside an
 * aborted transaction.
 */
const ALWAYS = /^\s*ROLLBACK\b/iu;

function statementText(arg: unknown): string {
  if (typeof arg === "string") return arg;
  const text = (arg as { text?: unknown } | null)?.text;
  return typeof text === "string" ? text : "";
}

function translate(err: unknown): unknown {
  const canceled = (err as { code?: unknown } | null)?.code === QUERY_CANCELED;
  return canceled && remainingMs() !== undefined
    ? Object.assign(new DeadlineExceededError("postgres"), { cause: err })
    : err;
}

function guard(original: QueryFn): QueryFn {
  return function guardedQuery(this: unknown, ...args: unknown[]): unknown {
    const left = remainingMs();
    if (left === undefined || ALWAYS.test(statementText(args[0])))
      return original.apply(this, args);
    const cbIndex = args.findIndex((a) => typeof a === "function");
    if (left <= 0) {
      const err = new DeadlineExceededError("postgres");
      if (cbIndex === -1) return Promise.reject(err);
      (args[cbIndex] as (e: unknown) => void)(err);
      return undefined;
    }
    if (cbIndex !== -1) {
      const cb = args[cbIndex] as (e: unknown, r: unknown) => void;
      args[cbIndex] = (e: unknown, r: unknown): void => {
        cb(e === null || e === undefined ? e : translate(e), r);
      };
      return original.apply(this, args);
    }
    return (original.apply(this, args) as Promise<unknown>).catch((err: unknown) => {
      throw translate(err);
    });
  };
}

/** Applies the budget to every query of `pool` (wrap after tracePgPool: the check runs first). */
export function guardPgPool(pool: Pool): void {
  pool.on("connect", (client: PoolClient) => {
    const marked = client as PoolClient & { __baseDeadline?: true };
    if (marked.__baseDeadline) return;
    marked.__baseDeadline = true;
    const original = client.query.bind(client) as QueryFn;
    (client as unknown as { query: QueryFn }).query = guard(original);
  });
}

/** `SET LOCAL statement_timeout` for the rest of the budget; a no-op without one. */
export async function limitTransaction(client: PoolClient): Promise<void> {
  const left = remainingMs();
  if (left === undefined) return;
  if (left <= 0) throw new DeadlineExceededError("postgres");
  // An integer literal: SET does not take bind parameters.
  await client.query(`SET LOCAL statement_timeout = ${Math.ceil(left)}`);
}
