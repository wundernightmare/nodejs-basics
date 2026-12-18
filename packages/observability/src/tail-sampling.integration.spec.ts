import { readFile } from "node:fs/promises";

import { context, SpanStatusCode, trace, type Tracer } from "@opentelemetry/api";
import { OTLPTraceExporter } from "@opentelemetry/exporter-trace-otlp-grpc";
import { resourceFromAttributes } from "@opentelemetry/resources";
import { BasicTracerProvider, BatchSpanProcessor } from "@opentelemetry/sdk-trace-base";
import { ATTR_SERVICE_NAME } from "@opentelemetry/semantic-conventions";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import {
  type Collector,
  COLLECTOR_IMAGE,
  containerRuntimeAvailable,
  type VictoriaTraces,
  VICTORIA_TRACES_IMAGE,
  meta,
  OBSERVABILITY_COMPOSE_PATH,
  startCollector,
  startVictoriaTraces,
  testCase,
  unique,
} from "@base/testing";

import { traceSampler } from "./trace-sampler.js";

/** Verify each shipped collector policy against VictoriaTraces; a final sentinel proves absence. */
const runtime = await containerRuntimeAvailable();

/** A service exporting to `collector`, sampling at the head like a real one. */
function service(collector: Collector, headRatio = "1") {
  const name = unique("svc");
  const provider = new BasicTracerProvider({
    resource: resourceFromAttributes({ [ATTR_SERVICE_NAME]: name }),
    sampler: traceSampler(headRatio),
    spanProcessors: [new BatchSpanProcessor(new OTLPTraceExporter({ url: collector.otlpGrpc }))],
  });
  return { name, provider, tracer: provider.getTracer("tail-sampling-test") };
}

/** One trace: a root and a child, `ms` long by its timestamps (nothing sleeps). */
function send(
  tracer: Tracer,
  name: string,
  shape: { ms?: number; error?: boolean; subject?: unknown } = {},
): string {
  const end = Date.now();
  const start = end - (shape.ms ?? 5);
  const root = tracer.startSpan(name, { startTime: start });
  const child = tracer.startSpan(
    `${name} child`,
    { startTime: start },
    trace.setSpan(context.active(), root),
  );
  if (shape.error === true) child.setStatus({ code: SpanStatusCode.ERROR, message: "boom" });
  if (shape.subject !== undefined) {
    child.setAttribute("debug.subject", shape.subject as string);
  }
  child.end(end);
  root.end(end);
  return root.spanContext().traceId;
}

describe.skipIf(!runtime)(
  "tail sampling in the collector (integration)",
  { timeout: 60_000 },
  () => {
    meta({
      feature: "telemetry",
      owner: "@team-platform",
      tags: ["integration"],
    });

    let traces: VictoriaTraces;
    let dropping: Collector; // baseline 0 %: only what a policy keeps
    let keeping: Collector; // baseline 100 %

    beforeAll(async () => {
      traces = await startVictoriaTraces();
      [dropping, keeping] = await Promise.all([
        startCollector(traces, { baselinePercent: 0 }),
        startCollector(traces, { baselinePercent: 100 }),
      ]);
    }, 240_000);

    afterAll(async () => {
      await Promise.allSettled([dropping?.stop(), keeping?.stop(), traces?.stop()]);
    });

    /** Trace id → number of spans stored, once `sentinel` has arrived. */
    async function stored(serviceName: string, sentinel: string): Promise<Map<string, number>> {
      const read = async (): Promise<Map<string, number>> => {
        const found = new Map<string, number>();
        for (const t of await traces.traces(serviceName)) found.set(t.traceID, t.spans.length);
        return found;
      };
      await expect.poll(async () => (await read()).has(sentinel), { timeout: 30_000 }).toBe(true);
      return read();
    }

    it("the collector under test is the one the stack runs", async () => {
      await testCase("NB-1273", "Tail sampling: the tested image is the shipped one");
      const compose = await readFile(OBSERVABILITY_COMPOSE_PATH, "utf8");
      expect(compose).toContain(`image: \${DOCKER_HUB:-docker.io}/${COLLECTOR_IMAGE}`);
      expect(compose).toContain(`image: \${DOCKER_HUB:-docker.io}/${VICTORIA_TRACES_IMAGE}`);
    });

    it("keeps every trace with an error, every slow one and every debug subject's — whole — and drops the rest", async () => {
      await testCase("NB-1274", "Tail sampling: errors, slow traces and debug.subject are kept");
      const { name, provider, tracer } = service(dropping);
      for (let i = 0; i < 40; i += 1) send(tracer, `plain ${i}`);
      const errors = Array.from({ length: 5 }, (_, i) =>
        send(tracer, `error ${i}`, { error: true }),
      );
      const slow = Array.from({ length: 5 }, (_, i) => send(tracer, `slow ${i}`, { ms: 800 }));
      // The attribute's presence is the signal: any value, any type.
      const debug = ["tenant-42", "tenant-42", "", 42].map((subject, i) =>
        send(tracer, `debug ${i}`, { subject }),
      );
      const sentinel = send(tracer, "sentinel", { error: true });
      await provider.forceFlush();

      const kept = await stored(name, sentinel);
      const expected = [...errors, ...slow, ...debug, sentinel].toSorted();
      expect([...kept.keys()].toSorted()).toEqual(expected);
      // Whole traces: the root came along with the child that carried the reason.
      expect([...kept.values()].every((spans) => spans === 2)).toBe(true);
      await provider.shutdown();
    });

    it("keeps the configured share of everything else", async () => {
      await testCase("NB-1275", "Tail sampling: the baseline share is configurable");
      const { name, provider, tracer } = service(keeping);
      for (let i = 0; i < 20; i += 1) send(tracer, `plain ${i}`);
      const sentinel = send(tracer, "sentinel", { error: true });
      await provider.forceFlush();

      const kept = await stored(name, sentinel);
      expect(kept.size).toBe(21);
      await provider.shutdown();
    });

    it("only sees what the services send: head sampling below 1.0 hides errors from it", async () => {
      await testCase("NB-1276", "Tail sampling needs head sampling at 1.0");
      const unsampled = service(dropping, "0");
      const { name } = unsampled;
      for (let i = 0; i < 10; i += 1) send(unsampled.tracer, `error ${i}`, { error: true });
      await unsampled.provider.forceFlush();

      // The same service name at 1.0: its sentinel arrives, the ten errors never did.
      const sampled = new BasicTracerProvider({
        resource: resourceFromAttributes({ [ATTR_SERVICE_NAME]: name }),
        sampler: traceSampler("1"),
        spanProcessors: [new BatchSpanProcessor(new OTLPTraceExporter({ url: dropping.otlpGrpc }))],
      });
      const sentinel = send(sampled.getTracer("tail-sampling-test"), "sentinel", { error: true });
      await sampled.forceFlush();

      const kept = await stored(name, sentinel);
      expect([...kept.keys()]).toEqual([sentinel]);
      await Promise.all([unsampled.provider.shutdown(), sampled.shutdown()]);
    });
  },
);
