// apps/web/src/lib/creator/slot-view.ts
//
// Pure helpers for the creator Campaigns page: the submit preconditions, the
// content link pre-checks, the submit error mapping and the status labels.
//
// No Prisma, Next or React imports, so the client component and the unit tests
// can both import this module without pulling the database into the browser.

export type SubmitBlock = 'CAMPAIGN_NOT_ACTIVE' | 'SUBMISSION_DEADLINE_PASSED';

/** The largest contentUrl the submit route's schema accepts. */
const MAX_CONTENT_URL_LENGTH = 2048;

/**
 * Why an ACCEPTED slot cannot be submitted right now, or null when it can.
 *
 * Mirrors the submit route exactly: a slot that is not ACCEPTED is never
 * blocked here (the route reports a status conflict instead). An ACCEPTED slot
 * is blocked when the campaign or its organization is soft-deleted or the
 * campaign is not ACTIVE, then when the deadline is null or at/past `now`
 * (the route uses `<=`). The campaign check comes before the deadline check.
 */
export function resolveSubmitBlock(
  input: {
    status: string;
    campaignStatus: string;
    campaignDeleted: boolean;
    organizationDeleted: boolean;
    submissionDeadline: Date | null;
  },
  now: Date,
): SubmitBlock | null {
  if (input.status !== 'ACCEPTED') {
    return null;
  }
  if (
    input.campaignDeleted ||
    input.organizationDeleted ||
    input.campaignStatus !== 'ACTIVE'
  ) {
    return 'CAMPAIGN_NOT_ACTIVE';
  }
  if (
    input.submissionDeadline === null ||
    input.submissionDeadline.getTime() <= now.getTime()
  ) {
    return 'SUBMISSION_DEADLINE_PASSED';
  }
  return null;
}

/**
 * Trim the pasted link and apply the route's non-empty and length rules.
 * It does not parse or judge the platform: the server is the authority.
 */
export function prepareContentUrl(
  raw: string,
): { ok: true; url: string } | { ok: false; message: string } {
  const trimmed = raw.trim();
  if (trimmed.length === 0) {
    return { ok: false, message: 'Paste the link to your video.' };
  }
  if (trimmed.length > MAX_CONTENT_URL_LENGTH) {
    return { ok: false, message: 'That link is too long.' };
  }
  return { ok: true, url: trimmed };
}

/** The sentence the creator sees and whether the page should reload its data. */
type SubmitErrorDetail = { message: string; refresh: boolean };

const DEFAULT_SUBMIT_ERROR: SubmitErrorDetail = {
  message: 'Could not submit your content. Please try again.',
  refresh: false,
};

/**
 * Server error codes and their sentences, grouped by HTTP status.
 *
 * A plain object with own-property checks only: `code` comes from a response
 * body the browser did not create, so '__proto__' or 'constructor' must fall
 * through to the generic outcome, never to an inherited member.
 */
const CODE_ERRORS: Record<number, Record<string, SubmitErrorDetail>> = {
  409: {
    CAMPAIGN_NOT_ACTIVE: {
      message:
        'This campaign is no longer active, so content cannot be submitted.',
      refresh: true,
    },
    SUBMISSION_DEADLINE_PASSED: {
      message: 'The submission deadline has passed.',
      refresh: true,
    },
    REAUTH_REQUIRED: {
      message:
        'Your YouTube connection needs to be reconnected. Open Social accounts and reconnect, then try again.',
      refresh: false,
    },
  },
  422: {
    PLATFORM_NOT_SUPPORTED: {
      message: 'Only YouTube videos can be submitted right now.',
      refresh: false,
    },
    CONTENT_NOT_FOUND: {
      message: 'We could not find that video. Check the link and try again.',
      refresh: false,
    },
    CONTENT_OWNERSHIP_MISMATCH: {
      message: 'That video does not belong to your connected YouTube channel.',
      refresh: false,
    },
  },
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * The message and refresh flag for one submit response.
 *
 * The route does not always send a `code`, so this maps by HTTP status plus
 * body shape. The body may be null, a string, a number, an array or an object
 * with hostile keys; every lookup is an own-property check.
 */
export function submitErrorInfo(
  httpStatus: number,
  body: unknown,
): SubmitErrorDetail {
  if (httpStatus === 401) {
    return { message: 'Please sign in again.', refresh: false };
  }
  if (httpStatus === 400) {
    return {
      message:
        'That does not look like a YouTube video link. Paste the full link to your video.',
      refresh: false,
    };
  }
  if (httpStatus === 404) {
    return {
      message: 'This campaign slot could not be found. Refreshing the list.',
      refresh: true,
    };
  }
  if (httpStatus === 502) {
    return {
      message:
        'We could not verify the video with YouTube just now. Please try again in a minute.',
      refresh: false,
    };
  }

  const record = isRecord(body) ? body : null;
  const code =
    record !== null && Object.hasOwn(record, 'code') ? record.code : undefined;

  if (Object.hasOwn(CODE_ERRORS, httpStatus)) {
    const byCode = CODE_ERRORS[httpStatus];
    if (typeof code === 'string' && Object.hasOwn(byCode, code)) {
      return byCode[code];
    }
  }

  if (httpStatus === 409 && record !== null) {
    // The slot is not in the accepted state, or a concurrent request won the
    // compare-and-swap: the body carries `currentStatus`.
    if (Object.hasOwn(record, 'currentStatus')) {
      return {
        message:
          'This slot was already submitted or has changed. Refreshing the list.',
        refresh: true,
      };
    }
    // No active social account: the body carries `platform` and no `code`.
    if (
      !Object.hasOwn(record, 'code') &&
      Object.hasOwn(record, 'platform')
    ) {
      return {
        message: 'Connect your YouTube channel first, on Social accounts.',
        refresh: false,
      };
    }
  }

  return DEFAULT_SUBMIT_ERROR;
}

/**
 * The label for one slot status in the Campaigns page. INVITED, DECLINED and
 * EXPIRED are not shown on this page and fall back to 'Unknown status', as
 * does any unknown value. Own-property lookup only.
 */
const STATUS_LABELS: Record<string, string> = {
  ACCEPTED: 'Waiting for your content',
  CONTENT_SUBMITTED: 'Submitted, waiting for brand review',
  CONTENT_APPROVED: 'Approved',
  IN_PROGRESS: 'Approved, views are being tracked',
  COMPLETED: 'Completed',
  DISPUTED: 'In dispute',
  CANCELLED: 'Cancelled',
  CLOSED: 'Closed',
};

export function slotStatusLabel(status: string): string {
  if (Object.hasOwn(STATUS_LABELS, status)) {
    return STATUS_LABELS[status];
  }
  return 'Unknown status';
}
