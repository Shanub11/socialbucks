import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { POST as activate } from './activate/route';
import { POST as invite } from './invites/route';

const mocks = vi.hoisted(() => ({
  auth: vi.fn(),
  provision: vi.fn(),
  access: vi.fn(),
  findFirst: vi.fn(),
  updateMany: vi.fn(),
  createInvite: vi.fn(),
}));

vi.mock('@/lib/auth/require-auth', () => ({ requireAuthApi: mocks.auth }));
vi.mock('@/lib/auth/org-access', () => ({
  provisionedUserOrResponse: mocks.provision,
  getOrgAccess: mocks.access,
}));
vi.mock('@repo/database', () => ({
  CampaignStatus: { DRAFT: 'DRAFT' },
  Prisma: {},
  prisma: { campaign: { findFirst: mocks.findFirst, updateMany: mocks.updateMany } },
}));
vi.mock('@/lib/invites/create-invite', () => ({ createInvite: mocks.createInvite }));
// The invite schema constructs a Prisma.Decimal at import time.
vi.mock('@/lib/invites/schemas', () => ({ CreateInviteBodySchema: { safeParse: vi.fn() } }));

const trusted = 'https://app.example';
const context = { params: Promise.resolve({ orgId: 'org1', campaignId: 'campaign1' }) };

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv('APP_ORIGIN', trusted);
  mocks.auth.mockResolvedValue({ ok: true, userId: 'caller' });
  // Stop trusted requests at provisioning. The database suites cover the mutations.
  mocks.provision.mockResolvedValue({ ok: false, response: new Response(null, { status: 409 }) });
});

afterEach(() => vi.unstubAllEnvs());

describe.each([
  { path: 'activate', handler: activate },
  { path: 'invites', handler: invite },
])('POST campaign $path', ({ path, handler }) => {
  function request(origin?: string) {
    const headers = new Headers({
      'content-type': 'application/json',
      host: 'evil.example',
      'x-forwarded-host': 'evil.example',
      'x-forwarded-proto': 'https',
    });
    if (origin !== undefined) headers.set('Origin', origin);
    return new Request(`https://evil.example/api/orgs/org1/campaigns/campaign1/${path}`, {
      method: 'POST', headers, body: '{}',
    });
  }

  async function expectForbidden(req: Request) {
    const response = await handler(req, context);
    expect(mocks.auth).toHaveBeenCalledOnce();
    expect(response.status).toBe(403);
    expect(response.headers.get('Cache-Control')).toBe('no-store');
    expect(await response.json()).toEqual({ error: 'Forbidden' });
    expect(req.bodyUsed).toBe(false);
    expect(mocks.provision).not.toHaveBeenCalled();
    expect(mocks.access).not.toHaveBeenCalled();
    expect(mocks.findFirst).not.toHaveBeenCalled();
    expect(mocks.updateMany).not.toHaveBeenCalled();
    expect(mocks.createInvite).not.toHaveBeenCalled();
  }

  it.each([undefined, '', 'null', 'garbage', 'https://evil.example', 'http://app.example',
    'https://app.example:8443', 'https://app.example.evil.example', trusted + ', ' + trusted])(
    'rejects Origin %s before provisioning, parsing or database access',
    async (origin) => expectForbidden(request(origin)),
  );

  it.each([undefined, trusted + '/'])('fails closed for APP_ORIGIN %s', async (value) => {
    vi.stubEnv('APP_ORIGIN', value);
    await expectForbidden(request(value ?? trusted));
  });

  it('returns the authentication failure before reading Origin', async () => {
    const req = request();
    const readHeader = vi.spyOn(req.headers, 'get');
    const response = new Response(null, { status: 401 });
    mocks.auth.mockResolvedValueOnce({ ok: false, response });
    expect(await handler(req, context)).toBe(response);
    expect(readHeader).not.toHaveBeenCalled();
    expect(mocks.provision).not.toHaveBeenCalled();
  });

  it('continues to provisioning for the configured origin', async () => {
    expect((await handler(request(trusted), context)).status).toBe(409);
    expect(mocks.provision).toHaveBeenCalledWith('caller');
  });
});
