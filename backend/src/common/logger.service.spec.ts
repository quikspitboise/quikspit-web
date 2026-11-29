import type { MockInstance } from 'vitest';
import { LoggerService } from './logger.service';

describe('LoggerService', () => {
  let service: LoggerService;
  let log: MockInstance;

  beforeEach(() => {
    process.env.ENABLE_FILE_LOGGING = 'false';
    service = new LoggerService();
    log = vi
      .spyOn((service as any).logger, 'log')
      .mockImplementation(() => undefined as any);
  });

  it('records a trailing string from Nest as the context', () => {
    service.log('Mapped {/api/health, GET} route', 'RouterExplorer');

    expect(log).toHaveBeenCalledWith(
      'info',
      'Mapped {/api/health, GET} route',
      { context: 'RouterExplorer' },
    );
  });

  it('merges metadata objects alongside the context', () => {
    service.warn('Payment failed', { bookingId: 'b_1' }, 'StripeWebhook');

    expect(log).toHaveBeenCalledWith('warn', 'Payment failed', {
      bookingId: 'b_1',
      context: 'StripeWebhook',
    });
  });

  it('reads error(message, stack, context)', () => {
    const stack = 'Error: boom\n    at handler (main.js:1:1)';
    service.error('Request failed', stack, 'ExceptionsHandler');

    expect(log).toHaveBeenCalledWith('error', 'Request failed', {
      stack,
      context: 'ExceptionsHandler',
    });
  });

  it('keeps a lone string after an error message as detail', () => {
    service.error('Failed to send SMS', 'Connection timed out');

    expect(log).toHaveBeenCalledWith('error', 'Failed to send SMS', {
      detail: 'Connection timed out',
    });
  });

  it('unwraps errors passed as the message by the exception filter', () => {
    const error = new Error('boom');
    service.error(error, undefined, 'ExceptionsHandler');

    expect(log).toHaveBeenCalledWith('error', 'boom', {
      context: 'ExceptionsHandler',
      stack: error.stack,
    });
  });

  it('redacts sensitive fields in top-level and nested metadata', () => {
    const format = (service as any).logger.format;
    const info = format.transform({
      level: 'info',
      message: 'Booking created',
      customerEmail: 'driver@example.test',
      details: { phone: '2085550100', service: 'interior' },
    });

    expect(info.customerEmail).toBe('***REDACTED***');
    expect(info.details).toEqual({
      phone: '***REDACTED***',
      service: 'interior',
    });
    expect(info.message).toBe('Booking created');
  });
});
