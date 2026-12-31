import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  auth: vi.fn(),
  provision: vi.fn(),
  transaction: vi.fn(),
}));
vi.mock('@/lib/auth/require-auth', () => ({ requireAuthApi: mocks.auth }));
vi.mock('@/lib/auth/org-access', () => ({ provisionedUserOrResponse: mocks.provision }));
vi.mock('@repo/database', () => ({
  OrganizationRole: { OWNER: 'OWNER' },
  prisma: { $transaction: mocks.transaction },
}));

beforeEach(() => {
  vi.stubEnv('APP_ORIGIN', 'https://app.example');
  vi.clearAllMocks();
  mocks.auth.mockResolvedValue({ ok: true, userId: 'caller' });
  mocks.provision.mockResolvedValue({ ok: false, response: new Response(null, { status: 409 }) });
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetModules();
});

function request(origin?: string) {
  const headers = new Headers({ 'content-type': 'application/json', host: 'evil.example',
    'x-forwarded-host': 'evil.example', 'x-forwarded-proto': 'https' });
  if (origin !== undefined) headers.set('Origin', origin);
  return new Request('https://evil.example/api/orgs', {
    method: 'POST', headers, body: JSON.stringify({ name: 'Acme' }),
  });
}

it.each([undefined, '', 'null', 'garbage', 'https://evil.example', 'http://app.example',
  'https://app.example:8443', 'https://app.example.evil.example', 'https://app.example/path',
  'https://app.example, https://evil.example'])('blocks %s before parsing or writes', async (origin) => {
  const req = request(origin);
  const { POST } = await import('./route');
  const response = await POST(req);
  expect(response.status).toBe(403);
  expect(await response.json()).toEqual({ error: 'Forbidden' });
  expect(req.bodyUsed).toBe(false);
  expect(mocks.provision).not.toHaveBeenCalled();
  expect(mocks.transaction).not.toHaveBeenCalled();
});

it('returns the authentication failure first', async () => {
  const { POST } = await import('./route');
  const response = new Response(null, { status: 401 });
  mocks.auth.mockResolvedValueOnce({ ok: false, response });
  expect(await POST(request())).toBe(response);
  expect(mocks.provision).not.toHaveBeenCalled();
});

it('passes the configured origin through to provisioning', async () => {
  const { POST } = await import('./route');
  expect((await POST(request('https://app.example'))).status).toBe(409);
  expect(mocks.provision).toHaveBeenCalledWith('caller');
});

it('keeps GET independent of Origin', async () => {
  const { GET } = await import('./route');
  expect((await GET(new Request('https://app.example/api/orgs'))).status).toBe(409);
  expect(mocks.provision).toHaveBeenCalledWith('caller');
});

it('keeps GET and POST independent of OAuth configuration', async () => {
  vi.stubEnv('INSTAGRAM_APP_ID', undefined);
  vi.stubEnv('YOUTUBE_CLIENT_ID', undefined);
  const { GET, POST } = await import('./route');

  const rejected = request('https://evil.example');
  expect((await POST(rejected)).status).toBe(403);
  expect(rejected.bodyUsed).toBe(false);
  expect(mocks.provision).not.toHaveBeenCalled();
  expect(mocks.transaction).not.toHaveBeenCalled();

  // Both allowed requests must reach the provisioning helper.
  expect((await GET(new Request('https://app.example/api/orgs'))).status).toBe(409);
  expect((await POST(request('https://app.example'))).status).toBe(409);
  expect(mocks.provision).toHaveBeenCalledTimes(2);
});

it.each([undefined, '', 'https://app.example/'])(
  'blocks POST but keeps GET available for invalid APP_ORIGIN %s',
  async (value) => {
    vi.stubEnv('APP_ORIGIN', value);
    const { GET, POST } = await import('./route');
    const req = request('https://app.example');
    const response = await POST(req);
    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({ error: 'Forbidden' });
    expect(req.bodyUsed).toBe(false);
    expect(mocks.provision).not.toHaveBeenCalled();
    expect(mocks.transaction).not.toHaveBeenCalled();

    expect((await GET(new Request('https://app.example/api/orgs'))).status).toBe(409);
    expect(mocks.provision).toHaveBeenCalledWith('caller');
  },
);
