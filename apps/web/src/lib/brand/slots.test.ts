// apps/web/src/lib/brand/slots.test.ts
//
// Real-database tests for listBrandSlots, the data function behind the brand
// campaign invite screen.
//
// REQUIRES: RUN_DB_TESTS=1 and a reachable PostgreSQL at TEST_DATABASE_URL.
// If RUN_DB_TESTS=1 but the database is unreachable, the suite FAILS LOUDLY:
// it never silently skips.
//
// No Clerk mocking: the function takes the internal user id, so users,
// organizations, campaigns, creators, social accounts and slots are seeded
// directly and the function is called with the seeded user id.

import { randomUUID } from 'node:crypto';

import {
  CampaignStatus,
  OrganizationRole,
  PrismaClient,
  SlotStatus,
  SocialPlatform,
} from '@repo/database';
import { PrismaPg } from '@prisma/adapter-pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { MAX_SLOTS_PER_CAMPAIGN } from '@/lib/invites/constants';
import { resetTestDatabase } from '@/test/reset-test-db';

import { listBrandSlots } from './slots';

if (process.env.RUN_DB_TESTS !== '1') {
  console.warn(
    'RUN_DB_TESTS != 1: brand slots data tests are SKIPPED, not passing.',
  );
}
const describeDb = process.env.RUN_DB_TESTS === '1' ? describe : describe.skip;

const MS_PER_DAY = 86_400_000;
const NOW = new Date('2026-12-28T12:00:00.000Z');
const FUTURE_DEADLINE = () => new Date(NOW.getTime() + 30 * MS_PER_DAY);
const PAST_TIME = () => new Date(NOW.getTime() - 2 * MS_PER_DAY);

/** Exact keys of one BrandSlot, sorted. */
const SLOT_KEYS = [
  'canCancel',
  'channelName',
  'escrowAmount',
  'id',
  'inviteExpired',
  'inviteExpiresAt',
  'invitedAt',
  'status',
  'viewTarget',
];

/** Exact keys of a successful result, sorted. */
const RESULT_KEYS = [
  'canManage',
  'inviteBlock',
  'items',
  'limits',
  'ok',
  'remainingBudget',
];

const ALL_STATUSES: readonly SlotStatus[] = Object.values(SlotStatus);

/** Descending order for cuid strings, which all have the same length. */
function byIdDescending(left: string, right: string): number {
  if (left < right) return 1;
  if (left > right) return -1;
  return 0;
}

type SlotOverrides = {
  status?: SlotStatus;
  escrowAmount?: string;
  viewTarget?: number | null;
  invitedAt?: Date;
  inviteExpiresAt?: Date | null;
  deletedAt?: Date | null;
};

describeDb('lib/brand/slots', () => {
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
        `[brand/slots] RUN_DB_TESTS=1 but database is unreachable: ${String(err)}`,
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

  async function createUser(): Promise<{ id: string; email: string }> {
    const suffix = randomUUID();
    const email = `clerk_test_brand_slots_${suffix}@example.com`;
    return prisma.user.create({
      data: {
        clerkId: `clerk_test_brand_slots_${suffix}`,
        email,
      },
      select: { id: true, email: true },
    });
  }

  async function createOrganization(): Promise<{ id: string }> {
    return prisma.organization.create({
      data: { name: `Org ${randomUUID()}` },
      select: { id: true },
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
    };
  }

  async function createCampaign(
    organizationId: string,
    overrides: {
      status?: CampaignStatus;
      submissionDeadline?: Date | null;
      totalBudget?: string;
      deletedAt?: Date | null;
    } = {},
  ): Promise<{ id: string }> {
    return prisma.campaign.create({
      data: {
        organizationId,
        title: `Campaign ${randomUUID()}`,
        description: null,
        totalBudget: overrides.totalBudget ?? '1000.00',
        currency: 'INR',
        status: overrides.status ?? CampaignStatus.ACTIVE,
        submissionDeadline:
          overrides.submissionDeadline === undefined
            ? FUTURE_DEADLINE()
            : overrides.submissionDeadline,
        deletedAt: overrides.deletedAt ?? null,
      },
      select: { id: true },
    });
  }

  /** A fresh creator (its own user) for a slot row. */
  async function createCreator(): Promise<{
    creatorId: string;
    userId: string;
    email: string;
  }> {
    const user = await createUser();
    const creator = await prisma.creator.create({
      data: { userId: user.id },
      select: { id: true },
    });
    return { creatorId: creator.id, userId: user.id, email: user.email };
  }

  async function addSocialAccount(
    creatorId: string,
    overrides: {
      handle?: string | null;
      displayName?: string | null;
      platform?: SocialPlatform;
      revokedAt?: Date | null;
    } = {},
  ): Promise<void> {
    await prisma.socialAccount.create({
      data: {
        creatorId,
        platform: overrides.platform ?? SocialPlatform.YOUTUBE,
        externalId: `ext_${randomUUID()}`,
        handle: overrides.handle ?? null,
        displayName: overrides.displayName ?? null,
        scopes: ['yt-analytics.readonly'],
        revokedAt: overrides.revokedAt ?? null,
      },
      select: { id: true },
    });
  }

  async function addSlot(
    campaignId: string,
    creatorId: string,
    overrides: SlotOverrides = {},
  ): Promise<{ id: string }> {
    const status = overrides.status ?? SlotStatus.INVITED;
    // The database CHECK constraints require CLOSED slots to carry closedAt
    // and DISPUTED slots to carry a dispute record raised by a real user.
    let statusFields: {
      closedAt?: Date;
      disputedAt?: Date;
      disputeReason?: string;
      disputeRaisedByUserId?: string;
    } = {};
    if (status === SlotStatus.DISPUTED) {
      const creator = await prisma.creator.findUniqueOrThrow({
        where: { id: creatorId },
        select: { userId: true },
      });
      statusFields = {
        disputedAt: PAST_TIME(),
        disputeReason: 'Test dispute',
        disputeRaisedByUserId: creator.userId,
      };
    } else if (status === SlotStatus.CLOSED) {
      statusFields = { closedAt: PAST_TIME() };
    }

    return prisma.campaignCreatorSlot.create({
      data: {
        campaignId,
        creatorId,
        status,
        ...statusFields,
        escrowAmount: overrides.escrowAmount ?? '40.00',
        viewTarget: overrides.viewTarget === undefined ? 1000 : overrides.viewTarget,
        metric: 'engagedViews',
        invitedAt: overrides.invitedAt ?? PAST_TIME(),
        inviteExpiresAt:
          overrides.inviteExpiresAt === undefined
            ? FUTURE_DEADLINE()
            : overrides.inviteExpiresAt,
        deletedAt: overrides.deletedAt ?? null,
      },
      select: { id: true },
    });
  }

  /** One slot with its own fresh creator. */
  async function addSlotForNewCreator(
    campaignId: string,
    overrides: SlotOverrides = {},
  ): Promise<{ id: string }> {
    const creator = await createCreator();
    return addSlot(campaignId, creator.creatorId, overrides);
  }

  // ---------------------------------------------------------------------------
  // listBrandSlots
  // ---------------------------------------------------------------------------

  it('returns ok false for a non-member', async () => {
    const owner = await setupOrg(OrganizationRole.OWNER);
    const outsider = await createUser();
    const campaign = await createCampaign(owner.organizationId);

    const result = await listBrandSlots(
      outsider.id,
      owner.organizationId,
      campaign.id,
      NOW,
    );

    expect(result).toStrictEqual({ ok: false });
  });

  it('returns ok false for another organization campaign id', async () => {
    const user = await createUser();
    const myOrg = await createOrganization();
    const otherOrg = await createOrganization();
    await addMembership(myOrg.id, user.id, OrganizationRole.OWNER);
    await addMembership(otherOrg.id, user.id, OrganizationRole.OWNER);
    const otherCampaign = await createCampaign(otherOrg.id);

    const cross = await listBrandSlots(
      user.id,
      myOrg.id,
      otherCampaign.id,
      NOW,
    );
    const own = await listBrandSlots(
      user.id,
      otherOrg.id,
      otherCampaign.id,
      NOW,
    );

    expect(cross).toStrictEqual({ ok: false });
    expect(own.ok).toBe(true);
  });

  it('lets a MEMBER see items with canCancel false', async () => {
    const member = await setupOrg(OrganizationRole.MEMBER);
    const campaign = await createCampaign(member.organizationId);
    const invited = await addSlotForNewCreator(campaign.id, {
      status: SlotStatus.INVITED,
    });
    const accepted = await addSlotForNewCreator(campaign.id, {
      status: SlotStatus.ACCEPTED,
    });

    const result = await listBrandSlots(
      member.userId,
      member.organizationId,
      campaign.id,
      NOW,
    );

    if (!result.ok) throw new Error('expected ok');
    expect(result.canManage).toBe(false);
    expect(result.items.map((item) => item.id).sort()).toEqual(
      [invited.id, accepted.id].sort(),
    );
    expect(result.items.every((item) => item.canCancel === false)).toBe(true);
  });

  it('returns exactly the slot fields, the limits and no creator identity', async () => {
    const owner = await setupOrg(OrganizationRole.OWNER);
    const campaign = await createCampaign(owner.organizationId, {
      totalBudget: '1000.00',
    });
    const creator = await createCreator();
    await addSocialAccount(creator.creatorId, { handle: 'mychannel' });
    const invitedAt = new Date(NOW.getTime() - 2 * MS_PER_DAY);
    const inviteExpiresAt = new Date(NOW.getTime() + 5 * MS_PER_DAY);
    const slot = await addSlot(campaign.id, creator.creatorId, {
      status: SlotStatus.INVITED,
      escrowAmount: '200.5',
      viewTarget: 5000,
      invitedAt,
      inviteExpiresAt,
    });

    const result = await listBrandSlots(
      owner.userId,
      owner.organizationId,
      campaign.id,
      NOW,
    );

    if (!result.ok) throw new Error('expected ok');
    expect(Object.keys(result).sort()).toEqual(RESULT_KEYS);
    expect(result.canManage).toBe(true);
    expect(result.inviteBlock).toBeNull();
    expect(result.remainingBudget).toBe('799.50');
    expect(result.limits).toStrictEqual({
      minEscrow: '500.00',
      minViewTarget: 100,
      maxViewTarget: 100_000_000,
    });
    expect(Object.keys(result.limits).sort()).toEqual([
      'maxViewTarget',
      'minEscrow',
      'minViewTarget',
    ]);
    expect(result.items).toHaveLength(1);
    const item = result.items[0];
    if (item === undefined) throw new Error('expected one slot');
    expect(Object.keys(item).sort()).toEqual(SLOT_KEYS);
    expect(item).toStrictEqual({
      id: slot.id,
      status: SlotStatus.INVITED,
      channelName: '@mychannel',
      escrowAmount: '200.50',
      viewTarget: 5000,
      invitedAt: invitedAt.toISOString(),
      inviteExpiresAt: inviteExpiresAt.toISOString(),
      inviteExpired: false,
      canCancel: true,
    });

    const json = JSON.stringify(result);
    expect(json).not.toContain(creator.email);
    expect(json).not.toContain(creator.userId);
    expect(json).not.toContain(creator.creatorId);
    expect(json).not.toContain('"email"');
    expect(json).not.toContain('"userId"');
    expect(json).not.toContain('"creatorId"');
  });

  it('passes a null viewTarget and a null inviteExpiresAt through', async () => {
    const owner = await setupOrg(OrganizationRole.OWNER);
    const campaign = await createCampaign(owner.organizationId);
    const slot = await addSlotForNewCreator(campaign.id, {
      viewTarget: null,
      inviteExpiresAt: null,
    });

    const result = await listBrandSlots(
      owner.userId,
      owner.organizationId,
      campaign.id,
      NOW,
    );

    if (!result.ok) throw new Error('expected ok');
    const item = result.items.find((entry) => entry.id === slot.id);
    if (item === undefined) throw new Error('expected the slot');
    expect(item.viewTarget).toBeNull();
    expect(item.inviteExpiresAt).toBeNull();
    expect(item.inviteExpired).toBe(false);
  });

  it('orders slots by invitedAt descending then id descending', async () => {
    const owner = await setupOrg(OrganizationRole.OWNER);
    const campaign = await createCampaign(owner.organizationId, {
      totalBudget: '10000.00',
    });
    const oldest = await addSlotForNewCreator(campaign.id, {
      invitedAt: new Date(NOW.getTime() - 5 * MS_PER_DAY),
    });
    const tieA = await addSlotForNewCreator(campaign.id, {
      invitedAt: new Date(NOW.getTime() - 4 * MS_PER_DAY),
    });
    const tieB = await addSlotForNewCreator(campaign.id, {
      invitedAt: new Date(NOW.getTime() - 4 * MS_PER_DAY),
    });
    const newest = await addSlotForNewCreator(campaign.id, {
      invitedAt: new Date(NOW.getTime() - 3 * MS_PER_DAY),
    });

    const result = await listBrandSlots(
      owner.userId,
      owner.organizationId,
      campaign.id,
      NOW,
    );

    if (!result.ok) throw new Error('expected ok');
    expect(result.items.map((item) => item.id)).toEqual([
      newest.id,
      ...[tieA.id, tieB.id].sort(byIdDescending),
      oldest.id,
    ]);
  });

  it('hides soft-deleted slots from the items', async () => {
    const owner = await setupOrg(OrganizationRole.OWNER);
    const campaign = await createCampaign(owner.organizationId);
    const live = await addSlotForNewCreator(campaign.id);
    await addSlotForNewCreator(campaign.id, {
      deletedAt: new Date(NOW.getTime() - 60_000),
    });

    const result = await listBrandSlots(
      owner.userId,
      owner.organizationId,
      campaign.id,
      NOW,
    );

    if (!result.ok) throw new Error('expected ok');
    expect(result.items.map((item) => item.id)).toEqual([live.id]);
    // The soft-deleted slot still counts toward committed escrow.
    expect(result.remainingBudget).toBe('920.00');
  });

  it('builds channelName from handle, from displayName, and Creator when revoked', async () => {
    const owner = await setupOrg(OrganizationRole.OWNER);
    const campaign = await createCampaign(owner.organizationId, {
      totalBudget: '10000.00',
    });

    const handleCreator = await createCreator();
    await addSocialAccount(handleCreator.creatorId, { handle: 'mychannel' });
    const handleSlot = await addSlot(
      campaign.id,
      handleCreator.creatorId,
      { status: SlotStatus.ACCEPTED },
    );

    const atHandleCreator = await createCreator();
    await addSocialAccount(atHandleCreator.creatorId, { handle: '@already' });
    const atHandleSlot = await addSlot(
      campaign.id,
      atHandleCreator.creatorId,
      { status: SlotStatus.ACCEPTED },
    );

    const nameCreator = await createCreator();
    await addSocialAccount(nameCreator.creatorId, {
      handle: null,
      displayName: 'My Channel',
    });
    const nameSlot = await addSlot(campaign.id, nameCreator.creatorId, {
      status: SlotStatus.ACCEPTED,
    });

    const revokedCreator = await createCreator();
    await addSocialAccount(revokedCreator.creatorId, {
      handle: 'gone',
      displayName: 'Gone Channel',
      revokedAt: PAST_TIME(),
    });
    const revokedSlot = await addSlot(
      campaign.id,
      revokedCreator.creatorId,
      { status: SlotStatus.ACCEPTED },
    );

    const result = await listBrandSlots(
      owner.userId,
      owner.organizationId,
      campaign.id,
      NOW,
    );

    if (!result.ok) throw new Error('expected ok');
    const byId = new Map(
      result.items.map((item) => [item.id, item.channelName]),
    );
    expect(byId.get(handleSlot.id)).toBe('@mychannel');
    expect(byId.get(atHandleSlot.id)).toBe('@already');
    expect(byId.get(nameSlot.id)).toBe('My Channel');
    expect(byId.get(revokedSlot.id)).toBe('Creator');
  });

  it('marks inviteExpired only for INVITED slots at or before now', async () => {
    const owner = await setupOrg(OrganizationRole.OWNER);
    const campaign = await createCampaign(owner.organizationId, {
      totalBudget: '10000.00',
    });
    const atNow = await addSlotForNewCreator(campaign.id, {
      status: SlotStatus.INVITED,
      inviteExpiresAt: NOW,
    });
    const oneMsAfter = await addSlotForNewCreator(campaign.id, {
      status: SlotStatus.INVITED,
      inviteExpiresAt: new Date(NOW.getTime() + 1),
    });
    const oneMsBefore = await addSlotForNewCreator(campaign.id, {
      status: SlotStatus.INVITED,
      inviteExpiresAt: new Date(NOW.getTime() - 1),
    });
    const noExpiry = await addSlotForNewCreator(campaign.id, {
      status: SlotStatus.INVITED,
      inviteExpiresAt: null,
    });
    const accepted = await addSlotForNewCreator(campaign.id, {
      status: SlotStatus.ACCEPTED,
      inviteExpiresAt: NOW,
    });

    const result = await listBrandSlots(
      owner.userId,
      owner.organizationId,
      campaign.id,
      NOW,
    );

    if (!result.ok) throw new Error('expected ok');
    const byId = new Map(
      result.items.map((item) => [item.id, item.inviteExpired]),
    );
    expect(byId.get(atNow.id)).toBe(true);
    expect(byId.get(oneMsAfter.id)).toBe(false);
    expect(byId.get(oneMsBefore.id)).toBe(true);
    expect(byId.get(noExpiry.id)).toBe(false);
    expect(byId.get(accepted.id)).toBe(false);
  });

  it('sets canCancel from canManage and the slot status for every status', async () => {
    const owner = await setupOrg(OrganizationRole.OWNER);
    const campaign = await createCampaign(owner.organizationId, {
      totalBudget: '10000.00',
    });
    const slotByStatus = new Map<SlotStatus, string>();
    for (const status of ALL_STATUSES) {
      const slot = await addSlotForNewCreator(campaign.id, { status });
      slotByStatus.set(status, slot.id);
    }

    const result = await listBrandSlots(
      owner.userId,
      owner.organizationId,
      campaign.id,
      NOW,
    );

    if (!result.ok) throw new Error('expected ok');
    expect(result.canManage).toBe(true);
    expect(result.items).toHaveLength(ALL_STATUSES.length);
    for (const item of result.items) {
      const expected =
        item.status === SlotStatus.INVITED ||
        item.status === SlotStatus.ACCEPTED;
      expect(item.canCancel).toBe(expected);
    }
    for (const status of ALL_STATUSES) {
      const slotId = slotByStatus.get(status);
      if (slotId === undefined) throw new Error('expected a slot per status');
      const item = result.items.find((entry) => entry.id === slotId);
      if (item === undefined) throw new Error('expected the slot in items');
      expect(item.status).toBe(status);
    }
  });

  it('remainingBudget ignores DECLINED, EXPIRED and CANCELLED slots', async () => {
    const owner = await setupOrg(OrganizationRole.OWNER);
    const campaign = await createCampaign(owner.organizationId, {
      totalBudget: '1000.00',
    });
    await addSlotForNewCreator(campaign.id, {
      status: SlotStatus.INVITED,
      escrowAmount: '200.00',
    });
    await addSlotForNewCreator(campaign.id, {
      status: SlotStatus.ACCEPTED,
      escrowAmount: '100.00',
    });
    await addSlotForNewCreator(campaign.id, {
      status: SlotStatus.CONTENT_SUBMITTED,
      escrowAmount: '50.50',
    });
    await addSlotForNewCreator(campaign.id, {
      status: SlotStatus.DECLINED,
      escrowAmount: '300.00',
    });
    await addSlotForNewCreator(campaign.id, {
      status: SlotStatus.EXPIRED,
      escrowAmount: '150.00',
    });
    await addSlotForNewCreator(campaign.id, {
      status: SlotStatus.CANCELLED,
      escrowAmount: '250.00',
    });
    await addSlotForNewCreator(campaign.id, {
      status: SlotStatus.CLOSED,
      escrowAmount: '20.00',
    });
    await addSlotForNewCreator(campaign.id, {
      status: SlotStatus.ACCEPTED,
      escrowAmount: '30.00',
      deletedAt: new Date(NOW.getTime() - 60_000),
    });

    const result = await listBrandSlots(
      owner.userId,
      owner.organizationId,
      campaign.id,
      NOW,
    );

    if (!result.ok) throw new Error('expected ok');
    // 200.00 + 100.00 + 50.50 + 20.00 (CLOSED) + 30.00 (soft-deleted)
    expect(result.remainingBudget).toBe('599.50');
  });

  it('never reports a negative remainingBudget', async () => {
    const owner = await setupOrg(OrganizationRole.OWNER);
    const campaign = await createCampaign(owner.organizationId, {
      totalBudget: '100.00',
    });
    await addSlotForNewCreator(campaign.id, {
      status: SlotStatus.ACCEPTED,
      escrowAmount: '150.00',
    });

    const result = await listBrandSlots(
      owner.userId,
      owner.organizationId,
      campaign.id,
      NOW,
    );

    if (!result.ok) throw new Error('expected ok');
    expect(result.remainingBudget).toBe('0.00');
  });

  it.each([
    CampaignStatus.DRAFT,
    CampaignStatus.PAUSED,
    CampaignStatus.COMPLETED,
    CampaignStatus.CANCELLED,
  ])(
    'returns CAMPAIGN_NOT_ACTIVE first for a %s campaign',
    async (status) => {
      const owner = await setupOrg(OrganizationRole.OWNER);
      const campaign = await createCampaign(owner.organizationId, {
        status,
        submissionDeadline: null,
        totalBudget: '100.00',
      });

      const result = await listBrandSlots(
        owner.userId,
        owner.organizationId,
        campaign.id,
        NOW,
      );

      if (!result.ok) throw new Error('expected ok');
      expect(result.inviteBlock).toBe('CAMPAIGN_NOT_ACTIVE');
    },
  );

  it('returns SUBMISSION_DEADLINE_PASSED for a null deadline before the budget', async () => {
    const owner = await setupOrg(OrganizationRole.OWNER);
    const campaign = await createCampaign(owner.organizationId, {
      status: CampaignStatus.ACTIVE,
      submissionDeadline: null,
      totalBudget: '100.00',
    });

    const result = await listBrandSlots(
      owner.userId,
      owner.organizationId,
      campaign.id,
      NOW,
    );

    if (!result.ok) throw new Error('expected ok');
    expect(result.inviteBlock).toBe('SUBMISSION_DEADLINE_PASSED');
  });

  it('returns SUBMISSION_DEADLINE_PASSED when the deadline is exactly now', async () => {
    const owner = await setupOrg(OrganizationRole.OWNER);
    const campaign = await createCampaign(owner.organizationId, {
      status: CampaignStatus.ACTIVE,
      submissionDeadline: NOW,
    });

    const result = await listBrandSlots(
      owner.userId,
      owner.organizationId,
      campaign.id,
      NOW,
    );

    if (!result.ok) throw new Error('expected ok');
    expect(result.inviteBlock).toBe('SUBMISSION_DEADLINE_PASSED');
  });

  it('returns SLOT_LIMIT_REACHED at MAX_SLOTS_PER_CAMPAIGN slots before the budget', async () => {
    const owner = await setupOrg(OrganizationRole.OWNER);
    const campaign = await createCampaign(owner.organizationId, {
      status: CampaignStatus.ACTIVE,
      totalBudget: '500.00',
    });
    for (let index = 0; index < MAX_SLOTS_PER_CAMPAIGN; index += 1) {
      await addSlotForNewCreator(campaign.id, { escrowAmount: '1.00' });
    }

    const result = await listBrandSlots(
      owner.userId,
      owner.organizationId,
      campaign.id,
      NOW,
    );

    if (!result.ok) throw new Error('expected ok');
    expect(result.remainingBudget).toBe('400.00');
    expect(result.inviteBlock).toBe('SLOT_LIMIT_REACHED');
    expect(result.items).toHaveLength(MAX_SLOTS_PER_CAMPAIGN);
  });

  it('returns BUDGET_TOO_LOW when remaining is below the minimum escrow', async () => {
    const owner = await setupOrg(OrganizationRole.OWNER);
    const campaign = await createCampaign(owner.organizationId, {
      status: CampaignStatus.ACTIVE,
      totalBudget: '500.00',
    });
    await addSlotForNewCreator(campaign.id, {
      status: SlotStatus.INVITED,
      escrowAmount: '0.01',
    });

    const result = await listBrandSlots(
      owner.userId,
      owner.organizationId,
      campaign.id,
      NOW,
    );

    if (!result.ok) throw new Error('expected ok');
    expect(result.remainingBudget).toBe('499.99');
    expect(result.inviteBlock).toBe('BUDGET_TOO_LOW');
  });

  it('returns null one millisecond before the deadline with remaining equal to the minimum escrow', async () => {
    const owner = await setupOrg(OrganizationRole.OWNER);
    const campaign = await createCampaign(owner.organizationId, {
      status: CampaignStatus.ACTIVE,
      submissionDeadline: new Date(NOW.getTime() + 1),
      totalBudget: '500.00',
    });

    const result = await listBrandSlots(
      owner.userId,
      owner.organizationId,
      campaign.id,
      NOW,
    );

    if (!result.ok) throw new Error('expected ok');
    expect(result.remainingBudget).toBe('500.00');
    expect(result.inviteBlock).toBeNull();
  });
});
