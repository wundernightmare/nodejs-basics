import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { parseAllDocuments } from "yaml";

import { logEnvelopeProblems, meta, testCase, workspaceRoot } from "@base/testing";

const KEYS = [
  "PORT",
  "ADMIN_PORT",
  "APP_CONFIG_FILE",
  "DATABASE_URL",
  "DATABASE_POOL_MAX",
  "ADMIN_TOKEN",
  "KAFKA_PRODUCER_LINGER_MS",
  "KAFKA_EXTRA_PROPERTIES",
  "LOG_LEVEL",
  "OUTBOX_BATCH_SIZE",
  "HEAP_OOM_POLL_INTERVAL_MS",
  "LOG_LEVEL_MAX_TTL",
  "OTEL_SERVICE_NAME",
  "OTEL_TRACES_TRUST_REMOTE_PARENT",
  "OTEL_TRACES_REDRAW_REMOTE_PARENT",
  "ALLOWED_ORIGINS",
  "VALKEY_URL",
  "VALKEY_PASSWORD",
  "KAFKA_BROKERS",
  "KAFKA_CONSUMER_EXTRA_PROPERTIES",
  "KAFKA_MESSAGE_MAX_BYTES",
  "KAFKA_CONSUMER_FETCH_MAX_BYTES",
  "KAFKA_CONSUMER_PARTITION_FETCH_MAX_BYTES",
] as const;

/** A fresh loader module: it loads once per process, these tests need one per case. */
function loader(): Promise<typeof import("./config.loader.js")> {
  vi.resetModules();
  return import("./config.loader.js");
}

describe("yamlConfigLoader + configSnapshot", () => {
  meta({
    feature: "runtime",
    owner: "@team-platform",
    tags: ["unit"],
  });

  let dir: string;
  const saved: Partial<Record<(typeof KEYS)[number], string | undefined>> = {};
  const file = (yaml: string): void => {
    const path = join(dir, "config.yaml");
    writeFileSync(path, yaml);
    process.env["APP_CONFIG_FILE"] = path;
  };

  // The loader writes every default into process.env; a case must not see the
  // last one's (a VALKEY_* default would read as "set without VALKEY_URL").
  let before: NodeJS.ProcessEnv = {};
  const dropLoaded = (): void => {
    for (const k of Object.keys(process.env)) {
      if (!(k in before)) Reflect.deleteProperty(process.env, k);
    }
  };

  // Loads with `env` on top of the case's environment; `admin: false` = no admin listener.
  const load = async (env: Record<string, string>, admin?: boolean): Promise<void> => {
    dropLoaded();
    Object.assign(process.env, env);
    const { yamlConfigLoader } = await loader();
    yamlConfigLoader(admin === undefined ? {} : { admin });
  };
  // The problem lines a config file produces, [] when it loads.
  const problems = async (yaml: string): Promise<string[]> => {
    dropLoaded(); // the last attempt's defaults (and APP_CONFIG_FILE)
    file(yaml);
    const { yamlConfigLoader } = await loader();
    try {
      yamlConfigLoader();
    } catch (err) {
      return (err as Error).message.split("\n").filter((l) => l.startsWith("  - "));
    }
    return [];
  };

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "config-spec-"));
    before = { ...process.env };
    for (const k of KEYS) {
      saved[k] = process.env[k];
      delete process.env[k];
    }
  });
  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
    dropLoaded();
    for (const k of KEYS) {
      if (saved[k] === undefined) delete process.env[k];
      else process.env[k] = saved[k];
    }
  });

  it("reports env > yaml > default provenance per registered key", async () => {
    await testCase("NB-960", "every key shows its value and where it came from");
    file("app:\n  port: 4000\n  admin_port: 9999\nDATABASE_POOL_MAX: 7\n");
    process.env["PORT"] = "3333"; // env wins over yaml

    const { yamlConfigLoader, configSnapshot } = await loader();
    yamlConfigLoader();
    const snap = configSnapshot();

    expect(snap.config["PORT"]).toBe("3333");
    expect(snap.sources["PORT"]).toBe("env");
    expect(snap.config["ADMIN_PORT"]).toBe("9999");
    expect(snap.sources["ADMIN_PORT"]).toBe("yaml");
    expect(snap.config["DATABASE_POOL_MAX"]).toBe("7"); // a flat registry key
    expect(snap.config["DATABASE_URL"]).toBe("postgresql://app:app@localhost:5432/app");
    expect(snap.sources["DATABASE_URL"]).toBe("default");
    expect(snap.config["ADMIN_TOKEN"]).toBeNull();
    expect(snap.sources["ADMIN_TOKEN"]).toBe("unset");
  });

  it("the snapshot never holds a key the registry marks secret — only its fingerprint", async () => {
    await testCase("NB-1266", "Config: secret keys are fingerprinted in the snapshot");
    file("app:\n  port: 3000\n");
    process.env["ADMIN_TOKEN"] = "s3cret-admin-token";
    process.env["SENTRY_DSN"] = "https://publickey@o1.ingest.sentry.example/42";
    try {
      const { yamlConfigLoader, configSnapshot } = await loader();
      yamlConfigLoader();
      const snap = configSnapshot();
      // printf %s s3cret-admin-token | sha256sum | cut -c1-8
      expect(snap.config["ADMIN_TOKEN"]).toMatch(/^\[redacted:[0-9a-f]{8}\]$/u);
      expect(snap.config["SENTRY_DSN"]).toMatch(/^\[redacted:[0-9a-f]{8}\]$/u);
      expect(JSON.stringify(snap)).not.toMatch(/s3cret-admin-token|publickey/u);
      expect(snap.sources["ADMIN_TOKEN"]).toBe("env");
    } finally {
      delete process.env["ADMIN_TOKEN"];
      delete process.env["SENTRY_DSN"];
    }
  });

  it("fails the boot with every problem at once: unknown keys with a hint, bad values", async () => {
    await testCase("NB-961", "a typo or garbage in config.yaml is a startup error, not a default");
    file(
      [
        "databse:",
        "  url: postgresql://elsewhere/db",
        "kafka:",
        "  brokers: k:9092",
        "  producer:",
        "    linger_ms: 10ms",
        "app:",
        "  log_level: verbose",
        "outbox:",
        "  batch_size: -5",
        "SOMETHING_ELSE: 1",
      ].join("\n"),
    );
    process.env["PORT"] = "eighty"; // the environment is checked too

    const { yamlConfigLoader } = await loader();
    let message = "";
    try {
      yamlConfigLoader();
    } catch (err) {
      message = (err as Error).message;
    }
    expect(message.split("\n").filter((l) => l.startsWith("  - "))).toEqual([
      "  - unknown key databse.url — did you mean database.url?",
      "  - unknown key SOMETHING_ELSE",
      '  - PORT="eighty": expected an integer',
      '  - LOG_LEVEL="verbose": expected one of trace|debug|info|warn|error|fatal|silent (yaml: app.log_level)',
      '  - KAFKA_PRODUCER_LINGER_MS="10ms": expected an integer (yaml: kafka.producer.linger_ms)',
      '  - OUTBOX_BATCH_SIZE="-5": expected an integer >= 1 (yaml: outbox.batch_size)',
    ]);
  });

  it("takes a mapping at a JSON key's path, and loads once per process", async () => {
    await testCase("NB-962", "extra properties as YAML; ConfigModule reuses the boot-time load");
    file("kafka:\n  brokers: k:9092\n  extra_properties:\n    debug: broker\n");
    const { yamlConfigLoader } = await loader();
    const first = yamlConfigLoader();
    expect(process.env["KAFKA_EXTRA_PROPERTIES"]).toBe('{"debug":"broker"}');

    file("kafka:\n  brokers: k:9092\n  extra_properties: {}\nbogus: 1\n");
    expect(yamlConfigLoader()).toBe(first);
  });

  it("without a file still applies the defaults and checks the environment", async () => {
    await testCase("NB-963", "env-only containers get the same defaults and validation");
    process.env["APP_CONFIG_FILE"] = join(dir, "absent.yaml");
    process.env["OUTBOX_BATCH_SIZE"] = "0";
    const { yamlConfigLoader } = await loader();
    expect(() => yamlConfigLoader()).toThrow('OUTBOX_BATCH_SIZE="0": expected an integer >= 1');
    expect(process.env["DATABASE_URL"]).toBe("postgresql://app:app@localhost:5432/app");
  });

  it("refuses the retired remote-parent key instead of silently reversing its meaning", async () => {
    await testCase("NB-4001", "Config: retired telemetry keys fail at boot");
    process.env["OTEL_TRACES_TRUST_REMOTE_PARENT"] = "false";
    const { yamlConfigLoader } = await loader();
    expect(() => yamlConfigLoader()).toThrow(
      "OTEL_TRACES_TRUST_REMOTE_PARENT is retired: set OTEL_TRACES_REDRAW_REMOTE_PARENT to the opposite value",
    );
  });

  it("loads the shipped example config without a problem", async () => {
    await testCase("NB-970", "config.example.yaml stays valid as the registry changes");
    process.env["APP_CONFIG_FILE"] = join(workspaceRoot(), "apps/api/config.example.yaml");
    const { yamlConfigLoader, configSnapshot } = await loader();
    expect(() => yamlConfigLoader()).not.toThrow();
    expect(configSnapshot().sources["DATABASE_URL"]).toBe("yaml");
  });

  it("the Kubernetes example boots: its config.yaml plus the env its Deployment sets", async () => {
    await testCase("NB-1033", "examples/kafka-sasl-ssl/configmap.yaml stays a working start");
    const docs = parseAllDocuments(
      readFileSync(join(workspaceRoot(), "examples/kafka-sasl-ssl/configmap.yaml"), "utf8"),
    ).map((d) => d.toJS() as Record<string, any>); // oxlint-disable-line no-explicit-any -- a Kubernetes manifest read by key path, its shape is not typed here
    const configYaml = docs.find((d) => d["kind"] === "ConfigMap")?.["data"]["config.yaml"];
    const container = docs.find((d) => d["kind"] === "Deployment")?.["spec"]["template"]["spec"][
      "containers"
    ][0];
    const path = join(dir, "config.yaml");
    writeFileSync(path, String(configYaml));
    // The container's env, a Secret reference standing for its value; the image
    // default ADMIN_HOST (every interface), not the tests' loopback.
    const env: Record<string, string> = {};
    for (const e of container["env"] as { name: string; value?: string }[]) {
      env[e.name] = e.name === "APP_CONFIG_FILE" ? path : (e.value ?? "from-secret");
    }
    const host = process.env["ADMIN_HOST"];
    try {
      delete process.env["ADMIN_HOST"];
      await expect(load(env)).resolves.toBeUndefined();
      expect(process.env["KAFKA_SECURITY_PROTOCOL"]).toBe("SASL_SSL"); // the file was read
      const { ADMIN_TOKEN: _token, ...withoutToken } = env;
      await expect(load(withoutToken)).rejects.toThrow("ADMIN_TOKEN is empty");
    } finally {
      if (host === undefined) delete process.env["ADMIN_HOST"];
      else process.env["ADMIN_HOST"] = host;
    }
  });

  it("an entry point exits 78 with one ECS line on a bad configuration", async () => {
    await testCase("NB-971", "boot.ts: a config error is a clean, machine-readable exit");
    file("databse:\n  url: x\n");
    const { loadConfigOrExit } = await loader();
    const exit = vi.spyOn(process, "exit").mockImplementation(() => undefined as never);
    const written: [number, string][] = [];
    try {
      loadConfigOrExit({}, (fd, text) => {
        written.push([fd, text]);
      });
      expect(exit).toHaveBeenCalledWith(78);
      expect(written.map(([fd]) => fd)).toEqual([2]);
      const line = JSON.parse(written[0]?.[1] ?? "") as Record<string, string>;
      expect(line["log.level"]).toBe("fatal");
      expect(line["message"]).toContain("unknown key databse.url — did you mean database.url?");
      expect(line["event.action"]).toBe("config.invalid");
      expect(logEnvelopeProblems(line)).toEqual([]); // the same envelope as every other line
    } finally {
      exit.mockRestore();
    }
  });

  it("an empty value is no value: it neither shadows config.yaml nor the default", async () => {
    await testCase("NB-981", "KEY= (compose / helm for an unset knob) behaves as unset");
    file('app:\n  port: 4000\n  log_level_max_ttl: ""\n');
    process.env["PORT"] = ""; // would shadow the file
    process.env["HEAP_OOM_POLL_INTERVAL_MS"] = ""; // would reach parseInt("") → NaN
    const { yamlConfigLoader, configSnapshot } = await loader();
    yamlConfigLoader();
    const snap = configSnapshot();
    expect([snap.config["PORT"], snap.sources["PORT"]]).toEqual(["4000", "yaml"]);
    expect([
      snap.config["HEAP_OOM_POLL_INTERVAL_MS"],
      snap.sources["HEAP_OOM_POLL_INTERVAL_MS"],
    ]).toEqual(["10000", "default"]);
    expect([snap.config["LOG_LEVEL_MAX_TTL"], snap.sources["LOG_LEVEL_MAX_TTL"]]).toEqual([
      "24h",
      "default",
    ]);
  });

  it("an app's defaults go over the registry's, an empty value included", async () => {
    await testCase("NB-982", "each app names itself unless OTEL_SERVICE_NAME is set");
    process.env["APP_CONFIG_FILE"] = join(dir, "absent.yaml");
    process.env["OTEL_SERVICE_NAME"] = "";
    const { yamlConfigLoader } = await loader();
    yamlConfigLoader({ defaults: { OTEL_SERVICE_NAME: "my-app" } });
    expect(process.env["OTEL_SERVICE_NAME"]).toBe("my-app");
  });

  it("an integration is on when its connection variable is set, and never half-set", async () => {
    await testCase(
      "NB-1003",
      "integrations by presence: a stray group key or a needed one fails the start",
    );
    process.env["APP_CONFIG_FILE"] = join(dir, "absent.yaml");
    let { yamlConfigLoader } = await loader();
    expect(() => yamlConfigLoader()).not.toThrow(); // Postgres alone: both off, defaults are no intent
    const { integrationEnabled } = await import("./integrations.js");
    expect([integrationEnabled("valkey"), integrationEnabled("kafka")]).toEqual([false, false]);

    dropLoaded();
    ({ yamlConfigLoader } = await loader());
    expect(() => yamlConfigLoader({ requires: ["kafka"] })).toThrow(
      "KAFKA_BROKERS is required: this app needs kafka",
    );

    dropLoaded();
    file("cache:\n  password: s3cret\n"); // the secret arrived, the URL did not
    ({ yamlConfigLoader } = await loader());
    expect(() => yamlConfigLoader()).toThrow(
      "VALKEY_PASSWORD set without VALKEY_URL: set VALKEY_URL to use valkey, or remove them",
    );

    dropLoaded();
    process.env["VALKEY_URL"] = "redis://cache:6379";
    ({ yamlConfigLoader } = await loader());
    expect(() => yamlConfigLoader()).not.toThrow();
    expect(integrationEnabled("valkey")).toBe(true);
  });

  it("an admin listener others can reach needs a token, or an explicit ADMIN_INSECURE", async () => {
    await testCase("NB-1015", "no open log-level / heap-dump switch on a routable address");
    process.env["APP_CONFIG_FILE"] = join(dir, "absent.yaml");
    const host = process.env["ADMIN_HOST"]; // vitest.config.ts: loopback for every test
    try {
      delete process.env["ADMIN_HOST"]; // the default: every interface
      await expect(load({})).rejects.toThrow(
        'ADMIN_TOKEN is empty and ADMIN_HOST "0.0.0.0" is not loopback',
      );
      await expect(load({ ADMIN_INSECURE: "true" })).resolves.toBeUndefined();
      delete process.env["ADMIN_INSECURE"];
      await expect(load({ ADMIN_TOKEN: "t0ken" })).resolves.toBeUndefined();
      await expect(load({}, false)).resolves.toBeUndefined(); // no admin listener (migrate)
      for (const loopback of ["127.0.0.1", "::1", "localhost"]) {
        await expect(load({ ADMIN_HOST: loopback })).resolves.toBeUndefined();
      }
      await expect(load({ ADMIN_HOST: "10.0.0.7" })).rejects.toThrow("is not loopback");
    } finally {
      delete process.env["ADMIN_INSECURE"];
      if (host === undefined) delete process.env["ADMIN_HOST"];
      else process.env["ADMIN_HOST"] = host;
    }
  });

  it("Kafka sizes: only from their own keys, and consistent with each other", async () => {
    await testCase("NB-1025", "buffer sizes are explicit keys, checked at boot");
    expect(
      await problems(
        "kafka:\n  brokers: k:9092\n  consumer:\n    extra_properties:\n" +
          "      fetch.max.bytes: 1\n      sasl.password: s3cret\n",
      ),
    ).toEqual([
      '  - KAFKA_CONSUMER_EXTRA_PROPERTIES=…: expected no "fetch.max.bytes" — set ' +
        "KAFKA_CONSUMER_FETCH_MAX_BYTES instead (yaml: kafka.consumer.extra_properties)",
    ]);
    expect(
      await problems(
        "kafka:\n  brokers: k:9092\n  message_max_bytes: 2000000\n" +
          "  consumer:\n    fetch_max_bytes: 1048576\n    partition_fetch_max_bytes: 2097152\n",
      ),
    ).toEqual([
      "  - KAFKA_CONSUMER_FETCH_MAX_BYTES=1048576 must be at least KAFKA_MESSAGE_MAX_BYTES=2000000",
      "  - KAFKA_CONSUMER_PARTITION_FETCH_MAX_BYTES=2097152 must be at most " +
        "KAFKA_CONSUMER_FETCH_MAX_BYTES=1048576",
    ]);
    expect(await problems("kafka:\n  brokers: k:9092\n")).toEqual([]); // the defaults agree
  });

  it("max.poll.interval below the session timeout fails the boot, not the connect", async () => {
    await testCase("NB-1030", "librdkafka's poll ≥ session rule is checked at boot");
    expect(
      await problems(
        "kafka:\n  brokers: k:9092\n  consumer:\n    session_timeout_ms: 45000\n" +
          "    max_poll_interval_ms: 30000\n",
      ),
    ).toEqual([
      "  - KAFKA_CONSUMER_MAX_POLL_INTERVAL_MS=30000 must be at least " +
        "KAFKA_CONSUMER_SESSION_TIMEOUT_MS=45000",
    ]);
  });

  it("joins a YAML list into the comma-separated value the code splits", async () => {
    await testCase("NB-979", "list-valued settings can be written as YAML sequences");
    file("app:\n  allowed_origins:\n    - https://a.example\n    - https://b.example\n");
    const { yamlConfigLoader } = await loader();
    yamlConfigLoader();
    expect(process.env["ALLOWED_ORIGINS"]).toBe("https://a.example,https://b.example");
  });
});
