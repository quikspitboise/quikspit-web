import 'server-only';

import { unstable_cache } from 'next/cache';
import { buildBackendApiUrl } from '../backend-api';
import { createTimeoutSignal } from '../fetch-with-timeout';

/** A page rendered while the backend was failing is rebuilt this soon. */
const RETRY_SECONDS = 10;

/** Reading a short-lived entry lowers the revalidate time of the page being rendered. */
const retryPageSoon = unstable_cache(async () => true, ['backend-retry'], { revalidate: RETRY_SECONDS });

/**
 * Cached public read. When a refresh fails, unstable_cache returns the last
 * good value; this rejects only when there is none. Either way the page is
 * retried soon instead of keeping the outage for its full lifetime.
 *
 * The fetch itself is uncached because Next.js drops `signal` when it refreshes
 * a stale cached fetch, which would let a hung backend block for minutes.
 */
export async function readCachedBackend<T>(
  path: string,
  { revalidate, tags, parse }: { revalidate: number; tags: string[]; parse: (data: unknown) => T },
): Promise<T> {
  const url = buildBackendApiUrl(path);
  let failed = false;
  const read = unstable_cache(
    async () => {
      try {
        const response = await fetch(url, {
          cache: 'no-store',
          signal: createTimeoutSignal(),
          headers: { Accept: 'application/json' },
        });
        if (!response.ok) throw new Error(`Failed to fetch ${path}: ${response.status}`);
        // Parsed here so that an invalid payload is never cached.
        return parse(await response.json());
      } catch (error) {
        failed = true;
        throw error;
      }
    },
    [url],
    { revalidate, tags },
  );

  try {
    return await read();
  } finally {
    if (failed) await retryPageSoon();
  }
}

/**
 * Call before using bundled fallback content. A production build must not
 * publish it: it can hold old prices and a $0 deposit. Failing the build leaves
 * the current deployment live. Running servers, previews and CI may still fall back.
 */
export function assertFallbackAllowed(cause: unknown): void {
  if (
    process.env.NEXT_PHASE === 'phase-production-build' &&
    process.env.VERCEL_ENV === 'production' &&
    process.env.ALLOW_FALLBACK_BUILD !== 'true'
  ) {
    throw new Error(
      'The backend could not be read, so this production build would publish bundled fallback content. ' +
        'Fix the backend and redeploy, or set ALLOW_FALLBACK_BUILD=true to publish it anyway.',
      { cause },
    );
  }
}
