/** Run OTLP/query gRPC and Caddy HTTP fixtures; minimal protobuf encoding avoids generated code. */
import { randomBytes } from "node:crypto";

import {
  Server,
  ServerCredentials,
  type ServerUnaryCall,
  type ServerWritableStream,
  type sendUnaryData,
} from "@grpc/grpc-js";
import { GenericContainer, Wait } from "testcontainers";

import type { Pki } from "./pki.js";

const DOCKER_HUB = process.env["DOCKER_HUB"] ?? "docker.io";
const LABELS = { "nodejs-basics.role": "integration-test" };

/** Full names of the methods the suites call. */
export const EXPORT_METHOD = "/opentelemetry.proto.collector.trace.v1.TraceService/Export";
export const FIND_TRACES_METHOD = "/integration.test.TraceQuery/FindTraces";

function varint(value: number | bigint): Buffer {
  const out: number[] = [];
  let rest = BigInt(value);
  while (rest >= 0x80n) {
    out.push(Number(rest & 0x7fn) | 0x80);
    rest >>= 7n;
  }
  out.push(Number(rest));
  return Buffer.from(out);
}

const LEN = 2;
const FIXED64 = 1;
const VARINT = 0;

function bytesField(field: number, payload: Buffer | string): Buffer {
  const body = typeof payload === "string" ? Buffer.from(payload) : payload;
  return Buffer.concat([varint((field << 3) | LEN), varint(body.length), body]);
}

function fixed64Field(field: number, value: bigint): Buffer {
  const body = Buffer.alloc(8);
  body.writeBigUInt64LE(value);
  return Buffer.concat([varint((field << 3) | FIXED64), body]);
}

function varintField(field: number, value: number | bigint): Buffer {
  return Buffer.concat([varint((field << 3) | VARINT), varint(value)]);
}

/** KeyValue{ key = 1, value = 2: AnyValue{ string_value = 1 } } */
function stringAttribute(key: string, value: string): Buffer {
  return Buffer.concat([bytesField(1, key), bytesField(2, bytesField(1, value))]);
}

export interface ExportOptions {
  /** `service.name` of the resource: what the spans are found by. */
  service: string;
  spans: number;
  /** Bytes of attribute on each span, so a batch has a size worth cutting. Default 16. */
  pad?: number;
}

/**
 * An OTLP ExportTraceServiceRequest: `spans` spans of one fresh trace.
 *
 *   ExportTraceServiceRequest{ resource_spans = 1: ResourceSpans{
 *     resource = 1: Resource{ attributes = 1 },
 *     scope_spans = 2: ScopeSpans{ spans = 2: Span{
 *       trace_id = 1, span_id = 2, name = 5, start = 7, end = 8, attributes = 9 } } } }
 */
export function exportRequest(options: ExportOptions): Buffer {
  const traceId = randomBytes(16);
  const now = BigInt(Date.now()) * 1_000_000n;
  const pad = stringAttribute("pad", "x".repeat(options.pad ?? 16));
  const spans = Array.from({ length: options.spans }, () =>
    bytesField(
      2,
      Buffer.concat([
        bytesField(1, traceId),
        bytesField(2, randomBytes(8)),
        bytesField(5, "work"),
        fixed64Field(7, now),
        fixed64Field(8, now + 1000n),
        bytesField(9, pad),
      ]),
    ),
  );
  const resource = bytesField(1, bytesField(1, stringAttribute("service.name", options.service)));
  const scopeSpans = bytesField(2, Buffer.concat(spans));
  return bytesField(1, Buffer.concat([resource, scopeSpans]));
}

/**
 * A FindTracesRequest for every trace of `service`:
 *
 *   FindTracesRequest{ query = 1: TraceQueryParameters{
 *     service_name = 1, start_time_min = 4, start_time_max = 5, search_depth = 8 } }
 */
export function findTracesRequest(service: string): Buffer {
  const seconds = (at: number): Buffer => varintField(1, Math.floor(at / 1000));
  const now = Date.now();
  return bytesField(
    1,
    Buffer.concat([
      bytesField(1, service),
      bytesField(4, seconds(now - 3_600_000)),
      bytesField(5, seconds(now + 3_600_000)),
      varintField(8, 10_000),
    ]),
  );
}

/** The length-delimited values of `field` in a message. */
function nested(message: Buffer, field: number): Buffer[] {
  const found: Buffer[] = [];
  let at = 0;
  const readVarint = (): number => {
    let value = 0n;
    let shift = 0n;
    for (;;) {
      const byte = message[at++];
      if (byte === undefined) throw new Error("protobuf: truncated varint");
      value |= BigInt(byte & 0x7f) << shift;
      if ((byte & 0x80) === 0) return Number(value);
      shift += 7n;
    }
  };
  while (at < message.length) {
    const tag = readVarint();
    const wire = tag & 7;
    if (wire === VARINT) readVarint();
    else if (wire === FIXED64) at += 8;
    else if (wire === 5) at += 4;
    else if (wire === LEN) {
      const length = readVarint();
      if (tag >> 3 === field) found.push(message.subarray(at, at + length));
      at += length;
    } else throw new Error(`protobuf: wire type ${wire}`);
  }
  return found;
}

/** How many spans one FindTraces message (an OTLP TracesData) carries. */
export function countSpans(tracesData: Buffer): number {
  let count = 0;
  for (const resourceSpans of nested(tracesData, 1)) {
    for (const scopeSpans of nested(resourceSpans, 2)) count += nested(scopeSpans, 2).length;
  }
  return count;
}

function serviceOfExport(request: Buffer): string {
  const resourceSpans = nested(request, 1)[0];
  if (resourceSpans === undefined) return "";
  const resource = nested(resourceSpans, 1)[0];
  for (const attribute of nested(resource ?? Buffer.alloc(0), 1)) {
    const key = nested(attribute, 1)[0]?.toString();
    if (key !== "service.name") continue;
    const value = nested(attribute, 2)[0];
    return nested(value ?? Buffer.alloc(0), 1)[0]?.toString() ?? "";
  }
  return "";
}

function serviceOfQuery(request: Buffer): string {
  const query = nested(request, 1)[0];
  return nested(query ?? Buffer.alloc(0), 1)[0]?.toString() ?? "";
}

interface Listener {
  server: Server;
  accepted: number;
}

class Tls13Credentials extends ServerCredentials {
  constructor(pki: Pki) {
    super(
      { requestCert: false },
      { cert: pki.serverCert, key: pki.serverKey, minVersion: "TLSv1.3" },
    );
  }

  _equals(other: ServerCredentials): boolean {
    return this === other;
  }
}

const pass = (value: Buffer): Buffer => value;
const EXPORT_DEFINITION = {
  Export: {
    path: EXPORT_METHOD,
    requestStream: false,
    responseStream: false,
    requestSerialize: pass,
    requestDeserialize: pass,
    responseSerialize: pass,
    responseDeserialize: pass,
  },
};
const QUERY_DEFINITION = {
  FindTraces: {
    path: FIND_TRACES_METHOD,
    requestStream: false,
    responseStream: true,
    requestSerialize: pass,
    requestDeserialize: pass,
    responseSerialize: pass,
    responseDeserialize: pass,
  },
};

function bindGrpc(server: Server, creds: ServerCredentials): Promise<number> {
  return new Promise((resolve, reject) => {
    server.bindAsync("0.0.0.0:0", creds, (err, port) => {
      if (err) reject(err);
      else resolve(port);
    });
  });
}

export interface GrpcServer {
  /** Host ports of the listeners (dial `localhost:<port>` or `127.0.0.1:<port>`). */
  readonly ports: Record<
    "plain" | "tls" | "mtls" | "tls13" | "expired" | "counted" | "query",
    number
  >;
  /** Spans the server holds for `service` — asked apart from the client under test. */
  stored(service: string): Promise<number>;
  /** Spans accepted through the counted listener, repeated deliveries included. */
  arrived(): Promise<number>;
  stop(): Promise<void>;
}

/**
 * A real grpc-js server with an OTLP unary endpoint and a server-streaming
 * query endpoint. Identical batches are stored once, while accepted counts
 * every delivery so lost-ack tests can distinguish the two.
 */
export async function startGrpcServer(pki: Pki): Promise<GrpcServer> {
  const batches = new Map<string, Buffer[]>();
  let counted: Listener | undefined;

  const listen = (count = false): Listener => {
    const listener: Listener = { server: new Server(), accepted: 0 };
    listener.server.addService(EXPORT_DEFINITION, {
      Export(call: ServerUnaryCall<Buffer, Buffer>, callback: sendUnaryData<Buffer>) {
        const service = serviceOfExport(call.request);
        const existing = batches.get(service) ?? [];
        if (!existing.some((batch) => batch.equals(call.request))) existing.push(call.request);
        batches.set(service, existing);
        listener.accepted += countSpans(call.request);
        callback(null, Buffer.alloc(0));
      },
    });
    listener.server.addService(QUERY_DEFINITION, {
      FindTraces(call: ServerWritableStream<Buffer, Buffer>) {
        for (const batch of batches.get(serviceOfQuery(call.request)) ?? []) call.write(batch);
        call.end();
      },
    });
    if (count) counted = listener;
    return listener;
  };

  const insecure = ServerCredentials.createInsecure();
  const tls = ServerCredentials.createSsl(null, [
    { private_key: pki.serverKey, cert_chain: pki.serverCert },
  ]);
  const mtls = ServerCredentials.createSsl(
    pki.caPem,
    [{ private_key: pki.serverKey, cert_chain: pki.serverCert }],
    true,
  );
  const expired = ServerCredentials.createSsl(null, [
    { private_key: pki.expiredKey, cert_chain: pki.expiredCert },
  ]);

  const plain = listen();
  const tlsListener = listen();
  const mtlsListener = listen();
  const tls13Listener = listen();
  const expiredListener = listen();
  const countedListener = listen(true);
  const queryListener = listen();

  return {
    ports: {
      plain: await bindGrpc(plain.server, insecure),
      tls: await bindGrpc(tlsListener.server, tls),
      mtls: await bindGrpc(mtlsListener.server, mtls),
      tls13: await bindGrpc(tls13Listener.server, new Tls13Credentials(pki)),
      expired: await bindGrpc(expiredListener.server, expired),
      counted: await bindGrpc(countedListener.server, insecure),
      query: await bindGrpc(queryListener.server, insecure),
    },
    stored(service) {
      return Promise.resolve(
        (batches.get(service) ?? []).reduce((total, batch) => total + countSpans(batch), 0),
      );
    },
    arrived() {
      return Promise.resolve(counted?.accepted ?? 0);
    },
    stop() {
      for (const listener of [
        plain,
        tlsListener,
        mtlsListener,
        tls13Listener,
        expiredListener,
        countedListener,
        queryListener,
      ]) {
        listener.server.forceShutdown();
      }
      return Promise.resolve();
    },
  };
}

export const HTTP_GATEWAY_IMAGE = "caddy:2.10.2";

/** `/http503.Gateway/Call` is answered with a 503, and so on. */
export const GATEWAY_ANSWERS = {
  http401: 'respond "who are you" 401',
  http403: 'respond "not you" 403',
  http404: 'respond "no such route" 404',
  http429: 'respond "slow down" 429',
  http502: 'respond "bad gateway" 502',
  http503: 'respond "no healthy upstream" 503',
  http504: 'respond "upstream timed out" 504',
  html200: 'header Content-Type text/html\n\t\trespond "<html>maintenance</html>" 200',
} as const;

const GATEWAY_CONFIG = `{
	admin off
	auto_https off
	default_sni localhost
	servers :8080 {
		protocols h1 h2c
	}
}

(outcomes) {
${Object.entries(GATEWAY_ANSWERS)
  .map(([service, answer]) => `\thandle /${service}.Gateway/* {\n\t\t${answer}\n\t}`)
  .join("\n")}
	handle {
		respond "unrouted" 404
	}
}

:8080 {
	import outcomes
}

:8443 {
	tls /certs/server.crt /certs/server.key
	import outcomes
}
`;

export interface HttpGateway {
  /** Host ports: h2c and HTTP/2 over TLS. */
  readonly ports: { plain: number; tls: number };
  stop(): Promise<void>;
}

export async function startHttpGateway(pki: Pki): Promise<HttpGateway> {
  const container = await new GenericContainer(`${DOCKER_HUB}/library/${HTTP_GATEWAY_IMAGE}`)
    .withCopyContentToContainer([
      { content: GATEWAY_CONFIG, target: "/etc/caddy/Caddyfile", mode: 0o644 },
      { content: pki.serverCert, target: "/certs/server.crt", mode: 0o644 },
      { content: pki.serverKey, target: "/certs/server.key", mode: 0o644 },
    ])
    .withExposedPorts(8080, 8443)
    .withLabels(LABELS)
    .withWaitStrategy(Wait.forListeningPorts())
    .withStartupTimeout(60_000)
    .start();
  return {
    ports: { plain: container.getMappedPort(8080), tls: container.getMappedPort(8443) },
    async stop() {
      await container.stop({ timeout: 0 });
    },
  };
}
