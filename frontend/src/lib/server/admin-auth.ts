import 'server-only';

import { auth } from '@clerk/nextjs/server';
import { notFound } from 'next/navigation';
import { buildBackendApiUrl } from '../backend-api';
import { createTimeoutSignal } from '../fetch-with-timeout';

function getAdminUserIds(): string[] {
  return (process.env.CLERK_ADMIN_USER_IDS || '')
    .split(',')
    .map((value) => value.trim())
    .filter(Boolean);
}

export function isConfiguredAdminUser(userId: string | null | undefined): boolean {
  if (!userId) {
    return false;
  }

  return getAdminUserIds().includes(userId);
}

export async function requireAdminPageAuth() {
  if (!process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY) {
    notFound();
  }

  const authObject = await auth();

  if (!isConfiguredAdminUser(authObject.userId)) {
    notFound();
  }

  return authObject;
}

export async function getAdminApiAuth(): Promise<{
  userId: string;
  token: string;
} | null> {
  if (!process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY) {
    return null;
  }

  const authObject = await auth();
  const userId = authObject.userId;

  if (!userId || !isConfiguredAdminUser(userId)) {
    return null;
  }

  const token = await authObject.getToken();
  if (!token) {
    console.error('Clerk did not return a session token for admin API auth', {
      userId,
    });
    return null;
  }

  return {
    userId,
    token,
  };
}

/** Authenticated backend read. Throws on a failed response, except a 404 when `allowNotFound` is set. */
export async function adminFetch(
  path: string,
  label: string,
  { allowNotFound = false } = {},
): Promise<Response> {
  const adminAuth = await getAdminApiAuth();
  if (!adminAuth) throw new Error('Admin session is required');

  const response = await fetch(buildBackendApiUrl(path), {
    cache: 'no-store',
    signal: createTimeoutSignal(),
    headers: {
      Authorization: `Bearer ${adminAuth.token}`,
      Accept: 'application/json',
    },
  });

  if (!response.ok && !(allowNotFound && response.status === 404)) {
    const body = await response.text();
    throw new Error(`Failed to fetch ${label} (${response.status}): ${body.slice(0, 300)}`);
  }
  return response;
}
