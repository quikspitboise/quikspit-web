import { clerkMiddleware, createRouteMatcher } from '@clerk/nextjs/server';
import { NextRequest, NextResponse } from 'next/server';

const isProtectedRoute = createRouteMatcher(['/admin(.*)', '/api/admin(.*)']);
const hasClerkKey = Boolean(process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY);

const configuredMiddleware = clerkMiddleware(async (auth, request) => {
  if (isProtectedRoute(request)) {
    await auth.protect();
  }
});

async function unconfiguredMiddleware(request: NextRequest) {
  if (isProtectedRoute(request)) {
    return NextResponse.json({ error: 'Authentication is not configured' }, { status: 503 });
  }

  return NextResponse.next();
}

export default hasClerkKey ? configuredMiddleware : unconfiguredMiddleware;

export const config = {
  // Only these routes use Clerk on the server. Public pages stay out, so the
  // CDN can serve them, and every link prefetch, without running this first.
  matcher: ['/admin/:path*', '/api/admin/:path*', '/sign-in/:path*'],
};
