import * as path from "node:path";

import { defineConfig } from "@playwright/test";

import { API_URL } from "./helpers/env.js";

const dirname = import.meta.dirname;

// @base/contracts (the typed client) resolves to its TypeScript source through
// `paths` in e2e/tsconfig.json — Playwright honours it, so the specs need no
// package build (the e2e-stack job builds none on the host).

/** Exercise real processes and cross-process flows through HTTP without a browser. */
export default defineConfig({
  testDir: "./tests",
  fullyParallel: false, // shared singleton services on fixed ports
  forbidOnly: !!process.env["CI"],
  retries: 0, // a flake is reported (Allure), never hidden behind a retry
  workers: 1,
  reporter: [
    ["list"],
    ["html", { outputFolder: "playwright-report", open: "never" }],
    [
      "allure-playwright",
      {
        resultsDir: process.env["ALLURE_RESULTS_DIR"] ?? "allure-results",
        detail: false,
        suiteTitle: false,
        environmentInfo: { layer: "e2e", runner: "playwright" },
        links: {
          tms: { urlTemplate: "https://testops.example.internal/project/1/test-cases/%s" },
          issue: { urlTemplate: "https://issues.example.internal/browse/%s" },
        },
      },
    ],
  ],
  use: {
    baseURL: API_URL,
    extraHTTPHeaders: { Accept: "application/json" },
    actionTimeout: 10_000,
    trace: "retain-on-failure", // request/response log for a failed test, nothing for a green one
  },
  projects: [{ name: "api" }],
  globalSetup: path.resolve(dirname, "global-setup.ts"),
  globalTeardown: path.resolve(dirname, "global-teardown.ts"),
  timeout: 30_000,
  expect: { timeout: 10_000 },
  outputDir: "test-results",
});
