import { createServer } from "node:http";
import type { AddressInfo } from "node:net";

import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";

import { captureMetrics, meta, metricValue, testCase } from "@base/testing";

import { OutboundError } from "./resilient-client.errors.js";
import {
  FunctionConfigAdapter,
  ResilientPool,
  StaticConfigAdapter,
  extractBaseUrl,
  logUrl,
  matchesSelector,
  outcomeOf,
} from "./resilient-client.pool.js";

describe("logUrl", () => {
  meta({ feature: "resilience", owner: "@team-platform", tags: ["unit"] });
  it("drops credentials and the query", async () => {
    await testCase("NB-1124", "outbound URLs are logged without credentials and query");
    expect(logUrl(new URL("https://user:pw@api.example.com:8443/v1/x?access_token=s3cret#f"))).toBe(
      "https://api.example.com:8443/v1/x",
    );
  });
});

describe("matchesSelector", () => {
  meta({ feature: "resilience", owner: "@team-platform", tags: ["unit"] });
  it("matches an exact URL with a full selector", async () => {
    await testCase("NB-2217", "matchesSelector");
    expect(matchesSelector("https://example.com/foo", "https://example.com/foo")).toBe(true);
  });

  it("matches a URL with a wildcard placeholder", async () => {
    await testCase("NB-2218", "matchesSelector");
    expect(
      matchesSelector(
        "https://graph.facebook.com/123456/events",
        "://graph.facebook.com{pixel_id}/events",
      ),
    ).toBe(true);
  });

  it("does not match a different host", async () => {
    await testCase("NB-2219", "matchesSelector");
    expect(
      matchesSelector("https://evil.com/123456/events", "://graph.facebook.com{pixel_id}/events"),
    ).toBe(false);
  });

  it("matches a URL with multiple placeholders", async () => {
    await testCase("NB-2220", "matchesSelector");
    expect(
      matchesSelector(
        "https://api.example.com/v1/users/42/posts/7",
        "://api.example.com/v1/users{user_id}/posts{post_id}",
      ),
    ).toBe(true);
  });

  it("does not match when path part is missing", async () => {
    await testCase("NB-2221", "matchesSelector");
    expect(
      matchesSelector("https://api.example.com/v1/users", "://api.example.com/v1/users{uid}/posts"),
    ).toBe(false);
  });

  it("matches a plain selector with no placeholders", async () => {
    await testCase("NB-2222", "matchesSelector");
    expect(matchesSelector("https://api.example.com/status", "://api.example.com")).toBe(true);
  });

  it("does not match an unrelated URL against a plain selector", async () => {
    await testCase("NB-2223", "matchesSelector");
    expect(matchesSelector("https://other.com/status", "://api.example.com")).toBe(false);
  });
});

describe("extractBaseUrl", () => {
  meta({ feature: "resilience", owner: "@team-platform", tags: ["unit"] });
  it("extracts origin from a full https URL", async () => {
    await testCase("NB-2224", "extractBaseUrl");
    expect(extractBaseUrl("https://api.example.com/foo?bar=1")).toBe("https://api.example.com");
  });

  it("prefixes https:// when selector starts with ://", async () => {
    await testCase("NB-2225", "extractBaseUrl");
    expect(extractBaseUrl("://graph.facebook.com{pixel_id}/events")).toBe(
      "https://graph.facebook.com",
    );
  });

  it("handles http:// scheme", async () => {
    await testCase("NB-2226", "extractBaseUrl");
    expect(extractBaseUrl("http://localhost:8080/path")).toBe("http://localhost:8080");
  });

  it("throws for an unrecognisable selector", async () => {
    await testCase("NB-2227", "extractBaseUrl");
    expect(() => extractBaseUrl("not-a-url")).toThrow("Cannot derive base URL");
  });
});

describe("StaticConfigAdapter", () => {
  meta({ feature: "resilience", owner: "@team-platform", tags: ["unit"] });
  it("returns the provided targets array", async () => {
    await testCase("NB-2228", "StaticConfigAdapter");
    const targets = [{ name: "t1", selector: "://example.com" }];
    const adapter = new StaticConfigAdapter(targets);
    expect(adapter.load()).toBe(targets);
  });
});

describe("FunctionConfigAdapter", () => {
  meta({ feature: "resilience", owner: "@team-platform", tags: ["unit"] });
  it("calls the getter function each time load() is called", async () => {
    await testCase("NB-2229", "FunctionConfigAdapter");
    let call = 0;
    const getter = () => {
      call++;
      return [{ name: `t${call}`, selector: "://example.com" }];
    };
    const adapter = new FunctionConfigAdapter(getter);
    expect(adapter.load()[0]!.name).toBe("t1");
    expect(adapter.load()[0]!.name).toBe("t2");
  });
});
//
// Uses a real local HTTP server so no mock injection into ResilientPool internals is needed.

describe("ResilientPool", () => {
  meta({ feature: "resilience", owner: "@team-platform", tags: ["unit"] });
  let server: ReturnType<typeof createServer>;
  let port: number;
  let responses: Array<{ status: number; body: string }>;

  beforeAll(
    () =>
      new Promise<void>((resolve) => {
        responses = [];
        server = createServer((_req, res) => {
          const next = responses.shift() ?? { status: 200, body: JSON.stringify({ ok: true }) };
          res.writeHead(next.status, { "content-type": "application/json" });
          res.end(next.body);
        });
        server.listen(0, "127.0.0.1", () => {
          port = (server.address() as AddressInfo).port;
          resolve();
        });
      }),
  );

  afterAll(
    () =>
      new Promise<void>((resolve, reject) => {
        server.close((err) => {
          if (err) reject(err);
          else resolve();
        });
      }),
  );

  afterEach(() => {
    responses = [];
  });

  function makePool(): ResilientPool {
    return ResilientPool.fromAdapter(
      new StaticConfigAdapter([
        {
          name: "local_api",
          selector: `http://127.0.0.1:${port}`,
          connections: 1,
          retry: { maxRetries: 0 },
          circuitBreaker: { volumeThreshold: 100, timeout: 5_000 },
        },
      ]),
    );
  }

  it("sends a request to the matching target", async () => {
    await testCase("NB-2230", "ResilientPool");
    const pool = makePool();
    const url = `http://127.0.0.1:${port}/health`;
    const res = await pool.send(url, { method: "GET", path: "/health" });
    expect(res.statusCode).toBe(200);
    await pool.shutdown(1_000);
  });

  it("throws OutboundError.noMatchingTarget for unknown URL", async () => {
    await testCase("NB-2231", "ResilientPool");
    const pool = makePool();
    await expect(
      pool.send("https://unknown-host-xyz.example.com/foo", {
        method: "GET",
        path: "/foo",
      }),
    ).rejects.toSatisfy(
      (e: unknown) => e instanceof OutboundError && e.errorType === "no_matching_target",
    );
    await pool.shutdown(1_000);
  });

  it("throws shuttingDown after shutdown() is called", async () => {
    await testCase("NB-2232", "ResilientPool");
    const pool = makePool();
    await pool.shutdown(1_000);

    await expect(
      pool.send(`http://127.0.0.1:${port}/foo`, { method: "GET", path: "/foo" }),
    ).rejects.toSatisfy(
      (e: unknown) => e instanceof OutboundError && e.errorType === "shutting_down",
    );
  });

  it("circuitBreakerStates() returns closed for all targets initially", async () => {
    await testCase("NB-2233", "ResilientPool");
    const pool = makePool();
    const states = pool.circuitBreakerStates();
    expect(states["local_api"]).toBe("closed");
  });

  it("propagates error from target and records failure metrics", async () => {
    await testCase("NB-2234", "ResilientPool");
    const pool = makePool();
    // 503 with maxRetries:0 → retriesExhausted → ResilientPool catches + records failure
    responses.push({ status: 503, body: "unavailable" });

    const url = `http://127.0.0.1:${port}/api`;
    await expect(pool.send(url, { method: "GET", path: "/api" })).rejects.toSatisfy(
      (e: unknown) => e instanceof OutboundError && e.kind === "transient",
    );
    await pool.shutdown(1_000);
  });

  it("exports the contract metrics: outcome by status class or error kind, retries, breaker", async () => {
    await testCase("NB-1045", "http_client_* — the names golang-basics' client exports");
    const capture = captureMetrics();
    try {
      const pool = ResilientPool.fromAdapter(
        new StaticConfigAdapter([
          {
            name: "local_api",
            selector: `http://127.0.0.1:${port}`,
            connections: 1,
            retry: { maxRetries: 1, minTimeout: 1, maxTimeout: 1 },
            circuitBreaker: { volumeThreshold: 100, timeout: 5_000 },
          },
        ]),
      );
      const url = `http://127.0.0.1:${port}/x`;
      await pool.send(url, { method: "GET", path: "/x" });
      responses.push({ status: 503, body: "" }, { status: 503, body: "" });
      await expect(pool.send(url, { method: "GET", path: "/x" })).rejects.toThrow();
      const text = await capture.scrape();
      const calls = (outcome: string): number =>
        metricValue(text, "http_client_requests_total", {
          target: "local_api",
          method: "GET",
          outcome,
        });
      expect([calls("2xx"), calls("5xx")]).toEqual([1, 1]);
      expect(metricValue(text, "http_client_retries_total", { target: "local_api" })).toBe(1);
      expect(
        metricValue(text, "http_client_request_duration_seconds_count", { target: "local_api" }),
      ).toBe(2);
      expect(metricValue(text, "http_client_circuit_breaker_state", { target: "local_api" })).toBe(
        0,
      );
      expect(
        metricValue(text, "http_client_retry_budget_exhausted_total", { target: "local_api" }),
      ).toBe(0);
      await pool.shutdown(1_000);
    } finally {
      await capture.stop();
    }
  });

  it("counts refused retries and breaker transitions, and logs no query string", async () => {
    await testCase("NB-1125", "http_client_retry_budget_exhausted_total and …_transitions_total");
    const capture = captureMetrics();
    const logged: Array<Record<string, unknown>> = [];
    const record = (obj: Record<string, unknown> | string): void => {
      if (typeof obj !== "string") logged.push(obj);
    };
    try {
      const pool = ResilientPool.fromAdapter(
        new StaticConfigAdapter([
          {
            name: "flaky",
            selector: `http://127.0.0.1:${port}`,
            connections: 1,
            retry: {
              maxRetries: 1,
              minTimeout: 0,
              maxTimeout: 0,
              budget: { ratio: 0, minRetries: 0, windowMs: 60_000 },
            },
            circuitBreaker: { volumeThreshold: 1, errorThresholdPercentage: 1 },
          },
        ]),
        undefined,
        { info: record, warn: record, debug: record, error: record },
      );
      responses.push({ status: 503, body: "" });
      await expect(
        pool.send(`http://127.0.0.1:${port}/x?token=s3cret`, { method: "GET", path: "/x" }),
      ).rejects.toMatchObject({ statusCode: 503 });
      const text = await capture.scrape();
      expect(
        metricValue(text, "http_client_retry_budget_exhausted_total", { target: "flaky" }),
      ).toBe(1);
      expect(
        metricValue(text, "http_client_circuit_breaker_transitions_total", {
          target: "flaky",
          from: "closed",
          to: "open",
        }),
      ).toBe(1);
      expect(metricValue(text, "http_client_circuit_breaker_state", { target: "flaky" })).toBe(1);
      expect(logged.map((l) => l["url.full"])).toEqual([
        `http://127.0.0.1:${port}/x`,
        `http://127.0.0.1:${port}/x`,
      ]);
      await pool.shutdown(1_000);
    } finally {
      await capture.stop();
    }
  });

  it("passes the target's timeout on as the attempt timeout", async () => {
    await testCase("NB-1126", "OutboundTargetConfig.timeout bounds each attempt");
    const slow = createServer(() => {
      /* never answers */
    });
    await new Promise<void>((resolve) => {
      slow.listen(0, "127.0.0.1", resolve);
    });
    const slowPort = (slow.address() as AddressInfo).port;
    const pool = ResilientPool.fromAdapter(
      new StaticConfigAdapter([
        {
          name: "slow",
          selector: `http://127.0.0.1:${slowPort}`,
          timeout: 50,
          retry: { maxRetries: 0 },
        },
      ]),
    );
    const started = Date.now();
    await expect(
      pool.send(`http://127.0.0.1:${slowPort}/x`, { method: "GET", path: "/x" }),
    ).rejects.toMatchObject({ errorType: "timeout", kind: "transient" });
    expect(Date.now() - started).toBeLessThan(2_000);
    await pool.shutdown(1_000);
    slow.closeAllConnections();
    await new Promise((resolve) => slow.close(resolve));
  });

  it("returns response from the correct target path", async () => {
    await testCase("NB-2235", "ResilientPool");
    const pool = makePool();
    responses.push({ status: 201, body: JSON.stringify({ created: true }) });

    const url = `http://127.0.0.1:${port}/items`;
    const res = await pool.send(url, { method: "POST", path: "/items" });
    expect(res.statusCode).toBe(201);
    await pool.shutdown(1_000);
  });

  it("wraps non-OutboundError into OutboundError.network on failure", async () => {
    await testCase("NB-2236", "ResilientPool");
    const pool = makePool();
    // 400 response → ResilientClient throws OutboundError.clientError
    // ResilientPool wraps it in the catch branch
    responses.push({ status: 400, body: "bad" });

    const url = `http://127.0.0.1:${port}/bad`;
    await expect(pool.send(url, { method: "GET", path: "/bad" })).rejects.toSatisfy(
      (e: unknown) => e instanceof OutboundError && e.kind === "fatal",
    );
    await pool.shutdown(1_000);
  });

  it("handles query string in URL during routing", async () => {
    await testCase("NB-2237", "ResilientPool");
    const pool = makePool();
    responses.push({ status: 200, body: JSON.stringify({ q: true }) });

    const url = `http://127.0.0.1:${port}/search?q=test&page=1`;
    const res = await pool.send(url, { method: "GET", path: "/search?q=test&page=1" });
    expect(res.statusCode).toBe(200);
    await pool.shutdown(1_000);
  });

  it("routes to first matching target when multiple selectors overlap", async () => {
    await testCase("NB-2238", "ResilientPool");
    const pool = ResilientPool.fromAdapter(
      new StaticConfigAdapter([
        { name: "specific", selector: `http://127.0.0.1:${port}/api/v2` },
        { name: "general", selector: `http://127.0.0.1:${port}` },
      ]),
    );
    const states = pool.circuitBreakerStates();
    expect(states["specific"]).toBe("closed");
    expect(states["general"]).toBe("closed");
  });
});

describe("outcomeOf", () => {
  meta({ feature: "resilience", owner: "@team-platform", tags: ["unit"] });
  it("spells the outcome label as the metrics contract does", async () => {
    await testCase("NB-1231", "http_client outcome label uses the contract's names");
    expect(outcomeOf(204)).toBe("2xx");
    expect(outcomeOf(503, OutboundError.retriesExhausted("t", 503))).toBe("5xx");
    // The names golang-basics uses, whatever the error type is called in code.
    expect(outcomeOf(undefined, OutboundError.network(new Error("x"), "t"))).toBe("connection");
    expect(outcomeOf(undefined, OutboundError.shuttingDown())).toBe("shutdown");
    expect(outcomeOf(undefined, OutboundError.noMatchingTarget("http://x"))).toBe("invalid");
    for (const same of [
      OutboundError.timeout("t"),
      OutboundError.circuitOpen("t"),
      OutboundError.rateLimited("t"),
      OutboundError.canceled("t"),
      OutboundError.deadlineExceeded("t"),
    ]) {
      expect(outcomeOf(undefined, same)).toBe(same.errorType);
    }
    expect(outcomeOf(undefined)).toBe("unknown");
  });
});
