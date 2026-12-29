// apps/web/src/lib/brand/review.test.ts
//
// Real-database tests for listBrandReviews, the data function behind the
// brand review screen.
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

import { resetTestDatabase } from '@/test/reset-test-db';

import { listBrandReviews, type BrandReview } from './review';

if (process.env.RUN_DB_TESTS !== '1') {
  console.warn(
    'RUN_DB_TESTS != 1: brand review data tests are SKIPPED, not passing.',
  );
}
const describeDb = process.env.RUN_DB_TESTS === '1' ? describe : describe.skip;

const MS_PER_DAY = 86_400_000;
const NOW = new Date('2026-12-28T12:00:00.000Z');
const FUTURE_DEADLINE = () => new Date(NOW.getTime() + 30 * MS_PER_DAY);
const PAST_TIME = () => new Date(NOW.getTime() - 2 * MS_PER_DAY);

/** Exact keys of one BrandReview, sorted. */
const REVIEW_KEYS = [
  'baselineAmount',
  'canApprove',
  'canDispute',
  'canReject',
  'channelName',
  'contentHref',
  'currentViewCount',
  'disputeReason',
  'escrowAmount',
  'recordedToDate',
  'rejectionReason',
  'settlementEndsAt',
  'slotId',
  'status',
  'submittedAt',
  'viewTarget',
];

/** Exact keys of a successful result, sorted. */
const RESULT_KEYS = ['items', 'ok'];

/** Statuses that are always listed, regardless of rejectedAt. */
const REVIEWED_STATUSES: readonly SlotStatus[] = [
  SlotStatus.CONTENT_SUBMITTED,
  SlotStatus.CONTENT_APPROVED,
  SlotStatus.IN_PROGRESS,
  SlotStatus.COMPLETED,
  SlotStatus.DISPUTED,
  SlotStatus.CLOSED,
];

/** Descending order for cuid strings, which all have the same length. */
function byIdDescending(left: string, right: string): number {
  if (left < right) return 1;
  if (left > right) return -1;
  return 0;
}

type SlotOverrides = {
  status?: SlotStatus;
  escrowAmount?: string;
  paidToDate?: string;
  viewTarget?: number | null;
  platform?: SocialPlatform | null;
  contentUrl?: string | null;
  submittedAt?: Date | null;
  settlementEndsAt?: Date | null;
  currentViewCount?: number | null;
  rejectedAt?: Date | null;
  rejectionReason?: string | null;
  disputeReason?: string | null;
  deletedAt?: Date | null;
};

describeDb('lib/brand/review', () => {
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
        `[brand/review] RUN_DB_TESTS=1 but database is unreachable: ${String(err)}`,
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
    const email = `clerk_test_brand_review_${suffix}@example.com`;
    return prisma.user.create({
      data: {
        clerkId: `clerk_test_brand_review_${suffix}`,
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
        totalBudget: overrides.totalBudget ?? '100000.00',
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
    // The status transition trigger only fires on UPDATE, so direct inserts
    // can seed any status.
    const statusFields: {
      closedAt?: Date;
      disputedAt?: Date;
      disputeRaisedByUserId?: string;
    } = {};
    if (status === SlotStatus.DISPUTED) {
      const creator = await prisma.creator.findUniqueOrThrow({
        where: { id: creatorId },
        select: { userId: true },
      });
      statusFields.disputedAt = PAST_TIME();
      statusFields.disputeRaisedByUserId = creator.userId;
    } else if (status === SlotStatus.CLOSED) {
      statusFields.closedAt = PAST_TIME();
    }

    return prisma.campaignCreatorSlot.create({
      data: {
        campaignId,
        creatorId,
        status,
        ...statusFields,
        disputeReason:
          overrides.disputeReason ??
          (status === SlotStatus.DISPUTED ? 'Test dispute' : null),
        escrowAmount: overrides.escrowAmount ?? '40.00',
        paidToDate: overrides.paidToDate ?? '0.00',
        viewTarget:
          overrides.viewTarget === undefined ? 1000 : overrides.viewTarget,
        platform: overrides.platform ?? null,
        contentUrl: overrides.contentUrl ?? null,
        submittedAt: overrides.submittedAt ?? null,
        settlementEndsAt: overrides.settlementEndsAt ?? null,
        currentViewCount: overrides.currentViewCount ?? null,
        rejectedAt: overrides.rejectedAt ?? null,
        rejectionReason: overrides.rejectionReason ?? null,
        metric: 'engagedViews',
        invitedAt: PAST_TIME(),
        inviteExpiresAt: FUTURE_DEADLINE(),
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

  async function reviewsFor(
    userId: string,
    orgId: string,
    campaignId: string,
  ): Promise<BrandReview[]> {
    const result = await listBrandReviews(userId, orgId, campaignId);
    if (!result.ok) throw new Error('expected ok');
    expect(Object.keys(result).sort()).toEqual(RESULT_KEYS);
    return result.items;
  }

  // ---------------------------------------------------------------------------
  // Authorisation and listing
  // ---------------------------------------------------------------------------

  it('returns ok false for a non-member', async () => {
    const owner = await setupOrg(OrganizationRole.OWNER);
    const outsider = await createUser();
    const campaign = await createCampaign(owner.organizationId);
    await addSlotForNewCreator(campaign.id, {
      status: SlotStatus.CONTENT_SUBMITTED,
      submittedAt: PAST_TIME(),
    });

    const result = await listBrandReviews(
      outsider.id,
      owner.organizationId,
      campaign.id,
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
    await addSlotForNewCreator(otherCampaign.id, {
      status: SlotStatus.CONTENT_SUBMITTED,
      submittedAt: PAST_TIME(),
    });

    const cross = await listBrandReviews(
      user.id,
      myOrg.id,
      otherCampaign.id,
    );
    const own = await listBrandReviews(
      user.id,
      otherOrg.id,
      otherCampaign.id,
    );

    expect(cross).toStrictEqual({ ok: false });
    expect(own.ok).toBe(true);
    if (own.ok) expect(own.items).toHaveLength(1);
  });

  it('lets a MEMBER see items with all three flags false', async () => {
    const member = await setupOrg(OrganizationRole.MEMBER);
    const campaign = await createCampaign(member.organizationId);
    const submitted = await addSlotForNewCreator(campaign.id, {
      status: SlotStatus.CONTENT_SUBMITTED,
      platform: SocialPlatform.YOUTUBE,
      viewTarget: 5000,
      submittedAt: PAST_TIME(),
    });
    const inProgress = await addSlotForNewCreator(campaign.id, {
      status: SlotStatus.IN_PROGRESS,
      submittedAt: PAST_TIME(),
    });

    const result = await listBrandReviews(
      member.userId,
      member.organizationId,
      campaign.id,
    );

    if (!result.ok) throw new Error('expected ok');
    expect(Object.keys(result).sort()).toEqual(RESULT_KEYS);
    expect(result.items).toHaveLength(2);
    expect(result.items.map((item) => item.slotId).sort()).toEqual(
      [submitted.id, inProgress.id].sort(),
    );
    for (const item of result.items) {
      expect(item.canApprove).toBe(false);
      expect(item.canReject).toBe(false);
      expect(item.canDispute).toBe(false);
    }
  });

  it('includes the review statuses and ACCEPTED only when rejected', async () => {
    const owner = await setupOrg(OrganizationRole.OWNER);
    const campaign = await createCampaign(owner.organizationId);

    const includedById = new Map<string, SlotStatus>();
    for (const status of [...REVIEWED_STATUSES, SlotStatus.ACCEPTED]) {
      const slot = await addSlotForNewCreator(campaign.id, {
        status,
        submittedAt: PAST_TIME(),
        rejectedAt: status === SlotStatus.ACCEPTED ? PAST_TIME() : null,
        rejectionReason:
          status === SlotStatus.ACCEPTED ? 'Not original content' : null,
      });
      includedById.set(slot.id, status);
    }

    const excludedIds: string[] = [];
    excludedIds.push(
      (
        await addSlotForNewCreator(campaign.id, {
          status: SlotStatus.ACCEPTED,
          rejectedAt: null,
          submittedAt: PAST_TIME(),
        })
      ).id,
    );
    excludedIds.push(
      (
        await addSlotForNewCreator(campaign.id, {
          status: SlotStatus.ACCEPTED,
          rejectedAt: null,
          rejectionReason: 'Old reason',
        })
      ).id,
    );
    for (const status of [
      SlotStatus.INVITED,
      SlotStatus.CANCELLED,
      SlotStatus.DECLINED,
      SlotStatus.EXPIRED,
    ]) {
      excludedIds.push(
        (await addSlotForNewCreator(campaign.id, { status })).id,
      );
    }

    const items = await reviewsFor(
      owner.userId,
      owner.organizationId,
      campaign.id,
    );

    expect(items).toHaveLength(includedById.size);
    const actualById = new Map(items.map((item) => [item.slotId, item.status]));
    for (const [slotId, status] of includedById) {
      expect(actualById.get(slotId)).toBe(status);
    }
    for (const excludedId of excludedIds) {
      expect(actualById.has(excludedId)).toBe(false);
    }
  });

  it('hides soft-deleted slots', async () => {
    const owner = await setupOrg(OrganizationRole.OWNER);
    const campaign = await createCampaign(owner.organizationId);
    const live = await addSlotForNewCreator(campaign.id, {
      status: SlotStatus.CONTENT_SUBMITTED,
      submittedAt: PAST_TIME(),
    });
    await addSlotForNewCreator(campaign.id, {
      status: SlotStatus.CONTENT_SUBMITTED,
      submittedAt: PAST_TIME(),
      deletedAt: new Date(NOW.getTime() - 60_000),
    });
    await addSlotForNewCreator(campaign.id, {
      status: SlotStatus.ACCEPTED,
      rejectedAt: PAST_TIME(),
      rejectionReason: 'Not original content',
      deletedAt: new Date(NOW.getTime() - 60_000),
    });

    const items = await reviewsFor(
      owner.userId,
      owner.organizationId,
      campaign.id,
    );

    expect(items.map((item) => item.slotId)).toEqual([live.id]);
  });

  it('orders slots by submittedAt descending then id descending', async () => {
    const owner = await setupOrg(OrganizationRole.OWNER);
    const campaign = await createCampaign(owner.organizationId);
    const oldest = await addSlotForNewCreator(campaign.id, {
      status: SlotStatus.CONTENT_SUBMITTED,
      submittedAt: new Date(NOW.getTime() - 5 * MS_PER_DAY),
    });
    const tieA = await addSlotForNewCreator(campaign.id, {
      status: SlotStatus.CONTENT_SUBMITTED,
      submittedAt: new Date(NOW.getTime() - 4 * MS_PER_DAY),
    });
    const tieB = await addSlotForNewCreator(campaign.id, {
      status: SlotStatus.CONTENT_SUBMITTED,
      submittedAt: new Date(NOW.getTime() - 4 * MS_PER_DAY),
    });
    const newest = await addSlotForNewCreator(campaign.id, {
      status: SlotStatus.CONTENT_SUBMITTED,
      submittedAt: new Date(NOW.getTime() - 3 * MS_PER_DAY),
    });

    const items = await reviewsFor(
      owner.userId,
      owner.organizationId,
      campaign.id,
    );

    expect(items.map((item) => item.slotId)).toEqual([
      newest.id,
      ...[tieA.id, tieB.id].sort(byIdDescending),
      oldest.id,
    ]);
  });

  it('returns exactly the review fields and no creator identity', async () => {
    const owner = await setupOrg(OrganizationRole.OWNER);
    const campaign = await createCampaign(owner.organizationId);
    const creator = await createCreator();
    await addSocialAccount(creator.creatorId, { handle: 'mychannel' });
    const submittedAt = new Date(NOW.getTime() - 3 * MS_PER_DAY);
    const settlementEndsAt = new Date(NOW.getTime() + 2 * MS_PER_DAY);
    const contentUrl = 'https://www.youtube.com/watch?v=abc123';
    const slot = await addSlot(campaign.id, creator.creatorId, {
      status: SlotStatus.CONTENT_SUBMITTED,
      escrowAmount: '200.00',
      paidToDate: '80.00',
      viewTarget: 5000,
      platform: SocialPlatform.YOUTUBE,
      contentUrl,
      submittedAt,
      settlementEndsAt,
      currentViewCount: 1234,
    });

    const result = await listBrandReviews(
      owner.userId,
      owner.organizationId,
      campaign.id,
    );

    if (!result.ok) throw new Error('expected ok');
    expect(Object.keys(result).sort()).toEqual(RESULT_KEYS);
    expect(result.items).toHaveLength(1);
    const item = result.items[0];
    if (item === undefined) throw new Error('expected one slot');
    expect(Object.keys(item).sort()).toEqual(REVIEW_KEYS);
    expect(item).toStrictEqual({
      slotId: slot.id,
      status: SlotStatus.CONTENT_SUBMITTED,
      channelName: '@mychannel',
      contentHref: contentUrl,
      submittedAt: submittedAt.toISOString(),
      settlementEndsAt: settlementEndsAt.toISOString(),
      currentViewCount: 1234,
      viewTarget: 5000,
      escrowAmount: '200.00',
      baselineAmount: '40.00',
      recordedToDate: '80.00',
      rejectionReason: null,
      disputeReason: null,
      canApprove: true,
      canReject: true,
      canDispute: false,
    });

    const json = JSON.stringify(result);
    expect(json).not.toContain(creator.email);
    expect(json).not.toContain(creator.userId);
    expect(json).not.toContain(creator.creatorId);
    expect(json).not.toContain('"email"');
    expect(json).not.toContain('"userId"');
    expect(json).not.toContain('"creatorId"');
  });

  it('passes null content, date, count and view target fields through', async () => {
    const owner = await setupOrg(OrganizationRole.OWNER);
    const campaign = await createCampaign(owner.organizationId);
    const slot = await addSlotForNewCreator(campaign.id, {
      status: SlotStatus.CONTENT_SUBMITTED,
      platform: SocialPlatform.YOUTUBE,
      viewTarget: null,
      contentUrl: null,
      submittedAt: null,
      settlementEndsAt: null,
      currentViewCount: null,
      escrowAmount: '40.00',
      paidToDate: '0.00',
    });

    const items = await reviewsFor(
      owner.userId,
      owner.organizationId,
      campaign.id,
    );

    const item = items.find((entry) => entry.slotId === slot.id);
    if (item === undefined) throw new Error('expected the slot');
    expect(item.contentHref).toBeNull();
    expect(item.submittedAt).toBeNull();
    expect(item.settlementEndsAt).toBeNull();
    expect(item.currentViewCount).toBeNull();
    expect(item.viewTarget).toBeNull();
    expect(item.channelName).toBe('Creator');
    expect(item.baselineAmount).toBe('8.00');
    expect(item.recordedToDate).toBe('0.00');
    expect(item.canReject).toBe(true);
    expect(item.canApprove).toBe(false);
    expect(item.canDispute).toBe(false);
  });

  it('builds contentHref only for a plain https url', async () => {
    const owner = await setupOrg(OrganizationRole.OWNER);
    const campaign = await createCampaign(owner.organizationId);

    const cases: [string, string | null][] = [
      [
        'https://www.youtube.com/watch?v=abc123',
        'https://www.youtube.com/watch?v=abc123',
      ],
      ['https://youtu.be/dQw4w9WgXcQ', 'https://youtu.be/dQw4w9WgXcQ'],
      [
        'HTTPS://WWW.YOUTUBE.COM/watch?v=abc123',
        'https://www.youtube.com/watch?v=abc123',
      ],
      ['http://www.youtube.com/watch?v=abc123', null],
      ['javascript:alert(1)', null],
      ['data:text/html,x', null],
      ['https://user:pw@example.com/', null],
      ['//evil.example/x', null],
      ['not a url', null],
    ];

    const slotIds: string[] = [];
    for (const [contentUrl] of cases) {
      const slot = await addSlotForNewCreator(campaign.id, {
        status: SlotStatus.CONTENT_SUBMITTED,
        platform: SocialPlatform.YOUTUBE,
        contentUrl,
        submittedAt: PAST_TIME(),
      });
      slotIds.push(slot.id);
    }

    const items = await reviewsFor(
      owner.userId,
      owner.organizationId,
      campaign.id,
    );

    expect(items).toHaveLength(cases.length);
    const actualById = new Map(
      items.map((item) => [item.slotId, item.contentHref]),
    );
    for (let index = 0; index < cases.length; index += 1) {
      const entry = cases[index];
      const slotId = slotIds[index];
      if (entry === undefined || slotId === undefined) {
        throw new Error('expected a slot per case');
      }
      const [, expectedHref] = entry;
      expect(actualById.get(slotId)).toBe(expectedHref);
    }
  });

  it('builds channelName from handle, displayName, and Creator when missing or revoked', async () => {
    const owner = await setupOrg(OrganizationRole.OWNER);
    const campaign = await createCampaign(owner.organizationId);

    const handleCreator = await createCreator();
    await addSocialAccount(handleCreator.creatorId, { handle: 'mychannel' });
    const handleSlot = await addSlot(
      campaign.id,
      handleCreator.creatorId,
      { status: SlotStatus.CONTENT_SUBMITTED, submittedAt: PAST_TIME() },
    );

    const atHandleCreator = await createCreator();
    await addSocialAccount(atHandleCreator.creatorId, { handle: '@already' });
    const atHandleSlot = await addSlot(
      campaign.id,
      atHandleCreator.creatorId,
      { status: SlotStatus.CONTENT_SUBMITTED, submittedAt: PAST_TIME() },
    );

    const nameCreator = await createCreator();
    await addSocialAccount(nameCreator.creatorId, {
      handle: null,
      displayName: 'My Channel',
    });
    const nameSlot = await addSlot(campaign.id, nameCreator.creatorId, {
      status: SlotStatus.CONTENT_SUBMITTED,
      submittedAt: PAST_TIME(),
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
      { status: SlotStatus.CONTENT_SUBMITTED, submittedAt: PAST_TIME() },
    );

    const noAccountCreator = await createCreator();
    const noAccountSlot = await addSlot(
      campaign.id,
      noAccountCreator.creatorId,
      { status: SlotStatus.CONTENT_SUBMITTED, submittedAt: PAST_TIME() },
    );

    const instagramCreator = await createCreator();
    await addSocialAccount(instagramCreator.creatorId, {
      handle: 'insta',
      displayName: 'Insta Channel',
      platform: SocialPlatform.INSTAGRAM,
    });
    const instagramSlot = await addSlot(
      campaign.id,
      instagramCreator.creatorId,
      { status: SlotStatus.CONTENT_SUBMITTED, submittedAt: PAST_TIME() },
    );

    const items = await reviewsFor(
      owner.userId,
      owner.organizationId,
      campaign.id,
    );

    const byId = new Map(items.map((item) => [item.slotId, item.channelName]));
    expect(byId.get(handleSlot.id)).toBe('@mychannel');
    expect(byId.get(atHandleSlot.id)).toBe('@already');
    expect(byId.get(nameSlot.id)).toBe('My Channel');
    expect(byId.get(revokedSlot.id)).toBe('Creator');
    expect(byId.get(noAccountSlot.id)).toBe('Creator');
    expect(byId.get(instagramSlot.id)).toBe('Creator');
  });

  // ---------------------------------------------------------------------------
  // Flags
  // ---------------------------------------------------------------------------

  it('sets canReject only for CONTENT_SUBMITTED on an ACTIVE campaign for a manager', async () => {
    const owner = await setupOrg(OrganizationRole.OWNER);
    const admin = await setupOrg(OrganizationRole.ADMIN);
    const member = await setupOrg(OrganizationRole.MEMBER);

    const ownerActive = await createCampaign(owner.organizationId);
    const ownerDraft = await createCampaign(owner.organizationId, {
      status: CampaignStatus.DRAFT,
    });
    const ownerPaused = await createCampaign(owner.organizationId, {
      status: CampaignStatus.PAUSED,
    });
    const adminActive = await createCampaign(admin.organizationId);
    const memberActive = await createCampaign(member.organizationId);

    const ownerSubmitted = await addSlotForNewCreator(ownerActive.id, {
      status: SlotStatus.CONTENT_SUBMITTED,
    });
    const ownerApproved = await addSlotForNewCreator(ownerActive.id, {
      status: SlotStatus.CONTENT_APPROVED,
    });
    const ownerInProgress = await addSlotForNewCreator(ownerActive.id, {
      status: SlotStatus.IN_PROGRESS,
    });
    const ownerRejected = await addSlotForNewCreator(ownerActive.id, {
      status: SlotStatus.ACCEPTED,
      rejectedAt: PAST_TIME(),
      rejectionReason: 'Not original content',
    });
    const ownerDisputed = await addSlotForNewCreator(ownerActive.id, {
      status: SlotStatus.DISPUTED,
    });
    const ownerDraftSubmitted = await addSlotForNewCreator(ownerDraft.id, {
      status: SlotStatus.CONTENT_SUBMITTED,
    });
    const ownerPausedSubmitted = await addSlotForNewCreator(ownerPaused.id, {
      status: SlotStatus.CONTENT_SUBMITTED,
    });
    const adminSubmitted = await addSlotForNewCreator(adminActive.id, {
      status: SlotStatus.CONTENT_SUBMITTED,
    });
    const memberSubmitted = await addSlotForNewCreator(memberActive.id, {
      status: SlotStatus.CONTENT_SUBMITTED,
    });

    const byId = new Map<string, BrandReview>();
    const collect = async (
      userId: string,
      orgId: string,
      campaignId: string,
    ) => {
      for (const item of await reviewsFor(userId, orgId, campaignId)) {
        byId.set(item.slotId, item);
      }
    };
    await collect(owner.userId, owner.organizationId, ownerActive.id);
    await collect(owner.userId, owner.organizationId, ownerDraft.id);
    await collect(owner.userId, owner.organizationId, ownerPaused.id);
    await collect(admin.userId, admin.organizationId, adminActive.id);
    await collect(member.userId, member.organizationId, memberActive.id);

    expect(byId.get(ownerSubmitted.id)?.canReject).toBe(true);
    expect(byId.get(adminSubmitted.id)?.canReject).toBe(true);
    expect(byId.get(memberSubmitted.id)?.canReject).toBe(false);
    expect(byId.get(ownerDraftSubmitted.id)?.canReject).toBe(false);
    expect(byId.get(ownerPausedSubmitted.id)?.canReject).toBe(false);
    expect(byId.get(ownerApproved.id)?.canReject).toBe(false);
    expect(byId.get(ownerInProgress.id)?.canReject).toBe(false);
    expect(byId.get(ownerRejected.id)?.canReject).toBe(false);
    expect(byId.get(ownerDisputed.id)?.canReject).toBe(false);
  });

  it('sets canApprove only for CONTENT_SUBMITTED YOUTUBE slots with a positive view target on an ACTIVE campaign', async () => {
    const owner = await setupOrg(OrganizationRole.OWNER);
    const admin = await setupOrg(OrganizationRole.ADMIN);
    const member = await setupOrg(OrganizationRole.MEMBER);

    const ownerActive = await createCampaign(owner.organizationId);
    const ownerPaused = await createCampaign(owner.organizationId, {
      status: CampaignStatus.PAUSED,
    });
    const adminActive = await createCampaign(admin.organizationId);
    const memberActive = await createCampaign(member.organizationId);

    const youtube = await addSlotForNewCreator(ownerActive.id, {
      status: SlotStatus.CONTENT_SUBMITTED,
      platform: SocialPlatform.YOUTUBE,
      viewTarget: 5000,
    });
    const youtubeMin = await addSlotForNewCreator(ownerActive.id, {
      status: SlotStatus.CONTENT_SUBMITTED,
      platform: SocialPlatform.YOUTUBE,
      viewTarget: 1,
    });
    const instagram = await addSlotForNewCreator(ownerActive.id, {
      status: SlotStatus.CONTENT_SUBMITTED,
      platform: SocialPlatform.INSTAGRAM,
      viewTarget: 5000,
    });
    const noPlatform = await addSlotForNewCreator(ownerActive.id, {
      status: SlotStatus.CONTENT_SUBMITTED,
      platform: null,
      viewTarget: 5000,
    });
    const nullTarget = await addSlotForNewCreator(ownerActive.id, {
      status: SlotStatus.CONTENT_SUBMITTED,
      platform: SocialPlatform.YOUTUBE,
      viewTarget: null,
    });
    const inProgress = await addSlotForNewCreator(ownerActive.id, {
      status: SlotStatus.IN_PROGRESS,
      platform: SocialPlatform.YOUTUBE,
      viewTarget: 5000,
    });
    const pausedSubmitted = await addSlotForNewCreator(ownerPaused.id, {
      status: SlotStatus.CONTENT_SUBMITTED,
      platform: SocialPlatform.YOUTUBE,
      viewTarget: 5000,
    });
    const adminSubmitted = await addSlotForNewCreator(adminActive.id, {
      status: SlotStatus.CONTENT_SUBMITTED,
      platform: SocialPlatform.YOUTUBE,
      viewTarget: 5000,
    });
    const memberSubmitted = await addSlotForNewCreator(memberActive.id, {
      status: SlotStatus.CONTENT_SUBMITTED,
      platform: SocialPlatform.YOUTUBE,
      viewTarget: 5000,
    });

    const byId = new Map<string, BrandReview>();
    const collect = async (
      userId: string,
      orgId: string,
      campaignId: string,
    ) => {
      for (const item of await reviewsFor(userId, orgId, campaignId)) {
        byId.set(item.slotId, item);
      }
    };
    await collect(owner.userId, owner.organizationId, ownerActive.id);
    await collect(owner.userId, owner.organizationId, ownerPaused.id);
    await collect(admin.userId, admin.organizationId, adminActive.id);
    await collect(member.userId, member.organizationId, memberActive.id);

    expect(byId.get(youtube.id)?.canApprove).toBe(true);
    expect(byId.get(youtube.id)?.canReject).toBe(true);
    expect(byId.get(youtubeMin.id)?.canApprove).toBe(true);
    expect(byId.get(adminSubmitted.id)?.canApprove).toBe(true);
    expect(byId.get(instagram.id)?.canApprove).toBe(false);
    expect(byId.get(instagram.id)?.canReject).toBe(true);
    expect(byId.get(noPlatform.id)?.canApprove).toBe(false);
    expect(byId.get(noPlatform.id)?.canReject).toBe(true);
    expect(byId.get(nullTarget.id)?.canApprove).toBe(false);
    expect(byId.get(nullTarget.id)?.canReject).toBe(true);
    expect(byId.get(inProgress.id)?.canApprove).toBe(false);
    expect(byId.get(pausedSubmitted.id)?.canApprove).toBe(false);
    expect(byId.get(pausedSubmitted.id)?.canReject).toBe(false);
    expect(byId.get(memberSubmitted.id)?.canApprove).toBe(false);
  });

  it('sets canDispute only for IN_PROGRESS slots for a manager', async () => {
    const owner = await setupOrg(OrganizationRole.OWNER);
    const admin = await setupOrg(OrganizationRole.ADMIN);
    const member = await setupOrg(OrganizationRole.MEMBER);

    const ownerActive = await createCampaign(owner.organizationId);
    const ownerDraft = await createCampaign(owner.organizationId, {
      status: CampaignStatus.DRAFT,
    });
    const adminActive = await createCampaign(admin.organizationId);
    const memberActive = await createCampaign(member.organizationId);

    const inProgress = await addSlotForNewCreator(ownerActive.id, {
      status: SlotStatus.IN_PROGRESS,
    });
    const submitted = await addSlotForNewCreator(ownerActive.id, {
      status: SlotStatus.CONTENT_SUBMITTED,
    });
    const approved = await addSlotForNewCreator(ownerActive.id, {
      status: SlotStatus.CONTENT_APPROVED,
    });
    const disputed = await addSlotForNewCreator(ownerActive.id, {
      status: SlotStatus.DISPUTED,
    });
    const completed = await addSlotForNewCreator(ownerActive.id, {
      status: SlotStatus.COMPLETED,
    });
    const rejected = await addSlotForNewCreator(ownerActive.id, {
      status: SlotStatus.ACCEPTED,
      rejectedAt: PAST_TIME(),
      rejectionReason: 'Not original content',
    });
    const draftInProgress = await addSlotForNewCreator(ownerDraft.id, {
      status: SlotStatus.IN_PROGRESS,
    });
    const adminInProgress = await addSlotForNewCreator(adminActive.id, {
      status: SlotStatus.IN_PROGRESS,
    });
    const memberInProgress = await addSlotForNewCreator(memberActive.id, {
      status: SlotStatus.IN_PROGRESS,
    });

    const byId = new Map<string, BrandReview>();
    const collect = async (
      userId: string,
      orgId: string,
      campaignId: string,
    ) => {
      for (const item of await reviewsFor(userId, orgId, campaignId)) {
        byId.set(item.slotId, item);
      }
    };
    await collect(owner.userId, owner.organizationId, ownerActive.id);
    await collect(owner.userId, owner.organizationId, ownerDraft.id);
    await collect(admin.userId, admin.organizationId, adminActive.id);
    await collect(member.userId, member.organizationId, memberActive.id);

    expect(byId.get(inProgress.id)?.canDispute).toBe(true);
    expect(byId.get(adminInProgress.id)?.canDispute).toBe(true);
    expect(byId.get(draftInProgress.id)?.canDispute).toBe(true);
    expect(byId.get(memberInProgress.id)?.canDispute).toBe(false);
    expect(byId.get(submitted.id)?.canDispute).toBe(false);
    expect(byId.get(approved.id)?.canDispute).toBe(false);
    expect(byId.get(disputed.id)?.canDispute).toBe(false);
    expect(byId.get(completed.id)?.canDispute).toBe(false);
    expect(byId.get(rejected.id)?.canDispute).toBe(false);
  });

  // ---------------------------------------------------------------------------
  // Reasons and money
  // ---------------------------------------------------------------------------

  it('shows rejectionReason only on ACCEPTED slots and disputeReason only on DISPUTED slots', async () => {
    const owner = await setupOrg(OrganizationRole.OWNER);
    const campaign = await createCampaign(owner.organizationId);
    const accepted = await addSlotForNewCreator(campaign.id, {
      status: SlotStatus.ACCEPTED,
      rejectedAt: PAST_TIME(),
      rejectionReason: 'Not original content',
      submittedAt: PAST_TIME(),
    });
    const disputed = await addSlotForNewCreator(campaign.id, {
      status: SlotStatus.DISPUTED,
      rejectionReason: 'Old rejection',
      disputeReason: 'Views look wrong',
      submittedAt: PAST_TIME(),
    });
    const inProgress = await addSlotForNewCreator(campaign.id, {
      status: SlotStatus.IN_PROGRESS,
      rejectionReason: 'Old rejection',
      disputeReason: 'Old dispute',
      submittedAt: PAST_TIME(),
    });
    const submitted = await addSlotForNewCreator(campaign.id, {
      status: SlotStatus.CONTENT_SUBMITTED,
      rejectionReason: 'Old rejection',
      submittedAt: PAST_TIME(),
    });
    const completed = await addSlotForNewCreator(campaign.id, {
      status: SlotStatus.COMPLETED,
      disputeReason: 'Old dispute',
      submittedAt: PAST_TIME(),
    });

    const items = await reviewsFor(
      owner.userId,
      owner.organizationId,
      campaign.id,
    );

    const byId = new Map(items.map((item) => [item.slotId, item]));
    const acceptedItem = byId.get(accepted.id);
    const disputedItem = byId.get(disputed.id);
    const inProgressItem = byId.get(inProgress.id);
    const submittedItem = byId.get(submitted.id);
    const completedItem = byId.get(completed.id);
    if (
      acceptedItem === undefined ||
      disputedItem === undefined ||
      inProgressItem === undefined ||
      submittedItem === undefined ||
      completedItem === undefined
    ) {
      throw new Error('expected every slot');
    }
    expect(acceptedItem.rejectionReason).toBe('Not original content');
    expect(acceptedItem.disputeReason).toBeNull();
    expect(disputedItem.rejectionReason).toBeNull();
    expect(disputedItem.disputeReason).toBe('Views look wrong');
    expect(inProgressItem.rejectionReason).toBeNull();
    expect(inProgressItem.disputeReason).toBeNull();
    expect(submittedItem.rejectionReason).toBeNull();
    expect(submittedItem.disputeReason).toBeNull();
    expect(completedItem.rejectionReason).toBeNull();
    expect(completedItem.disputeReason).toBeNull();
  });

  it('computes baselineAmount from escrow and recordedToDate from paidToDate', async () => {
    const owner = await setupOrg(OrganizationRole.OWNER);
    const campaign = await createCampaign(owner.organizationId);

    const cases: {
      status: SlotStatus;
      escrowAmount: string;
      paidToDate: string;
      escrowOut: string;
      baselineOut: string;
      recordedOut: string;
    }[] = [
      {
        status: SlotStatus.CONTENT_SUBMITTED,
        escrowAmount: '200.00',
        paidToDate: '0.00',
        escrowOut: '200.00',
        baselineOut: '40.00',
        recordedOut: '0.00',
      },
      {
        status: SlotStatus.IN_PROGRESS,
        escrowAmount: '200.00',
        paidToDate: '80.00',
        escrowOut: '200.00',
        baselineOut: '40.00',
        recordedOut: '80.00',
      },
      {
        status: SlotStatus.COMPLETED,
        escrowAmount: '99.99',
        paidToDate: '19.99',
        escrowOut: '99.99',
        baselineOut: '19.99',
        recordedOut: '19.99',
      },
      {
        status: SlotStatus.DISPUTED,
        escrowAmount: '100.55',
        paidToDate: '100.50',
        escrowOut: '100.55',
        baselineOut: '20.11',
        recordedOut: '100.50',
      },
      {
        status: SlotStatus.CLOSED,
        escrowAmount: '200.5',
        paidToDate: '0',
        escrowOut: '200.50',
        baselineOut: '40.10',
        recordedOut: '0.00',
      },
      {
        status: SlotStatus.CONTENT_SUBMITTED,
        escrowAmount: '0.04',
        paidToDate: '0.00',
        escrowOut: '0.04',
        baselineOut: '0.00',
        recordedOut: '0.00',
      },
      {
        status: SlotStatus.CONTENT_SUBMITTED,
        escrowAmount: '0.05',
        paidToDate: '0.00',
        escrowOut: '0.05',
        baselineOut: '0.01',
        recordedOut: '0.00',
      },
    ];

    const slotIds: string[] = [];
    for (const entry of cases) {
      const slot = await addSlotForNewCreator(campaign.id, {
        status: entry.status,
        escrowAmount: entry.escrowAmount,
        paidToDate: entry.paidToDate,
        submittedAt: PAST_TIME(),
      });
      slotIds.push(slot.id);
    }

    const items = await reviewsFor(
      owner.userId,
      owner.organizationId,
      campaign.id,
    );

    expect(items).toHaveLength(cases.length);
    const byId = new Map(items.map((item) => [item.slotId, item]));
    for (let index = 0; index < cases.length; index += 1) {
      const expected = cases[index];
      const slotId = slotIds[index];
      if (expected === undefined || slotId === undefined) {
        throw new Error('expected a slot per case');
      }
      const item = byId.get(slotId);
      if (item === undefined) throw new Error('expected the slot');
      expect(item.escrowAmount).toBe(expected.escrowOut);
      expect(item.baselineAmount).toBe(expected.baselineOut);
      expect(item.recordedToDate).toBe(expected.recordedOut);
    }
  });
});
