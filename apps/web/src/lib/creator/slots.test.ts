// apps/web/src/lib/creator/slots.test.ts
//
// Real-database tests for listCreatorSlotsForUser, the data function behind
// the creator Campaigns page.
//
// REQUIRES: RUN_DB_TESTS=1 and a reachable PostgreSQL at TEST_DATABASE_URL.
// If RUN_DB_TESTS=1 but the database is unreachable, the suite FAILS LOUDLY:
// it never silently skips.
//
// No Clerk mocking: the function takes the internal user id, so users,
// creators, organizations, campaigns, slots and social accounts are seeded
// directly and the function is called with the seeded user id.

import { randomUUID } from 'node:crypto';

import {
  CampaignStatus,
  OrganizationRole,
  PrismaClient,
  SlotStatus,
} from '@repo/database';
import { PrismaPg } from '@prisma/adapter-pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { DEFAULT_PAGE_SIZE } from '@/lib/orgs/constants';
import { resetTestDatabase } from '@/test/reset-test-db';

import { CREATOR_CAMPAIGN_STATUSES, listCreatorSlotsForUser } from './slots';

if (process.env.RUN_DB_TESTS !== '1') {
  console.warn(
    'RUN_DB_TESTS != 1: creator slots data tests are SKIPPED, not passing.',
  );
}
const describeDb = process.env.RUN_DB_TESTS === '1' ? describe : describe.skip;

const MS_PER_DAY = 86_400_000;
const FUTURE_DEADLINE = () => new Date(Date.now() + 30 * MS_PER_DAY);
const PAST_DEADLINE = () => new Date(Date.now() - MS_PER_DAY);
const FUTURE_EXPIRY = () => new Date(Date.now() + 7 * MS_PER_DAY);

const EXCLUDED_STATUSES: readonly SlotStatus[] = [
  SlotStatus.INVITED,
  SlotStatus.DECLINED,
  SlotStatus.EXPIRED,
];

/** Descending order for cuid strings, which all have the same length. */
function byIdDescending(left: string, right: string): number {
  if (left < right) return 1;
  if (left > right) return -1;
  return 0;
}

describeDb('lib/creator/slots', () => {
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
        `[creator/slots] RUN_DB_TESTS=1 but database is unreachable: ${String(err)}`,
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

  async function createUser(deletedAt: Date | null = null) {
    const suffix = randomUUID();
    return prisma.user.create({
      data: {
        clerkId: `clerk_test_creator_slots_${suffix}`,
        email: `${suffix}@example.com`,
        deletedAt,
      },
      select: { id: true },
    });
  }

  async function createCreatorFor(userId: string): Promise<string> {
    const creator = await prisma.creator.create({
      data: { userId },
      select: { id: true },
    });
    return creator.id;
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

  async function createCampaign(
    organizationId: string,
    overrides: {
      status?: CampaignStatus;
      deletedAt?: Date | null;
      currency?: string;
      submissionDeadline?: Date | null;
    } = {},
  ): Promise<string> {
    const campaign = await prisma.campaign.create({
      data: {
        organizationId,
        title: `Campaign ${randomUUID()}`,
        totalBudget: '100.00',
        currency: overrides.currency ?? 'USD',
        status: overrides.status ?? CampaignStatus.ACTIVE,
        submissionDeadline:
          overrides.submissionDeadline === undefined
            ? FUTURE_DEADLINE()
            : overrides.submissionDeadline,
        deletedAt: overrides.deletedAt ?? null,
      },
      select: { id: true },
    });
    return campaign.id;
  }

  /**
   * One campaign in its own state plus one slot for `creatorId`. The schema
   * allows one slot per creator per campaign, so every slot needs its own
   * campaign.
   */
  async function createSlot(
    organizationId: string,
    creatorId: string,
    overrides: {
      campaignStatus?: CampaignStatus;
      campaignDeletedAt?: Date | null;
      campaignCurrency?: string;
      submissionDeadline?: Date | null;
      slotStatus?: SlotStatus;
      slotDeletedAt?: Date | null;
      updatedAt?: Date;
      escrowAmount?: string;
      viewTarget?: number | null;
      metric?: string | null;
      acceptedAt?: Date | null;
      contentUrl?: string | null;
      submittedAt?: Date | null;
      rejectedAt?: Date | null;
      rejectionReason?: string | null;
    } = {},
  ): Promise<{ campaignId: string; slotId: string }> {
    const campaignId = await createCampaign(organizationId, {
      status: overrides.campaignStatus ?? CampaignStatus.ACTIVE,
      deletedAt: overrides.campaignDeletedAt ?? null,
      currency: overrides.campaignCurrency,
      submissionDeadline: overrides.submissionDeadline,
    });
    const status = overrides.slotStatus ?? SlotStatus.ACCEPTED;
    // The database CHECK constraints require CLOSED slots to carry closedAt
    // and DISPUTED slots to carry a dispute record raised by a real user.
    // Every other status leaves these fields out entirely.
    const statusFields: {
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
      statusFields.disputedAt = new Date();
      statusFields.disputeReason = 'Test dispute';
      statusFields.disputeRaisedByUserId = creator.userId;
    } else if (status === SlotStatus.CLOSED) {
      statusFields.closedAt = new Date();
    }
    const slot = await prisma.campaignCreatorSlot.create({
      data: {
        campaignId,
        creatorId,
        status,
        ...statusFields,
        escrowAmount: overrides.escrowAmount ?? '40.00',
        viewTarget:
          overrides.viewTarget === undefined ? 1000 : overrides.viewTarget,
        metric: overrides.metric === undefined ? 'engagedViews' : overrides.metric,
        invitedAt: new Date(),
        inviteExpiresAt: FUTURE_EXPIRY(),
        acceptedAt: overrides.acceptedAt ?? null,
        contentUrl: overrides.contentUrl ?? null,
        submittedAt: overrides.submittedAt ?? null,
        rejectedAt: overrides.rejectedAt ?? null,
        rejectionReason: overrides.rejectionReason ?? null,
        updatedAt: overrides.updatedAt,
        deletedAt: overrides.slotDeletedAt ?? null,
      },
      select: { id: true },
    });
    return { campaignId, slotId: slot.id };
  }

  async function addSocialAccount(
    creatorId: string,
    overrides: { platform?: 'YOUTUBE' | 'INSTAGRAM'; revokedAt?: Date | null } = {},
  ): Promise<void> {
    await prisma.socialAccount.create({
      data: {
        creatorId,
        platform: overrides.platform ?? 'YOUTUBE',
        externalId: `ext_${randomUUID()}`,
        scopes: ['yt-analytics.readonly'],
        revokedAt: overrides.revokedAt ?? null,
      },
      select: { id: true },
    });
  }

  /** A user with a live creator profile, a live YouTube account and one org. */
  async function setupCreator() {
    const user = await createUser();
    const creatorId = await createCreatorFor(user.id);
    await addSocialAccount(creatorId);
    const org = await createOrganization();
    await prisma.organizationMember.create({
      data: {
        organizationId: org.id,
        userId: user.id,
        role: OrganizationRole.OWNER,
      },
      select: { id: true },
    });
    return {
      userId: user.id,
      creatorId,
      organizationId: org.id,
      organizationName: org.name,
    };
  }

  // ---------------------------------------------------------------------------
  // Empty cases
  // ---------------------------------------------------------------------------

  it('returns nothing for a user with no creator profile', async () => {
    const user = await createUser();

    const result = await listCreatorSlotsForUser(user.id);

    expect(result).toEqual({
      items: [],
      hasMore: false,
      awaitingSubmissionCount: 0,
      hasYouTubeAccount: false,
    });
  });

  it('returns nothing for a creator with no slots', async () => {
    const caller = await setupCreator();

    const result = await listCreatorSlotsForUser(caller.userId);

    expect(result.items).toEqual([]);
    expect(result.hasMore).toBe(false);
    expect(result.awaitingSubmissionCount).toBe(0);
    expect(result.hasYouTubeAccount).toBe(true);
  });

  // ---------------------------------------------------------------------------
  // Status matrix and scoping
  // ---------------------------------------------------------------------------

  it('includes exactly the eight creator campaign statuses', async () => {
    const caller = await setupCreator();
    const included: string[] = [];
    for (const status of CREATOR_CAMPAIGN_STATUSES) {
      const slot = await createSlot(caller.organizationId, caller.creatorId, {
        slotStatus: status,
      });
      included.push(slot.slotId);
    }
    for (const status of EXCLUDED_STATUSES) {
      await createSlot(caller.organizationId, caller.creatorId, {
        slotStatus: status,
      });
    }

    const result = await listCreatorSlotsForUser(caller.userId);

    expect([...included].sort()).toEqual([...result.items.map((item) => item.id)].sort());
    expect(result.items).toHaveLength(8);
    expect(
      result.items.some((item) => EXCLUDED_STATUSES.includes(item.status)),
    ).toBe(false);
  });

  it('excludes a soft-deleted slot', async () => {
    const caller = await setupCreator();
    const live = await createSlot(caller.organizationId, caller.creatorId);
    await createSlot(caller.organizationId, caller.creatorId, {
      slotDeletedAt: new Date(),
    });

    const result = await listCreatorSlotsForUser(caller.userId);

    expect(result.items.map((item) => item.id)).toEqual([live.slotId]);
  });

  it('never shows slots that belong to another creator and does not count them', async () => {
    const caller = await setupCreator();
    const mine = await createSlot(caller.organizationId, caller.creatorId);

    const otherUser = await createUser();
    const otherCreatorId = await createCreatorFor(otherUser.id);
    await createSlot(caller.organizationId, otherCreatorId);
    await createSlot(caller.organizationId, otherCreatorId);

    const result = await listCreatorSlotsForUser(caller.userId);

    expect(result.items.map((item) => item.id)).toEqual([mine.slotId]);
    expect(result.awaitingSubmissionCount).toBe(1);
  });

  // ---------------------------------------------------------------------------
  // Ordering and pagination
  // ---------------------------------------------------------------------------

  it('orders by updatedAt descending', async () => {
    const caller = await setupCreator();
    const base = Date.now() - 10 * MS_PER_DAY;
    const oldest = await createSlot(caller.organizationId, caller.creatorId, {
      updatedAt: new Date(base),
    });
    const middle = await createSlot(caller.organizationId, caller.creatorId, {
      updatedAt: new Date(base + MS_PER_DAY),
    });
    const newest = await createSlot(caller.organizationId, caller.creatorId, {
      updatedAt: new Date(base + 2 * MS_PER_DAY),
    });

    const result = await listCreatorSlotsForUser(caller.userId);

    expect(result.items.map((item) => item.id)).toEqual([
      newest.slotId,
      middle.slotId,
      oldest.slotId,
    ]);
  });

  it('breaks a tie on updatedAt by id, newest id first', async () => {
    const caller = await setupCreator();
    const updatedAt = new Date(Date.now() - 5 * MS_PER_DAY);
    const created: string[] = [];
    for (let index = 0; index < 3; index += 1) {
      const slot = await createSlot(caller.organizationId, caller.creatorId, {
        updatedAt,
      });
      created.push(slot.slotId);
    }

    const result = await listCreatorSlotsForUser(caller.userId);

    expect(created).toHaveLength(3);
    expect(result.items.map((item) => item.id)).toEqual(
      [...created].sort(byIdDescending),
    );
  });

  it('returns one page and reports hasMore when more slots remain', async () => {
    const caller = await setupCreator();
    const base = Date.now() - 10 * MS_PER_DAY;
    const created: string[] = [];
    for (let index = 0; index < 3; index += 1) {
      const slot = await createSlot(caller.organizationId, caller.creatorId, {
        updatedAt: new Date(base + index * 60_000),
      });
      created.push(slot.slotId);
    }
    const expected = [...created].reverse();

    const result = await listCreatorSlotsForUser(caller.userId, 2);

    expect(result.hasMore).toBe(true);
    expect(result.items.map((item) => item.id)).toEqual(expected.slice(0, 2));
  });

  it('reports hasMore false when every slot fits on the page', async () => {
    const caller = await setupCreator();
    await createSlot(caller.organizationId, caller.creatorId);
    await createSlot(caller.organizationId, caller.creatorId);

    const result = await listCreatorSlotsForUser(caller.userId, 10);

    expect(result.hasMore).toBe(false);
    expect(result.items).toHaveLength(2);
  });

  it('clamps a limit above the maximum instead of failing', async () => {
    const caller = await setupCreator();
    await createSlot(caller.organizationId, caller.creatorId);

    const result = await listCreatorSlotsForUser(caller.userId, 10_000);

    expect(result.items).toHaveLength(1);
    expect(result.hasMore).toBe(false);
  });

  it('falls back to the default page size for a limit of 0', async () => {
    const caller = await setupCreator();
    for (let index = 0; index < DEFAULT_PAGE_SIZE + 1; index += 1) {
      await createSlot(caller.organizationId, caller.creatorId);
    }

    const result = await listCreatorSlotsForUser(caller.userId, 0);

    expect(result.items).toHaveLength(DEFAULT_PAGE_SIZE);
    expect(result.hasMore).toBe(true);
  });

  it.each([
    { label: 'a negative number', limit: -1 },
    { label: 'a fraction', limit: 1.5 },
    { label: 'NaN', limit: Number.NaN },
  ])('falls back to the default page size for $label', async (testCase) => {
    const caller = await setupCreator();
    await createSlot(caller.organizationId, caller.creatorId);
    await createSlot(caller.organizationId, caller.creatorId);

    const result = await listCreatorSlotsForUser(caller.userId, testCase.limit);

    expect(result.items).toHaveLength(2);
    expect(result.hasMore).toBe(false);
  });

  // ---------------------------------------------------------------------------
  // Awaiting submission count
  // ---------------------------------------------------------------------------

  it('counts every non-deleted ACCEPTED slot, not limited by the page', async () => {
    const caller = await setupCreator();
    for (let index = 0; index < 4; index += 1) {
      await createSlot(caller.organizationId, caller.creatorId, {
        slotStatus: SlotStatus.ACCEPTED,
      });
    }
    // Soft-deleted ACCEPTED slot must not count.
    await createSlot(caller.organizationId, caller.creatorId, {
      slotStatus: SlotStatus.ACCEPTED,
      slotDeletedAt: new Date(),
    });
    // Other statuses must not count.
    await createSlot(caller.organizationId, caller.creatorId, {
      slotStatus: SlotStatus.CONTENT_SUBMITTED,
    });
    // Another creator's ACCEPTED slot must not count.
    const otherUser = await createUser();
    const otherCreatorId = await createCreatorFor(otherUser.id);
    await createSlot(caller.organizationId, otherCreatorId, {
      slotStatus: SlotStatus.ACCEPTED,
    });

    const result = await listCreatorSlotsForUser(caller.userId, 1);

    expect(result.items).toHaveLength(1);
    expect(result.hasMore).toBe(true);
    expect(result.awaitingSubmissionCount).toBe(4);
  });

  it('counts only ACCEPTED slots that can be submitted right now', async () => {
    const caller = await setupCreator();
    // The one submittable ACCEPTED slot.
    await createSlot(caller.organizationId, caller.creatorId, {
      slotStatus: SlotStatus.ACCEPTED,
    });
    // Blocked: the campaign is paused.
    await createSlot(caller.organizationId, caller.creatorId, {
      slotStatus: SlotStatus.ACCEPTED,
      campaignStatus: CampaignStatus.PAUSED,
    });
    // Blocked: the deadline is in the past.
    await createSlot(caller.organizationId, caller.creatorId, {
      slotStatus: SlotStatus.ACCEPTED,
      submissionDeadline: PAST_DEADLINE(),
    });
    // Blocked: the deadline is missing.
    await createSlot(caller.organizationId, caller.creatorId, {
      slotStatus: SlotStatus.ACCEPTED,
      submissionDeadline: null,
    });
    // Blocked: the campaign is soft-deleted.
    await createSlot(caller.organizationId, caller.creatorId, {
      slotStatus: SlotStatus.ACCEPTED,
      campaignDeletedAt: new Date(),
    });
    // Blocked: the organization is soft-deleted.
    const deadOrg = await createOrganization({ deletedAt: new Date() });
    await createSlot(deadOrg.id, caller.creatorId, {
      slotStatus: SlotStatus.ACCEPTED,
    });

    const result = await listCreatorSlotsForUser(caller.userId, 50);

    expect(result.awaitingSubmissionCount).toBe(1);
    expect(result.items).toHaveLength(6);
    expect(result.awaitingSubmissionCount).toBe(
      result.items.filter(
        (item) => item.status === 'ACCEPTED' && item.submitBlock === null,
      ).length,
    );
  });

  // ---------------------------------------------------------------------------
  // YouTube account flag
  // ---------------------------------------------------------------------------

  it('reports hasYouTubeAccount false when the creator has no account', async () => {
    const user = await createUser();
    const creatorId = await createCreatorFor(user.id);
    const org = await createOrganization();
    await createSlot(org.id, creatorId, { slotStatus: SlotStatus.ACCEPTED });

    const result = await listCreatorSlotsForUser(user.id);

    expect(result.hasYouTubeAccount).toBe(false);
    expect(result.items).toHaveLength(1);
  });

  it('reports hasYouTubeAccount false when the only account is revoked', async () => {
    const caller = await setupCreator();
    await prisma.socialAccount.deleteMany({
      where: { creatorId: caller.creatorId },
    });
    await addSocialAccount(caller.creatorId, { revokedAt: new Date() });
    await createSlot(caller.organizationId, caller.creatorId);

    const result = await listCreatorSlotsForUser(caller.userId);

    expect(result.hasYouTubeAccount).toBe(false);
  });

  it('reports hasYouTubeAccount false for an Instagram-only creator', async () => {
    const caller = await setupCreator();
    await prisma.socialAccount.deleteMany({
      where: { creatorId: caller.creatorId },
    });
    await addSocialAccount(caller.creatorId, { platform: 'INSTAGRAM' });
    await createSlot(caller.organizationId, caller.creatorId);

    const result = await listCreatorSlotsForUser(caller.userId);

    expect(result.hasYouTubeAccount).toBe(false);
  });

  it('reports hasYouTubeAccount true for a live YouTube account', async () => {
    const caller = await setupCreator();
    await createSlot(caller.organizationId, caller.creatorId);

    const result = await listCreatorSlotsForUser(caller.userId);

    expect(result.hasYouTubeAccount).toBe(true);
  });

  // ---------------------------------------------------------------------------
  // Card shape
  // ---------------------------------------------------------------------------

  it('returns exactly the card fields, with the stored terms', async () => {
    const caller = await setupCreator();
    const acceptedAt = new Date(Date.now() - 2 * MS_PER_DAY);
    const slot = await createSlot(caller.organizationId, caller.creatorId, {
      slotStatus: SlotStatus.CONTENT_SUBMITTED,
      escrowAmount: '2500.5',
      campaignCurrency: 'INR',
      acceptedAt,
      contentUrl: 'https://www.youtube.com/watch?v=abc123',
      submittedAt: new Date(Date.now() - MS_PER_DAY),
    });

    const result = await listCreatorSlotsForUser(caller.userId);

    expect(result.items).toHaveLength(1);
    const item = result.items[0];
    if (item === undefined) throw new Error('expected one slot');

    expect(Object.keys(item).sort()).toEqual(
      [
        'acceptedAt',
        'campaignTitle',
        'contentUrl',
        'currency',
        'escrowAmount',
        'id',
        'metric',
        'organizationName',
        'rejectedAt',
        'rejectionReason',
        'status',
        'submissionDeadline',
        'submitBlock',
        'submittedAt',
        'viewTarget',
      ].sort(),
    );

    expect(item.id).toBe(slot.slotId);
    expect(item.status).toBe(SlotStatus.CONTENT_SUBMITTED);
    expect(item.organizationName).toBe(caller.organizationName);
    expect(item.escrowAmount).toBe('2500.50');
    expect(typeof item.escrowAmount).toBe('string');
    expect(item.currency).toBe('INR');
    expect(item.viewTarget).toBe(1000);
    expect(item.metric).toBe('engagedViews');
    expect(item.acceptedAt).toBe(acceptedAt.toISOString());
    expect(item.contentUrl).toBe('https://www.youtube.com/watch?v=abc123');
    expect(item.submittedAt).not.toBeNull();
    expect(item.rejectedAt).toBeNull();
    expect(item.rejectionReason).toBeNull();
    expect(item.submissionDeadline).not.toBeNull();
    expect(item.campaignTitle.length).toBeGreaterThan(0);
  });

  it('passes null dates and terms through as null', async () => {
    const caller = await setupCreator();
    await createSlot(caller.organizationId, caller.creatorId, {
      slotStatus: SlotStatus.CLOSED,
      viewTarget: null,
      metric: null,
      acceptedAt: null,
      submissionDeadline: null,
      contentUrl: null,
      submittedAt: null,
      rejectedAt: null,
      rejectionReason: null,
    });

    const result = await listCreatorSlotsForUser(caller.userId);

    const item = result.items[0];
    if (item === undefined) throw new Error('expected one slot');
    expect(item.viewTarget).toBeNull();
    expect(item.metric).toBeNull();
    expect(item.acceptedAt).toBeNull();
    expect(item.submissionDeadline).toBeNull();
    expect(item.contentUrl).toBeNull();
    expect(item.submittedAt).toBeNull();
    expect(item.rejectedAt).toBeNull();
    expect(item.rejectionReason).toBeNull();
  });

  it('returns rejectedAt and rejectionReason for a rejected ACCEPTED slot', async () => {
    const caller = await setupCreator();
    const rejectedAt = new Date(Date.now() - MS_PER_DAY);
    await createSlot(caller.organizationId, caller.creatorId, {
      slotStatus: SlotStatus.ACCEPTED,
      rejectedAt,
      rejectionReason: 'Audio is unclear',
    });

    const result = await listCreatorSlotsForUser(caller.userId);

    const item = result.items[0];
    if (item === undefined) throw new Error('expected one slot');
    expect(item.status).toBe(SlotStatus.ACCEPTED);
    expect(item.rejectedAt).toBe(rejectedAt.toISOString());
    expect(item.rejectionReason).toBe('Audio is unclear');
  });

  it('never contains private or unused columns', async () => {
    const caller = await setupCreator();
    await createSlot(caller.organizationId, caller.creatorId, {
      slotStatus: SlotStatus.IN_PROGRESS,
      contentUrl: 'https://www.youtube.com/watch?v=abc123',
      submittedAt: new Date(Date.now() - MS_PER_DAY),
    });

    const result = await listCreatorSlotsForUser(caller.userId);

    const serialized = JSON.stringify(result);
    for (const field of [
      'creatorId',
      'socialAccountId',
      'contentId',
      'platform',
      'paidToDate',
      'currentViewCount',
      'reviewDueAt',
      'closedAt',
      'disputedAt',
      'disputeReason',
      'disputeRaisedByUserId',
      'disputeResolvedAt',
    ]) {
      expect(serialized).not.toContain(`"${field}"`);
    }
  });

  // ---------------------------------------------------------------------------
  // Submit block
  // ---------------------------------------------------------------------------

  it('sets submitBlock null for ACCEPTED with an active campaign and future deadline', async () => {
    const caller = await setupCreator();
    await createSlot(caller.organizationId, caller.creatorId, {
      slotStatus: SlotStatus.ACCEPTED,
    });

    const result = await listCreatorSlotsForUser(caller.userId);

    expect(result.items[0]?.submitBlock).toBeNull();
  });

  it('sets CAMPAIGN_NOT_ACTIVE for a non-ACTIVE campaign', async () => {
    const caller = await setupCreator();
    for (const campaignStatus of [
      CampaignStatus.DRAFT,
      CampaignStatus.PAUSED,
      CampaignStatus.COMPLETED,
      CampaignStatus.CANCELLED,
    ]) {
      await createSlot(caller.organizationId, caller.creatorId, {
        slotStatus: SlotStatus.ACCEPTED,
        campaignStatus,
      });
    }

    const result = await listCreatorSlotsForUser(caller.userId);

    expect(result.items).toHaveLength(4);
    for (const item of result.items) {
      expect(item.submitBlock).toBe('CAMPAIGN_NOT_ACTIVE');
    }
  });

  it('sets CAMPAIGN_NOT_ACTIVE for a soft-deleted campaign', async () => {
    const caller = await setupCreator();
    await createSlot(caller.organizationId, caller.creatorId, {
      slotStatus: SlotStatus.ACCEPTED,
      campaignDeletedAt: new Date(),
    });

    const result = await listCreatorSlotsForUser(caller.userId);

    expect(result.items[0]?.submitBlock).toBe('CAMPAIGN_NOT_ACTIVE');
  });

  it('sets CAMPAIGN_NOT_ACTIVE for a soft-deleted organization', async () => {
    const caller = await setupCreator();
    const deadOrg = await createOrganization({ deletedAt: new Date() });
    await createSlot(deadOrg.id, caller.creatorId, {
      slotStatus: SlotStatus.ACCEPTED,
    });

    const result = await listCreatorSlotsForUser(caller.userId);

    expect(result.items).toHaveLength(1);
    expect(result.items[0]?.submitBlock).toBe('CAMPAIGN_NOT_ACTIVE');
  });

  it('sets SUBMISSION_DEADLINE_PASSED for a past deadline', async () => {
    const caller = await setupCreator();
    await createSlot(caller.organizationId, caller.creatorId, {
      slotStatus: SlotStatus.ACCEPTED,
      submissionDeadline: PAST_DEADLINE(),
    });

    const result = await listCreatorSlotsForUser(caller.userId);

    expect(result.items[0]?.submitBlock).toBe('SUBMISSION_DEADLINE_PASSED');
  });

  it('sets SUBMISSION_DEADLINE_PASSED for a null deadline', async () => {
    const caller = await setupCreator();
    await createSlot(caller.organizationId, caller.creatorId, {
      slotStatus: SlotStatus.ACCEPTED,
      submissionDeadline: null,
    });

    const result = await listCreatorSlotsForUser(caller.userId);

    expect(result.items).toHaveLength(1);
    expect(result.items[0]?.submitBlock).toBe('SUBMISSION_DEADLINE_PASSED');
  });

  it('sets submitBlock null for every non-ACCEPTED slot, even when blocked rules apply', async () => {
    const caller = await setupCreator();
    for (const status of CREATOR_CAMPAIGN_STATUSES) {
      if (status === SlotStatus.ACCEPTED) continue;
      await createSlot(caller.organizationId, caller.creatorId, {
        slotStatus: status,
        campaignStatus: CampaignStatus.PAUSED,
        submissionDeadline: PAST_DEADLINE(),
      });
    }

    const result = await listCreatorSlotsForUser(caller.userId);

    expect(result.items).toHaveLength(7);
    for (const item of result.items) {
      expect(item.submitBlock).toBeNull();
    }
  });
});
