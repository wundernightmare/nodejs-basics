/**
 * Force sampling before span creation and propagate dbg=1 in tracestate.
 * followDebugTrace enables logs for marked spans. Untrusted remote parents
 * lose tracestate so external callers cannot forge debug traces.
 */
import {
  type Context,
  createContextKey,
  type SpanContext,
  trace,
  TraceFlags,
} from "@opentelemetry/api";

import { debugLoggingStorage, isDebugLogging } from "./request-context.js";

/** The tracestate key of the mark (a W3C simple key). */
export const DEBUG_TRACESTATE_KEY = "dbg";
/** The value of the mark. */
export const DEBUG_TRACESTATE_VALUE = "1";

const FORCE_TRACE = createContextKey("@base/common force-trace");

/**
 * `ctx` asking the sampler to sample the spans started under it and to mark
 * their trace as a debug trace. Use it before the span is started: the
 * decision of a span is taken once.
 */
export function forceTrace(ctx: Context): Context {
  return ctx.setValue(FORCE_TRACE, true);
}

/** Whether `ctx` was marked by forceTrace(). It is what a sampler asks. */
export function isTraceForced(ctx: Context): boolean {
  return ctx.getValue(FORCE_TRACE) === true;
}

/** Whether the span context belongs to a debug trace: sampled and marked. */
export function isDebugTrace(spanContext: SpanContext | undefined): boolean {
  return (
    spanContext !== undefined &&
    (spanContext.traceFlags & TraceFlags.SAMPLED) !== 0 &&
    spanContext.traceState?.get(DEBUG_TRACESTATE_KEY) === DEBUG_TRACESTATE_VALUE
  );
}

/**
 * Runs fn with debug logging on when the active span belongs to a debug
 * trace, and just runs it otherwise. Whatever starts the span of a unit of
 * work (a server, a consumer) calls it right after.
 */
export function followDebugTrace<T>(fn: () => T): T {
  if (isDebugLogging() || !isDebugTrace(trace.getActiveSpan()?.spanContext())) return fn();
  return debugLoggingStorage.run(true, fn);
}
