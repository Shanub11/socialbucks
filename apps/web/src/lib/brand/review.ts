// apps/web/src/lib/brand/review.ts
//
// Server-only data access for the brand review screen: the reviewed slots of
// one campaign, with the safe content link, the money summary and the three
// action flags.
//
// Authorisation and campaign loading go through getBrandCampaign, so a
// non-member, a soft-deleted organization, a campaign of another organization
// and a soft-deleted campaign all return its { ok: false } as is.
//
// The slot select is narrow: it never selects the creator's email, the
// creator's user id or the creator id. Money leaves as a 2-decimal string,
// never as a number. The reason fields are shown only in the status they
// belong to, and the flags only mirror the route rules; the API still
// authorises every action.

import {
  CampaignStatus,
  SlotStatus,
  SocialPlatform,
  prisma,
} from '@repo/database';

import { displayHandle } from '@/lib/creator/format';
import { safeContentHref } from '@/lib/creator/submit-state';
import { MAX_SLOTS_PER_CAMPAIGN } from '@/lib/invites/constants';
import { baselineAmount } from '@/lib/settlement/tiers';

import { getBrandCampaign } from './campaigns';

/** One slot as the brand review screen renders it. */
export type BrandReview = {
  slotId: string;
  status: SlotStatus;
  channelName: string;
  contentHref: string | null;
  submittedAt: string | null;
  settlementEndsAt: string | null;
  currentViewCount: number | null;
  viewTarget: number | null;
  escrowAmount: string;
  baselineAmount: string;
  recordedToDate: string;
  rejectionReason: string | null;
  disputeReason: string | null;
  canApprove: boolean;
  canReject: boolean;
  canDispute: boolean;
};

/** Slot statuses that are always listed on the review screen. */
const REVIEWED_STATUSES: readonly SlotStatus[] = [
  SlotStatus.CONTENT_SUBMITTED,
  SlotStatus.CONTENT_APPROVED,
  SlotStatus.IN_PROGRESS,
  SlotStatus.COMPLETED,
  SlotStatus.DISPUTED,
  SlotStatus.CLOSED,
];

/**
 * The reviewed slots of one live campaign, newest submission first, with the
 * approve, reject and dispute flags.
 *
 * `userId` is the INTERNAL user id, not the Clerk id. Any member (including
 * MEMBER) may read; for a MEMBER all three flags are false. Errors propagate.
 */
export async function listBrandReviews(
  userId: string,
  orgId: string,
  campaignId: string,
): Promise<{ ok: false } | { ok: true; items: BrandReview[] }> {
  const loaded = await getBrandCampaign(userId, orgId, campaignId);
  if (!loaded.ok) return { ok: false };

  const { campaign } = loaded;
  const canManage = loaded.org.canManage;
  const campaignActive = campaign.status === CampaignStatus.ACTIVE;

  const rows = await prisma.campaignCreatorSlot.findMany({
    where: {
      campaignId: campaign.id,
      deletedAt: null,
      OR: [
        { status: { in: [...REVIEWED_STATUSES] } },
        { status: SlotStatus.ACCEPTED, rejectedAt: { not: null } },
      ],
    },
    orderBy: [{ submittedAt: 'desc' }, { id: 'desc' }],
    take: MAX_SLOTS_PER_CAMPAIGN,
    select: {
      id: true,
      status: true,
      escrowAmount: true,
      paidToDate: true,
      contentUrl: true,
      submittedAt: true,
      settlementEndsAt: true,
      currentViewCount: true,
      viewTarget: true,
      platform: true,
      rejectionReason: true,
      disputeReason: true,
      creator: {
        select: {
          socialAccounts: {
            where: { platform: SocialPlatform.YOUTUBE, revokedAt: null },
            select: { handle: true, displayName: true },
          },
        },
      },
    },
  });

  const items: BrandReview[] = rows.map((row) => {
    const youtube = row.creator.socialAccounts.at(0);
    const canReject =
      canManage &&
      row.status === SlotStatus.CONTENT_SUBMITTED &&
      campaignActive;
    const canApprove =
      canReject &&
      row.platform === SocialPlatform.YOUTUBE &&
      row.viewTarget !== null &&
      row.viewTarget > 0;
    const canDispute =
      canManage && row.status === SlotStatus.IN_PROGRESS;

    return {
      slotId: row.id,
      status: row.status,
      channelName: displayHandle(
        youtube?.handle ?? null,
        youtube?.displayName ?? null,
        'Creator',
      ),
      contentHref:
        row.contentUrl === null ? null : safeContentHref(row.contentUrl),
      submittedAt:
        row.submittedAt === null ? null : row.submittedAt.toISOString(),
      settlementEndsAt:
        row.settlementEndsAt === null
          ? null
          : row.settlementEndsAt.toISOString(),
      currentViewCount: row.currentViewCount,
      viewTarget: row.viewTarget,
      escrowAmount: row.escrowAmount.toFixed(2),
      baselineAmount: baselineAmount(row.escrowAmount).toFixed(2),
      recordedToDate: row.paidToDate.toFixed(2),
      rejectionReason:
        row.status === SlotStatus.ACCEPTED ? row.rejectionReason : null,
      disputeReason:
        row.status === SlotStatus.DISPUTED ? row.disputeReason : null,
      canApprove,
      canReject,
      canDispute,
    };
  });

  return { ok: true, items };
}
