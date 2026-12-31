import { appOrigin } from '@/lib/env';

export function hasTrustedOrigin(request: Request): boolean {
  return appOrigin !== undefined && request.headers.get('origin') === appOrigin;
}
