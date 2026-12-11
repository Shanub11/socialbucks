// apps/web/src/lib/creator/invites.test.ts
//
// Real-database tests for listPendingInvitesForUser, the data function behind
// the creator invitations page.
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

import { resetTestDatabase } from '@/test/reset-test-db';

import { listPendingInvitesForUser } from './invites';

if (process.env.RUN_DB_TESTS !== '1') {
  console.warn(
    'RUN_DB_TESTS != 1: pending invites data tests are SKIPPED, not passing.',
  );
}
const describeDb = process.env.RUN_DB_TESTS === '1' ? describe : describe.skip;

const MS_PER_DAY = 86_400_000;
const FUTURE_DEADLINE = () => new Date(Date.now() + 30 * MS_PER_DAY);
const FUTURE_EXPIRY = () => new Date(Date.now() + 7 * MS_PER_DAY);

/** Descending order for cuid strings, which all have the same length. */
function byIdDescending(left: string, right: string): number {
  if (left < right) return 1;
  if (left > right) return -1;
  return 0;
}

describeDb('lib/creator/invites', () => {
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
        `[creator/invites] RUN_DB_TESTS=1 but database is unreachable: ${String(err)}`,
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
        clerkId: `clerk_test_creator_invites_${suffix}`,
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
    } = {},
  ): Promise<string> {
    const campaign = await prisma.campaign.create({
      data: {
        organizationId,
        title: `Campaign ${randomUUID()}`,
        totalBudget: '100.00',
        currency: overrides.currency ?? 'USD',
        status: overrides.status ?? CampaignStatus.ACTIVE,
        submissionDeadline: FUTURE_DEADLINE(),
        deletedAt: overrides.deletedAt ?? null,
      },
      select: { id: true },
    });
    return campaign.id;
  }

  /**
   * One campaign in its own state plus one slot for `creatorId`. The schema
   * allows one slot per creator per campaign, so every invite needs its own
   * campaign.
   */
  async function createInvite(
    organizationId: string,
    creatorId: string,
    overrides: {
      campaignStatus?: CampaignStatus;
      campaignDeletedAt?: Date | null;
      campaignCurrency?: string;
      slotStatus?: SlotStatus;
      inviteExpiresAt?: Date | null;
      slotDeletedAt?: Date | null;
      invitedAt?: Date;
      escrowAmount?: string;
    } = {},
  ): Promise<{ campaignId: string; slotId: string }> {
    const campaignId = await createCampaign(organizationId, {
      status: overrides.campaignStatus ?? CampaignStatus.ACTIVE,
      deletedAt: overrides.campaignDeletedAt ?? null,
      currency: overrides.campaignCurrency,
    });
    const slot = await prisma.campaignCreatorSlot.create({
      data: {
        campaignId,
        creatorId,
        status: overrides.slotStatus ?? SlotStatus.INVITED,
        escrowAmount: overrides.escrowAmount ?? '40.00',
        viewTarget: 1000,
        metric: 'engagedViews',
        invitedAt: overrides.invitedAt ?? new Date(),
        inviteExpiresAt:
          overrides.inviteExpiresAt === undefined
            ? FUTURE_EXPIRY()
            : overrides.inviteExpiresAt,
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
    return;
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

    const result = await listPendingInvitesForUser(user.id);

    expect(result).toEqual({
      items: [],
      hasMore: false,
      hasYouTubeAccount: false,
    });
  });

  it('returns nothing for a creator with no invites', async () => {
    const caller = await setupCreator();

    const result = await listPendingInvitesForUser(caller.userId);

    expect(result.items).toEqual([]);
    expect(result.hasMore).toBe(false);
    expect(result.hasYouTubeAccount).toBe(true);
  });

  // ---------------------------------------------------------------------------
  // What counts as a pending invite
  // ---------------------------------------------------------------------------

  it('returns only the caller\'s own pending invite', async () => {
    const caller = await setupCreator();
    const pending = await createInvite(caller.organizationId, caller.creatorId);

    const otherUser = await createUser();
    const otherCreatorId = await createCreatorFor(otherUser.id);
    await createInvite(caller.organizationId, otherCreatorId);

    const result = await listPendingInvitesForUser(caller.userId);

    expect(result.items.map((item) => item.id)).toEqual([pending.slotId]);
    expect(result.hasMore).toBe(false);
  });

  it('excludes invites that are no longer actionable', async () => {
    const caller = await setupCreator();
    const orgId = caller.organizationId;
    const pending = await createInvite(orgId, caller.creatorId);

    for (const slotStatus of [
      SlotStatus.ACCEPTED,
      SlotStatus.DECLINED,
      SlotStatus.EXPIRED,
      SlotStatus.CANCELLED,
    ]) {
      await createInvite(orgId, caller.creatorId, { slotStatus });
    }

    await createInvite(orgId, caller.creatorId, {
      inviteExpiresAt: new Date(Date.now() - MS_PER_DAY),
    });
    await createInvite(orgId, caller.creatorId, { inviteExpiresAt: null });
    await createInvite(orgId, caller.creatorId, {
      slotDeletedAt: new Date(),
    });

    for (const campaignStatus of [
      CampaignStatus.DRAFT,
      CampaignStatus.PAUSED,
      CampaignStatus.COMPLETED,
      CampaignStatus.CANCELLED,
    ]) {
      await createInvite(orgId, caller.creatorId, { campaignStatus });
    }

    await createInvite(orgId, caller.creatorId, {
      campaignDeletedAt: new Date(),
    });

    const deadOrg = await createOrganization({ deletedAt: new Date() });
    await createInvite(deadOrg.id, caller.creatorId);

    const result = await listPendingInvitesForUser(caller.userId);

    expect(result.items.map((item) => item.id)).toEqual([pending.slotId]);
  });

  // ---------------------------------------------------------------------------
  // Ordering and pagination
  // ---------------------------------------------------------------------------

  it('returns the newest invite first', async () => {
    const caller = await setupCreator();
    const base = Date.now() - 10 * MS_PER_DAY;
    const oldest = await createInvite(caller.organizationId, caller.creatorId, {
      invitedAt: new Date(base),
    });
    const middle = await createInvite(caller.organizationId, caller.creatorId, {
      invitedAt: new Date(base + MS_PER_DAY),
    });
    const newest = await createInvite(caller.organizationId, caller.creatorId, {
      invitedAt: new Date(base + 2 * MS_PER_DAY),
    });

    const result = await listPendingInvitesForUser(caller.userId);

    expect(result.items.map((item) => item.id)).toEqual([
      newest.slotId,
      middle.slotId,
      oldest.slotId,
    ]);
  });

  it('breaks a tie on invitedAt by id, newest id first', async () => {
    const caller = await setupCreator();
    const invitedAt = new Date(Date.now() - 5 * MS_PER_DAY);
    const created: string[] = [];
    for (let index = 0; index < 3; index += 1) {
      const invite = await createInvite(caller.organizationId, caller.creatorId, {
        invitedAt,
      });
      created.push(invite.slotId);
    }

    const result = await listPendingInvitesForUser(caller.userId);

    expect(created).toHaveLength(3);
    expect(result.items.map((item) => item.id)).toEqual(
      [...created].sort(byIdDescending),
    );
  });

  it('returns one page and reports hasMore when more invites remain', async () => {
    const caller = await setupCreator();
    const base = Date.now() - 10 * MS_PER_DAY;
    const created: string[] = [];
    for (let index = 0; index < 3; index += 1) {
      const invite = await createInvite(caller.organizationId, caller.creatorId, {
        invitedAt: new Date(base + index * 60_000),
      });
      created.push(invite.slotId);
    }
    const expected = [...created].reverse();

    const result = await listPendingInvitesForUser(caller.userId, 2);

    expect(result.hasMore).toBe(true);
    expect(result.items.map((item) => item.id)).toEqual(expected.slice(0, 2));
  });

  it('reports hasMore false when every invite fits on the page', async () => {
    const caller = await setupCreator();
    await createInvite(caller.organizationId, caller.creatorId);
    await createInvite(caller.organizationId, caller.creatorId);

    const result = await listPendingInvitesForUser(caller.userId, 10);

    expect(result.hasMore).toBe(false);
    expect(result.items).toHaveLength(2);
  });

  it.each([
    { label: 'zero', limit: 0 },
    { label: 'a negative number', limit: -1 },
    { label: 'a fraction', limit: 1.5 },
    { label: 'NaN', limit: Number.NaN },
  ])('falls back to the default page size for $label', async (testCase) => {
    const caller = await setupCreator();
    await createInvite(caller.organizationId, caller.creatorId);
    await createInvite(caller.organizationId, caller.creatorId);

    const result = await listPendingInvitesForUser(caller.userId, testCase.limit);

    expect(result.items).toHaveLength(2);
    expect(result.hasMore).toBe(false);
  });

  it('clamps a limit above the maximum instead of failing', async () => {
    const caller = await setupCreator();
    await createInvite(caller.organizationId, caller.creatorId);

    const result = await listPendingInvitesForUser(caller.userId, 10_000);

    expect(result.items).toHaveLength(1);
    expect(result.hasMore).toBe(false);
  });

  // ---------------------------------------------------------------------------
  // YouTube account flag
  // ---------------------------------------------------------------------------

  it('reports hasYouTubeAccount false when the creator has no account', async () => {
    const user = await createUser();
    const creatorId = await createCreatorFor(user.id);
    const org = await createOrganization();
    await createInvite(org.id, creatorId);

    const result = await listPendingInvitesForUser(user.id);

    expect(result.hasYouTubeAccount).toBe(false);
    expect(result.items).toHaveLength(1);
  });

  it('reports hasYouTubeAccount false when the only account is revoked', async () => {
    const caller = await setupCreator();
    await prisma.socialAccount.deleteMany({ where: { creatorId: caller.creatorId } });
    await addSocialAccount(caller.creatorId, { revokedAt: new Date() });
    await createInvite(caller.organizationId, caller.creatorId);

    const result = await listPendingInvitesForUser(caller.userId);

    expect(result.hasYouTubeAccount).toBe(false);
  });

  it('reports hasYouTubeAccount false for an Instagram-only creator', async () => {
    const caller = await setupCreator();
    await prisma.socialAccount.deleteMany({ where: { creatorId: caller.creatorId } });
    await addSocialAccount(caller.creatorId, { platform: 'INSTAGRAM' });
    await createInvite(caller.organizationId, caller.creatorId);

    const result = await listPendingInvitesForUser(caller.userId);

    expect(result.hasYouTubeAccount).toBe(false);
  });

  it('reports hasYouTubeAccount true for a live YouTube account', async () => {
    const caller = await setupCreator();
    await createInvite(caller.organizationId, caller.creatorId);

    const result = await listPendingInvitesForUser(caller.userId);

    expect(result.hasYouTubeAccount).toBe(true);
  });

  // ---------------------------------------------------------------------------
  // Shape and terms
  // ---------------------------------------------------------------------------

  it('returns exactly the card fields, with the stored terms', async () => {
    const caller = await setupCreator();
    const invitedAt = new Date(Date.now() - MS_PER_DAY);
    const expiresAt = new Date(Date.now() + 7 * MS_PER_DAY);
    const invite = await createInvite(caller.organizationId, caller.creatorId, {
      escrowAmount: '40',
      invitedAt,
      inviteExpiresAt: expiresAt,
      campaignCurrency: 'INR',
    });

    const result = await listPendingInvitesForUser(caller.userId);

    expect(result.items).toHaveLength(1);
    const item = result.items[0];
    if (item === undefined) throw new Error('expected one invite');

    expect(Object.keys(item).sort()).toEqual(
      [
        'campaignDescription',
        'campaignTitle',
        'currency',
        'escrowAmount',
        'id',
        'inviteExpiresAt',
        'invitedAt',
        'metric',
        'organizationName',
        'submissionDeadline',
        'viewTarget',
      ].sort(),
    );

    expect(item.id).toBe(invite.slotId);
    expect(item.currency).toBe('INR');
    expect(item.organizationName).toBe(caller.organizationName);
    expect(item.escrowAmount).toBe('40.00');
    expect(typeof item.escrowAmount).toBe('string');
    expect(item.escrowAmount).toMatch(/^\d+\.\d{2}$/);
    expect(item.viewTarget).toBe(1000);
    expect(item.metric).toBe('engagedViews');
    expect(new Date(item.invitedAt).getTime()).toBe(invitedAt.getTime());
    expect(new Date(item.inviteExpiresAt).getTime()).toBe(expiresAt.getTime());
    expect(item.submissionDeadline).not.toBeNull();
    expect(item.campaignTitle.length).toBeGreaterThan(0);

    const serialized = JSON.stringify(result);
    for (const field of ['creatorId', 'userId', 'socialAccountId', 'email']) {
      expect(serialized).not.toContain(`"${field}"`);
    }
  });
});
