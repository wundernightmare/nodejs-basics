import * as allure from "allure-js-commons";

/** Replace the sample TestOps metadata and assign a unique case id to every test. */
export interface Meta {
  epic?: string;
  feature?: string;
  owner?: string;
  tags?: string[];
}

export const E2E: Meta = { epic: "nodejs-basics", owner: "@team-platform", tags: ["e2e"] };

/** Label the current test with suite-level metadata. Call first inside the test body. */
export async function meta(m: Meta): Promise<void> {
  const labels: PromiseLike<void>[] = [];
  if (m.epic) labels.push(allure.epic(m.epic));
  if (m.feature) labels.push(allure.feature(m.feature));
  if (m.owner) labels.push(allure.owner(m.owner));
  if (m.tags !== undefined && m.tags.length > 0) labels.push(allure.tags(...m.tags));
  await Promise.all(labels);
}

/** Bind the current test to its TestOps case (id + story + TMS link). */
export async function testCase(id: string, story: string): Promise<void> {
  await Promise.all([allure.allureId(id), allure.story(story), allure.tms(id, id)]);
}

export const { Severity } = allure;
