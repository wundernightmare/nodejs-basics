import { UseInterceptors, applyDecorators } from "@nestjs/common";

import { IdempotencyInterceptor } from "./idempotency.interceptor.js";

/** Enable IdempotencyInterceptor for the decorated handler. */
export function Idempotent(): MethodDecorator {
  return applyDecorators(UseInterceptors(IdempotencyInterceptor));
}
