import * as allure from "allure-js-commons";
import { beforeEach } from "vitest";

export type Feature =
  | "api"
  | "data"
  | "messaging"
  | "resilience"
  | "telemetry"
  | "runtime"
  | "security"
  | "testing";

export type Tag = "unit" | "integration" | "e2e" | "contract" | "property" | "smoke" | "chaos";

/** Suite metadata defined in TESTING.md. */
export interface Meta {
  feature: Feature;
  owner?: string;
  tags: Tag[];
}

/**
 * Apply suite metadata to every test of the enclosing `describe`. Allure's
 * runtime API labels the *current* test, so this registers a `beforeEach`;
 * call it once at the top of the `describe` body.
 *
 *   describe("cache reads", () => {
 *     meta({ feature: "data", owner: "@team-platform", tags: ["integration"] });
 *     …
 *   });
 */
export function meta(m: Meta): void {
  beforeEach(async () => {
    const labels: PromiseLike<void>[] = [allure.feature(m.feature), allure.tags(...m.tags)];
    if (m.owner) labels.push(allure.owner(m.owner));
    await Promise.all(labels);
  });
}

/**
 * Bind the current test to its TestOps case and TMS link. One id per test.
 * Related tests may share a Story to group them under the suite's Feature.
 * Call it first inside the test body; the title remains the behavior assertion.
 *
 *   it("creates a task", async () => {
 *     await testCase("NB-101", "task lifecycle");
 *     …
 *   });
 */
export async function testCase(id: string, story?: string): Promise<void> {
  const labels: PromiseLike<void>[] = [allure.allureId(id), allure.tms(id, id)];
  if (story !== undefined) labels.push(allure.story(story));
  await Promise.all(labels);
}

/** Add characteristic tags to the current test, such as fault injection with `chaos`. */
export async function testTags(...tags: Tag[]): Promise<void> {
  await allure.tags(...tags);
}

/** Mark the current test's severity (Allure's scale: blocker … trivial). */
export async function severity(level: allure.Severity | `${allure.Severity}`): Promise<void> {
  await allure.severity(level);
}

export { Severity } from "allure-js-commons";
