import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpException,
  HttpStatus,
  Logger,
} from '@nestjs/common';
import { Request, Response } from 'express';
import { ErrorCodes } from '@zerqalia/shared';
import { AppError } from './app-error';

@Catch()
export class GlobalExceptionFilter implements ExceptionFilter {
  private readonly logger = new Logger(GlobalExceptionFilter.name);

  catch(exception: unknown, host: ArgumentsHost): void {
    const ctx = host.switchToHttp();
    const res = ctx.getResponse<Response>();
    const req = ctx.getRequest<Request & { correlationId?: string }>();
    const correlationId = req.correlationId ?? (req.headers['x-correlation-id'] as string) ?? null;

    let status = HttpStatus.INTERNAL_SERVER_ERROR;
    let code: string = ErrorCodes.INTERNAL_ERROR;
    let message = 'Ha ocurrido un error interno';
    let details: unknown;

    if (exception instanceof AppError) {
      status = exception.status;
      code = exception.code;
      message = exception.message;
      details = exception.details;
    } else if (exception instanceof HttpException) {
      status = exception.getStatus();
      const payload = exception.getResponse();
      if (typeof payload === 'string') {
        message = payload;
      } else if (typeof payload === 'object' && payload) {
        const body = payload as Record<string, unknown>;
        message = String(body.message ?? exception.message);
        details = body.message;
        code =
          status === 400
            ? ErrorCodes.VALIDATION_ERROR
            : status === 401
              ? ErrorCodes.UNAUTHORIZED
              : status === 403
                ? ErrorCodes.FORBIDDEN
                : status === 404
                  ? ErrorCodes.NOT_FOUND
                  : status === 429
                    ? ErrorCodes.RATE_LIMITED
                    : ErrorCodes.INTERNAL_ERROR;
      }
    }

    if (status >= 500) {
      this.logger.error(
        { correlationId, err: exception instanceof Error ? exception.message : exception },
        'unhandled_error',
      );
    }

    res.status(status).json({
      error: {
        code,
        message,
        details: status < 500 ? details : undefined,
        correlationId,
      },
    });
  }
}
