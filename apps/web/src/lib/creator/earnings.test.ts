// apps/web/src/lib/creator/earnings.test.ts
//
// Real-database tests for listCreatorEarningsForUser, the data function behind
// the creator earnings screen.
//
// REQUIRES: RUN_DB_TESTS=1 and a reachable PostgreSQL at TEST_DATABASE_URL.
// If RUN_DB_TESTS=1 but the database is unreachable, the suite FAILS LOUDLY:
// it never silently skips.
//
// No Clerk mocking: the function takes the internal user id, so users,
// creators, organizations, campaigns, slots and ledger events are seeded
// directly and the function is called with the seeded user id. PayoutEvent is
// append-only: rows are only created, never updated or deleted.

import { randomUUID } from 'node:crypto';

import {
  CampaignStatus,
  DisbursementStatus,
  MilestoneTier,
  PrismaClient,
  SlotStatus,
} from '@repo/database';
import { PrismaPg } from '@prisma/adapter-pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { DEFAULT_PAGE_SIZE, MAX_PAGE_SIZE } from '@/lib/orgs/constants';
import { resetTestDatabase } from '@/test/reset-test-db';

import { listCreatorEarningsForUser } from './earnings';

if (process.env.RUN_DB_TESTS !== '1') {
  console.warn(
    'RUN_DB_TESTS != 1: creator earnings data tests are SKIPPED, not passing.',
  );
}
const describeDb = process.env.RUN_DB_TESTS === '1' ? describe : describe.skip;

const MS_PER_DAY = 86_400_000;
const FUTURE_DEADLINE = () => new Date(Date.now() + 30 * MS_PER_DAY);
const PAST_TIME = () => new Date(Date.now() - 2 * MS_PER_DAY);
const FUTURE_TIME = () => new Date(Date.now() + 2 * MS_PER_DAY);
const EVENT_BASE = new Date('2026-01-01T00:00:00.000Z');

/** Exact keys of one earning item, sorted. */
const ITEM_KEYS = [
  'campaignTitle',
  'currency',
  'currentViewCount',
  'events',
  'lastCheckedAt',
  'nextMilestone',
  'recorded',
  'slotAmount',
  'slotId',
  'status',
  'trackingEndsAt',
  'viewTarget',
].sort();

/** Exact keys of one earning event, sorted. */
const EVENT_KEYS = [
  'amount',
  'currency',
  'id',
  'payoutStatus',
  'recordedAt',
  'tier',
].sort();

/** Every slot status that is not IN_PROGRESS. */
const OTHER_STATUSES: readonly SlotStatus[] = [
  SlotStatus.INVITED,
  SlotStatus.ACCEPTED,
  SlotStatus.CONTENT_SUBMITTED,
  SlotStatus.CONTENT_APPROVED,
  SlotStatus.COMPLETED,
  SlotStatus.DISPUTED,
  SlotStatus.CANCELLED,
  SlotStatus.DECLINED,
  SlotStatus.EXPIRED,
  SlotStatus.CLOSED,
];

/** Descending order for cuid strings, which all have the same length. */
function byIdDescending(left: string, right: string): number {
  if (left < right) return 1;
  if (left > right) return -1;
  return 0;
}

function byIdAscending(left: string, right: string): number {
  if (left < right) return -1;
  if (left > right) return 1;
  return 0;
}

describeDb('lib/creator/earnings', () => {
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
        `[creator/earnings] RUN_DB_TESTS=1 but database is unreachable: ${String(err)}`,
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
        clerkId: `clerk_test_earnings_${suffix}`,
        email: `${suffix}@example.com`,
      },
      select: { id: true },
    });
  }

  async function createCreatorFor(
    userId: string,
    deletedAt: Date | null = null,
  ): Promise<string> {
    const creator = await prisma.creator.create({
      data: { userId, deletedAt },
      select: { id: true },
    });
    return creator.id;
  }

  async function createOrganization() {
    return prisma.organization.create({
      data: { name: `Org ${randomUUID()}` },
      select: { id: true },
    });
  }

  async function createCampaign(
    organizationId: string,
    overrides: {
      status?: CampaignStatus;
      deletedAt?: Date | null;
      currency?: string;
      title?: string;
    } = {},
  ): Promise<{ id: string; title: string }> {
    const title = overrides.title ?? `Campaign ${randomUUID()}`;
    const campaign = await prisma.campaign.create({
      data: {
        organizationId,
        title,
        totalBudget: '1000.00',
        currency: overrides.currency ?? 'INR',
        status: overrides.status ?? CampaignStatus.ACTIVE,
        submissionDeadline: FUTURE_DEADLINE(),
        deletedAt: overrides.deletedAt ?? null,
      },
      select: { id: true },
    });
    return { id: campaign.id, title };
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
      campaignTitle?: string;
      slotStatus?: SlotStatus;
      slotDeletedAt?: Date | null;
      updatedAt?: Date;
      escrowAmount?: string;
      paidToDate?: string;
      viewTarget?: number | null;
      currentViewCount?: number | null;
      lastViewCheckAt?: Date | null;
      settlementEndsAt?: Date | null;
    } = {},
  ): Promise<{ campaignId: string; campaignTitle: string; slotId: string }> {
    const campaign = await createCampaign(organizationId, {
      status: overrides.campaignStatus ?? CampaignStatus.ACTIVE,
      deletedAt: overrides.campaignDeletedAt ?? null,
      currency: overrides.campaignCurrency,
      title: overrides.campaignTitle,
    });
    const status = overrides.slotStatus ?? SlotStatus.IN_PROGRESS;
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
        campaignId: campaign.id,
        creatorId,
        status,
        ...statusFields,
        escrowAmount: overrides.escrowAmount ?? '1000.00',
        paidToDate: overrides.paidToDate ?? '50.00',
        viewTarget:
          overrides.viewTarget === undefined ? 1000 : overrides.viewTarget,
        metric: 'engagedViews',
        currentViewCount: overrides.currentViewCount ?? null,
        lastViewCheckAt: overrides.lastViewCheckAt ?? null,
        settlementEndsAt: overrides.settlementEndsAt ?? null,
        updatedAt: overrides.updatedAt,
        deletedAt: overrides.slotDeletedAt ?? null,
      },
      select: { id: true },
    });
    return {
      campaignId: campaign.id,
      campaignTitle: campaign.title,
      slotId: slot.id,
    };
  }

  /**
   * One PayoutEvent row. BASELINE carries no analytics fields; every other
   * tier must carry all three, as the database CHECK requires.
   */
  async function addEvent(
    slotId: string,
    options: {
      tier: MilestoneTier;
      id?: string;
      amount?: string;
      currency?: string;
      createdAt?: Date;
      payoutStatus?: DisbursementStatus;
    },
  ): Promise<{ id: string }> {
    const triggerFields =
      options.tier === MilestoneTier.BASELINE
        ? { billableViews: null, billableMetric: null, thresholdViews: null }
        : {
            billableViews: 500,
            billableMetric: 'engagedViews',
            thresholdViews: 400,
          };
    return prisma.payoutEvent.create({
      data: {
        id: options.id,
        slotId,
        tier: options.tier,
        amount: options.amount ?? '20.00',
        currency: options.currency ?? 'INR',
        ...triggerFields,
        settlementJson: { kind: 'creator earnings fixture' },
        disbursementStatus: options.payoutStatus ?? DisbursementStatus.PENDING,
        createdAt: options.createdAt,
      },
      select: { id: true },
    });
  }

  /** A user with a live creator profile and one organization. */
  async function setupCreator() {
    const user = await createUser();
    const creatorId = await createCreatorFor(user.id);
    const org = await createOrganization();
    return { userId: user.id, creatorId, organizationId: org.id };
  }

  // ---------------------------------------------------------------------------
  // Empty cases
  // ---------------------------------------------------------------------------

  it('returns empty totals, items and hasMore false for a user with no creator profile', async () => {
    const user = await createUser();
    // Another creator's paid slot must not leak to a user with no profile.
    const other = await setupCreator();
    const slot = await createSlot(other.organizationId, other.creatorId, {
      paidToDate: '75.00',
    });
    await addEvent(slot.slotId, { tier: MilestoneTier.BASELINE });

    const result = await listCreatorEarningsForUser(user.id);

    expect(result).toEqual({ totals: [], items: [], hasMore: false });
  });

  it('returns empty totals, items and hasMore false when the creator profile is soft-deleted', async () => {
    const user = await createUser();
    const creatorId = await createCreatorFor(user.id, new Date());
    const org = await createOrganization();
    const slot = await createSlot(org.id, creatorId, { paidToDate: '75.00' });
    await addEvent(slot.slotId, { tier: MilestoneTier.BASELINE });

    const result = await listCreatorEarningsForUser(user.id);

    expect(result).toEqual({ totals: [], items: [], hasMore: false });
  });

  it('returns empty totals, items and hasMore false for a creator with no slots', async () => {
    const caller = await setupCreator();

    const result = await listCreatorEarningsForUser(caller.userId);

    expect(result).toEqual({ totals: [], items: [], hasMore: false });
  });

  // ---------------------------------------------------------------------------
  // Scoping
  // ---------------------------------------------------------------------------

  it('excludes other creators slots from items and totals', async () => {
    const caller = await setupCreator();
    const mine = await createSlot(caller.organizationId, caller.creatorId, {
      paidToDate: '30.00',
    });
    await addEvent(mine.slotId, { tier: MilestoneTier.BASELINE });

    const otherUser = await createUser();
    const otherCreatorId = await createCreatorFor(otherUser.id);
    const otherA = await createSlot(caller.organizationId, otherCreatorId, {
      paidToDate: '900.00',
    });
    await addEvent(otherA.slotId, { tier: MilestoneTier.BASELINE });
    await createSlot(caller.organizationId, otherCreatorId, {
      paidToDate: '900.00',
    });

    const result = await listCreatorEarningsForUser(caller.userId);

    expect(result.items.map((item) => item.slotId)).toEqual([mine.slotId]);
    expect(result.totals).toEqual([{ currency: 'INR', recorded: '30.00' }]);
  });

  it('excludes zero-paid slots and soft-deleted slots, from items and totals', async () => {
    const caller = await setupCreator();
    const paid = await createSlot(caller.organizationId, caller.creatorId, {
      paidToDate: '25.00',
    });
    await addEvent(paid.slotId, { tier: MilestoneTier.BASELINE });

    // Zero paid, even with a ledger event, is not an earning item.
    const zeroPaid = await createSlot(caller.organizationId, caller.creatorId, {
      paidToDate: '0.00',
      campaignCurrency: 'USD',
    });
    await addEvent(zeroPaid.slotId, {
      tier: MilestoneTier.BASELINE,
      currency: 'USD',
    });

    // A soft-deleted slot with money, in another currency, must not count.
    const deleted = await createSlot(caller.organizationId, caller.creatorId, {
      paidToDate: '400.00',
      slotDeletedAt: new Date(),
      campaignCurrency: 'USD',
    });
    await addEvent(deleted.slotId, {
      tier: MilestoneTier.BASELINE,
      currency: 'USD',
    });

    const result = await listCreatorEarningsForUser(caller.userId);

    expect(result.items.map((item) => item.slotId)).toEqual([paid.slotId]);
    expect(result.totals).toEqual([{ currency: 'INR', recorded: '25.00' }]);
  });

  it('still lists a slot whose campaign is soft-deleted', async () => {
    const caller = await setupCreator();
    const slot = await createSlot(caller.organizationId, caller.creatorId, {
      campaignDeletedAt: new Date(),
      campaignTitle: 'Retired campaign',
      paidToDate: '75.00',
    });
    await addEvent(slot.slotId, { tier: MilestoneTier.BASELINE });

    const result = await listCreatorEarningsForUser(caller.userId);

    expect(result.items).toHaveLength(1);
    expect(result.items[0]?.slotId).toBe(slot.slotId);
    expect(result.items[0]?.campaignTitle).toBe('Retired campaign');
    expect(result.totals).toEqual([{ currency: 'INR', recorded: '75.00' }]);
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

    const result = await listCreatorEarningsForUser(caller.userId);

    expect(result.items.map((item) => item.slotId)).toEqual([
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

    const result = await listCreatorEarningsForUser(caller.userId);

    expect(created).toHaveLength(3);
    expect(result.items.map((item) => item.slotId)).toEqual(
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

    const result = await listCreatorEarningsForUser(caller.userId, 2);

    expect(result.hasMore).toBe(true);
    expect(result.items.map((item) => item.slotId)).toEqual(expected.slice(0, 2));
  });

  it('reports hasMore false when every slot fits on the page', async () => {
    const caller = await setupCreator();
    await createSlot(caller.organizationId, caller.creatorId);
    await createSlot(caller.organizationId, caller.creatorId);

    const result = await listCreatorEarningsForUser(caller.userId, 10);

    expect(result.hasMore).toBe(false);
    expect(result.items).toHaveLength(2);
  });

  it('clamps a limit above the maximum instead of failing', async () => {
    const caller = await setupCreator();
    for (let index = 0; index < MAX_PAGE_SIZE + 1; index += 1) {
      await createSlot(caller.organizationId, caller.creatorId);
    }

    const result = await listCreatorEarningsForUser(caller.userId, 10_000);

    expect(result.items).toHaveLength(MAX_PAGE_SIZE);
    expect(result.hasMore).toBe(true);
  });

  it('falls back to the default page size for a limit below 1 or not an integer', async () => {
    const caller = await setupCreator();
    for (let index = 0; index < DEFAULT_PAGE_SIZE + 1; index += 1) {
      await createSlot(caller.organizationId, caller.creatorId);
    }

    for (const badLimit of [0, -1, 1.5, Number.NaN]) {
      const result = await listCreatorEarningsForUser(caller.userId, badLimit);

      expect(result.items).toHaveLength(DEFAULT_PAGE_SIZE);
      expect(result.hasMore).toBe(true);
    }
  });

  // ---------------------------------------------------------------------------
  // Totals
  // ---------------------------------------------------------------------------

  it('sums totals over every matching slot, not only the page', async () => {
    const caller = await setupCreator();
    const base = Date.now() - 10 * MS_PER_DAY;
    await createSlot(caller.organizationId, caller.creatorId, {
      escrowAmount: '100.00',
      paidToDate: '10.10',
      updatedAt: new Date(base),
    });
    await createSlot(caller.organizationId, caller.creatorId, {
      escrowAmount: '100.00',
      paidToDate: '20.20',
      updatedAt: new Date(base + 60_000),
    });
    await createSlot(caller.organizationId, caller.creatorId, {
      escrowAmount: '100.00',
      paidToDate: '30.30',
      updatedAt: new Date(base + 120_000),
    });

    const result = await listCreatorEarningsForUser(caller.userId, 1);

    expect(result.items).toHaveLength(1);
    expect(result.items[0]?.recorded).toBe('30.30');
    expect(result.hasMore).toBe(true);
    expect(result.totals).toEqual([{ currency: 'INR', recorded: '60.60' }]);
  });

  it('groups totals per currency, sorted by currency, across every page', async () => {
    const caller = await setupCreator();
    const base = Date.now() - 10 * MS_PER_DAY;
    // USD first, INR after: totals must still come out sorted INR, USD.
    await createSlot(caller.organizationId, caller.creatorId, {
      campaignCurrency: 'USD',
      escrowAmount: '100.00',
      paidToDate: '40.10',
      updatedAt: new Date(base),
    });
    await createSlot(caller.organizationId, caller.creatorId, {
      campaignCurrency: 'INR',
      escrowAmount: '200.00',
      paidToDate: '100.10',
      updatedAt: new Date(base + 60_000),
    });
    await createSlot(caller.organizationId, caller.creatorId, {
      campaignCurrency: 'INR',
      escrowAmount: '300.00',
      paidToDate: '200.20',
      updatedAt: new Date(base + 120_000),
    });

    const result = await listCreatorEarningsForUser(caller.userId, 1);

    expect(result.items).toHaveLength(1);
    expect(result.hasMore).toBe(true);
    expect(result.totals).toEqual([
      { currency: 'INR', recorded: '300.30' },
      { currency: 'USD', recorded: '40.10' },
    ]);
  });

  // ---------------------------------------------------------------------------
  // Item and event shape
  // ---------------------------------------------------------------------------

  it('returns exactly the documented keys with 2-decimal money strings and ISO dates', async () => {
    const caller = await setupCreator();
    const lastCheckedAt = new Date('2026-02-01T10:20:30.000Z');
    const trackingEndsAt = FUTURE_TIME();
    const recordedAt = new Date('2026-02-02T08:00:00.000Z');
    const slot = await createSlot(caller.organizationId, caller.creatorId, {
      campaignTitle: 'Earnings key check',
      slotStatus: SlotStatus.IN_PROGRESS,
      escrowAmount: '1000.00',
      paidToDate: '200.00',
      viewTarget: 1000,
      currentViewCount: 4321,
      lastViewCheckAt: lastCheckedAt,
      settlementEndsAt: trackingEndsAt,
    });
    const event = await addEvent(slot.slotId, {
      tier: MilestoneTier.BASELINE,
      amount: '200.00',
      currency: 'INR',
      createdAt: recordedAt,
      payoutStatus: DisbursementStatus.SENT,
    });

    const result = await listCreatorEarningsForUser(caller.userId);

    expect(Object.keys(result).sort()).toEqual(['hasMore', 'items', 'totals']);
    expect(result.hasMore).toBe(false);
    expect(result.items).toHaveLength(1);
    const item = result.items[0];
    if (item === undefined) throw new Error('expected one earning item');

    expect(Object.keys(item).sort()).toEqual(ITEM_KEYS);
    expect(item.slotId).toBe(slot.slotId);
    expect(item.campaignTitle).toBe('Earnings key check');
    expect(item.status).toBe(SlotStatus.IN_PROGRESS);
    expect(item.currency).toBe('INR');
    expect(item.slotAmount).toBe('1000.00');
    expect(typeof item.slotAmount).toBe('string');
    expect(item.recorded).toBe('200.00');
    expect(typeof item.recorded).toBe('string');
    expect(item.currentViewCount).toBe(4321);
    expect(item.viewTarget).toBe(1000);
    expect(item.lastCheckedAt).toBe(lastCheckedAt.toISOString());
    expect(item.trackingEndsAt).toBe(trackingEndsAt.toISOString());
    expect(item.nextMilestone).toEqual({ views: 400, amount: '200.00' });
    expect(Object.keys(item.nextMilestone ?? {}).sort()).toEqual([
      'amount',
      'views',
    ]);

    expect(item.events).toHaveLength(1);
    const eventItem = item.events[0];
    if (eventItem === undefined) {
      throw new Error('expected one earning event');
    }
    expect(Object.keys(eventItem).sort()).toEqual(EVENT_KEYS);
    expect(eventItem.id).toBe(event.id);
    expect(eventItem.tier).toBe(MilestoneTier.BASELINE);
    expect(eventItem.amount).toBe('200.00');
    expect(typeof eventItem.amount).toBe('string');
    expect(eventItem.currency).toBe('INR');
    expect(eventItem.recordedAt).toBe(recordedAt.toISOString());
    expect(eventItem.payoutStatus).toBe(DisbursementStatus.SENT);

    expect(result.totals).toHaveLength(1);
    expect(Object.keys(result.totals[0] ?? {}).sort()).toEqual([
      'currency',
      'recorded',
    ]);
    expect(result.totals[0]).toEqual({ currency: 'INR', recorded: '200.00' });
  });

  it('passes null dates, view counts and view target through as null', async () => {
    const caller = await setupCreator();
    await createSlot(caller.organizationId, caller.creatorId, {
      slotStatus: SlotStatus.IN_PROGRESS,
      currentViewCount: null,
      viewTarget: null,
      lastViewCheckAt: null,
      settlementEndsAt: null,
    });

    const result = await listCreatorEarningsForUser(caller.userId);

    const item = result.items[0];
    if (item === undefined) throw new Error('expected one earning item');
    expect(item.currentViewCount).toBeNull();
    expect(item.viewTarget).toBeNull();
    expect(item.lastCheckedAt).toBeNull();
    expect(item.trackingEndsAt).toBeNull();
    expect(item.nextMilestone).toBeNull();
    expect(item.events).toEqual([]);
  });

  it('orders events by createdAt ascending', async () => {
    const caller = await setupCreator();
    const slot = await createSlot(caller.organizationId, caller.creatorId);
    const t0 = EVENT_BASE.getTime();
    // Created in a scrambled order; the result must be by createdAt.
    await addEvent(slot.slotId, {
      tier: MilestoneTier.BASELINE,
      createdAt: new Date(t0 + 2 * MS_PER_DAY),
    });
    await addEvent(slot.slotId, {
      tier: MilestoneTier.TIER_40,
      createdAt: new Date(t0),
    });
    await addEvent(slot.slotId, {
      tier: MilestoneTier.TIER_70,
      createdAt: new Date(t0 + MS_PER_DAY),
    });

    const result = await listCreatorEarningsForUser(caller.userId);

    const item = result.items[0];
    if (item === undefined) throw new Error('expected one earning item');
    expect(item.events.map((event) => event.tier)).toEqual([
      MilestoneTier.TIER_40,
      MilestoneTier.TIER_70,
      MilestoneTier.BASELINE,
    ]);
  });

  it('breaks a tie on event createdAt by id ascending', async () => {
    const caller = await setupCreator();
    const slot = await createSlot(caller.organizationId, caller.creatorId);
    const sameTime = new Date(EVENT_BASE);
    // Custom ids: the later id is created first, so only orderBy id fixes it.
    await addEvent(slot.slotId, {
      id: 'event_b',
      tier: MilestoneTier.BASELINE,
      createdAt: sameTime,
    });
    await addEvent(slot.slotId, {
      id: 'event_a',
      tier: MilestoneTier.TIER_70,
      createdAt: sameTime,
    });
    const expected = ['event_a', 'event_b'].sort(byIdAscending);

    const result = await listCreatorEarningsForUser(caller.userId);

    const item = result.items[0];
    if (item === undefined) throw new Error('expected one earning item');
    expect(item.events.map((event) => event.id)).toEqual(expected);
  });

  // ---------------------------------------------------------------------------
  // Next milestone
  // ---------------------------------------------------------------------------

  const MILESTONE_CASES: readonly {
    label: string;
    paid: readonly MilestoneTier[];
    expected: { views: number; amount: string } | null;
  }[] = [
    {
      label: 'no paid events',
      paid: [],
      expected: { views: 200, amount: '200.00' },
    },
    {
      label: 'BASELINE only',
      paid: [MilestoneTier.BASELINE],
      expected: { views: 400, amount: '200.00' },
    },
    {
      label: 'BASELINE and TIER_40',
      paid: [MilestoneTier.BASELINE, MilestoneTier.TIER_40],
      expected: { views: 700, amount: '300.00' },
    },
    {
      label: 'BASELINE, TIER_40 and TIER_70',
      paid: [
        MilestoneTier.BASELINE,
        MilestoneTier.TIER_40,
        MilestoneTier.TIER_70,
      ],
      expected: { views: 1000, amount: '300.00' },
    },
    {
      label: 'all four tiers paid',
      paid: [
        MilestoneTier.BASELINE,
        MilestoneTier.TIER_40,
        MilestoneTier.TIER_70,
        MilestoneTier.TIER_100,
      ],
      expected: null,
    },
  ];

  it.each(MILESTONE_CASES)(
    'returns the next milestone for $label',
    async (testCase) => {
      const caller = await setupCreator();
      const slot = await createSlot(caller.organizationId, caller.creatorId, {
        slotStatus: SlotStatus.IN_PROGRESS,
        escrowAmount: '1000.00',
        paidToDate: '100.00',
        viewTarget: 1000,
        settlementEndsAt: null,
      });
      for (const tier of testCase.paid) {
        await addEvent(slot.slotId, { tier });
      }

      const result = await listCreatorEarningsForUser(caller.userId);

      expect(result.items[0]?.nextMilestone).toEqual(testCase.expected);
    },
  );

  it('picks the first unpaid tier in TIER_ORDER even when a later tier is paid', async () => {
    const caller = await setupCreator();
    const slot = await createSlot(caller.organizationId, caller.creatorId, {
      slotStatus: SlotStatus.IN_PROGRESS,
      escrowAmount: '1000.00',
      paidToDate: '100.00',
      viewTarget: 1000,
    });
    await addEvent(slot.slotId, { tier: MilestoneTier.BASELINE });
    await addEvent(slot.slotId, { tier: MilestoneTier.TIER_70 });

    const result = await listCreatorEarningsForUser(caller.userId);

    expect(result.items[0]?.nextMilestone).toEqual({
      views: 400,
      amount: '200.00',
    });
  });

  it('uses exact tier arithmetic for an odd escrow amount', async () => {
    const caller = await setupCreator();
    const firstSlot = await createSlot(caller.organizationId, caller.creatorId, {
      slotStatus: SlotStatus.IN_PROGRESS,
      escrowAmount: '100.03',
      paidToDate: '20.00',
      viewTarget: 1000,
    });
    await addEvent(firstSlot.slotId, {
      tier: MilestoneTier.BASELINE,
      amount: '20.00',
    });

    const secondSlot = await createSlot(
      caller.organizationId,
      caller.creatorId,
      {
        slotStatus: SlotStatus.IN_PROGRESS,
        escrowAmount: '100.03',
        paidToDate: '70.00',
        viewTarget: 1000,
      },
    );
    await addEvent(secondSlot.slotId, {
      tier: MilestoneTier.BASELINE,
      amount: '20.00',
    });
    await addEvent(secondSlot.slotId, {
      tier: MilestoneTier.TIER_40,
      amount: '20.01',
    });
    await addEvent(secondSlot.slotId, {
      tier: MilestoneTier.TIER_70,
      amount: '30.01',
    });

    const result = await listCreatorEarningsForUser(caller.userId);

    const byId = new Map(result.items.map((item) => [item.slotId, item]));
    expect(byId.get(firstSlot.slotId)?.nextMilestone).toEqual({
      views: 400,
      amount: '20.01',
    });
    expect(byId.get(secondSlot.slotId)?.nextMilestone).toEqual({
      views: 1000,
      amount: '30.01',
    });
  });

  it('returns nextMilestone null for every status other than IN_PROGRESS', async () => {
    const caller = await setupCreator();
    const created: string[] = [];
    for (const status of OTHER_STATUSES) {
      const slot = await createSlot(caller.organizationId, caller.creatorId, {
        slotStatus: status,
        settlementEndsAt: null,
      });
      await addEvent(slot.slotId, { tier: MilestoneTier.BASELINE });
      created.push(slot.slotId);
    }

    const result = await listCreatorEarningsForUser(caller.userId);

    expect(result.items).toHaveLength(OTHER_STATUSES.length);
    expect(result.items.map((item) => item.slotId).sort()).toEqual(
      [...created].sort(),
    );
    for (const item of result.items) {
      expect(item.nextMilestone).toBeNull();
    }
  });

  it('returns nextMilestone null when the tracking window has ended', async () => {
    const caller = await setupCreator();
    const endsAt = PAST_TIME();
    const slot = await createSlot(caller.organizationId, caller.creatorId, {
      slotStatus: SlotStatus.IN_PROGRESS,
      settlementEndsAt: endsAt,
    });
    await addEvent(slot.slotId, { tier: MilestoneTier.BASELINE });

    const result = await listCreatorEarningsForUser(caller.userId);

    expect(result.items[0]?.trackingEndsAt).toBe(endsAt.toISOString());
    expect(result.items[0]?.nextMilestone).toBeNull();
  });

  it('returns a next milestone while the tracking window is still open', async () => {
    const caller = await setupCreator();
    const endsAt = FUTURE_TIME();
    const slot = await createSlot(caller.organizationId, caller.creatorId, {
      slotStatus: SlotStatus.IN_PROGRESS,
      settlementEndsAt: endsAt,
    });
    await addEvent(slot.slotId, { tier: MilestoneTier.BASELINE });

    const result = await listCreatorEarningsForUser(caller.userId);

    expect(result.items[0]?.trackingEndsAt).toBe(endsAt.toISOString());
    expect(result.items[0]?.nextMilestone).toEqual({
      views: 400,
      amount: '200.00',
    });
  });

  // ---------------------------------------------------------------------------
  // Read only
  // ---------------------------------------------------------------------------

  it('does not change any slot or payout event row', async () => {
    const caller = await setupCreator();
    const slot = await createSlot(caller.organizationId, caller.creatorId, {
      slotStatus: SlotStatus.IN_PROGRESS,
      updatedAt: new Date(Date.now() - 5 * MS_PER_DAY),
    });
    await addEvent(slot.slotId, {
      tier: MilestoneTier.BASELINE,
      createdAt: EVENT_BASE,
    });

    const snapshot = async () => ({
      slots: await prisma.campaignCreatorSlot.findMany({
        orderBy: { id: 'asc' },
      }),
      events: await prisma.payoutEvent.findMany({ orderBy: { id: 'asc' } }),
    });

    const before = await snapshot();
    expect(before.slots).toHaveLength(1);
    expect(before.events).toHaveLength(1);

    const result = await listCreatorEarningsForUser(caller.userId);
    expect(result.items).toHaveLength(1);

    const after = await snapshot();
    expect(after).toEqual(before);
  });
});
