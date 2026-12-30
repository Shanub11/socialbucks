// apps/web/src/lib/creator/earnings.ts
//
// Server-only, read-only data access for the creator earnings screen.
//
// This module only reads. PayoutEvent is an append-only ledger and nothing
// here writes to any table.
//
// `userId` is the INTERNAL user id, not the Clerk id. Ownership is resolved
// through getCreatorIdForUser. Errors propagate: the page has an error
// boundary, and a half-decoded earnings list would show wrong money.
//
// Selects are narrow: never the creator id, social account ids, content ids,
// platform, dispute fields or any token column. Money leaves as a 2-decimal
// string, never as a number. Dates leave as ISO strings or null.

import { SlotStatus, prisma } from '@repo/database';
import type { DisbursementStatus, MilestoneTier, Prisma } from '@repo/database';

import { DEFAULT_PAGE_SIZE, MAX_PAGE_SIZE } from '@/lib/orgs/constants';
import {
  TIER_ORDER,
  computeNewTiers,
  getTierThreshold,
} from '@/lib/settlement/tiers';
import { getCreatorIdForUser } from '@/lib/slots/creator-access';

/** One ledger release for a slot, as the earnings screen renders it. */
export type EarningEvent = {
  id: string;
  tier: MilestoneTier;
  amount: string;
  currency: string;
  recordedAt: string;
  payoutStatus: DisbursementStatus;
};

/** One slot with recorded earnings, as the earnings screen renders it. */
export type EarningItem = {
  slotId: string;
  campaignTitle: string;
  status: SlotStatus;
  currency: string;
  slotAmount: string;
  recorded: string;
  currentViewCount: number | null;
  viewTarget: number | null;
  lastCheckedAt: string | null;
  trackingEndsAt: string | null;
  nextMilestone: { views: number; amount: string } | null;
  events: EarningEvent[];
};

/** One page of earnings, plus the per-currency totals over every matching slot. */
export type CreatorEarnings = {
  totals: { currency: string; recorded: string }[];
  items: EarningItem[];
  hasMore: boolean;
};

/**
 * A usable page size from an untrusted number, with the same rule as
 * resolveLimit in ./slots (kept local because slots.ts does not export it):
 * a non-integer or a value below 1 falls back to the default, anything above
 * the maximum is clamped.
 */
function resolveLimit(limit: number | undefined): number {
  if (limit === undefined || !Number.isInteger(limit) || limit < 1) {
    return DEFAULT_PAGE_SIZE;
  }
  return Math.min(limit, MAX_PAGE_SIZE);
}

/**
 * The next unpaid milestone for one slot, or null.
 *
 * Only an IN_PROGRESS slot with a positive view target and open tracking (a
 * null settlementEndsAt or one after `now`) can earn another milestone. The
 * paid tiers come from the slot's ledger events. The next tier is the first in
 * TIER_ORDER that is not paid; its threshold is the view count that crosses
 * it, and the amount is what computeNewTiers releases at that view count.
 */
function nextMilestoneFor(
  slot: {
    status: SlotStatus;
    escrowAmount: Prisma.Decimal;
    viewTarget: number | null;
    settlementEndsAt: Date | null;
    events: readonly { tier: MilestoneTier }[];
  },
  now: Date,
): { views: number; amount: string } | null {
  if (slot.status !== SlotStatus.IN_PROGRESS) return null;
  if (slot.viewTarget === null || slot.viewTarget <= 0) return null;
  if (
    slot.settlementEndsAt !== null &&
    slot.settlementEndsAt.getTime() <= now.getTime()
  ) {
    return null;
  }

  const paid = new Set<MilestoneTier>(slot.events.map((event) => event.tier));
  const nextTier = TIER_ORDER.find((tier) => !paid.has(tier));
  if (nextTier === undefined) return null;

  const views = getTierThreshold(nextTier, slot.viewTarget);
  const [next] = computeNewTiers(slot.escrowAmount, slot.viewTarget, views, paid);
  if (next === undefined) return null;

  return { views, amount: next.amount.toFixed(2) };
}

/**
 * This creator's earning slots, newest updated first, with the per-currency
 * totals over every matching slot.
 *
 * A matching slot is this creator's, not soft-deleted, and has paidToDate
 * above zero. A slot of a soft-deleted campaign is still listed: it is the
 * creator's earnings history. `totals` sums every matching slot, not only the
 * page, and mirrors the dashboard "Total earned" query.
 *
 * A user with no live creator profile has no totals, no items and hasMore
 * false.
 */
export async function listCreatorEarningsForUser(
  userId: string,
  limit?: number,
): Promise<CreatorEarnings> {
  const creatorId = await getCreatorIdForUser(userId);
  if (creatorId === null) {
    return { totals: [], items: [], hasMore: false };
  }

  const pageSize = resolveLimit(limit);
  // One clock for the whole call, so every nextMilestone uses the same "now".
  const now = new Date();

  const [rows, currencies] = await Promise.all([
    prisma.campaignCreatorSlot.findMany({
      where: {
        creatorId,
        deletedAt: null,
        paidToDate: { gt: 0 },
      },
      orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }],
      take: pageSize + 1,
      select: {
        id: true,
        status: true,
        escrowAmount: true,
        paidToDate: true,
        currentViewCount: true,
        viewTarget: true,
        lastViewCheckAt: true,
        settlementEndsAt: true,
        campaign: { select: { title: true, currency: true } },
        payoutEvents: {
          orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
          select: {
            id: true,
            tier: true,
            amount: true,
            currency: true,
            createdAt: true,
            disbursementStatus: true,
          },
        },
      },
    }),
    prisma.campaign.findMany({
      where: {
        slots: {
          some: {
            creatorId,
            deletedAt: null,
            paidToDate: { gt: 0 },
          },
        },
      },
      select: { currency: true },
      distinct: ['currency'],
    }),
  ]);

  const hasMore = rows.length > pageSize;
  const page = hasMore ? rows.slice(0, pageSize) : rows;

  const items: EarningItem[] = page.map((row) => ({
    slotId: row.id,
    campaignTitle: row.campaign.title,
    status: row.status,
    currency: row.campaign.currency,
    slotAmount: row.escrowAmount.toFixed(2),
    recorded: row.paidToDate.toFixed(2),
    currentViewCount: row.currentViewCount,
    viewTarget: row.viewTarget,
    lastCheckedAt:
      row.lastViewCheckAt === null ? null : row.lastViewCheckAt.toISOString(),
    trackingEndsAt:
      row.settlementEndsAt === null
        ? null
        : row.settlementEndsAt.toISOString(),
    nextMilestone: nextMilestoneFor(
      {
        status: row.status,
        escrowAmount: row.escrowAmount,
        viewTarget: row.viewTarget,
        settlementEndsAt: row.settlementEndsAt,
        events: row.payoutEvents,
      },
      now,
    ),
    events: row.payoutEvents.map((event) => ({
      id: event.id,
      tier: event.tier,
      amount: event.amount.toFixed(2),
      currency: event.currency,
      recordedAt: event.createdAt.toISOString(),
      payoutStatus: event.disbursementStatus,
    })),
  }));

  // Totals cover ALL matching slots, not only this page, one sum per campaign
  // currency, sorted by currency. This mirrors the dashboard "Total earned"
  // query so both screens show the same number.
  const totals = await Promise.all(
    currencies
      .map((campaign) => campaign.currency)
      .sort((left, right) => left.localeCompare(right))
      .map(async (currency) => {
        const sum = await prisma.campaignCreatorSlot.aggregate({
          _sum: { paidToDate: true },
          where: {
            creatorId,
            deletedAt: null,
            paidToDate: { gt: 0 },
            campaign: { currency },
          },
        });
        const recorded =
          sum._sum.paidToDate === null ? '0.00' : sum._sum.paidToDate.toFixed(2);
        return { currency, recorded };
      }),
  );

  return { totals, items, hasMore };
}
