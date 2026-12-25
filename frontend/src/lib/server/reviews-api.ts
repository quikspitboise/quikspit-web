import 'server-only';

import { unstable_cache } from 'next/cache';
import { buildBackendApiUrl } from '../backend-api';
import { createTimeoutSignal } from '../fetch-with-timeout';
import type { ReviewsData } from '../reviews';

// Throwing keeps the last good reviews in the cache when a refresh fails.
const readReviews = unstable_cache(
  async (): Promise<ReviewsData> => {
    const response = await fetch(buildBackendApiUrl('/reviews'), {
      cache: 'no-store',
      signal: createTimeoutSignal(),
      headers: { Accept: 'application/json' },
    });
    if (!response.ok) throw new Error(`Failed to fetch reviews: ${response.status}`);
    const data = (await response.json()) as ReviewsData;
    if (!data?.available || !Array.isArray(data.reviews)) throw new Error('Reviews are unavailable');
    return data;
  },
  ['reviews'],
  { revalidate: 300 },
);

/** Reviews for a prerendered page. Without them, the browser asks the backend itself. */
export async function fetchCachedReviews(): Promise<ReviewsData | null> {
  try {
    return await readReviews();
  } catch (error) {
    console.error('Rendering without reviews', error);
    return null;
  }
}
