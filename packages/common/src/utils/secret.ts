import { createHash, timingSafeEqual } from "node:crypto";
import { inspect } from "node:util";

const FINGERPRINT_HEX = 8;

function sha256(value: string): Buffer {
  return createHash("sha256").update(value).digest();
}

/**
 * Render as a redacted fingerprint in strings, JSON, and inspection. expose()
 * is the only accessor; call it only at the trust boundary. Empty input stays
 * visibly unset. The value remains in process memory and heap snapshots.
 */
export class Secret {
  /** The unset secret. */
  static readonly unset = new Secret(undefined);

  readonly #value: string | undefined;

  private constructor(value: string | undefined) {
    this.#value = value;
  }

  /** Wraps `value` as it is (whitespace included). Empty, null and undefined are "unset". */
  static of(value: string | Secret | null | undefined): Secret {
    if (value instanceof Secret) return value;
    if (value === undefined || value === null || value === "") return Secret.unset;
    return new Secret(value);
  }

  /** The secret itself; "" when unset. */
  expose(): string {
    return this.#value ?? "";
  }

  get isSet(): boolean {
    return this.#value !== undefined;
  }

  /**
   * Whether the secret is `candidate`, in time that depends on neither value
   * nor on their lengths (both are hashed first). An unset secret equals
   * nothing, the empty string included.
   */
  equals(candidate: string | undefined): boolean {
    if (this.#value === undefined || candidate === undefined) return false;
    return timingSafeEqual(sha256(this.#value), sha256(candidate));
  }

  /**
   * The first four bytes of the SHA-256 of the secret, in hex ("" when unset)
   * — what `printf %s "$SECRET" | sha256sum | cut -c1-8` prints. It tells
   * whether a secret changed across a rotation, or whether two instances hold
   * the same one, without showing it.
   *
   * Unsalted on purpose: salted, it could not be compared between processes.
   * The cost is that 32 bits of a digest confirm an offline guess — nothing
   * for a generated token, and a human-chosen password should not be a
   * service secret anyway.
   */
  fingerprint(): string {
    if (this.#value === undefined) return "";
    return sha256(this.#value).toString("hex").slice(0, FINGERPRINT_HEX);
  }

  toString(): string {
    return this.#value === undefined ? "" : `[redacted:${this.fingerprint()}]`;
  }

  /** Redacted too: what is serialised is about to be shown. It does not round-trip. */
  toJSON(): string {
    return this.toString();
  }

  [Symbol.toPrimitive](): string {
    return this.toString();
  }

  [inspect.custom](): string {
    return this.toString();
  }
}
