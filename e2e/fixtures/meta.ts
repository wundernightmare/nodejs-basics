import * as allure from "allure-js-commons";

import type { Meta as SuiteMeta } from "@base/testing";

export type Meta = SuiteMeta;

export const E2E: Omit<Meta, "feature"> = { owner: "@team-platform", tags: ["e2e"] };

/** Label the current test with suite-level metadata. Call first inside the test body. */
export async function meta(m: Meta): Promise<void> {
  const labels: PromiseLike<void>[] = [allure.feature(m.feature), allure.tags(...m.tags)];
  if (m.owner) labels.push(allure.owner(m.owner));
  await Promise.all(labels);
}

/** Bind the current test to its TestOps case, TMS link and optional Story group. */
export async function testCase(id: string, story?: string): Promise<void> {
  const labels: PromiseLike<void>[] = [allure.allureId(id), allure.tms(id, id)];
  if (story !== undefined) labels.push(allure.story(story));
  await Promise.all(labels);
}

export const { Severity } = allure;
