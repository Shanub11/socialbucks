import { readAppOrigin } from '@/lib/env-parts';

export function hasTrustedOrigin(request: Request): boolean {
  const appOrigin = readAppOrigin();
  return appOrigin !== undefined && request.headers.get('origin') === appOrigin;
}
