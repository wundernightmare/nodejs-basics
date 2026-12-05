#!/usr/bin/env node
/**
 * Rebuild on change and restart only after a successful build, preserving the
 * last good process on errors. Remaining arguments pass to Node. Environment
 * overrides the local admin-port, insecure-admin, and shutdown-delay defaults.
 */
import { spawn } from "node:child_process";
import { resolve } from "node:path";

const appDir = process.cwd();
const entry = resolve(appDir, "dist/main.js");
const ADMIN_PORT_FLAG = "--admin-port=";
const adminPort = process.argv
  .find((a) => a.startsWith(ADMIN_PORT_FLAG))
  ?.slice(ADMIN_PORT_FLAG.length);
if (adminPort !== undefined && (process.env.ADMIN_PORT ?? "") === "")
  process.env.ADMIN_PORT = adminPort;
for (const [key, value] of [
  ["ADMIN_INSECURE", "true"],
  ["HTTP_SHUTDOWN_DELAY_MS", "0"],
])
  if ((process.env[key] ?? "") === "") process.env[key] = value;
// Everything else goes to node, e.g. --inspect, --inspect-brk=9229.
const extraNodeArgs = process.argv.slice(2).filter((a) => !a.startsWith(ADMIN_PORT_FLAG));

const vite = spawn("pnpm", ["exec", "vite", "build", "--watch", "--logLevel", "info"], {
  cwd: appDir,
  stdio: ["ignore", "pipe", "inherit"],
  env: { ...process.env, VITE_WATCH: "1" },
});

let app = null;
let stopping = false;
let generation = 0;

function startApp() {
  const gen = ++generation;
  const child = spawn(process.execPath, ["--enable-source-maps", ...extraNodeArgs, entry], {
    cwd: appDir,
    stdio: "inherit",
    env: process.env,
  });
  app = child;
  child.on("exit", (code, signal) => {
    if (app === child) app = null;
    if (!stopping && gen === generation) {
      console.error(`dev: app exited (${signal ?? code}); waiting for the next build`);
    }
  });
}

function restartApp() {
  const running = app;
  if (!running) {
    startApp();
    return;
  }
  const gen = ++generation; // invalidates the "app exited" message of the old process
  running.once("exit", () => {
    if (!stopping && gen === generation) startApp();
  });
  running.kill("SIGTERM");
}

vite.stdout.on("data", (chunk) => {
  const text = chunk.toString();
  process.stdout.write(text);
  // Vite prints "built in <n>ms" after every successful (re)build.
  if (/built in/u.test(text)) restartApp();
});

function stop(signal) {
  if (stopping) return;
  stopping = true;
  app?.kill("SIGTERM");
  vite.kill(signal);
  setTimeout(() => process.exit(0), 3000).unref();
}
process.on("SIGINT", () => {
  stop("SIGINT");
});
process.on("SIGTERM", () => {
  stop("SIGTERM");
});
vite.on("exit", (code) => {
  if (!stopping) {
    console.error(`dev: vite exited with ${code}`);
    app?.kill("SIGTERM");
    process.exit(code ?? 1);
  }
});
