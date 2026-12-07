import { ConflictException, ForbiddenException, NotFoundException } from '@nestjs/common';

export const notFound = (entity: string) =>
  new NotFoundException({ message: `${entity} not found`, code: 'NOT_FOUND' });

export const forbidden = (message = 'You do not have permission to perform this action', code = 'FORBIDDEN') =>
  new ForbiddenException({ message, code });

export const conflict = (message: string, code = 'CONFLICT') => new ConflictException({ message, code });

/** Throws NotFound when value is null/undefined; narrows the type otherwise. */
export function assertFound<T>(value: T | null | undefined, entity: string): T {
  if (value === null || value === undefined) throw notFound(entity);
  return value;
}
