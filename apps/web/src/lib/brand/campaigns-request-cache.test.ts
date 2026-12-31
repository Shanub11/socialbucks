import { CampaignStatus, OrganizationRole, Prisma } from '@repo/database';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { getBrandCampaign } from './campaigns';
import { listBrandReviews } from './review';
import { listBrandSlots } from './slots';

// Vitest runs outside a React server render. Model one render at a time,
// with separate entries per cache wrapper and tuple of primitive string keys.
const render = vi.hoisted(() => new Map<symbol, Map<string, unknown>>());
vi.mock('react', async (importOriginal) => ({
  ...await importOriginal<typeof import('react')>(),
  cache(load: (...args: string[]) => unknown) {
    const wrapper = Symbol();
    return (...args: string[]) => {
      let entries = render.get(wrapper);
      if (!entries) {
        entries = new Map();
        render.set(wrapper, entries);
      }
      const key = JSON.stringify(args);
      if (!entries.has(key)) entries.set(key, load(...args));
      return entries.get(key);
    };
  },
}));

const db = vi.hoisted(() => ({
  organization: { findUnique: vi.fn(), findFirst: vi.fn() },
  organizationMember: { findFirst: vi.fn() },
  campaign: { findFirst: vi.fn() },
  campaignCreatorSlot: { findMany: vi.fn(), aggregate: vi.fn() },
}));
vi.mock('@repo/database', async (importOriginal) => ({
  ...await importOriginal<typeof import('@repo/database')>(),
  prisma: db,
}));
vi.mock('@/lib/auth/ensure-user', () => ({ ensureUserProvisioned: vi.fn() }));

const ids = ['user-a', 'org-a', 'campaign-a'] as const;
const now = new Date('2026-01-01T00:00:00Z');

describe('brand campaign detail within a server render', () => {
  beforeEach(() => {
    render.clear();
    vi.resetAllMocks();
    db.organization.findUnique.mockResolvedValue({ id: ids[1], deletedAt: null });
    db.organizationMember.findFirst.mockResolvedValue({ role: OrganizationRole.OWNER });
    db.organization.findFirst.mockResolvedValue({ name: 'Test organization' });
    db.campaign.findFirst.mockResolvedValue({
      id: ids[2],
      organizationId: ids[1],
      title: 'Test campaign',
      description: null,
      status: CampaignStatus.DRAFT,
      totalBudget: new Prisma.Decimal('500.00'),
      currency: 'INR',
      submissionDeadline: null,
      createdAt: now,
      updatedAt: now,
      _count: { slots: 0 },
    });
    db.campaignCreatorSlot.findMany.mockResolvedValue([]);
    db.campaignCreatorSlot.aggregate.mockResolvedValue({ _sum: { escrowAmount: null } });
  });

  it('shares one authorized lookup across the page, slots and reviews', async () => {
    expect((await getBrandCampaign(...ids)).ok).toBe(true);
    expect((await listBrandSlots(...ids, now)).ok).toBe(true);
    expect(await listBrandReviews(...ids)).toEqual({ ok: true, items: [] });

    expect(db.organization.findUnique).toHaveBeenCalledTimes(1);
    expect(db.organizationMember.findFirst).toHaveBeenCalledTimes(1);
    expect(db.campaign.findFirst).toHaveBeenCalledTimes(1);
    expect(db.organization.findFirst).toHaveBeenCalledTimes(1);
    expect(db.campaignCreatorSlot.findMany).toHaveBeenCalledTimes(2);
    expect(db.campaignCreatorSlot.aggregate).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['user-b', 'org-a'],
    ['user-a', 'org-b'],
  ])('does not reuse access for %s in %s', async (userId, orgId) => {
    expect((await getBrandCampaign(...ids)).ok).toBe(true);
    db.organizationMember.findFirst.mockResolvedValue(null);

    expect(await listBrandSlots(userId, orgId, ids[2], now)).toEqual({ ok: false });
    expect(await listBrandReviews(userId, orgId, ids[2])).toEqual({ ok: false });
    expect(db.organizationMember.findFirst).toHaveBeenCalledTimes(2);
    expect(db.organizationMember.findFirst).toHaveBeenLastCalledWith(
      expect.objectContaining({ where: { userId, organizationId: orgId } }),
    );
    expect(db.campaign.findFirst).toHaveBeenCalledTimes(1);
    expect(db.campaignCreatorSlot.findMany).not.toHaveBeenCalled();
    expect(db.campaignCreatorSlot.aggregate).not.toHaveBeenCalled();
  });

  it('looks up a different campaign under the authorized organization', async () => {
    expect((await getBrandCampaign(...ids)).ok).toBe(true);
    db.campaign.findFirst.mockResolvedValue(null);
    expect(await getBrandCampaign(ids[0], ids[1], 'campaign-b')).toEqual({ ok: false });
    expect(db.campaign.findFirst).toHaveBeenLastCalledWith(expect.objectContaining({
      where: { id: 'campaign-b', organizationId: ids[1], deletedAt: null },
    }));
  });

  it('checks membership again after revocation between renders', async () => {
    expect((await getBrandCampaign(...ids)).ok).toBe(true);
    render.clear();
    db.organizationMember.findFirst.mockResolvedValue(null);

    expect(await getBrandCampaign(...ids)).toEqual({ ok: false });
    expect(db.organizationMember.findFirst).toHaveBeenCalledTimes(2);
    expect(db.campaign.findFirst).toHaveBeenCalledTimes(1);
  });
});
