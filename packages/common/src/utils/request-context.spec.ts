import { describe, expect, it } from "vitest";

import { meta, testCase } from "@base/testing";

import { problemDetail } from "./problem-detail.js";
import {
  getRequestId,
  isDebugLogging,
  isValidRequestId,
  withDebugLogging,
  withRequestId,
} from "./request-context.js";

describe("isValidRequestId", () => {
  meta({ feature: "api", owner: "@team-platform", tags: ["unit"] });
  it("accepts 1–128 printable non-space ASCII characters", async () => {
    await testCase("NB-2054", "isValidRequestId");
    expect(isValidRequestId("X7K2P9M4")).toBe(true);
    expect(isValidRequestId("01J8Z1K5Q3-abc_def.ghi")).toBe(true);
    expect(isValidRequestId("a".repeat(128))).toBe(true);
  });

  it("rejects empty, too long, whitespace, control and non-ASCII values", async () => {
    await testCase("NB-2055", "isValidRequestId");
    expect(isValidRequestId("")).toBe(false);
    expect(isValidRequestId("a".repeat(129))).toBe(false);
    expect(isValidRequestId("has space")).toBe(false);
    expect(isValidRequestId("tab\there")).toBe(false);
    expect(isValidRequestId("new\nline")).toBe(false);
    expect(isValidRequestId("ünïcode")).toBe(false);
    expect(isValidRequestId(undefined)).toBe(false);
    expect(isValidRequestId(42)).toBe(false);
  });
});

describe("withDebugLogging / isDebugLogging", () => {
  meta({ feature: "api", owner: "@team-platform", tags: ["unit"] });
  it("is off outside a marked context and on inside, including async continuations", async () => {
    await testCase("NB-2056", "withDebugLogging / isDebugLogging");
    expect(isDebugLogging()).toBe(false);
    const inside = await withDebugLogging(async () => {
      await Promise.resolve();
      return isDebugLogging();
    });
    expect(inside).toBe(true);
    expect(isDebugLogging()).toBe(false);
  });
});

describe("problemDetail", () => {
  meta({ feature: "api", owner: "@team-platform", tags: ["unit"] });
  it("builds an RFC 9457 body with the request_id extension from the context", async () => {
    await testCase("NB-2057", "problemDetail");
    const body = withRequestId("REQ1", () =>
      problemDetail(404, "no such task", { instance: "/x" }),
    );
    expect(body).toEqual({
      type: "about:blank",
      title: "Not Found",
      status: 404,
      detail: "no such task",
      instance: "/x",
      request_id: "REQ1",
    });
    expect(getRequestId()).toBeUndefined();
  });

  it("omits request_id and detail when absent and falls back to a generic title", async () => {
    await testCase("NB-2058", "problemDetail");
    expect(problemDetail(418)).toEqual({ type: "about:blank", title: "Error", status: 418 });
  });
});
