/** Guard admin routes with constant-time bearer checks; empty token explicitly disables auth. */
import type { IncomingMessage, ServerResponse } from "node:http";

import { Secret } from "@base/logger";

import { writeProblem } from "./admin-problem.js";

export interface GuardLogger {
  warn(obj: object, msg: string): void;
}

/** Returns true when the request may proceed; otherwise the 401 has been written. */
export type BearerGuard = (req: IncomingMessage, res: ServerResponse) => boolean;

export function requireBearer(token: string | Secret, logger: GuardLogger): BearerGuard {
  const want = Secret.of(token);
  if (!want.isSet) return () => true;

  return (req, res) => {
    const header = req.headers.authorization ?? "";
    const got = header.startsWith("Bearer ") ? header.slice("Bearer ".length) : undefined;
    if (want.equals(got)) return true;

    const path = (req.url ?? "/").split("?")[0] ?? "/";
    logger.warn(
      {
        "event.action": "admin.auth.rejected",
        "http.request.method": req.method ?? "GET",
        "url.path": path,
        "client.address": req.socket?.remoteAddress ?? "unknown",
      },
      "Admin: rejected unauthenticated request",
    );
    writeProblem(res, {
      status: 401,
      detail: "a valid Authorization: Bearer <ADMIN_TOKEN> header is required",
      instance: path,
      headers: { "WWW-Authenticate": 'Bearer realm="admin"' },
    });
    return false;
  };
}
