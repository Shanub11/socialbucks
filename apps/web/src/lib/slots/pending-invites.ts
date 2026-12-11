// apps/web/src/lib/slots/pending-invites.ts
//
// The single definition of a "pending invite".
//
// Before this file the rule lived inline in GET /api/me/invites, so the list
// route and the creator invitations page could drift apart: a page that shows
// an invite the accept route would reject is worse than no page. Both callers
// import this one where-object, so "pending" means one thing.

import { CampaignStatus, Prisma, SlotStatus } from '@repo/database';

/**
 * Invites that are still actionable for `creatorId` at `now`: status INVITED,
 * not expired, on a live slot of an active campaign in a live organization.
 *
 * `now` is a parameter, not `new Date()`, so one request evaluates the expiry
 * cutoff once and every query in that request agrees on it.
 */
export function pendingInviteWhere(
  creatorId: string,
  now: Date,
): Prisma.CampaignCreatorSlotWhereInput {
  return {
    creatorId,
    deletedAt: null,
    status: SlotStatus.INVITED,
    inviteExpiresAt: { gt: now },
    campaign: {
      deletedAt: null,
      status: CampaignStatus.ACTIVE,
      organization: { deletedAt: null },
    },
  };
}
