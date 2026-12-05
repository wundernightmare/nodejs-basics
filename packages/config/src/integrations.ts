/**
 * A connection variable enables its optional integration. Related settings
 * without that variable, or a missing required integration, fail startup.
 */
import { type ConfigGetter, processEnv, readString } from "./config.values.js";

export const INTEGRATIONS = {
  valkey: { key: "VALKEY_URL", prefix: "VALKEY_" },
  kafka: { key: "KAFKA_BROKERS", prefix: "KAFKA_" },
} as const;

export type Integration = keyof typeof INTEGRATIONS;

export const INTEGRATION_NAMES = Object.keys(INTEGRATIONS) as Integration[];

export function integrationEnabled(name: Integration, config: ConfigGetter = processEnv): boolean {
  return readString(config, INTEGRATIONS[name].key) !== undefined;
}

/**
 * What is wrong with the integrations' settings, for an app that needs
 * `requires`. `setExplicitly`: the key was set in the environment or the
 * YAML file — a registry default is not a sign of intent.
 */
export function integrationProblems(
  requires: readonly Integration[],
  setExplicitly: (key: string) => boolean,
  keys: readonly string[],
): string[] {
  return INTEGRATION_NAMES.flatMap((name) => {
    const { key, prefix } = INTEGRATIONS[name];
    if (integrationEnabled(name)) return [];
    if (requires.includes(name)) return [`${key} is required: this app needs ${name}`];
    const stray = keys.filter((k) => k.startsWith(prefix) && setExplicitly(k));
    return stray.length === 0
      ? []
      : [`${stray.join(", ")} set without ${key}: set ${key} to use ${name}, or remove them`];
  });
}
