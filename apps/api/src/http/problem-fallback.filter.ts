import { type ArgumentsHost, Catch, type ExceptionFilter } from "@nestjs/common";
import { metrics } from "@opentelemetry/api";
import type { FastifyReply, FastifyRequest } from "fastify";

import { generateErrorId, PROBLEM_CONTENT_TYPE, problemDetail } from "@base/common";
import { ecsError, pinoLogger } from "@base/logger";

/**
 * Answer unmapped errors with an RFC 9457 problem. The body exposes only
 * errorId; the stack stays in logs and http_unhandled_errors_total counts it.
 */
@Catch()
export class ProblemFallbackFilter implements ExceptionFilter {
  private readonly unhandled = metrics
    .getMeter("http.server")
    .createCounter("http_unhandled_errors_total", {
      description: "Requests that failed with an unexpected error (each one answered 500).",
    });

  constructor() {
    // Exported as 0 from the start, not first seen at the first error: an
    // alert on increase() needs the series before it moves.
    this.unhandled.add(0);
  }

  catch(exception: unknown, host: ArgumentsHost): void {
    this.unhandled.add(1);
    const ctx = host.switchToHttp();
    const reply = ctx.getResponse<FastifyReply>();
    const request = ctx.getRequest<FastifyRequest>();
    const errorId = generateErrorId();
    const err = exception instanceof Error ? exception : new Error(String(exception));

    pinoLogger.error(
      {
        ...ecsError(err),
        "error.id": errorId,
        "http.route": request.routeOptions?.url ?? "unmatched",
      },
      "Unhandled error",
    );

    void reply
      .status(500)
      .header("Content-Type", PROBLEM_CONTENT_TYPE)
      .send(problemDetail(500, "Internal server error", { instance: request.url, errorId }));
  }
}
