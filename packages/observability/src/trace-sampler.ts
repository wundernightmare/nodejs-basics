import {
  type Attributes,
  type Context,
  isSpanContextValid,
  type Link,
  type SpanKind,
  trace,
  TraceFlags,
} from "@opentelemetry/api";
import { TraceState } from "@opentelemetry/core";
import {
  RandomIdGenerator,
  type Sampler,
  SamplingDecision,
  type SamplingResult,
  TraceIdRatioBasedSampler,
} from "@opentelemetry/sdk-trace-base";

import { DEBUG_TRACESTATE_KEY, DEBUG_TRACESTATE_VALUE, isTraceForced } from "@base/logger";

export interface TraceSamplerOptions {
  /** OTEL_TRACES_SAMPLER_RATIO as it is in the environment. */
  ratio?: string | undefined;
  /**
   * Redraw the sampling decision of a remote parent and drop its tracestate
   * (OTEL_TRACES_REDRAW_REMOTE_PARENT). Default: false.
   */
  redrawRemoteParent?: boolean;
  /** Record the spans that are not sampled: the retroactive buffer keeps them. */
  recordUnsampled?: boolean;
}

/**
 * Make one sampling decision at the trace root and follow parent decisions.
 * Untrusted remote parents are resampled and lose tracestate to prevent callers
 * forcing traces. forceTrace always samples and marks debug traces.
 *
 * recordUnsampled records spans for retroactive export without changing their
 * downstream sampled flag. With collector tail sampling, head ratio must be 1.
 */
export function traceSampler(options: TraceSamplerOptions | string | undefined = {}): Sampler {
  return new TraceSampler(typeof options === "object" ? options : { ratio: options });
}

/** A tracestate with nothing in it: what overrides the one of a parent. */
const NO_STATE = new TraceState();

class TraceSampler implements Sampler {
  readonly #root: Sampler;
  readonly #redrawRemote: boolean;
  readonly #recordUnsampled: boolean;
  readonly #draw = new RandomIdGenerator();

  constructor(options: TraceSamplerOptions) {
    this.#root = new TraceIdRatioBasedSampler(samplerRatio(options.ratio));
    this.#redrawRemote = options.redrawRemoteParent ?? false;
    this.#recordUnsampled = options.recordUnsampled ?? false;
  }

  shouldSample(
    context: Context,
    traceId: string,
    spanName: string,
    spanKind: SpanKind,
    attributes: Attributes,
    links: Link[],
  ): SamplingResult {
    const result = this.#decide(context, traceId, spanName, spanKind, attributes, links);
    if (this.#recordUnsampled && result.decision === SamplingDecision.NOT_RECORD) {
      return { ...result, decision: SamplingDecision.RECORD };
    }
    return result;
  }

  #decide(
    context: Context,
    traceId: string,
    spanName: string,
    spanKind: SpanKind,
    attributes: Attributes,
    links: Link[],
  ): SamplingResult {
    const parent = trace.getSpanContext(context);
    const valid = parent !== undefined && isSpanContextValid(parent);
    const untrusted = valid && this.#redrawRemote && parent.isRemote === true;
    // What the new span inherits: nothing from a parent that is not there or
    // not trusted. (The tracer keeps the parent's tracestate unless it is
    // given another, so "nothing" has to be said with an empty one.)
    const state = valid && !untrusted ? parent.traceState : NO_STATE;

    if (isTraceForced(context)) {
      return {
        decision: SamplingDecision.RECORD_AND_SAMPLED,
        traceState: (state ?? NO_STATE).set(DEBUG_TRACESTATE_KEY, DEBUG_TRACESTATE_VALUE),
      };
    }
    if (!valid) {
      const drawn = this.#root.shouldSample(
        context,
        traceId,
        spanName,
        spanKind,
        attributes,
        links,
      );
      return { decision: drawn.decision };
    }
    if (untrusted) {
      const drawn = this.#root.shouldSample(
        context,
        this.#draw.generateTraceId(),
        spanName,
        spanKind,
        attributes,
        links,
      );
      return { decision: drawn.decision, traceState: NO_STATE };
    }
    const sampled = (parent.traceFlags & TraceFlags.SAMPLED) !== 0;
    return {
      decision: sampled ? SamplingDecision.RECORD_AND_SAMPLED : SamplingDecision.NOT_RECORD,
      // Stryker disable next-line ConditionalExpression: an absent tracestate and `undefined` are the same to the tracer
      ...(state !== undefined && { traceState: state }),
    };
  }

  toString(): string {
    const parts = [`root:${this.#root.toString()}`];
    if (this.#redrawRemote) parts.push("remote:redrawn");
    if (this.#recordUnsampled) parts.push("unsampled:recorded");
    return `ParentBased{${parts.join(",")}}`;
  }
}

export function samplerRatio(raw: string | undefined): number {
  if (raw === undefined || raw.trim() === "") return 1;
  const ratio = Number(raw);
  // Stryker disable next-line EqualityOperator: 1 is the fallback as well
  return Number.isFinite(ratio) && ratio >= 0 && ratio <= 1 ? ratio : 1;
}
