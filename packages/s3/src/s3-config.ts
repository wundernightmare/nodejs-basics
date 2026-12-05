import { Secret } from "@base/common";

/**
 * Configure S3 through a service-prefixed registry. Empty bucket disables the
 * integration. All waits, connections, and upload buffers have explicit bounds.
 * when_required avoids checksum trailers rejected by some compatible stores.
 */
export interface S3Config {
  bucket: string;
  endpoint: string;
  region: string;
  accessKeyId: string;
  secretAccessKey: Secret;
  usePathStyle: boolean;
  insecure: boolean;
  caFile: string;
  autoCreateBucket: boolean;
  dialTimeoutMs: number;
  opTimeoutMs: number;
  transferTimeoutMs: number;
  maxAttempts: number;
  maxConnsPerHost: number;
  uploadPartBytes: number;
  requestChecksum: "when_required" | "when_supported";
}

export const MIN_PART_BYTES = 5 * 1024 * 1024;

export const S3_DEFAULTS: S3Config = {
  bucket: "",
  endpoint: "",
  region: "us-east-1",
  accessKeyId: "",
  secretAccessKey: Secret.unset,
  usePathStyle: true,
  insecure: false,
  caFile: "",
  autoCreateBucket: false,
  dialTimeoutMs: 5_000,
  opTimeoutMs: 10_000,
  transferTimeoutMs: 60_000,
  maxAttempts: 3,
  maxConnsPerHost: 32,
  uploadPartBytes: 16 * 1024 * 1024,
  requestChecksum: "when_required",
};

/** Whether a bucket is set: the switch for a service that can run without object storage. */
export function s3Configured(config: Pick<S3Config, "bucket">): boolean {
  return config.bucket !== "";
}

function bool(raw: string | undefined, fallback: boolean, key: string): boolean {
  if (raw === undefined || raw === "") return fallback;
  if (raw === "true" || raw === "1") return true;
  if (raw === "false" || raw === "0") return false;
  throw new Error(`s3: ${key} must be true or false, got ${JSON.stringify(raw)}`);
}

function int(raw: string | undefined, fallback: number, key: string): number {
  if (raw === undefined || raw === "") return fallback;
  const value = Number(raw);
  if (!Number.isInteger(value))
    throw new Error(`s3: ${key} must be an integer, got ${JSON.stringify(raw)}`);
  return value;
}

/** Reads `<prefix>S3_*` from `env` and validates the result. */
export function s3ConfigFromEnv(env: Record<string, string | undefined>, prefix = ""): S3Config {
  const key = (name: string): string => `${prefix}S3_${name}`;
  const text = (name: string, fallback: string): string => {
    const raw = env[key(name)];
    return raw === undefined || raw === "" ? fallback : raw;
  };
  const d = S3_DEFAULTS;
  return validateS3Config({
    bucket: text("BUCKET", d.bucket),
    endpoint: text("ENDPOINT", d.endpoint),
    region: text("REGION", d.region),
    accessKeyId: text("ACCESS_KEY_ID", d.accessKeyId),
    secretAccessKey: Secret.of(env[key("SECRET_ACCESS_KEY")]),
    usePathStyle: bool(env[key("USE_PATH_STYLE")], d.usePathStyle, key("USE_PATH_STYLE")),
    insecure: bool(env[key("INSECURE")], d.insecure, key("INSECURE")),
    caFile: text("CA_FILE", d.caFile),
    autoCreateBucket: bool(
      env[key("AUTO_CREATE_BUCKET")],
      d.autoCreateBucket,
      key("AUTO_CREATE_BUCKET"),
    ),
    dialTimeoutMs: int(env[key("DIAL_TIMEOUT_MS")], d.dialTimeoutMs, key("DIAL_TIMEOUT_MS")),
    opTimeoutMs: int(env[key("OP_TIMEOUT_MS")], d.opTimeoutMs, key("OP_TIMEOUT_MS")),
    transferTimeoutMs: int(
      env[key("TRANSFER_TIMEOUT_MS")],
      d.transferTimeoutMs,
      key("TRANSFER_TIMEOUT_MS"),
    ),
    maxAttempts: int(env[key("MAX_ATTEMPTS")], d.maxAttempts, key("MAX_ATTEMPTS")),
    maxConnsPerHost: int(
      env[key("MAX_CONNS_PER_HOST")],
      d.maxConnsPerHost,
      key("MAX_CONNS_PER_HOST"),
    ),
    uploadPartBytes: int(
      env[key("UPLOAD_PART_BYTES")],
      d.uploadPartBytes,
      key("UPLOAD_PART_BYTES"),
    ),
    requestChecksum: text("REQUEST_CHECKSUM", d.requestChecksum) as S3Config["requestChecksum"],
  });
}

/**
 * Fills the defaults and rejects a config the client could not run with —
 * every problem at once, so a deploy is fixed in one round.
 */
export function validateS3Config(partial: Partial<S3Config>): S3Config {
  const config: S3Config = { ...S3_DEFAULTS, ...partial };
  const problems: string[] = [];

  for (const field of [
    "dialTimeoutMs",
    "opTimeoutMs",
    "transferTimeoutMs",
    "maxAttempts",
    "maxConnsPerHost",
  ] as const) {
    if (!(config[field] >= 1)) problems.push(`${field} must be at least 1`);
  }
  if (!(config.uploadPartBytes >= MIN_PART_BYTES)) {
    problems.push(`uploadPartBytes must be at least ${MIN_PART_BYTES} (the S3 minimum part size)`);
  }
  if (config.requestChecksum !== "when_required" && config.requestChecksum !== "when_supported") {
    problems.push("requestChecksum must be when_required or when_supported");
  }
  if ((config.accessKeyId === "") !== !config.secretAccessKey.isSet) {
    problems.push("accessKeyId and secretAccessKey must be set together");
  }
  if (config.endpoint !== "") {
    let url: URL | undefined;
    try {
      url = new URL(config.endpoint);
    } catch {
      problems.push("endpoint must be a URL");
    }
    if (url !== undefined) {
      if (url.protocol !== "https:" && url.protocol !== "http:") {
        problems.push("endpoint must be http(s)");
      } else if (url.protocol === "http:" && !config.insecure) {
        problems.push("endpoint is http:// — set insecure to allow it");
      }
      if (url.username !== "" || url.password !== "") {
        problems.push("endpoint must not carry credentials");
      }
    }
  }
  if (problems.length > 0) throw new Error(`s3: invalid config: ${problems.join("; ")}`);
  return config;
}
