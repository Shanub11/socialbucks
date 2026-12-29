// apps/web/src/lib/brand/invite-form.ts
//
// Pure helpers for the brand invite form: turning the typed values into the
// invite request body (or every field error at once) and mapping invite and
// slot API error responses to one sentence.
//
// No runtime import from @repo/database, lib/invites/constants,
// lib/slots/constants or lib/settlement/money, so client components and unit
// tests can import this module without pulling Prisma into the browser.

import { campaignErrorMessage, normalizeBudget } from './campaign-form';

/** The raw strings an invite form holds. */
export type InviteFormValues = {
  email: string;
  escrow: string;
  viewTarget: string;
};

export type InviteFormErrors = Partial<Record<keyof InviteFormValues, string>>;

/** The limits listBrandSlots returns to the invite screen. */
export type InviteLimits = {
  minEscrow: string;
  minViewTarget: number;
  maxViewTarget: number;
};

/** The body POST .../campaigns/[campaignId]/invites accepts. */
export type InviteBody = {
  creatorEmail: string;
  escrowAmount: string;
  viewTarget: number;
};

export type PrepareInviteResult =
  | { ok: true; body: InviteBody }
  | { ok: false; errors: InviteFormErrors };

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const MAX_EMAIL_LENGTH = 254;
const DIGITS_PATTERN = /^\d+$/;

const EMAIL_MESSAGE = 'Enter the creator\'s email address.';
const ESCROW_FORMAT_MESSAGE =
  'Enter an amount in rupees, for example 5000.';
const ESCROW_EXCEEDS_MESSAGE = 'This is more than the remaining budget.';

/** A 2-decimal money string as bigint minor units: the dot removed. */
function toMinor(money: string): bigint {
  return BigInt(money.replace('.', ''));
}

/**
 * Turn invite-form values into the invite body, or all field errors at once.
 *
 * Email is trimmed and lowercased. Escrow goes through normalizeBudget and is
 * compared with BigInt on the 2-decimal strings with the dot removed, never
 * with floats. The view target drops commas and spaces and must be digits
 * only, inside the limits. No value from the client is trusted.
 */
export function prepareInvite(
  values: InviteFormValues,
  limits: InviteLimits,
  remainingBudget: string,
): PrepareInviteResult {
  const errors: InviteFormErrors = {};

  const creatorEmail = values.email.trim().toLowerCase();
  if (
    creatorEmail.length > MAX_EMAIL_LENGTH ||
    !EMAIL_PATTERN.test(creatorEmail)
  ) {
    errors.email = EMAIL_MESSAGE;
  }

  const escrowAmount = normalizeBudget(values.escrow);
  if (escrowAmount === null) {
    errors.escrow = ESCROW_FORMAT_MESSAGE;
  } else {
    const escrowMinor = toMinor(escrowAmount);
    if (escrowMinor < toMinor(limits.minEscrow)) {
      errors.escrow = `Each creator needs at least ${limits.minEscrow} rupees.`;
    } else if (escrowMinor > toMinor(remainingBudget)) {
      errors.escrow = ESCROW_EXCEEDS_MESSAGE;
    }
  }

  const viewTargetDigits = values.viewTarget.replace(/[,\s]/g, '');
  let viewTarget: number | null = null;
  if (DIGITS_PATTERN.test(viewTargetDigits)) {
    const parsed = BigInt(viewTargetDigits);
    if (
      parsed >= BigInt(limits.minViewTarget) &&
      parsed <= BigInt(limits.maxViewTarget)
    ) {
      viewTarget = Number(parsed);
    }
  }
  if (viewTarget === null) {
    errors.viewTarget = `Enter a view target between ${limits.minViewTarget} and ${limits.maxViewTarget}.`;
  }

  if (
    Object.keys(errors).length > 0 ||
    escrowAmount === null ||
    viewTarget === null
  ) {
    return { ok: false, errors };
  }

  return {
    ok: true,
    body: {
      creatorEmail,
      escrowAmount,
      viewTarget,
    },
  };
}

/** Fixed sentences for the invite and slot API error codes. */
const SLOT_CODE_MESSAGES: Record<string, string> = {
  CAMPAIGN_NOT_ACTIVE:
    'This campaign is not active, so creators cannot be invited.',
  SUBMISSION_DEADLINE_PASSED:
    'The submission deadline has passed, so creators can no longer be invited.',
  SLOT_LIMIT_REACHED: 'This campaign has reached its invite limit.',
  BUDGET_EXCEEDED: 'This is more than the remaining budget.',
  CREATOR_NOT_ELIGIBLE:
    'We could not invite that email. The creator needs a SocialBucks account with YouTube connected, cannot be in your organization, and can be invited once per campaign.',
  SLOT_NOT_CANCELLABLE: 'This slot can no longer be cancelled.',
  SLOT_CONFLICT: 'This slot changed. Reload the page and try again.',
  SELF_ACTION_NOT_ALLOWED: 'You cannot cancel your own slot.',
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * One sentence for an invite or slot API error response.
 *
 * A known own `code` on the body wins; everything else falls through to
 * campaignErrorMessage for the HTTP status. Text from the body is never
 * returned: every sentence is a fixed string here, and every lookup is an
 * own-property check, so hostile or inherited keys fall through.
 */
export function slotErrorMessage(httpStatus: number, body: unknown): string {
  const record = isRecord(body) ? body : null;
  if (record !== null && Object.hasOwn(record, 'code')) {
    const code = record.code;
    if (typeof code === 'string' && Object.hasOwn(SLOT_CODE_MESSAGES, code)) {
      return SLOT_CODE_MESSAGES[code];
    }
  }
  return campaignErrorMessage(httpStatus, body);
}
