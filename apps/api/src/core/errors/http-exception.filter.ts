import { ArgumentsHost, Catch, ExceptionFilter, HttpException, HttpStatus, Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { Request, Response } from 'express';
import type { ApiErrorBody } from '@splec/shared';
import { requestContext } from '../context/request-context';

const STATUS_TEXT: Record<number, string> = {
  400: 'Bad Request',
  401: 'Unauthorized',
  402: 'Payment Required',
  403: 'Forbidden',
  404: 'Not Found',
  409: 'Conflict',
  413: 'Payload Too Large',
  422: 'Unprocessable Entity',
  423: 'Locked',
  424: 'Failed Dependency',
  429: 'Too Many Requests',
  500: 'Internal Server Error',
};

/** Centralised error handling: consistent `ApiErrorBody`, request IDs, no internal leaks. */
@Catch()
export class HttpExceptionFilter implements ExceptionFilter {
  private readonly logger = new Logger('HTTP');

  catch(exception: unknown, host: ArgumentsHost) {
    const res = host.switchToHttp().getResponse<Response>();
    const req = host.switchToHttp().getRequest<Request>();
    const requestId = requestContext().requestId;
    const body = this.toBody(exception, requestId);

    if (body.statusCode >= 500) {
      this.logger.error(`${req.method} ${req.originalUrl} → ${body.statusCode} [${requestId}]`, (exception as Error)?.stack);
    }
    if (!res.headersSent) res.status(body.statusCode).json(body);
  }

  private toBody(exception: unknown, requestId: string): ApiErrorBody {
    if (exception instanceof HttpException) {
      const status = exception.getStatus();
      const response = exception.getResponse();
      const r = (typeof response === 'string' ? { message: response } : response) as Record<string, unknown>;
      const message = Array.isArray(r.message) ? r.message.join(', ') : String(r.message ?? exception.message);
      return {
        statusCode: status,
        error: STATUS_TEXT[status] ?? 'Error',
        message,
        code: typeof r.code === 'string' ? r.code : undefined,
        details: r.details,
        requestId,
      };
    }
    if (exception instanceof Prisma.PrismaClientKnownRequestError) {
      if (exception.code === 'P2002') {
        const target = (exception.meta?.target as string[] | undefined)?.join(', ');
        return {
          statusCode: HttpStatus.CONFLICT,
          error: 'Conflict',
          message: target ? `A record with this ${target} already exists` : 'Duplicate record',
          code: 'DUPLICATE',
          requestId,
        };
      }
      if (exception.code === 'P2025') {
        return { statusCode: 404, error: 'Not Found', message: 'Record not found', code: 'NOT_FOUND', requestId };
      }
      if (exception.code === 'P2003') {
        return { statusCode: 400, error: 'Bad Request', message: 'Related record not found', code: 'INVALID_REFERENCE', requestId };
      }
    }
    return {
      statusCode: 500,
      error: 'Internal Server Error',
      message: 'Something went wrong. Please try again.',
      code: 'INTERNAL',
      requestId,
    };
  }
}
