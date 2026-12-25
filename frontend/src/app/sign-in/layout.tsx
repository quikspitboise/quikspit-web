import type { ReactNode } from 'react';
import { ClerkProvider } from '@/components/clerk-provider';

export default function SignInLayout({ children }: { children: ReactNode }) {
  return <ClerkProvider>{children}</ClerkProvider>;
}
