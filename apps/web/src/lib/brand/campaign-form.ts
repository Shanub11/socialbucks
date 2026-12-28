// apps/web/src/lib/brand/campaign-form.ts
//
// Pure helpers for the brand campaign forms: normalising a typed budget into
// the API's decimal string, turning form values into create and update request
// bodies, and mapping API error responses to one sentence.
//
// Same import rule as campaign-view.ts: no runtime import from @repo/database,
// so client components and unit tests can import this module.

import {
  MAX_CAMPAIGN_DESCRIPTION_LENGTH,
  MAX_CAMPAIGN_TITLE_LENGTH,
  MAX_DEADLINE_DAYS_AHEAD,
  SUPPORTED_CAMPAIGN_CURRENCIES,
} from '@/lib/campaigns/constants';

import type { BrandCampaign } from './campaigns';
import { toDeadlineDateInput, toDeadlineIso } from './campaign-view';

const MS_PER_DAY = 86_400_000;

/** The raw strings a campaign form holds. */
export type CampaignFormValues = {
  title: string;
  description: string;
  budget: string;
  deadline: string;
};

type CampaignFormErrors = Partial<Record<keyof CampaignFormValues, string>>;

/** The body POST /api/orgs/[orgId]/campaigns accepts. */
export type CampaignCreateBody = {
  title: string;
  totalBudget: string;
  currency: string;
  description?: string;
  submissionDeadline?: string;
};

/** A PATCH body: only the changed fields, null to clear a clearable field. */
export type CampaignUpdateBody = {
  title?: string;
  description?: string | null;
  totalBudget?: string;
  submissionDeadline?: string | null;
};

export type PrepareCampaignCreateResult =
  | { ok: true; body: CampaignCreateBody }
  | { ok: false; errors: CampaignFormErrors };

export type PrepareCampaignUpdateResult =
  | { ok: true; body: CampaignUpdateBody | null }
  | { ok: false; errors: CampaignFormErrors };

const TITLE_EMPTY_MESSAGE = 'Enter a title.';
const TITLE_TOO_LONG_MESSAGE = `Title must be ${MAX_CAMPAIGN_TITLE_LENGTH} characters or fewer.`;
const DESCRIPTION_TOO_LONG_MESSAGE = `Description must be ${MAX_CAMPAIGN_DESCRIPTION_LENGTH} characters or fewer.`;
const BUDGET_MESSAGE =
  'Enter an amount in rupees, for example 50000 or 50000.50.';
const DEADLINE_INVALID_MESSAGE = 'Choose a valid date.';
const DEADLINE_PASSED_MESSAGE = 'Choose a date that has not passed.';
const DEADLINE_TOO_FAR_MESSAGE = `Choose a date within ${MAX_DEADLINE_DAYS_AHEAD} days.`;

const DEFAULT_ERROR_MESSAGE = 'Something went wrong. Try again.';
const DISABLED_ACCOUNT_MESSAGE = 'This account is disabled.';

/** The API budget shape: 0 or no leading zero, at most 10 integer digits. */
const BUDGET_PATTERN = /^(?:0|[1-9]\d{0,9})(?:\.\d{1,2})?$/;

/**
 * Turn typed budget text into the API's decimal string, or null.
 *
 * Trims, drops one leading rupee sign, removes commas and spaces, then checks
 * the shape and that the amount is above zero. The positivity check reads the
 * string (any digit 1-9), never a float. The result always has 2 decimals.
 */
export function normalizeBudget(raw: string): string | null {
  let value = raw.trim();
  if (value.startsWith('\u20B9')) {
    value = value.slice(1);
  }
  value = value.replace(/[\s,]/g, '');
  if (!BUDGET_PATTERN.test(value)) return null;
  if (!/[1-9]/.test(value)) return null;
  const dotIndex = value.indexOf('.');
  const whole = dotIndex === -1 ? value : value.slice(0, dotIndex);
  const fraction = dotIndex === -1 ? '' : value.slice(dotIndex + 1);
  return `${whole}.${fraction.padEnd(2, '0')}`;
}

/** Check a non-empty YYYY-MM-DD date input against the route's deadline rule. */
function validateDeadline(
  dateInput: string,
  now: Date,
): { ok: true; iso: string } | { ok: false; message: string } {
  const iso = toDeadlineIso(dateInput);
  if (iso === null) {
    return { ok: false, message: DEADLINE_INVALID_MESSAGE };
  }
  const time = new Date(iso).getTime();
  if (time <= now.getTime()) {
    return { ok: false, message: DEADLINE_PASSED_MESSAGE };
  }
  if (time > now.getTime() + MAX_DEADLINE_DAYS_AHEAD * MS_PER_DAY) {
    return { ok: false, message: DEADLINE_TOO_FAR_MESSAGE };
  }
  return { ok: true, iso };
}

/**
 * Turn create-form values into the create body, or all field errors at once.
 * Title and description are NFC-normalised and trimmed; an empty description
 * and an empty deadline are omitted. A non-empty deadline is the end of that
 * day in India and must be in the future and within MAX_DEADLINE_DAYS_AHEAD.
 */
export function prepareCampaignCreate(
  values: CampaignFormValues,
  now: Date,
): PrepareCampaignCreateResult {
  const errors: CampaignFormErrors = {};

  const title = values.title.normalize('NFC').trim();
  if (title.length === 0) {
    errors.title = TITLE_EMPTY_MESSAGE;
  } else if (title.length > MAX_CAMPAIGN_TITLE_LENGTH) {
    errors.title = TITLE_TOO_LONG_MESSAGE;
  }

  const description = values.description.normalize('NFC').trim();
  if (description.length > MAX_CAMPAIGN_DESCRIPTION_LENGTH) {
    errors.description = DESCRIPTION_TOO_LONG_MESSAGE;
  }

  const totalBudget = normalizeBudget(values.budget);
  if (totalBudget === null) {
    errors.budget = BUDGET_MESSAGE;
  }

  const deadlineInput = values.deadline.trim();
  let submissionDeadline: string | undefined;
  if (deadlineInput.length > 0) {
    const checked = validateDeadline(deadlineInput, now);
    if (checked.ok) {
      submissionDeadline = checked.iso;
    } else {
      errors.deadline = checked.message;
    }
  }

  if (Object.keys(errors).length > 0 || totalBudget === null) {
    return { ok: false, errors };
  }

  const body: CampaignCreateBody = {
    title,
    totalBudget,
    currency: SUPPORTED_CAMPAIGN_CURRENCIES[0],
  };
  if (description.length > 0) {
    body.description = description;
  }
  if (submissionDeadline !== undefined) {
    body.submissionDeadline = submissionDeadline;
  }

  return { ok: true, body };
}

/**
 * Turn edit-form values into a PATCH body holding only the changed fields, or
 * null when nothing changed, or all field errors at once.
 *
 * The deadline is omitted and not validated when the date input already
 * matches the current deadline date in Asia/Kolkata (so an unchanged past
 * deadline never blocks an edit). A budgetLocked campaign never sends or
 * validates totalBudget. Currency is never sent. A cleared description or
 * deadline is sent as null.
 */
export function prepareCampaignUpdate(
  values: CampaignFormValues,
  current: BrandCampaign,
  options: { budgetLocked: boolean },
  now: Date,
): PrepareCampaignUpdateResult {
  const errors: CampaignFormErrors = {};
  const body: CampaignUpdateBody = {};

  const title = values.title.normalize('NFC').trim();
  if (title.length === 0) {
    errors.title = TITLE_EMPTY_MESSAGE;
  } else if (title.length > MAX_CAMPAIGN_TITLE_LENGTH) {
    errors.title = TITLE_TOO_LONG_MESSAGE;
  } else if (title !== current.title) {
    body.title = title;
  }

  const normalizedDescription = values.description.normalize('NFC').trim();
  if (normalizedDescription.length > MAX_CAMPAIGN_DESCRIPTION_LENGTH) {
    errors.description = DESCRIPTION_TOO_LONG_MESSAGE;
  } else {
    const description =
      normalizedDescription.length === 0 ? null : normalizedDescription;
    if (description !== current.description) {
      body.description = description;
    }
  }

  if (!options.budgetLocked) {
    const totalBudget = normalizeBudget(values.budget);
    if (totalBudget === null) {
      errors.budget = BUDGET_MESSAGE;
    } else if (totalBudget !== current.totalBudget) {
      body.totalBudget = totalBudget;
    }
  }

  const deadlineInput = values.deadline.trim();
  if (deadlineInput !== toDeadlineDateInput(current.submissionDeadline)) {
    if (deadlineInput.length === 0) {
      body.submissionDeadline = null;
    } else {
      const checked = validateDeadline(deadlineInput, now);
      if (checked.ok) {
        body.submissionDeadline = checked.iso;
      } else {
        errors.deadline = checked.message;
      }
    }
  }

  if (Object.keys(errors).length > 0) {
    return { ok: false, errors };
  }
  if (Object.keys(body).length === 0) {
    return { ok: true, body: null };
  }
  return { ok: true, body };
}

/** Fixed sentences for the campaign API error codes. */
const CODE_MESSAGES: Record<string, string> = {
  ORG_LIMIT_REACHED:
    'You have reached the limit of organizations you can own.',
  CAMPAIGN_LIMIT_REACHED:
    'You have too many draft campaigns. Activate or reuse one first.',
  CAMPAIGN_NOT_DRAFT: 'Only draft campaigns can be changed. Reload the page.',
  CAMPAIGN_HAS_SLOTS: 'Budget cannot change after creators are invited.',
  CAMPAIGN_CONFLICT: 'This campaign changed. Reload the page and try again.',
  SUBMISSION_DEADLINE_REQUIRED:
    'Add a submission deadline before activating.',
  SUBMISSION_DEADLINE_PASSED:
    'The submission deadline has passed. Choose a later date.',
  UNSUPPORTED_CURRENCY: 'Only rupee campaigns are supported.',
  INVALID_BUDGET: 'The budget must be greater than zero.',
};

/** Fixed sentences by HTTP status when no known code is present. */
const STATUS_MESSAGES: Record<number, string> = {
  400: 'Check the details and try again.',
  401: 'Your session has expired. Sign in again.',
  403: 'You do not have permission to do that.',
  404: 'Not found. Reload the page.',
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * One sentence for a campaign API error response.
 *
 * The body's `code` wins; otherwise the HTTP status decides. The 403
 * account-disabled body is the one body-driven exception. Text from the body
 * is never returned: every sentence is a fixed string in this module, and
 * every lookup is an own-property check, so hostile or inherited keys fall
 * through to the generic outcome.
 */
export function campaignErrorMessage(
  httpStatus: number,
  body: unknown,
): string {
  const record = isRecord(body) ? body : null;
  if (record !== null && Object.hasOwn(record, 'code')) {
    const code = record.code;
    if (typeof code === 'string' && Object.hasOwn(CODE_MESSAGES, code)) {
      return CODE_MESSAGES[code];
    }
  }
  if (httpStatus === 403) {
    if (
      record !== null &&
      Object.hasOwn(record, 'error') &&
      record.error === 'Account disabled'
    ) {
      return DISABLED_ACCOUNT_MESSAGE;
    }
    return 'You do not have permission to do that.';
  }
  if (Object.hasOwn(STATUS_MESSAGES, httpStatus)) {
    return STATUS_MESSAGES[httpStatus];
  }
  return DEFAULT_ERROR_MESSAGE;
}
