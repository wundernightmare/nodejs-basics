import { MethodNotAllowedException } from "@nestjs/common";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";

/**
 * Return 405 with Allow for a known path under another method (RFC 9110).
 * Register before app.init() so onRoute can collect the NestJS routes.
 */
export function registerMethodNotAllowed(fastify: FastifyInstance): void {
  const routes = new Map<string, { pattern: RegExp; methods: Set<string> }>();

  fastify.addHook("onRoute", (route) => {
    // A wildcard (e.g. @fastify/cors' `OPTIONS /*` preflight) says nothing
    // about which methods a concrete path supports.
    if (route.url.includes("*")) return;
    const methods = Array.isArray(route.method) ? route.method : [route.method];
    let entry = routes.get(route.url);
    if (!entry) {
      entry = { pattern: toPattern(route.url), methods: new Set() };
      routes.set(route.url, entry);
    }
    for (const m of methods) entry.methods.add(m.toUpperCase());
  });

  fastify.addHook(
    "onRequest",
    (request: FastifyRequest, reply: FastifyReply, done: (err?: Error) => void) => {
      if (!request.is404) {
        done();
        return;
      }
      const path = request.url.split("?")[0] ?? request.url;
      const allow = new Set<string>();
      for (const { pattern, methods } of routes.values()) {
        if (pattern.test(path)) for (const m of methods) allow.add(m);
      }
      if (allow.size === 0 || allow.has(request.method.toUpperCase())) {
        done();
        return;
      }
      const allowed = [...allow].toSorted().join(", ");
      void reply.header("Allow", allowed);
      done(
        new MethodNotAllowedException(
          `${request.method} is not allowed on ${path} (Allow: ${allowed})`,
        ),
      );
    },
  );
}

/** "/tasks/:id/archive" → /^\/tasks\/[^/]+\/archive$/ (Fastify's route syntax). */
function toPattern(url: string): RegExp {
  const source = url
    .split("/")
    .map((segment) => {
      if (segment.startsWith(":")) return "[^/]+";
      if (segment === "*") return ".*";
      return segment.replaceAll(/[.*+?^${}()|[\]\\]/gu, "\\$&");
    })
    .join("/");
  return new RegExp(`^${source}/?$`, "u");
}
