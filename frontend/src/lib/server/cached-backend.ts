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
