import { Injectable, LoggerService as NestLoggerService } from '@nestjs/common';
import * as winston from 'winston';

const RESERVED_LOG_KEYS = new Set(['level', 'message', 'timestamp', 'service']);
const STACK_PATTERN = /\n\s+at\s/;

@Injectable()
export class LoggerService implements NestLoggerService {
  private logger: winston.Logger;

  constructor() {
    const sanitizeFormat = winston.format((info) => {
      const sensitiveFields = [
        'password',
        'token',
        'apiKey',
        'secret',
        'authorization',
        'customerPhone',
        'customerEmail',
        'email',
        'phone',
      ];

      if (info.message && typeof info.message === 'object') {
        info.message = this.sanitizeObject(info.message, sensitiveFields);
      }

      // Winston merges metadata into the top level of the log entry, so
      // redact there rather than under a nested key.
      const metadata: Record<string, unknown> = {};
      for (const key of Object.keys(info)) {
        if (!RESERVED_LOG_KEYS.has(key)) metadata[key] = info[key];
      }
      Object.assign(info, this.sanitizeObject(metadata, sensitiveFields));

      return info;
    });

    const consoleTransport = new winston.transports.Console({
      format:
        process.env.NODE_ENV !== 'production'
          ? winston.format.combine(
              winston.format.colorize(),
              winston.format.printf(
                ({ level, message, timestamp, context, ...metadata }) => {
                  const scope = context ? ` [${String(context)}]` : '';
                  let msg = `${timestamp} [${level}]${scope}: ${message}`;

                  if (Object.keys(metadata).length > 0 && metadata.service) {
                    const rest = { ...metadata };
                    delete rest.service;

                    if (Object.keys(rest).length > 0) {
                      msg += ` ${JSON.stringify(rest)}`;
                    }
                  }

                  return msg;
                },
              ),
            )
          : undefined,
    });

    const transports: winston.transport[] = [consoleTransport];

    if (this.shouldUseFileTransports()) {
      transports.push(
        new winston.transports.File({
          filename: 'logs/error.log',
          level: 'error',
          maxsize: 5242880,
          maxFiles: 5,
        }),
        new winston.transports.File({
          filename: 'logs/combined.log',
          maxsize: 5242880,
          maxFiles: 5,
        }),
      );
    }

    this.logger = winston.createLogger({
      level: process.env.LOG_LEVEL || 'info',
      format: winston.format.combine(
        winston.format.timestamp({ format: 'YYYY-MM-DD HH:mm:ss' }),
        winston.format.errors({ stack: true }),
        sanitizeFormat(),
        winston.format.splat(),
        winston.format.json(),
      ),
      defaultMeta: { service: 'quickspit-backend' },
      transports,
    });
  }

  private shouldUseFileTransports(): boolean {
    if (process.env.ENABLE_FILE_LOGGING === 'false') {
      return false;
    }

    if (process.env.ENABLE_FILE_LOGGING === 'true') {
      return true;
    }

    return !(
      process.env.VERCEL ||
      process.env.AWS_LAMBDA_FUNCTION_NAME ||
      process.env.NOW_REGION
    );
  }

  private sanitizeObject(obj: any, sensitiveFields: string[]): any {
    if (!obj || typeof obj !== 'object') {
      return obj;
    }

    // Error properties are not enumerable, so JSON output would drop them.
    if (obj instanceof Error) {
      return { name: obj.name, message: obj.message };
    }

    const sanitized = Array.isArray(obj) ? [...obj] : { ...obj };

    for (const key in sanitized) {
      if (
        sensitiveFields.some((field) =>
          key.toLowerCase().includes(field.toLowerCase()),
        )
      ) {
        if (typeof sanitized[key] === 'string' && sanitized[key].length > 0) {
          sanitized[key] = '***REDACTED***';
        }
      } else if (
        typeof sanitized[key] === 'object' &&
        sanitized[key] !== null
      ) {
        sanitized[key] = this.sanitizeObject(sanitized[key], sensitiveFields);
      }
    }

    return sanitized;
  }

  log(message: unknown, ...optionalParams: unknown[]) {
    this.write('info', message, optionalParams);
  }

  error(message: unknown, ...optionalParams: unknown[]) {
    this.write('error', message, optionalParams, true);
  }

  fatal(message: unknown, ...optionalParams: unknown[]) {
    this.write('error', message, optionalParams, true, { fatal: true });
  }

  warn(message: unknown, ...optionalParams: unknown[]) {
    this.write('warn', message, optionalParams);
  }

  debug(message: unknown, ...optionalParams: unknown[]) {
    this.write('debug', message, optionalParams);
  }

  verbose(message: unknown, ...optionalParams: unknown[]) {
    this.write('verbose', message, optionalParams);
  }

  /**
   * Nest calls loggers as `(message, ...params, context)` and `error` as
   * `(message, stack?, context?)`. Winston spreads any non-object metadata
   * into character keys, so fold everything into a single metadata object.
   */
  private write(
    level: string,
    message: unknown,
    optionalParams: unknown[],
    isError = false,
    extra: Record<string, unknown> = {},
  ) {
    const meta: Record<string, unknown> = { ...extra };
    const params = [...optionalParams];

    // A lone string after an error message is a stack or detail, not context.
    const last = params.at(-1);
    if (typeof last === 'string' && (!isError || params.length > 1)) {
      meta.context = last;
      params.pop();
    }

    const details: unknown[] = [];
    for (const param of params) {
      if (param === undefined || param === '') continue;
      if (typeof param === 'string' && isError && STACK_PATTERN.test(param)) {
        meta.stack = param;
      } else if (param instanceof Error) {
        meta.error = param.message;
        meta.stack ??= param.stack;
      } else if (param && typeof param === 'object' && !Array.isArray(param)) {
        Object.assign(meta, param);
      } else {
        details.push(param);
      }
    }
    if (details.length === 1) meta.detail = details[0];
    if (details.length > 1) meta.detail = details;

    if (message instanceof Error) {
      meta.stack ??= message.stack;
      message = message.message;
    }

    this.logger.log(level, message as string, meta);
  }
}
