// apps/web/src/lib/creator/earnings-view.ts
//
// Pure display labels for the creator earnings screen. The only import is a
// type: the server components and the unit tests can both import this module
// without pulling the Prisma client (and its pool) into the process.

import type {
  DisbursementStatus,
  MilestoneTier,
  SlotStatus,
} from '@repo/database';

/**
 * Human labels for every milestone tier.
 *
 * `Record<MilestoneTier, string>` is the point: adding a tier without a label
 * here fails the type check instead of rendering a blank milestone.
 */
export const MILESTONE_LABEL: Record<MilestoneTier, string> = {
  BASELINE: 'Guaranteed on approval',
  TIER_40: '40% of view target',
  TIER_70: '70% of view target',
  TIER_100: 'Full view target',
};

/** The label for one milestone tier. Total by construction, never a fallback. */
export function milestoneLabel(tier: MilestoneTier): string {
  return MILESTONE_LABEL[tier];
}

/**
 * Human labels for every payout (disbursement) status.
 *
 * `Record<DisbursementStatus, string>` is the point: adding a status without a
 * label here fails the type check instead of rendering a blank chip.
 */
export const PAYOUT_STATUS_LABEL: Record<DisbursementStatus, string> = {
  PENDING: 'Not paid out',
  SENT: 'Sent',
  FAILED: 'Payout failed',
};

/** The label for one payout status. Total by construction, never a fallback. */
export function payoutStatusLabel(status: DisbursementStatus): string {
  return PAYOUT_STATUS_LABEL[status];
}

/**
 * The one-line note shown for a slot status on the earnings screen.
 *
 * Every status is listed so adding one to the enum without a decision here
 * fails the type check. Only the four statuses that need a note carry text;
 * every other status is null.
 */
const EARNING_NOTE: Record<SlotStatus, string | null> = {
  INVITED: null,
  ACCEPTED: null,
  CONTENT_SUBMITTED: null,
  CONTENT_APPROVED: null,
  IN_PROGRESS: 'Views are being tracked.',
  COMPLETED: 'All milestones reached.',
  DISPUTED: 'Paused while SocialBucks reviews a dispute.',
  CANCELLED: null,
  DECLINED: null,
  EXPIRED: null,
  CLOSED: 'Closed. No further milestones.',
};

/** The note for one slot status, or null when the status needs no note. */
export function earningNote(status: SlotStatus): string | null {
  return EARNING_NOTE[status] ?? null;
}
