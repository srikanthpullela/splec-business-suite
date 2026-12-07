import { BadRequestException, Body, Param, ParseUUIDPipe, PipeTransform, Query, applyDecorators } from '@nestjs/common';
import { ApiBody, ApiQuery } from '@nestjs/swagger';
import { z, type ZodType } from 'zod';

export class ZodValidationPipe<T extends ZodType> implements PipeTransform {
  constructor(private readonly schema: T) {}

  transform(value: unknown): z.output<T> {
    const result = this.schema.safeParse(value ?? {});
    if (!result.success) {
      throw new BadRequestException({
        message: result.error.issues[0]?.message ?? 'Validation failed',
        code: 'VALIDATION_ERROR',
        details: result.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
      });
    }
    return result.data;
  }
}

/** Validated request body: `@ZBody(createProjectSchema) body: CreateProjectInput`. */
export const ZBody = <T extends ZodType>(schema: T) => Body(new ZodValidationPipe(schema));
/** Validated query string: `@ZQuery(listQuerySchema) query: ListQuery`. */
export const ZQuery = <T extends ZodType>(schema: T) => Query(new ZodValidationPipe(schema));
/** UUID route param: `@IdParam() id: string` or `@IdParam('membershipId')`. */
export const IdParam = (name = 'id') => Param(name, new ParseUUIDPipe({ version: undefined }));

function jsonSchema(schema: ZodType): Record<string, unknown> {
  try {
    return z.toJSONSchema(schema, { io: 'input', unrepresentable: 'any' }) as Record<string, unknown>;
  } catch {
    return { type: 'object' };
  }
}

/** Documents a Zod body schema in OpenAPI. Combine with `@ZBody(schema)` on the parameter. */
export const ApiZodBody = (schema: ZodType) => ApiBody({ schema: jsonSchema(schema) as never });

/** Documents Zod query params in OpenAPI. */
export const ApiZodQuery = (schema: ZodType) => {
  const js = jsonSchema(schema) as { properties?: Record<string, Record<string, unknown>>; required?: string[] };
  const props = js.properties ?? {};
  return applyDecorators(
    ...Object.entries(props).map(([name, s]) =>
      ApiQuery({ name, required: (js.required ?? []).includes(name) && !('default' in s), schema: s as never }),
    ),
  );
};
