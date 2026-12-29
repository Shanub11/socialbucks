// apps/web/src/lib/brand/campaign-view.ts
//
// Pure helpers for the brand home page: campaign status labels, the
// activation preconditions, the editability flags and the deadline date
// helpers.
//
// No runtime import from @repo/database, Next or React, so client components
// and unit tests can import this module without pulling the database into the
// browser.

import type { CampaignStatus } from '@repo/database';

import { SUPPORTED_CAMPAIGN_CURRENCIES } from '@/lib/campaigns/constants';

/** Display label for each campaign status. */
export const CAMPAIGN_STATUS_LABEL: Record<CampaignStatus, string> = {
  DRAFT: 'Draft',
  ACTIVE: 'Active',
  PAUSED: 'Paused',
  COMPLETED: 'Completed',
  CANCELLED: 'Cancelled',
};

/** Why a campaign cannot be activated now, in the activate route's order. */
export type ActivationBlock =
  | 'CAMPAIGN_NOT_DRAFT'
  | 'SUBMISSION_DEADLINE_REQUIRED'
  | 'SUBMISSION_DEADLINE_PASSED'
  | 'UNSUPPORTED_CURRENCY'
  | 'INVALID_BUDGET';

/** A plain decimal string: the shape serializeCampaign returns for money. */
const DECIMAL_PATTERN = /^\d+(?:\.\d+)?$/;

/**
 * True only for a decimal string above zero. The check works on the string,
 * never on a float: zero has no digit 1-9, and a leading '-' fails the shape.
 */
function isPositiveBudget(totalBudget: string): boolean {
  return DECIMAL_PATTERN.test(totalBudget) && /[1-9]/.test(totalBudget);
}

/**
 * The first precondition the activate route would fail, checked in the same
 * order: not a draft, missing deadline, deadline at or before `now` (the route
 * uses `<=`), unsupported currency, budget not above zero. Null means the
 * campaign can be activated.
 */
export function resolveActivationBlock(
  campaign: {
    status: CampaignStatus;
    submissionDeadline: string | null;
    currency: string;
    totalBudget: string;
  },
  now: Date,
): ActivationBlock | null {
  if (campaign.status !== 'DRAFT') {
    return 'CAMPAIGN_NOT_DRAFT';
  }
  if (campaign.submissionDeadline === null) {
    return 'SUBMISSION_DEADLINE_REQUIRED';
  }
  if (new Date(campaign.submissionDeadline).getTime() <= now.getTime()) {
    return 'SUBMISSION_DEADLINE_PASSED';
  }
  if (
    !SUPPORTED_CAMPAIGN_CURRENCIES.some(
      (supported) => supported === campaign.currency,
    )
  ) {
    return 'UNSUPPORTED_CURRENCY';
  }
  if (!isPositiveBudget(campaign.totalBudget)) {
    return 'INVALID_BUDGET';
  }
  return null;
}

/**
 * Whether a manager can edit the campaign, and whether its money terms are
 * locked because at least one slot already exists.
 */
export function editability(
  campaign: { status: CampaignStatus; slotCount: number },
  canManage: boolean,
): { canEdit: boolean; budgetLocked: boolean } {
  return {
    canEdit: canManage && campaign.status === 'DRAFT',
    budgetLocked: campaign.slotCount > 0,
  };
}

/** A YYYY-MM-DD date input. */
const DATE_INPUT_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;

/** True only for a YYYY-MM-DD string that names a real calendar day. */
function isRealCalendarDate(date: string): boolean {
  const match = DATE_INPUT_PATTERN.exec(date);
  if (match === null) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return false;
  const probe = new Date(0);
  probe.setUTCFullYear(year, month - 1, day);
  return (
    probe.getUTCFullYear() === year &&
    probe.getUTCMonth() === month - 1 &&
    probe.getUTCDate() === day
  );
}

/**
 * Turn a date input into the stored deadline instant: the end of that day in
 * India (23:59:59 at +05:30), or null when the input is not a real date.
 */
export function toDeadlineIso(date: string): string | null {
  if (!isRealCalendarDate(date)) return null;
  return `${date}T23:59:59+05:30`;
}

const KOLKATA_DATE = new Intl.DateTimeFormat('en-US', {
  timeZone: 'Asia/Kolkata',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

/**
 * The date part of a deadline ISO string as seen in Asia/Kolkata
 * (YYYY-MM-DD), or '' for null or an unreadable value. This is the value a
 * date input shows, and it round-trips with toDeadlineIso.
 */
export function toDeadlineDateInput(iso: string | null): string {
  if (iso === null) return '';
  const deadline = new Date(iso);
  if (Number.isNaN(deadline.getTime())) return '';
  const parts = KOLKATA_DATE.formatToParts(deadline);
  const year = parts.find((part) => part.type === 'year')?.value;
  const month = parts.find((part) => part.type === 'month')?.value;
  const day = parts.find((part) => part.type === 'day')?.value;
  if (year === undefined || month === undefined || day === undefined) {
    return '';
  }
  return `${year}-${month}-${day}`;
}
