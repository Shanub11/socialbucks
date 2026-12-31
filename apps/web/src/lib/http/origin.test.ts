import { afterEach, expect, it, vi } from 'vitest';

import { appOriginSchema } from '@/lib/env-parts';

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetModules();
});

it.each(['https://app.example', 'https://app.example:8443', 'http://localhost:3000',
  'http://127.0.0.1', 'http://[::1]:3000'])('accepts configured origin %s', (value) => {
  expect(appOriginSchema.parse(value)).toBe(value);
});

it.each(['', 'null', '*', 'http://app.example', 'https://app.example/',
  'https://user@app.example', 'https://app.example?q', 'https://app.example#frag',
  'file:///tmp', 'http://localhost.example'])('rejects configuration %s', (value) => {
  expect(appOriginSchema.safeParse(value).success).toBe(false);
});

it.each([undefined, '', 'garbage', 'https://app.example/'])(
  'loads shared configuration and fails closed for APP_ORIGIN %s',
  async (value) => {
    vi.stubEnv('APP_ORIGIN', value);
    const { appOrigin } = await import('@/lib/env');
    expect(appOrigin).toBeUndefined();
    const { hasTrustedOrigin } = await import('./origin');
    expect(hasTrustedOrigin(new Request('https://app.example', {
      headers: { host: 'app.example', origin: 'https://app.example' },
    }))).toBe(false);
  },
);

it('accepts an exact match but rejects duplicate Origin headers', async () => {
  const origin = 'https://app.example';
  vi.stubEnv('APP_ORIGIN', origin);
  const { hasTrustedOrigin } = await import('./origin');
  const req = new Request(origin);
  req.headers.append('Origin', origin);
  expect(hasTrustedOrigin(req)).toBe(true);
  req.headers.append('Origin', origin);
  expect(hasTrustedOrigin(req)).toBe(false);
});
