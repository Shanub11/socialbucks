// apps/web/src/lib/creator/invites.ts
//
// Server-only data access for the creator invitations page.
//
// The page renders the terms a creator is about to accept, so every value here
// is exactly what the server holds: no rounding, no defaults, no derived money.
// The select is deliberately narrow and never names the creator, their social
// accounts or any column the page does not show.

import { SocialPlatform, prisma } from '@repo/database';

import { DEFAULT_PAGE_SIZE, MAX_PAGE_SIZE } from '@/lib/orgs/constants';
import { getCreatorIdForUser } from '@/lib/slots/creator-access';
import { pendingInviteWhere } from '@/lib/slots/pending-invites';

/** One invitation as the page renders it. Every field is display-ready. */
export type InviteCard = {
  id: string;
  campaignTitle: string;
  campaignDescription: string | null;
  organizationName: string;
  escrowAmount: string;
  currency: string;
  viewTarget: number | null;
  metric: string | null;
  invitedAt: string;
  inviteExpiresAt: string;
  submissionDeadline: string | null;
};

/** One page of pending invitations, plus what the page needs to warn about. */
export type PendingInvites = {
  items: InviteCard[];
  hasMore: boolean;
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
 * The caller's pending invitations, newest first.
 *
 * `userId` is the INTERNAL user id from ensureUserProvisioned, not the Clerk
 * id. A user with no creator profile has no invites, and no YouTube account
 * requirement either.
 *
 * Errors propagate: the page has an error boundary, and a half-decoded invite
 * list would show wrong terms.
 */
export async function listPendingInvitesForUser(
  userId: string,
  limit?: number,
): Promise<PendingInvites> {
  const creatorId = await getCreatorIdForUser(userId);
  if (creatorId === null) {
    return { items: [], hasMore: false, hasYouTubeAccount: false };
  }

  const pageSize = resolveLimit(limit);
  // One clock for the whole call, so the expiry filter and the rendered dates
  // cannot disagree inside a single request.
  const now = new Date();

  const rows = await prisma.campaignCreatorSlot.findMany({
    where: pendingInviteWhere(creatorId, now),
    orderBy: [{ invitedAt: 'desc' }, { id: 'desc' }],
    take: pageSize + 1,
    select: {
      id: true,
      escrowAmount: true,
      viewTarget: true,
      metric: true,
      invitedAt: true,
      inviteExpiresAt: true,
      campaign: {
        select: {
          title: true,
          description: true,
          currency: true,
          submissionDeadline: true,
          organization: { select: { name: true } },
        },
      },
    },
  });

  const hasMore = rows.length > pageSize;
  const page = hasMore ? rows.slice(0, pageSize) : rows;

  const items: InviteCard[] = [];
  for (const row of page) {
    // The where clause already excludes a null expiry. Skipping here keeps the
    // type honest instead of asserting a value the query cannot guarantee.
    if (row.inviteExpiresAt === null) continue;

    items.push({
      id: row.id,
      campaignTitle: row.campaign.title,
      campaignDescription: row.campaign.description,
      organizationName: row.campaign.organization.name,
      escrowAmount: row.escrowAmount.toFixed(2),
      currency: row.campaign.currency,
      viewTarget: row.viewTarget,
      metric: row.metric,
      invitedAt: row.invitedAt.toISOString(),
      inviteExpiresAt: row.inviteExpiresAt.toISOString(),
      submissionDeadline:
        row.campaign.submissionDeadline === null
          ? null
          : row.campaign.submissionDeadline.toISOString(),
    });
  }

  // The same rule the accept route enforces, so the notice on the page matches
  // what would happen if the creator pressed Accept.
  const youtubeAccount = await prisma.socialAccount.findFirst({
    where: { creatorId, platform: SocialPlatform.YOUTUBE, revokedAt: null },
    select: { id: true },
  });

  return {
    items,
    hasMore,
    hasYouTubeAccount: youtubeAccount !== null,
  };
}
