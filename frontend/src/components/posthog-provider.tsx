'use client';

import { useEffect, Suspense } from 'react';
import { usePathname, useSearchParams } from 'next/navigation';

const POSTHOG_KEY = process.env.NEXT_PUBLIC_POSTHOG_KEY;

let client: Promise<typeof import('posthog-js').default> | undefined;

/** Loads PostHog separately, so the page does not wait for it to become usable. */
function loadPostHog(key: string) {
  client ??= import('posthog-js').then(({ default: posthog }) => {
    posthog.init(key, {
      api_host: process.env.NEXT_PUBLIC_POSTHOG_HOST || 'https://us.i.posthog.com',
      person_profiles: 'identified_only',
      capture_pageview: false,   // We capture manually below for SPA nav
      capture_pageleave: true,
    });
    return posthog;
  });
  return client;
}

/**
 * Captures a pageview on every client-side route change.
 * Wrapped in <Suspense> because useSearchParams() needs it in Next.js App Router.
 */
function PostHogPageView({ apiKey }: { apiKey: string }) {
  const pathname = usePathname();
  const searchParams = useSearchParams();

  useEffect(() => {
    if (!pathname) return;
    let url = window.origin + pathname;
    const search = searchParams?.toString();
    if (search) {
      url += '?' + search;
    }
    loadPostHog(apiKey)
      // The visitor may have moved on while PostHog loaded, so name the page.
      .then((posthog) => posthog.capture('$pageview', { $current_url: url, $pathname: pathname }))
      .catch(() => {
        // Analytics must not break the page. Try again on the next page view.
        client = undefined;
      });
  }, [apiKey, pathname, searchParams]);

  return null;
}

/** PostHog analytics — tracks page views when a key is configured. */
export function PostHogProvider({ children }: { children: React.ReactNode }) {
  return (
    <>
      {POSTHOG_KEY && (
        <Suspense fallback={null}>
          <PostHogPageView apiKey={POSTHOG_KEY} />
        </Suspense>
      )}
      {children}
    </>
  );
}
