import {
  type Context,
  type TextMapGetter,
  type TextMapPropagator,
  defaultTextMapGetter,
} from "@opentelemetry/api";

import { DEBUG_TOKEN_HEADER, forceTrace, Secret } from "@base/logger";

/** Mark valid debug tokens before span creation; downstream state travels in W3C headers. */
export class DebugTokenPropagator implements TextMapPropagator {
  readonly #token: Secret;

  constructor(token: string | Secret | undefined) {
    this.#token = Secret.of(token);
  }

  inject(): void {
    // Nothing of its own travels.
  }

  extract(
    context: Context,
    carrier: unknown,
    getter: TextMapGetter = defaultTextMapGetter,
  ): Context {
    const raw = getter.get(carrier, DEBUG_TOKEN_HEADER);
    const got = Array.isArray(raw) ? raw[0] : raw;
    // An unset token equals nothing, and no token equals the empty string.
    return typeof got === "string" && this.#token.equals(got) ? forceTrace(context) : context;
  }

  fields(): string[] {
    return [];
  }
}
