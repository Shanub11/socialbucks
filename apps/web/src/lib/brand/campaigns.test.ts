// apps/web/src/lib/brand/campaigns.test.ts
//
// Real-database tests for listBrandCampaigns and getBrandCampaign, the data
// functions behind the brand home page campaign list and campaign detail.
//
// REQUIRES: RUN_DB_TESTS=1 and a reachable PostgreSQL at TEST_DATABASE_URL.
// If RUN_DB_TESTS=1 but the database is unreachable, the suite FAILS LOUDLY:
// it never silently skips.
//
// No Clerk mocking: the functions take the internal user id, so users,
// organizations, campaigns and slots are seeded directly and the functions
// are called with the seeded user id.

import { randomUUID } from 'node:crypto';

import {
  CampaignStatus,
  OrganizationRole,
  PrismaClient,
} from '@repo/database';
import { PrismaPg } from '@prisma/adapter-pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { MAX_DRAFT_CAMPAIGNS_PER_ORG } from '@/lib/campaigns/constants';
import { DEFAULT_PAGE_SIZE } from '@/lib/orgs/constants';
import { resetTestDatabase } from '@/test/reset-test-db';

import { getBrandCampaign, listBrandCampaigns } from './campaigns';

if (process.env.RUN_DB_TESTS !== '1') {
  console.warn(
    'RUN_DB_TESTS != 1: brand campaigns data tests are SKIPPED, not passing.',
  );
}
const describeDb = process.env.RUN_DB_TESTS === '1' ? describe : describe.skip;

const MS_PER_DAY = 86_400_000;
const FUTURE_DEADLINE = () => new Date(Date.now() + 30 * MS_PER_DAY);

/** Exact keys of a BrandCampaign, sorted. */
const CAMPAIGN_KEYS = [
  'createdAt',
  'currency',
  'description',
  'id',
  'organizationId',
  'slotCount',
  'status',
  'submissionDeadline',
  'title',
  'totalBudget',
  'updatedAt',
];

/** Descending order for cuid strings, which all have the same length. */
function byIdDescending(left: string, right: string): number {
  if (left < right) return 1;
  if (left > right) return -1;
  return 0;
}

describeDb('lib/brand/campaigns', () => {
  const testDatabaseUrl = process.env.TEST_DATABASE_URL ?? '';

  if (process.env.RUN_DB_TESTS === '1' && testDatabaseUrl === '') {
    throw new Error('RUN_DB_TESTS=1 but TEST_DATABASE_URL is not set.');
  }

  const prisma = new PrismaClient({
    adapter: new PrismaPg({ connectionString: testDatabaseUrl }),
  });

  beforeAll(async () => {
    try {
      await prisma.$queryRaw`SELECT 1`;
    } catch (err) {
      throw new Error(
        `[brand/campaigns] RUN_DB_TESTS=1 but database is unreachable: ${String(err)}`,
      );
    }
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  beforeEach(async () => {
    await resetTestDatabase(prisma);
  });

  // ---------------------------------------------------------------------------
  // Fixtures
  // ---------------------------------------------------------------------------

  async function createUser() {
    const suffix = randomUUID();
    return prisma.user.create({
      data: {
        clerkId: `clerk_test_brand_campaigns_${suffix}`,
        email: `${suffix}@example.com`,
      },
      select: { id: true },
    });
  }

  async function createOrganization(
    overrides: { deletedAt?: Date | null } = {},
  ) {
    return prisma.organization.create({
      data: {
        name: `Org ${randomUUID()}`,
        deletedAt: overrides.deletedAt ?? null,
      },
      select: { id: true, name: true },
    });
  }

  async function addMembership(
    organizationId: string,
    userId: string,
    role: OrganizationRole,
  ): Promise<void> {
    await prisma.organizationMember.create({
      data: { organizationId, userId, role },
      select: { id: true },
    });
  }

  /** A user with one organization and the given role in it. */
  async function setupOrg(role: OrganizationRole = OrganizationRole.OWNER) {
    const user = await createUser();
    const org = await createOrganization();
    await addMembership(org.id, user.id, role);
    return {
      userId: user.id,
      organizationId: org.id,
      organizationName: org.name,
    };
  }

  async function createCampaign(
    organizationId: string,
    overrides: {
      title?: string;
      description?: string | null;
      totalBudget?: string;
      currency?: string;
      status?: CampaignStatus;
      submissionDeadline?: Date | null;
      deletedAt?: Date | null;
      createdAt?: Date;
    } = {},
  ): Promise<{ id: string }> {
    return prisma.campaign.create({
      data: {
        organizationId,
        title: overrides.title ?? `Campaign ${randomUUID()}`,
        description: overrides.description ?? null,
        totalBudget: overrides.totalBudget ?? '100.00',
        currency: overrides.currency ?? 'INR',
        status: overrides.status ?? CampaignStatus.DRAFT,
        submissionDeadline:
          overrides.submissionDeadline === undefined
            ? FUTURE_DEADLINE()
            : overrides.submissionDeadline,
        deletedAt: overrides.deletedAt ?? null,
        ...(overrides.createdAt !== undefined
          ? { createdAt: overrides.createdAt }
          : {}),
      },
      select: { id: true },
    });
  }

  async function createManyCampaigns(
    organizationId: string,
    count: number,
    overrides: { status?: CampaignStatus; deletedAt?: Date | null } = {},
  ): Promise<void> {
    if (count === 0) return;
    await prisma.campaign.createMany({
      data: Array.from({ length: count }, (_, index) => ({
        organizationId,
        title: `Bulk campaign ${index} ${randomUUID()}`,
        totalBudget: '100.00',
        currency: 'INR',
        status: overrides.status ?? CampaignStatus.DRAFT,
        deletedAt: overrides.deletedAt ?? null,
      })),
    });
  }

  /** A fresh creator (its own user) for slot rows. */
  async function createCreator(): Promise<string> {
    const user = await createUser();
    const creator = await prisma.creator.create({
      data: { userId: user.id },
      select: { id: true },
    });
    return creator.id;
  }

  async function addSlot(
    campaignId: string,
    creatorId: string,
  ): Promise<void> {
    await prisma.campaignCreatorSlot.create({
      data: { campaignId, creatorId, escrowAmount: '40.00' },
      select: { id: true },
    });
  }

  // ---------------------------------------------------------------------------
  // listBrandCampaigns
  // ---------------------------------------------------------------------------

  describe('listBrandCampaigns', () => {
    it('returns ok false for a non-member', async () => {
      const user = await createUser();
      const org = await createOrganization();
      await createCampaign(org.id);

      const result = await listBrandCampaigns(user.id, org.id);

      expect(result).toStrictEqual({ ok: false });
    });

    it('returns ok false for a soft-deleted organization', async () => {
      const user = await createUser();
      const org = await createOrganization({ deletedAt: new Date() });
      await addMembership(org.id, user.id, OrganizationRole.OWNER);
      await createCampaign(org.id);

      const result = await listBrandCampaigns(user.id, org.id);

      expect(result).toStrictEqual({ ok: false });
    });

    it('returns ok false for an unknown organization', async () => {
      const user = await createUser();

      const result = await listBrandCampaigns(user.id, randomUUID());

      expect(result).toStrictEqual({ ok: false });
    });

    it.each(['not a valid id!', '', 'x'.repeat(65)])(
      'returns ok false for invalid orgId %j',
      async (orgId) => {
        const user = await createUser();

        const result = await listBrandCampaigns(user.id, orgId);

        expect(result).toStrictEqual({ ok: false });
      },
    );

    it('returns ok false for a malformed orgId even when a matching org exists', async () => {
      const user = await createUser();
      const malformedOrgId = 'x'.repeat(65);
      const org = await prisma.organization.create({
        data: { id: malformedOrgId, name: 'Malformed org' },
        select: { id: true },
      });
      await addMembership(org.id, user.id, OrganizationRole.OWNER);
      await createCampaign(org.id);

      const result = await listBrandCampaigns(user.id, malformedOrgId);

      expect(result).toStrictEqual({ ok: false });
    });

    it('returns an empty list with canCreateCampaign true for an OWNER with no campaigns', async () => {
      const owner = await setupOrg(OrganizationRole.OWNER);

      const result = await listBrandCampaigns(
        owner.userId,
        owner.organizationId,
      );

      expect(result).toStrictEqual({
        ok: true,
        org: {
          id: owner.organizationId,
          name: owner.organizationName,
          role: OrganizationRole.OWNER,
          canManage: true,
        },
        items: [],
        hasMore: false,
        canCreateCampaign: true,
      });
    });

    it('lets a MEMBER read with canManage and canCreateCampaign false', async () => {
      const member = await setupOrg(OrganizationRole.MEMBER);
      const campaign = await createCampaign(member.organizationId);

      const result = await listBrandCampaigns(
        member.userId,
        member.organizationId,
      );

      if (!result.ok) throw new Error('expected ok');
      expect(result.org).toStrictEqual({
        id: member.organizationId,
        name: member.organizationName,
        role: OrganizationRole.MEMBER,
        canManage: false,
      });
      expect(result.canCreateCampaign).toBe(false);
      expect(result.hasMore).toBe(false);
      expect(result.items.map((item) => item.id)).toEqual([campaign.id]);
    });

    it('returns exactly the campaign fields with serialized values and slotCount', async () => {
      const owner = await setupOrg(OrganizationRole.OWNER);
      const deadline = new Date('2027-01-15T18:29:59.000Z');
      const createdAt = new Date('2026-12-20T10:00:00.000Z');
      const campaign = await createCampaign(owner.organizationId, {
        title: 'Launch campaign',
        description: 'Campaign description',
        totalBudget: '2500.5',
        currency: 'INR',
        status: CampaignStatus.DRAFT,
        submissionDeadline: deadline,
        createdAt,
      });
      await addSlot(campaign.id, await createCreator());
      await addSlot(campaign.id, await createCreator());

      const result = await listBrandCampaigns(
        owner.userId,
        owner.organizationId,
      );

      if (!result.ok) throw new Error('expected ok');
      expect(Object.keys(result).sort()).toEqual([
        'canCreateCampaign',
        'hasMore',
        'items',
        'ok',
        'org',
      ]);
      expect(result.items).toHaveLength(1);
      const item = result.items[0];
      if (item === undefined) throw new Error('expected one campaign');
      expect(Object.keys(item).sort()).toEqual(CAMPAIGN_KEYS);
      expect(item).toEqual({
        id: campaign.id,
        organizationId: owner.organizationId,
        title: 'Launch campaign',
        description: 'Campaign description',
        status: CampaignStatus.DRAFT,
        totalBudget: '2500.50',
        currency: 'INR',
        submissionDeadline: deadline.toISOString(),
        createdAt: createdAt.toISOString(),
        updatedAt: item.updatedAt,
        slotCount: 2,
      });
      expect(typeof item.totalBudget).toBe('string');
      expect(Number.isNaN(Date.parse(item.updatedAt))).toBe(false);
    });

    it('passes a missing description and deadline through as null', async () => {
      const owner = await setupOrg(OrganizationRole.OWNER);
      await createCampaign(owner.organizationId, {
        description: null,
        submissionDeadline: null,
      });

      const result = await listBrandCampaigns(
        owner.userId,
        owner.organizationId,
      );

      if (!result.ok) throw new Error('expected ok');
      const item = result.items[0];
      if (item === undefined) throw new Error('expected one campaign');
      expect(item.description).toBeNull();
      expect(item.submissionDeadline).toBeNull();
    });

    it('excludes soft-deleted campaigns and campaigns of another organization', async () => {
      const user = await createUser();
      const orgA = await createOrganization();
      const orgB = await createOrganization();
      await addMembership(orgA.id, user.id, OrganizationRole.OWNER);
      await addMembership(orgB.id, user.id, OrganizationRole.OWNER);
      const liveA = await createCampaign(orgA.id);
      await createCampaign(orgA.id, { deletedAt: new Date() });
      const liveB = await createCampaign(orgB.id);

      const resultA = await listBrandCampaigns(user.id, orgA.id);
      const resultB = await listBrandCampaigns(user.id, orgB.id);

      if (!resultA.ok || !resultB.ok) throw new Error('expected ok');
      expect(resultA.items.map((item) => item.id)).toEqual([liveA.id]);
      expect(resultB.items.map((item) => item.id)).toEqual([liveB.id]);
    });

    it('orders campaigns by createdAt descending', async () => {
      const owner = await setupOrg(OrganizationRole.OWNER);
      const base = Date.now() - 10 * MS_PER_DAY;
      const oldest = await createCampaign(owner.organizationId, {
        createdAt: new Date(base),
      });
      const middle = await createCampaign(owner.organizationId, {
        createdAt: new Date(base + MS_PER_DAY),
      });
      const newest = await createCampaign(owner.organizationId, {
        createdAt: new Date(base + 2 * MS_PER_DAY),
      });

      const result = await listBrandCampaigns(
        owner.userId,
        owner.organizationId,
      );

      if (!result.ok) throw new Error('expected ok');
      expect(result.items.map((item) => item.id)).toEqual([
        newest.id,
        middle.id,
        oldest.id,
      ]);
    });

    it('breaks a tie on createdAt by id, newest id first', async () => {
      const owner = await setupOrg(OrganizationRole.OWNER);
      const createdAt = new Date(Date.now() - 5 * MS_PER_DAY);
      const created: string[] = [];
      for (let index = 0; index < 3; index += 1) {
        const campaign = await createCampaign(owner.organizationId, {
          createdAt,
        });
        created.push(campaign.id);
      }

      const result = await listBrandCampaigns(
        owner.userId,
        owner.organizationId,
      );

      if (!result.ok) throw new Error('expected ok');
      expect(created).toHaveLength(3);
      expect(result.items.map((item) => item.id)).toEqual(
        [...created].sort(byIdDescending),
      );
    });

    it('returns one page and reports hasMore when more campaigns remain', async () => {
      const owner = await setupOrg(OrganizationRole.OWNER);
      const base = Date.now() - 10 * MS_PER_DAY;
      const created: string[] = [];
      for (let index = 0; index < 3; index += 1) {
        const campaign = await createCampaign(owner.organizationId, {
          createdAt: new Date(base + index * 60_000),
        });
        created.push(campaign.id);
      }
      const expected = [...created].reverse();

      const result = await listBrandCampaigns(
        owner.userId,
        owner.organizationId,
        2,
      );

      if (!result.ok) throw new Error('expected ok');
      expect(result.hasMore).toBe(true);
      expect(result.items.map((item) => item.id)).toEqual(
        expected.slice(0, 2),
      );
    });

    it('reports hasMore false when every campaign fits on the page', async () => {
      const owner = await setupOrg(OrganizationRole.OWNER);
      await createCampaign(owner.organizationId);
      await createCampaign(owner.organizationId);

      const result = await listBrandCampaigns(
        owner.userId,
        owner.organizationId,
        10,
      );

      if (!result.ok) throw new Error('expected ok');
      expect(result.hasMore).toBe(false);
      expect(result.items).toHaveLength(2);
    });

    it('clamps a limit above the maximum instead of failing', async () => {
      const owner = await setupOrg(OrganizationRole.OWNER);
      await createCampaign(owner.organizationId);

      const result = await listBrandCampaigns(
        owner.userId,
        owner.organizationId,
        10_000,
      );

      if (!result.ok) throw new Error('expected ok');
      expect(result.items).toHaveLength(1);
      expect(result.hasMore).toBe(false);
    });

    it('falls back to the default page size for a limit of 0', async () => {
      const owner = await setupOrg(OrganizationRole.OWNER);
      await createManyCampaigns(
        owner.organizationId,
        DEFAULT_PAGE_SIZE + 1,
      );

      const result = await listBrandCampaigns(
        owner.userId,
        owner.organizationId,
        0,
      );

      if (!result.ok) throw new Error('expected ok');
      expect(result.items).toHaveLength(DEFAULT_PAGE_SIZE);
      expect(result.hasMore).toBe(true);
    });

    it.each([
      { label: 'a negative number', limit: -1 },
      { label: 'a fraction', limit: 1.5 },
      { label: 'NaN', limit: Number.NaN },
    ])('falls back to the default page size for $label', async (testCase) => {
      const owner = await setupOrg(OrganizationRole.OWNER);
      await createCampaign(owner.organizationId);
      await createCampaign(owner.organizationId);

      const result = await listBrandCampaigns(
        owner.userId,
        owner.organizationId,
        testCase.limit,
      );

      if (!result.ok) throw new Error('expected ok');
      expect(result.items).toHaveLength(2);
      expect(result.hasMore).toBe(false);
    });

    it('reports canCreateCampaign true for an ADMIN with no drafts', async () => {
      const admin = await setupOrg(OrganizationRole.ADMIN);

      const result = await listBrandCampaigns(
        admin.userId,
        admin.organizationId,
      );

      if (!result.ok) throw new Error('expected ok');
      expect(result.org).toStrictEqual({
        id: admin.organizationId,
        name: admin.organizationName,
        role: OrganizationRole.ADMIN,
        canManage: true,
      });
      expect(result.canCreateCampaign).toBe(true);
    });

    it('reports canCreateCampaign false at the draft limit', async () => {
      const owner = await setupOrg(OrganizationRole.OWNER);
      await createManyCampaigns(
        owner.organizationId,
        MAX_DRAFT_CAMPAIGNS_PER_ORG,
      );

      const result = await listBrandCampaigns(
        owner.userId,
        owner.organizationId,
      );

      if (!result.ok) throw new Error('expected ok');
      expect(result.canCreateCampaign).toBe(false);
    });

    it('ignores deleted drafts and non-draft campaigns when counting drafts', async () => {
      const owner = await setupOrg(OrganizationRole.OWNER);
      await createManyCampaigns(
        owner.organizationId,
        MAX_DRAFT_CAMPAIGNS_PER_ORG - 1,
      );
      await createManyCampaigns(owner.organizationId, 1, {
        deletedAt: new Date(),
      });
      await createManyCampaigns(owner.organizationId, 1, {
        status: CampaignStatus.ACTIVE,
      });

      const result = await listBrandCampaigns(
        owner.userId,
        owner.organizationId,
      );

      if (!result.ok) throw new Error('expected ok');
      expect(result.canCreateCampaign).toBe(true);
    });
  });

  // ---------------------------------------------------------------------------
  // getBrandCampaign
  // ---------------------------------------------------------------------------

  describe('getBrandCampaign', () => {
    it('returns the org and campaign for an OWNER', async () => {
      const owner = await setupOrg(OrganizationRole.OWNER);
      const deadline = new Date('2027-01-15T18:29:59.000Z');
      const createdAt = new Date('2026-12-20T10:00:00.000Z');
      const campaign = await createCampaign(owner.organizationId, {
        title: 'Launch campaign',
        description: 'Campaign description',
        totalBudget: '2500.5',
        currency: 'INR',
        status: CampaignStatus.DRAFT,
        submissionDeadline: deadline,
        createdAt,
      });
      await addSlot(campaign.id, await createCreator());

      const result = await getBrandCampaign(
        owner.userId,
        owner.organizationId,
        campaign.id,
      );

      if (!result.ok) throw new Error('expected ok');
      expect(Object.keys(result).sort()).toEqual(['campaign', 'ok', 'org']);
      expect(result.org).toStrictEqual({
        id: owner.organizationId,
        name: owner.organizationName,
        role: OrganizationRole.OWNER,
        canManage: true,
      });
      const item = result.campaign;
      expect(Object.keys(item).sort()).toEqual(CAMPAIGN_KEYS);
      expect(item).toEqual({
        id: campaign.id,
        organizationId: owner.organizationId,
        title: 'Launch campaign',
        description: 'Campaign description',
        status: CampaignStatus.DRAFT,
        totalBudget: '2500.50',
        currency: 'INR',
        submissionDeadline: deadline.toISOString(),
        createdAt: createdAt.toISOString(),
        updatedAt: item.updatedAt,
        slotCount: 1,
      });
      expect(Number.isNaN(Date.parse(item.updatedAt))).toBe(false);
    });

    it('returns the org and campaign for a MEMBER with canManage false', async () => {
      const member = await setupOrg(OrganizationRole.MEMBER);
      const campaign = await createCampaign(member.organizationId);

      const result = await getBrandCampaign(
        member.userId,
        member.organizationId,
        campaign.id,
      );

      if (!result.ok) throw new Error('expected ok');
      expect(result.org).toStrictEqual({
        id: member.organizationId,
        name: member.organizationName,
        role: OrganizationRole.MEMBER,
        canManage: false,
      });
      expect(result.campaign.id).toBe(campaign.id);
      expect(result.campaign.slotCount).toBe(0);
    });

    it('returns ok false for a non-member', async () => {
      const owner = await setupOrg(OrganizationRole.OWNER);
      const outsider = await createUser();
      const campaign = await createCampaign(owner.organizationId);

      const result = await getBrandCampaign(
        outsider.id,
        owner.organizationId,
        campaign.id,
      );

      expect(result).toStrictEqual({ ok: false });
    });

    it('returns ok false for a soft-deleted organization', async () => {
      const user = await createUser();
      const org = await createOrganization({ deletedAt: new Date() });
      await addMembership(org.id, user.id, OrganizationRole.OWNER);
      const campaign = await createCampaign(org.id);

      const result = await getBrandCampaign(user.id, org.id, campaign.id);

      expect(result).toStrictEqual({ ok: false });
    });

    it('returns ok false for another organization campaign id under your organization', async () => {
      const user = await createUser();
      const myOrg = await createOrganization();
      const otherOrg = await createOrganization();
      await addMembership(myOrg.id, user.id, OrganizationRole.OWNER);
      await addMembership(otherOrg.id, user.id, OrganizationRole.OWNER);
      const otherCampaign = await createCampaign(otherOrg.id);

      const underMyOrg = await getBrandCampaign(
        user.id,
        myOrg.id,
        otherCampaign.id,
      );
      const underOwnOrg = await getBrandCampaign(
        user.id,
        otherOrg.id,
        otherCampaign.id,
      );

      expect(underMyOrg).toStrictEqual({ ok: false });
      expect(underOwnOrg.ok).toBe(true);
    });

    it('returns ok false for a soft-deleted campaign', async () => {
      const owner = await setupOrg(OrganizationRole.OWNER);
      const campaign = await createCampaign(owner.organizationId, {
        deletedAt: new Date(),
      });

      const result = await getBrandCampaign(
        owner.userId,
        owner.organizationId,
        campaign.id,
      );

      expect(result).toStrictEqual({ ok: false });
    });

    it('returns ok false for an unknown campaign id', async () => {
      const owner = await setupOrg(OrganizationRole.OWNER);

      const result = await getBrandCampaign(
        owner.userId,
        owner.organizationId,
        randomUUID(),
      );

      expect(result).toStrictEqual({ ok: false });
    });

    it.each(['not a valid id!', '', 'x'.repeat(65)])(
      'returns ok false for invalid campaignId %j',
      async (campaignId) => {
        const owner = await setupOrg(OrganizationRole.OWNER);
        await createCampaign(owner.organizationId);

        const result = await getBrandCampaign(
          owner.userId,
          owner.organizationId,
          campaignId,
        );

        expect(result).toStrictEqual({ ok: false });
      },
    );

    it.each(['not a valid id!', '', 'x'.repeat(65)])(
      'returns ok false for invalid orgId %j',
      async (orgId) => {
        const owner = await setupOrg(OrganizationRole.OWNER);
        const campaign = await createCampaign(owner.organizationId);

        const result = await getBrandCampaign(
          owner.userId,
          orgId,
          campaign.id,
        );

        expect(result).toStrictEqual({ ok: false });
      },
    );

    it('returns ok false for a malformed orgId even when a matching org exists', async () => {
      const user = await createUser();
      const malformedOrgId = 'x'.repeat(65);
      const org = await prisma.organization.create({
        data: { id: malformedOrgId, name: 'Malformed org' },
        select: { id: true },
      });
      await addMembership(org.id, user.id, OrganizationRole.OWNER);
      const campaign = await createCampaign(org.id);

      const result = await getBrandCampaign(
        user.id,
        malformedOrgId,
        campaign.id,
      );

      expect(result).toStrictEqual({ ok: false });
    });

    it('returns ok false for a malformed campaignId even when a matching campaign exists', async () => {
      const owner = await setupOrg(OrganizationRole.OWNER);
      const malformedCampaignId = 'y'.repeat(65);
      const campaign = await prisma.campaign.create({
        data: {
          id: malformedCampaignId,
          organizationId: owner.organizationId,
          title: 'Malformed campaign',
          totalBudget: '100.00',
          currency: 'INR',
          status: CampaignStatus.DRAFT,
        },
        select: { id: true },
      });

      const result = await getBrandCampaign(
        owner.userId,
        owner.organizationId,
        campaign.id,
      );

      expect(result).toStrictEqual({ ok: false });
    });
  });
});
