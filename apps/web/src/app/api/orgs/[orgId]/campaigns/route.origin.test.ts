import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { GET as list, POST } from './route';
import { GET as detail, PATCH } from './[campaignId]/route';

const mocks = vi.hoisted(() => ({
  auth: vi.fn(),
  provision: vi.fn(),
  access: vi.fn(),
  findFirst: vi.fn(),
  transaction: vi.fn(),
}));

vi.mock('@/lib/auth/require-auth', () => ({ requireAuthApi: mocks.auth }));
vi.mock('@/lib/auth/org-access', () => ({
  provisionedUserOrResponse: mocks.provision,
  getOrgAccess: mocks.access,
}));
vi.mock('@repo/database', () => ({
  CampaignStatus: { DRAFT: 'DRAFT' },
  Prisma: {},
  prisma: { campaign: { findFirst: mocks.findFirst }, $transaction: mocks.transaction },
}));

const trusted = 'https://app.example';
const context = { params: Promise.resolve({ orgId: 'org1', campaignId: 'campaign1' }) };
const collection = 'https://evil.example/api/orgs/org1/campaigns';
const item = collection + '/campaign1';

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv('APP_ORIGIN', trusted);
  mocks.auth.mockResolvedValue({ ok: true, userId: 'caller' });
  // Stop at provisioning. The database suites cover successful mutations.
  mocks.provision.mockResolvedValue({ ok: false, response: new Response(null, { status: 409 }) });
});

afterEach(() => vi.unstubAllEnvs());

describe.each([
  { method: 'POST', handler: POST, get: list, url: collection },
  { method: 'PATCH', handler: PATCH, get: detail, url: item },
])('$method campaign', ({ method, handler, get, url }) => {
  function request(origin?: string) {
    const headers = new Headers({
      'content-type': 'application/json',
      host: 'evil.example',
      'x-forwarded-host': 'evil.example',
      'x-forwarded-proto': 'https',
    });
    if (origin !== undefined) headers.set('Origin', origin);
    return new Request(url, { method, headers, body: '{}' });
  }

  it.each([undefined, '', 'null', 'garbage', 'https://evil.example', 'http://app.example',
    'https://app.example:8443', 'https://app.example.evil.example', trusted + ', ' + trusted])(
    'rejects Origin %s before body parsing or database access',
    async (origin) => {
      const req = request(origin);
      const response = await handler(req, context);
      expect(mocks.auth).toHaveBeenCalledOnce();
      expect(response.status).toBe(403);
      expect(response.headers.get('Cache-Control')).toBe('no-store');
      expect(await response.json()).toEqual({ error: 'Forbidden' });
      expect(req.bodyUsed).toBe(false);
      expect(mocks.provision).not.toHaveBeenCalled();
      expect(mocks.access).not.toHaveBeenCalled();
      expect(mocks.findFirst).not.toHaveBeenCalled();
      expect(mocks.transaction).not.toHaveBeenCalled();
    },
  );

  it('returns the authentication failure before checking Origin', async () => {
    const response = new Response(null, { status: 401 });
    mocks.auth.mockResolvedValueOnce({ ok: false, response });
    expect(await handler(request(), context)).toBe(response);
    expect(mocks.provision).not.toHaveBeenCalled();
  });

  it('continues to provisioning for the configured origin', async () => {
    expect((await handler(request(trusted), context)).status).toBe(409);
    expect(mocks.provision).toHaveBeenCalledWith('caller');
  });

  it('keeps GET available without APP_ORIGIN and blocks mutations', async () => {
    vi.stubEnv('APP_ORIGIN', undefined);
    expect((await handler(request(trusted), context)).status).toBe(403);
    expect(mocks.provision).not.toHaveBeenCalled();
    expect((await get(new Request(url), context)).status).toBe(409);
    expect(mocks.provision).toHaveBeenCalledWith('caller');
  });
});
