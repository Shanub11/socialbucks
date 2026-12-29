// apps/web/src/lib/brand/slots.ts
//
// Server-only data access for the brand invite screen: the slots of one
// campaign, the remaining budget, the invite precondition block and the invite
// limits.
//
// Authorisation and campaign loading go through getBrandCampaign, so a
// non-member, a soft-deleted organization, a campaign of another organization
// and a soft-deleted campaign all return its { ok: false } as is.
//
// The slot select is narrow: it never selects the creator's email, the
// creator's user id or the creator id. Money leaves as a 2-decimal string,
// never as a number.

import {
  CampaignStatus,
  Prisma,
  SlotStatus,
  SocialPlatform,
  prisma,
} from '@repo/database';

import { displayHandle } from '@/lib/creator/format';
import {
  FREED_ESCROW_STATUSES,
  MAX_SLOTS_PER_CAMPAIGN,
  MAX_VIEW_TARGET,
  MIN_SLOT_ESCROW,
  MIN_VIEW_TARGET,
} from '@/lib/invites/constants';
import { fromMinorUnits, toMinorUnits } from '@/lib/settlement/money';
import { CANCELLABLE_SLOT_STATUSES } from '@/lib/slots/constants';

import { getBrandCampaign } from './campaigns';

/** One slot as the brand invite screen renders it. */
export type BrandSlot = {
  id: string;
  status: SlotStatus;
  channelName: string;
  escrowAmount: string;
  viewTarget: number | null;
  invitedAt: string;
  inviteExpiresAt: string | null;
  inviteExpired: boolean;
  canCancel: boolean;
};

/** Why a new invite cannot be sent now, first failing rule first. */
export type InviteBlock =
  | 'CAMPAIGN_NOT_ACTIVE'
  | 'SUBMISSION_DEADLINE_PASSED'
  | 'SLOT_LIMIT_REACHED'
  | 'BUDGET_TOO_LOW';

/** The limits the invite form validates against. */
export type InviteLimits = {
  minEscrow: string;
  minViewTarget: number;
  maxViewTarget: number;
};

export type BrandSlotList =
  | { ok: false }
  | {
      ok: true;
      canManage: boolean;
      items: BrandSlot[];
      remainingBudget: string;
      inviteBlock: InviteBlock | null;
      limits: InviteLimits;
    };

/** The minimum escrow in bigint minor units, computed once at module load. */
const MIN_SLOT_ESCROW_MINOR = toMinorUnits(new Prisma.Decimal(MIN_SLOT_ESCROW));

function isCancellable(status: SlotStatus): boolean {
  return CANCELLABLE_SLOT_STATUSES.some((candidate) => candidate === status);
}

/**
 * The slots of one live campaign, newest invite first, plus the remaining
 * budget, the invite block and the invite limits.
 *
 * `userId` is the INTERNAL user id, not the Clerk id. Any member (including
 * MEMBER) may read; canManage and canCancel are false for a MEMBER. Errors
 * propagate.
 */
export async function listBrandSlots(
  userId: string,
  orgId: string,
  campaignId: string,
  now: Date,
): Promise<BrandSlotList> {
  const loaded = await getBrandCampaign(userId, orgId, campaignId);
  if (!loaded.ok) return { ok: false };

  const { campaign } = loaded;
  const canManage = loaded.org.canManage;

  const rows = await prisma.campaignCreatorSlot.findMany({
    where: { campaignId: campaign.id, deletedAt: null },
    orderBy: [{ invitedAt: 'desc' }, { id: 'desc' }],
    take: MAX_SLOTS_PER_CAMPAIGN,
    select: {
      id: true,
      status: true,
      escrowAmount: true,
      viewTarget: true,
      invitedAt: true,
      inviteExpiresAt: true,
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

  const items: BrandSlot[] = rows.map((row) => {
    const youtube = row.creator.socialAccounts.at(0);
    return {
      id: row.id,
      status: row.status,
      channelName: displayHandle(
        youtube?.handle ?? null,
        youtube?.displayName ?? null,
        'Creator',
      ),
      escrowAmount: row.escrowAmount.toFixed(2),
      viewTarget: row.viewTarget,
      invitedAt: row.invitedAt.toISOString(),
      inviteExpiresAt:
        row.inviteExpiresAt === null
          ? null
          : row.inviteExpiresAt.toISOString(),
      inviteExpired:
        row.status === SlotStatus.INVITED &&
        row.inviteExpiresAt !== null &&
        row.inviteExpiresAt.getTime() <= now.getTime(),
      canCancel: canManage && isCancellable(row.status),
    };
  });

  // Committed escrow: every slot of the campaign except the freed statuses,
  // soft-deleted slots included. Same rule as createInvite.
  const agg = await prisma.campaignCreatorSlot.aggregate({
    _sum: { escrowAmount: true },
    where: {
      campaignId: campaign.id,
      status: { notIn: [...FREED_ESCROW_STATUSES] },
    },
  });
  const committedMinor =
    agg._sum.escrowAmount === null
      ? 0n
      : toMinorUnits(agg._sum.escrowAmount);
  const totalMinor = toMinorUnits(new Prisma.Decimal(campaign.totalBudget));
  const remainingMinor =
    totalMinor > committedMinor ? totalMinor - committedMinor : 0n;
  const remainingBudget = fromMinorUnits(remainingMinor).toFixed(2);

  // First match wins, in the same order as createInvite.
  let inviteBlock: InviteBlock | null = null;
  if (campaign.status !== CampaignStatus.ACTIVE) {
    inviteBlock = 'CAMPAIGN_NOT_ACTIVE';
  } else if (
    campaign.submissionDeadline === null ||
    new Date(campaign.submissionDeadline).getTime() <= now.getTime()
  ) {
    inviteBlock = 'SUBMISSION_DEADLINE_PASSED';
  } else if (campaign.slotCount >= MAX_SLOTS_PER_CAMPAIGN) {
    inviteBlock = 'SLOT_LIMIT_REACHED';
  } else if (remainingMinor < MIN_SLOT_ESCROW_MINOR) {
    inviteBlock = 'BUDGET_TOO_LOW';
  }

  return {
    ok: true,
    canManage,
    items,
    remainingBudget,
    inviteBlock,
    limits: {
      minEscrow: MIN_SLOT_ESCROW,
      minViewTarget: MIN_VIEW_TARGET,
      maxViewTarget: MAX_VIEW_TARGET,
    },
  };
}
