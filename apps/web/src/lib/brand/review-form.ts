// apps/web/src/lib/brand/review-form.ts
//
// Pure helpers for the brand review screen: checking a typed reject or
// dispute reason, and mapping approve, reject and dispute API error responses
// to one sentence.
//
// No runtime import from @repo/database, so client components and unit tests
// can import this module without pulling Prisma into the browser. Every
// message is a fixed string here and every lookup is an own-property check;
// text from the response body is never returned.

import { campaignErrorMessage } from './campaign-form';

export type PrepareReasonResult =
  | { ok: true; reason: string }
  | { ok: false; message: string };

/**
 * Check a typed reject or dispute reason.
 *
 * The reason is NFC-normalised and trimmed first, then checked for empty and
 * for the maximum length. The returned reason is the normalised and trimmed
 * string.
 */
export function prepareReason(
  raw: string,
  maxLength: number,
): PrepareReasonResult {
  const reason = raw.normalize('NFC').trim();
  if (reason.length === 0) {
    return { ok: false, message: 'Enter a reason.' };
  }
  if (reason.length > maxLength) {
    return {
      ok: false,
      message: `Reason must be ${maxLength} characters or fewer.`,
    };
  }
  return { ok: true, reason };
}

/** Fixed sentences for the approve API error codes. */
const APPROVE_CODE_MESSAGES: Record<string, string> = {
  SELF_APPROVAL_NOT_ALLOWED: 'You cannot approve your own content.',
  CAMPAIGN_NOT_ACTIVE: 'This campaign is not active.',
  SLOT_TERMS_MISSING:
    'This slot has no valid view target, so it cannot be approved.',
  PLATFORM_NOT_SUPPORTED: 'Approval is not available for this platform.',
};

/**
 * The three 409 `error` strings the approve route returns when the creator's
 * YouTube social account is missing, revoked or has no token.
 */
const SOCIAL_ACCOUNT_ERRORS: readonly string[] = [
  'Social account not found for YouTube content',
  'Social account has been revoked. Please reconnect.',
  'Social account token not available. Please reconnect.',
];

const APPROVE_RECONNECT_MESSAGE =
  'The creator needs to reconnect their YouTube account before you can approve.';
const APPROVE_CONFLICT_MESSAGE = 'This submission changed. Reload the page.';
const APPROVE_NOT_SHORT_MESSAGE =
  'YouTube has not confirmed this video as a Short. A newly uploaded video can take a while to appear, so try again later.';
const APPROVE_CHECK_FAILED_MESSAGE =
  'YouTube could not check the video. Try again later. If it keeps failing, ask the creator to reconnect YouTube.';

/** Fixed sentences for the reject and dispute API error codes. */
const REVIEW_CODE_MESSAGES: Record<string, string> = {
  SELF_ACTION_NOT_ALLOWED: 'You cannot review your own slot.',
  CAMPAIGN_NOT_ACTIVE: 'This campaign is not active.',
  SLOT_NOT_SUBMITTED: 'This submission changed. Reload the page.',
  SLOT_CONFLICT: 'This submission changed. Reload the page.',
  SLOT_NOT_DISPUTABLE: 'This slot can no longer be disputed.',
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * One sentence for an approve API error response.
 *
 * First match wins: a known own `code` on the body; then 409 with `error`
 * exactly one of the three social-account messages; then any other 409; then
 * 422; then 502. Everything else falls through to campaignErrorMessage for
 * the HTTP status. Text from the body is never returned.
 */
export function approveErrorMessage(
  httpStatus: number,
  body: unknown,
): string {
  const record = isRecord(body) ? body : null;
  if (record !== null && Object.hasOwn(record, 'code')) {
    const code = record.code;
    if (typeof code === 'string' && Object.hasOwn(APPROVE_CODE_MESSAGES, code)) {
      return APPROVE_CODE_MESSAGES[code];
    }
  }
  if (httpStatus === 409) {
    if (
      record !== null &&
      Object.hasOwn(record, 'error') &&
      typeof record.error === 'string' &&
      SOCIAL_ACCOUNT_ERRORS.includes(record.error)
    ) {
      return APPROVE_RECONNECT_MESSAGE;
    }
    return APPROVE_CONFLICT_MESSAGE;
  }
  if (httpStatus === 422) {
    return APPROVE_NOT_SHORT_MESSAGE;
  }
  if (httpStatus === 502) {
    return APPROVE_CHECK_FAILED_MESSAGE;
  }
  return campaignErrorMessage(httpStatus, body);
}

/**
 * One sentence for a reject or dispute API error response.
 *
 * A known own `code` on the body wins; everything else falls through to
 * campaignErrorMessage for the HTTP status. Text from the body is never
 * returned.
 */
export function reviewErrorMessage(
  httpStatus: number,
  body: unknown,
): string {
  const record = isRecord(body) ? body : null;
  if (record !== null && Object.hasOwn(record, 'code')) {
    const code = record.code;
    if (typeof code === 'string' && Object.hasOwn(REVIEW_CODE_MESSAGES, code)) {
      return REVIEW_CODE_MESSAGES[code];
    }
  }
  return campaignErrorMessage(httpStatus, body);
}
