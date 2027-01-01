import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { POST as accept } from './accept/route';
import { POST as decline } from './decline/route';

const mocks = vi.hoisted(() => ({
  auth: vi.fn(),
  provision: vi.fn(),
  creator: vi.fn(),
  findSlot: vi.fn(),
  updateSlot: vi.fn(),
  findAccount: vi.fn(),
}));

vi.mock('@/lib/auth/require-auth', () => ({ requireAuthApi: mocks.auth }));
vi.mock('@/lib/auth/org-access', () => ({ provisionedUserOrResponse: mocks.provision }));
vi.mock('@/lib/slots/creator-access', () => ({ getCreatorIdForUser: mocks.creator }));
vi.mock('@repo/database', () => ({
  prisma: {
    campaignCreatorSlot: { findFirst: mocks.findSlot, updateMany: mocks.updateSlot },
    socialAccount: { findFirst: mocks.findAccount },
  },
}));

const trusted = 'https://app.example';
const untrusted = 'https://evil.example';
const context = { params: Promise.resolve({ slotId: 'slot1' }) };

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv('APP_ORIGIN', trusted);
  mocks.auth.mockResolvedValue({ ok: true, userId: 'caller' });
  // Stop at provisioning. The database suites exercise the actual transitions.
  mocks.provision.mockResolvedValue({ ok: false, response: new Response(null, { status: 409 }) });
});

afterEach(() => vi.unstubAllEnvs());

describe.each([
  { action: 'accept', handler: accept },
  { action: 'decline', handler: decline },
])('POST slot $action', ({ action, handler }) => {
  function request(origin?: string, slotId = 'slot1') {
    const headers = new Headers({
      'content-type': 'application/json',
      host: 'evil.example',
      'x-forwarded-host': 'evil.example',
      'x-forwarded-proto': 'https',
    });
    if (origin !== undefined) headers.set('Origin', origin);
    return new Request(`${untrusted}/api/campaigns/slots/${encodeURIComponent(slotId)}/${action}`, {
      method: 'POST', headers, body: '{}',
    });
  }

  async function expectForbidden(origin?: string, slotId = 'slot1') {
    const req = request(origin, slotId);
    const readSlotId = vi.fn(() => slotId);
    const params = Promise.resolve({
      get slotId() {
        return readSlotId();
      },
    });
    const response = await handler(req, { params });
    expect(mocks.auth).toHaveBeenCalledOnce();
    expect(response.status).toBe(403);
    expect(response.headers.get('Cache-Control')).toBe('no-store');
    expect(await response.json()).toEqual({ error: 'Forbidden' });
    expect(req.bodyUsed).toBe(false);
    expect(readSlotId).not.toHaveBeenCalled();
    expect(mocks.provision).not.toHaveBeenCalled();
    expect(mocks.creator).not.toHaveBeenCalled();
    expect(mocks.findSlot).not.toHaveBeenCalled();
    expect(mocks.updateSlot).not.toHaveBeenCalled();
    expect(mocks.findAccount).not.toHaveBeenCalled();
  }

  it.each([undefined, '', 'null', 'garbage', untrusted, 'http://app.example',
    'https://app.example:8443', 'https://app.example.evil.example', trusted + ', ' + trusted])(
    'rejects Origin %s before provisioning or slot access',
    async (origin) => expectForbidden(origin),
  );

  it('rejects an untrusted origin before validating a malformed slot ID', async () => {
    await expectForbidden(untrusted, 'invalid id');
  });

  it.each([undefined, trusted + '/'])('fails closed for APP_ORIGIN %s', async (value) => {
    vi.stubEnv('APP_ORIGIN', value);
    await expectForbidden(value ?? trusted);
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
