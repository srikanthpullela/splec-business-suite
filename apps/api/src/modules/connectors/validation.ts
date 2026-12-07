import { BadRequestException } from '@nestjs/common';
import type { z, ZodType } from 'zod';

/** Validates a connector's credentials payload with the same error shape as `@ZBody` (field issues for forms). */
export function parseConnectInput<T extends ZodType>(schema: T, input: unknown): z.output<T> {
  const result = schema.safeParse(input ?? {});
  if (!result.success) {
    throw new BadRequestException({
      message: result.error.issues[0]?.message ?? 'Validation failed',
      code: 'VALIDATION_ERROR',
      details: result.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
    });
  }
  return result.data;
}
