// apps/web/src/lib/creator/slots.ts
//
// Server-only data access for the creator Campaigns page.
//
// The page shows one card per slot the creator has ever engaged with. The
// select is deliberately narrow: never the creator id, social account ids,
// content ids, platform, paid amounts, view counts, review dates, dispute
// fields or any token column.
//
// The submit block is decided by the same rule the submit route enforces, so
// the button state on the page matches what would happen on submit.

import {
  CampaignStatus,
  SocialPlatform,
  SlotStatus,
  prisma,
} from '@repo/database';

import { DEFAULT_PAGE_SIZE, MAX_PAGE_SIZE } from '@/lib/orgs/constants';
import { getCreatorIdForUser } from '@/lib/slots/creator-access';

import { resolveSubmitBlock, type SubmitBlock } from './slot-view';

/** The slot statuses the creator's Campaigns page shows, in no order. */
export const CREATOR_CAMPAIGN_STATUSES: readonly SlotStatus[] = [
  SlotStatus.ACCEPTED,
  SlotStatus.CONTENT_SUBMITTED,
  SlotStatus.CONTENT_APPROVED,
  SlotStatus.IN_PROGRESS,
  SlotStatus.COMPLETED,
  SlotStatus.DISPUTED,
  SlotStatus.CANCELLED,
  SlotStatus.CLOSED,
];

/** One slot as the page renders it. Every date is an ISO string. */
export type SlotCard = {
  id: string;
  status: SlotStatus;
  campaignTitle: string;
  organizationName: string;
  escrowAmount: string;
  currency: string;
  viewTarget: number | null;
  metric: string | null;
  acceptedAt: string | null;
  submissionDeadline: string | null;
  contentUrl: string | null;
  submittedAt: string | null;
  rejectedAt: string | null;
  rejectionReason: string | null;
  submitBlock: SubmitBlock | null;
};

/** One page of the creator's slots, plus what the page needs to warn about. */
export type CreatorSlots = {
  items: SlotCard[];
  hasMore: boolean;
  /**
   * ACCEPTED slots the creator can submit right now (the same rules as
   * submitBlock being null), not limited by the page size; a missing deadline
   * is excluded because null is never greater than now, which matches the
   * submit route.
   */
  awaitingSubmissionCount: number;
  hasYouTubeAccount: boolean;
};

/**
 * A usable page size from an untrusted number: a non-integer or a value below
 * 1 falls back to the default, anything above the maximum is clamped.
 */
function resolveLimit(limit: number | undefined): number {
  if (limit === undefined || !Number.isInteger(limit) || limit < 1) {
    return DEFAULT_PAGE_SIZE;
  }
  return Math.min(limit, MAX_PAGE_SIZE);
}

/**
 * The caller's slots for the Campaigns page, newest updated first.
 *
 * `userId` is the INTERNAL user id, not the Clerk id. A user with no creator
 * profile has no slots, no awaiting count and no YouTube account.
 *
 * Errors propagate: the page has an error boundary, and a half-decoded slot
 * list would show wrong terms.
 */
export async function listCreatorSlotsForUser(
  userId: string,
  limit?: number,
): Promise<CreatorSlots> {
  const creatorId = await getCreatorIdForUser(userId);
  if (creatorId === null) {
    return {
      items: [],
      hasMore: false,
      awaitingSubmissionCount: 0,
      hasYouTubeAccount: false,
    };
  }

  const pageSize = resolveLimit(limit);
  // One clock for the whole call, so the submit block and the rendered dates
  // cannot disagree inside a single request.
  const now = new Date();

  const rows = await prisma.campaignCreatorSlot.findMany({
    where: {
      creatorId,
      deletedAt: null,
      status: { in: [...CREATOR_CAMPAIGN_STATUSES] },
    },
    orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }],
    take: pageSize + 1,
    select: {
      id: true,
      status: true,
      escrowAmount: true,
      viewTarget: true,
      metric: true,
      acceptedAt: true,
      contentUrl: true,
      submittedAt: true,
      rejectedAt: true,
      rejectionReason: true,
      campaign: {
        select: {
          title: true,
          status: true,
          deletedAt: true,
          submissionDeadline: true,
          currency: true,
          organization: { select: { name: true, deletedAt: true } },
        },
      },
    },
  });

  const hasMore = rows.length > pageSize;
  const page = hasMore ? rows.slice(0, pageSize) : rows;

  const items: SlotCard[] = [];
  for (const row of page) {
    items.push({
      id: row.id,
      status: row.status,
      campaignTitle: row.campaign.title,
      organizationName: row.campaign.organization.name,
      escrowAmount: row.escrowAmount.toFixed(2),
      currency: row.campaign.currency,
      viewTarget: row.viewTarget,
      metric: row.metric,
      acceptedAt: row.acceptedAt === null ? null : row.acceptedAt.toISOString(),
      submissionDeadline:
        row.campaign.submissionDeadline === null
          ? null
          : row.campaign.submissionDeadline.toISOString(),
      contentUrl: row.contentUrl,
      submittedAt:
        row.submittedAt === null ? null : row.submittedAt.toISOString(),
      rejectedAt: row.rejectedAt === null ? null : row.rejectedAt.toISOString(),
      rejectionReason: row.rejectionReason,
      submitBlock: resolveSubmitBlock(
        {
          status: row.status,
          campaignStatus: row.campaign.status,
          campaignDeleted: row.campaign.deletedAt !== null,
          organizationDeleted:
            row.campaign.organization.deletedAt !== null,
          submissionDeadline: row.campaign.submissionDeadline,
        },
        now,
      ),
    });
  }

  // Separate count of ACCEPTED slots the creator can submit right now (the
  // same rules as submitBlock being null), not limited by the page size; a
  // missing deadline is excluded because null is never greater than now,
  // which matches the submit route.
  const awaitingSubmissionCount = await prisma.campaignCreatorSlot.count({
    where: {
      creatorId,
      deletedAt: null,
      status: SlotStatus.ACCEPTED,
      campaign: {
        is: {
          status: CampaignStatus.ACTIVE,
          deletedAt: null,
          submissionDeadline: { gt: now },
          organization: { is: { deletedAt: null } },
        },
      },
    },
  });

  // The same rule the submit route enforces, so the notice on the page matches
  // what would happen if the creator submitted.
  const youtubeAccount = await prisma.socialAccount.findFirst({
    where: { creatorId, platform: SocialPlatform.YOUTUBE, revokedAt: null },
    select: { id: true },
  });

  return {
    items,
    hasMore,
    awaitingSubmissionCount,
    hasYouTubeAccount: youtubeAccount !== null,
  };
}
