import type { Mock } from 'vitest';
import { ConfigService } from '@nestjs/config';
import { LoggerService } from '../common/logger.service';
import type { ProviderCacheService } from '../runtime/provider-cache.service';
import { ReviewsService } from './reviews.service';

const OVERALL_TIMEOUT_MS = 25000;
const DAY_MS = 24 * 60 * 60 * 1000;

describe('ReviewsService', () => {
  const originalFetch = global.fetch;
  let fetchMock: Mock;
  let logger: Record<'debug' | 'error' | 'log' | 'warn', Mock>;

  beforeEach(() => {
    fetchMock = vi.fn();
    global.fetch = fetchMock as unknown as typeof fetch;
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    global.fetch = originalFetch;
  });

  function createService(
    configOverrides: Record<string, string | undefined> = {},
    sharedCache?: ProviderCacheService,
  ): ReviewsService {
    const configValues = {
      GOOGLE_PLACES_API_KEY: 'test-api-key',
      GOOGLE_PLACE_ID: 'place-id',
      GOOGLE_BUSINESS_PHONE: undefined,
      ...configOverrides,
    };
    const config = {
      get: vi.fn((key: string) => configValues[key]),
    } as unknown as ConfigService;
    logger = {
      debug: vi.fn(),
      error: vi.fn(),
      log: vi.fn(),
      warn: vi.fn(),
    };

    return new ReviewsService(
      config,
      logger as unknown as LoggerService,
      sharedCache,
    );
  }

  it('aborts a hanging cold refresh at the shared deadline and stops lookup retries', async () => {
    vi.useFakeTimers();
    const service = createService({ GOOGLE_PLACE_ID: undefined });

    fetchMock.mockImplementation(
      (_url: string, options: RequestInit = {}) =>
        new Promise<Response>((_resolve, reject) => {
          const signal = options.signal;
          const rejectOnAbort = () =>
            reject(signal?.reason ?? new Error('request aborted'));

          if (signal?.aborted) {
            rejectOnAbort();
          } else {
            signal?.addEventListener('abort', rejectOnAbort, { once: true });
          }
        }),
    );

    const refresh = service.getReviews();
    await vi.advanceTimersByTimeAsync(OVERALL_TIMEOUT_MS);

    await expect(refresh).resolves.toBeNull();

    const requestsAtDeadline = fetchMock.mock.calls.length;
    expect(requestsAtDeadline).toBeGreaterThan(0);
    expect(requestsAtDeadline).toBeLessThan(7);

    await vi.advanceTimersByTimeAsync(OVERALL_TIMEOUT_MS);
    expect(fetchMock).toHaveBeenCalledTimes(requestsAtDeadline);
    for (const [, options] of fetchMock.mock.calls) {
      expect((options as RequestInit).signal?.aborted).toBe(true);
    }
    expect(vi.getTimerCount()).toBe(0);
  });

  it('coalesces concurrent cold refreshes into one details request', async () => {
    fetchMock.mockResolvedValue({
      ok: true,
      json: async () => ({
        status: 'OK',
        result: {
          rating: 4.9,
          user_ratings_total: 127,
          reviews: [],
        },
      }),
    } as Response);
    const service = createService();

    const firstRefresh = service.getReviews();
    const secondRefresh = service.getReviews();

    const [first, second] = await Promise.all([firstRefresh, secondRefresh]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0][0]).toContain('/details/json');
    expect(first).toBe(second);
    expect(first).toMatchObject({ rating: 4.9, totalReviews: 127 });
  });

  describe('with an expired value in the shared cache', () => {
    const requestContext = Symbol.for('@vercel/request-context');
    const stale = { rating: 4, totalReviews: 10, reviews: [], reviewLink: '' };
    const details = {
      ok: true,
      json: async () => ({
        status: 'OK',
        result: { rating: 5, user_ratings_total: 11 },
      }),
    } as Response;

    function createSharedCache(ageMs: number) {
      return {
        read: vi.fn().mockResolvedValue({
          value: stale,
          expiresAt: Date.now() - ageMs + DAY_MS,
          fresh: false,
        }),
        claim: vi.fn().mockResolvedValue('lease'),
        complete: vi.fn().mockResolvedValue(undefined),
        fail: vi.fn().mockResolvedValue(undefined),
      };
    }

    function createServiceWith(
      sharedCache: ReturnType<typeof createSharedCache>,
      configOverrides: Record<string, string | undefined> = {},
    ) {
      return createService(
        configOverrides,
        sharedCache as unknown as ProviderCacheService,
      );
    }

    afterEach(() => {
      Reflect.deleteProperty(globalThis, requestContext);
    });

    it('serves it at once and refreshes once behind it', async () => {
      let answer!: (response: Response) => void;
      fetchMock.mockReturnValue(
        new Promise<Response>((resolve) => {
          answer = resolve;
        }),
      );
      const waitUntil = vi.fn();
      Reflect.set(globalThis, requestContext, { get: () => ({ waitUntil }) });
      const sharedCache = createSharedCache(2 * DAY_MS);
      const service = createServiceWith(sharedCache);

      await expect(
        Promise.all([service.getReviews(), service.getReviews()]),
      ).resolves.toEqual([stale, stale]);
      await expect(service.getReviews()).resolves.toEqual(stale);
      expect(sharedCache.complete).not.toHaveBeenCalled();
      expect(waitUntil).toHaveBeenCalledTimes(3);

      await vi.waitFor(() => expect(fetchMock).toHaveBeenCalled());
      answer(details);
      await waitUntil.mock.calls[0][0];
      expect(sharedCache.complete).toHaveBeenCalledTimes(1);
      await expect(service.getReviews()).resolves.toMatchObject({ rating: 5 });
      expect(fetchMock).toHaveBeenCalledTimes(1);
    });

    it('keeps serving it and releases the lease when the refresh fails', async () => {
      fetchMock.mockRejectedValue(new Error('connection dropped'));
      const sharedCache = createSharedCache(2 * DAY_MS);
      const service = createServiceWith(sharedCache);

      await expect(service.getReviews()).resolves.toEqual(stale);
      await vi.waitFor(() => expect(sharedCache.fail).toHaveBeenCalled());
      expect(sharedCache.complete).not.toHaveBeenCalled();
      await expect(service.getReviews()).resolves.toEqual(stale);
    });

    it('keeps it when the place details have no result', async () => {
      fetchMock.mockResolvedValue({
        ok: true,
        json: async () => ({ status: 'ZERO_RESULTS' }),
      } as Response);
      const sharedCache = createSharedCache(8 * DAY_MS);
      const service = createServiceWith(sharedCache);

      await expect(service.getReviews()).resolves.toEqual(stale);
      expect(sharedCache.complete).not.toHaveBeenCalled();
      expect(sharedCache.fail).toHaveBeenCalledTimes(1);
    });

    it('waits for the refresh when the value is over seven days old', async () => {
      fetchMock.mockResolvedValue(details);
      const service = createServiceWith(createSharedCache(8 * DAY_MS));

      await expect(service.getReviews()).resolves.toMatchObject({ rating: 5 });
    });

    it.each([
      [6, 0],
      [8, 1],
    ])(
      'reports a failed refresh of a %i day old value %i time(s) as too old',
      async (ageDays, reports) => {
        fetchMock.mockRejectedValue(new Error('connection dropped'));
        const sharedCache = createSharedCache(ageDays * DAY_MS);
        const service = createServiceWith(sharedCache);

        await expect(service.getReviews()).resolves.toEqual(stale);
        await vi.waitFor(() => expect(sharedCache.fail).toHaveBeenCalled());
        expect(
          logger.error.mock.calls.filter(([message]) =>
            /over 7 days old/.test(message),
          ),
        ).toEqual(Array(reports).fill([expect.any(String), { ageDays }]));
      },
    );

    it('falls back to a value of any age when no place ID resolves', async () => {
      fetchMock.mockResolvedValue({
        ok: true,
        json: async () => ({ status: 'ZERO_RESULTS' }),
      } as Response);
      const sharedCache = createSharedCache(8 * DAY_MS);
      const service = createServiceWith(sharedCache, {
        GOOGLE_PLACE_ID: undefined,
      });

      await expect(service.getReviews()).resolves.toEqual(stale);
      expect(sharedCache.fail).toHaveBeenCalledTimes(1);
    });
  });
});
