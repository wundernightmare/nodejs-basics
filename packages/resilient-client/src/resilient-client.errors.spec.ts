import { describe, expect, it } from "vitest";

import { meta, testCase } from "@base/testing";

import { OutboundError, PostbackError } from "./resilient-client.errors.js";

describe("OutboundError", () => {
  meta({ feature: "resilience", owner: "@team-platform", tags: ["unit"] });
  it("has name OutboundError", async () => {
    await testCase("NB-2200", "OutboundError");
    const err = new OutboundError("transient", "network", "msg");
    expect(err.name).toBe("OutboundError");
    expect(err).toBeInstanceOf(Error);
  });

  describe("factory methods", () => {
    it("circuitOpen — transient, includes target", async () => {
      await testCase("NB-2201", "factory methods");
      const err = OutboundError.circuitOpen("svc");
      expect(err.kind).toBe("transient");
      expect(err.errorType).toBe("circuit_open");
      expect(err.target).toBe("svc");
      expect(err.message).toContain("svc");
    });

    it("rateLimited — transient", async () => {
      await testCase("NB-2202", "factory methods");
      const err = OutboundError.rateLimited("svc");
      expect(err.kind).toBe("transient");
      expect(err.errorType).toBe("rate_limited");
      expect(err.target).toBe("svc");
    });

    it("network — transient, preserves cause", async () => {
      await testCase("NB-2203", "factory methods");
      const cause = new Error("ECONNRESET");
      const err = OutboundError.network(cause, "svc");
      expect(err.kind).toBe("transient");
      expect(err.errorType).toBe("network");
      expect(err.cause).toBe(cause);
      expect(err.target).toBe("svc");
    });

    it("network — target is optional", async () => {
      await testCase("NB-2204", "factory methods");
      const err = OutboundError.network(new Error("x"));
      expect(err.target).toBeUndefined();
    });

    it("timeout — transient", async () => {
      await testCase("NB-2205", "factory methods");
      const err = OutboundError.timeout("svc");
      expect(err.kind).toBe("transient");
      expect(err.errorType).toBe("timeout");
    });

    it("retriesExhausted — transient, carries lastStatus", async () => {
      await testCase("NB-2206", "factory methods");
      const err = OutboundError.retriesExhausted("svc", 503);
      expect(err.kind).toBe("transient");
      expect(err.errorType).toBe("retries_exhausted");
      expect(err.statusCode).toBe(503);
      expect(err.message).toContain("503");
    });

    it("clientError — fatal, carries status", async () => {
      await testCase("NB-2207", "factory methods");
      const err = OutboundError.clientError(404, "svc");
      expect(err.kind).toBe("fatal");
      expect(err.errorType).toBe("client_error");
      expect(err.statusCode).toBe(404);
    });

    it("noMatchingTarget — fatal", async () => {
      await testCase("NB-2208", "factory methods");
      const err = OutboundError.noMatchingTarget("https://unknown.host/foo");
      expect(err.kind).toBe("fatal");
      expect(err.errorType).toBe("no_matching_target");
      expect(err.message).toContain("unknown.host");
    });

    it("shuttingDown — fatal", async () => {
      await testCase("NB-2209", "factory methods");
      const err = OutboundError.shuttingDown();
      expect(err.kind).toBe("fatal");
      expect(err.errorType).toBe("shutting_down");
    });
  });
});

describe("PostbackError", () => {
  meta({ feature: "resilience", owner: "@team-platform", tags: ["unit"] });
  it("has name PostbackError and wraps cause", async () => {
    await testCase("NB-2210", "PostbackError");
    const cause = OutboundError.network(new Error("x"), "svc");
    const err = new PostbackError("retry_topic", cause);
    expect(err.name).toBe("PostbackError");
    expect(err.cause).toBe(cause);
    expect(err.message).toBe(cause.message);
  });

  describe("from()", () => {
    it("routes transient errors to retry_topic", async () => {
      await testCase("NB-2211", "from()");
      const err = PostbackError.from(OutboundError.network(new Error("x")));
      expect(err.routing).toBe("retry_topic");
    });

    it("routes fatal errors to dlq", async () => {
      await testCase("NB-2212", "from()");
      const err = PostbackError.from(OutboundError.clientError(400, "svc"));
      expect(err.routing).toBe("dlq");
    });
  });
});
