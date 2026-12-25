import type { Request } from 'express';

export interface ClerkSessionContext {
  userId: string;
}

export interface AuthenticatedRequest extends Request {
  clerkAuth?: ClerkSessionContext;
}
