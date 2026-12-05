import { type ArgumentsHost, Catch, type ExceptionFilter, HttpStatus } from "@nestjs/common";
import type { FastifyReply, FastifyRequest } from "fastify";

import { generateErrorId } from "../utils/nanoid.js";
import { PROBLEM_CONTENT_TYPE, problemDetail } from "../utils/problem-detail.js";

export interface ErrorMapping {
  status: number;
  /** Replacement detail message. Required for 5xx mappings (raw message may leak internals). */
  fallbackMessage?: string;
}

export type ErrorMap = Record<string, ErrorMapping>;

/**
 * Logger contract — pass any object that exposes `warn` and `error`.
 * Compatible with pino, NestJS Logger, console (with bound methods), etc.
 */
export interface FilterLogger {
  warn(obj: object, msg?: string): void;
  error(obj: object, msg?: string): void;
}

const noopLogger: FilterLogger = {
  warn: () => {},
  error: () => {},
};

/**
 * Map application-defined domain errors to RFC 9457 responses. The factory
 * supplies @Catch with classes known at decoration time.
 */
export function createDomainExceptionFilter(
  errorMap: ErrorMap,
  domainErrors: ReadonlyArray<new (...args: never[]) => Error>,
  options: { logger?: FilterLogger } = {},
): ExceptionFilter {
  const logger = options.logger ?? noopLogger;

  @Catch(...domainErrors)
  class DomainExceptionFilter implements ExceptionFilter {
    catch(exception: Error, host: ArgumentsHost): void {
      const ctx = host.switchToHttp();
      const reply = ctx.getResponse<FastifyReply>();
      const request = ctx.getRequest<FastifyRequest>();
      const mapping = errorMap[exception.name] ?? { status: HttpStatus.INTERNAL_SERVER_ERROR };
      const errorId = generateErrorId();

      logger.warn(
        { "error.type": exception.name, "error.message": exception.message, "error.id": errorId },
        "Domain error",
      );

      // Never leak the raw message for 5xx — use the explicit `fallbackMessage`
      // when present, otherwise emit a generic title.
      const detail =
        mapping.status >= 500
          ? (mapping.fallbackMessage ?? "Internal server error")
          : exception.message;

      void reply
        .status(mapping.status)
        .header("Content-Type", PROBLEM_CONTENT_TYPE)
        // problemDetail() adds the request_id extension from the request context.
        .send(problemDetail(mapping.status, detail, { instance: request.url, errorId }));
    }
  }

  return new DomainExceptionFilter();
}
