// apps/web/src/lib/brand/campaign-form.test.ts
//
// Unit tests for the pure brand campaign form helpers. No database, no React:
// these run in the normal web suite and fail if a budget rule, a form message,
// a prepared body or an error mapping changes.

import { describe, expect, it } from 'vitest';

import type { BrandCampaign } from './campaigns';
import {
  campaignErrorMessage,
  normalizeBudget,
  prepareCampaignCreate,
  prepareCampaignUpdate,
  type CampaignFormValues,
} from './campaign-form';

const NOW = new Date('2026-12-28T00:00:00.000Z');

// -----------------------------------------------------------------------------
// normalizeBudget
// -----------------------------------------------------------------------------

describe('normalizeBudget', () => {
  it.each([
    ['50000', '50000.00'],
    ['50000.5', '50000.50'],
    ['50000.50', '50000.50'],
    ['  50000  ', '50000.00'],
    ['1,00,000', '100000.00'],
    ['50,000.25', '50000.25'],
    ['1 000', '1000.00'],
    ['\u20B950000', '50000.00'],
    ['\u20B9 50,000.25', '50000.25'],
    ['0.01', '0.01'],
    ['0.5', '0.50'],
    ['1234567890', '1234567890.00'],
    ['1234567890.99', '1234567890.99'],
  ])('normalises %j to %j', (raw, expected) => {
    expect(normalizeBudget(raw)).toBe(expected);
  });

  it.each([
    '',
    '   ',
    '0',
    '0.0',
    '0.00',
    '0.000',
    '-1',
    '-0.01',
    '+1',
    '0001',
    '01',
    '1.',
    '.5',
    '1.234',
    '1e3',
    'abc',
    '\u20B9\u20B9500',
    '\u20B90',
    '500\u20B9',
    '12 34,56.7.8',
    '12345678901',
    '1,00,00,00,00,000',
  ])('returns null for %j', (raw) => {
    expect(normalizeBudget(raw)).toBeNull();
  });
});

// -----------------------------------------------------------------------------
// prepareCampaignCreate
// -----------------------------------------------------------------------------

function createValues(
  overrides: Partial<CampaignFormValues> = {},
): CampaignFormValues {
  return {
    title: 'Launch campaign',
    description: 'Campaign description',
    budget: '50000',
    deadline: '2027-01-15',
    ...overrides,
  };
}

const CREATE_BODY = {
  title: 'Launch campaign',
  totalBudget: '50000.00',
  currency: 'INR',
  description: 'Campaign description',
  submissionDeadline: '2027-01-15T23:59:59+05:30',
};

describe('prepareCampaignCreate', () => {
  it('builds the create body for valid values', () => {
    expect(prepareCampaignCreate(createValues(), NOW)).toStrictEqual({
      ok: true,
      body: CREATE_BODY,
    });
  });

  it('normalises and trims the title and description', () => {
    expect(
      prepareCampaignCreate(
        createValues({
          title: '  Cafe\u0301 launch  ',
          description: '  De\u0301sc  ',
        }),
        NOW,
      ),
    ).toStrictEqual({
      ok: true,
      body: {
        ...CREATE_BODY,
        title: 'Caf\u00e9 launch',
        description: 'D\u00e9sc',
      },
    });
  });

  it('omits an empty description and an empty deadline', () => {
    expect(
      prepareCampaignCreate(
        createValues({ description: '   ', deadline: '' }),
        NOW,
      ),
    ).toStrictEqual({
      ok: true,
      body: {
        title: 'Launch campaign',
        totalBudget: '50000.00',
        currency: 'INR',
      },
    });
  });

  it('omits a whitespace-only deadline', () => {
    expect(
      prepareCampaignCreate(createValues({ deadline: '   ' }), NOW),
    ).toStrictEqual({
      ok: true,
      body: {
        title: 'Launch campaign',
        description: 'Campaign description',
        totalBudget: '50000.00',
        currency: 'INR',
      },
    });
  });

  it('rejects an empty title', () => {
    expect(
      prepareCampaignCreate(createValues({ title: '   ' }), NOW),
    ).toStrictEqual({
      ok: false,
      errors: { title: 'Enter a title.' },
    });
  });

  it('accepts a title of exactly 120 characters after trim', () => {
    const title = 'a'.repeat(120);

    expect(
      prepareCampaignCreate(createValues({ title: `  ${title}  ` }), NOW),
    ).toStrictEqual({
      ok: true,
      body: { ...CREATE_BODY, title },
    });
  });

  it('rejects a title of 121 characters', () => {
    expect(
      prepareCampaignCreate(createValues({ title: 'a'.repeat(121) }), NOW),
    ).toStrictEqual({
      ok: false,
      errors: { title: 'Title must be 120 characters or fewer.' },
    });
  });

  it('accepts a description of exactly 2000 characters', () => {
    const description = 'd'.repeat(2000);

    expect(
      prepareCampaignCreate(createValues({ description }), NOW),
    ).toStrictEqual({
      ok: true,
      body: { ...CREATE_BODY, description },
    });
  });

  it('rejects a description of 2001 characters', () => {
    expect(
      prepareCampaignCreate(
        createValues({ description: 'd'.repeat(2001) }),
        NOW,
      ),
    ).toStrictEqual({
      ok: false,
      errors: { description: 'Description must be 2000 characters or fewer.' },
    });
  });

  it.each(['abc', '0', '0.00', '-5', ''])(
    'rejects the budget %j',
    (budget) => {
      expect(prepareCampaignCreate(createValues({ budget }), NOW)).toStrictEqual(
        {
          ok: false,
          errors: {
            budget:
              'Enter an amount in rupees, for example 50000 or 50000.50.',
          },
        },
      );
    },
  );

  it.each(['2027-02-30', '2027-13-01', 'not-a-date'])(
    'rejects the invalid deadline %j',
    (deadline) => {
      expect(
        prepareCampaignCreate(createValues({ deadline }), NOW),
      ).toStrictEqual({
        ok: false,
        errors: { deadline: 'Choose a valid date.' },
      });
    },
  );

  it('rejects a deadline that has passed', () => {
    expect(
      prepareCampaignCreate(createValues({ deadline: '2026-12-27' }), NOW),
    ).toStrictEqual({
      ok: false,
      errors: { deadline: 'Choose a date that has not passed.' },
    });
  });

  it('rejects a deadline that ends exactly at now', () => {
    const exactNow = new Date('2026-12-27T18:29:59.000Z');

    expect(
      prepareCampaignCreate(createValues({ deadline: '2026-12-27' }), exactNow),
    ).toStrictEqual({
      ok: false,
      errors: { deadline: 'Choose a date that has not passed.' },
    });
  });

  it('accepts a deadline that ends later today', () => {
    expect(
      prepareCampaignCreate(createValues({ deadline: '2026-12-28' }), NOW),
    ).toStrictEqual({
      ok: true,
      body: {
        ...CREATE_BODY,
        submissionDeadline: '2026-12-28T23:59:59+05:30',
      },
    });
  });

  it('accepts a deadline within 365 days', () => {
    expect(
      prepareCampaignCreate(createValues({ deadline: '2027-12-27' }), NOW),
    ).toStrictEqual({
      ok: true,
      body: {
        ...CREATE_BODY,
        submissionDeadline: '2027-12-27T23:59:59+05:30',
      },
    });
  });

  it('accepts a deadline exactly at the 365-day limit', () => {
    const limitNow = new Date('2026-12-28T18:29:59.000Z');

    expect(
      prepareCampaignCreate(
        createValues({ deadline: '2027-12-28' }),
        limitNow,
      ),
    ).toStrictEqual({
      ok: true,
      body: {
        ...CREATE_BODY,
        submissionDeadline: '2027-12-28T23:59:59+05:30',
      },
    });
  });

  it('rejects a deadline more than 365 days ahead', () => {
    expect(
      prepareCampaignCreate(createValues({ deadline: '2027-12-28' }), NOW),
    ).toStrictEqual({
      ok: false,
      errors: { deadline: 'Choose a date within 365 days.' },
    });
  });

  it('reports every field error at once', () => {
    expect(
      prepareCampaignCreate(
        createValues({
          title: '  ',
          description: 'd'.repeat(2001),
          budget: 'abc',
          deadline: '2027-02-30',
        }),
        NOW,
      ),
    ).toStrictEqual({
      ok: false,
      errors: {
        title: 'Enter a title.',
        description: 'Description must be 2000 characters or fewer.',
        budget: 'Enter an amount in rupees, for example 50000 or 50000.50.',
        deadline: 'Choose a valid date.',
      },
    });
  });
});

// -----------------------------------------------------------------------------
// prepareCampaignUpdate
// -----------------------------------------------------------------------------

const UPDATE_NOW = new Date('2026-12-28T00:00:00.000Z');

function currentCampaign(
  overrides: Partial<BrandCampaign> = {},
): BrandCampaign {
  return {
    id: 'campaign_1',
    organizationId: 'org_1',
    title: 'Launch campaign',
    description: 'Campaign description',
    status: 'DRAFT',
    totalBudget: '50000.00',
    currency: 'INR',
    submissionDeadline: '2027-01-15T23:59:59+05:30',
    createdAt: '2026-12-20T10:00:00.000Z',
    updatedAt: '2026-12-21T10:00:00.000Z',
    slotCount: 0,
    ...overrides,
  };
}

function updateValues(
  overrides: Partial<CampaignFormValues> = {},
): CampaignFormValues {
  return {
    title: 'Launch campaign',
    description: 'Campaign description',
    budget: '50000.00',
    deadline: '2027-01-15',
    ...overrides,
  };
}

describe('prepareCampaignUpdate', () => {
  it('returns a null body when nothing changed', () => {
    expect(
      prepareCampaignUpdate(
        updateValues(),
        currentCampaign(),
        { budgetLocked: false },
        UPDATE_NOW,
      ),
    ).toStrictEqual({ ok: true, body: null });
  });

  it('omits an unchanged past deadline without validating it', () => {
    const current = currentCampaign({
      submissionDeadline: '2026-12-01T23:59:59+05:30',
    });

    expect(
      prepareCampaignUpdate(
        updateValues({ deadline: '2026-12-01' }),
        current,
        { budgetLocked: false },
        UPDATE_NOW,
      ),
    ).toStrictEqual({ ok: true, body: null });
  });

  it('matches the current deadline date in Asia/Kolkata', () => {
    const current = currentCampaign({
      submissionDeadline: '2027-01-15T18:29:59.000Z',
    });

    expect(
      prepareCampaignUpdate(
        updateValues({ deadline: '2027-01-15' }),
        current,
        { budgetLocked: false },
        UPDATE_NOW,
      ),
    ).toStrictEqual({ ok: true, body: null });
  });

  it('omits an unchanged missing description and deadline', () => {
    const current = currentCampaign({
      description: null,
      submissionDeadline: null,
    });

    expect(
      prepareCampaignUpdate(
        updateValues({ description: '   ', deadline: '' }),
        current,
        { budgetLocked: false },
        UPDATE_NOW,
      ),
    ).toStrictEqual({ ok: true, body: null });
  });

  it('includes only a changed title', () => {
    expect(
      prepareCampaignUpdate(
        updateValues({ title: '  New title  ' }),
        currentCampaign(),
        { budgetLocked: false },
        UPDATE_NOW,
      ),
    ).toStrictEqual({ ok: true, body: { title: 'New title' } });
  });

  it('normalises and includes a changed description', () => {
    expect(
      prepareCampaignUpdate(
        updateValues({ description: '  Cafe\u0301 copy  ' }),
        currentCampaign(),
        { budgetLocked: false },
        UPDATE_NOW,
      ),
    ).toStrictEqual({
      ok: true,
      body: { description: 'Caf\u00e9 copy' },
    });
  });

  it('sends null when the description is cleared', () => {
    expect(
      prepareCampaignUpdate(
        updateValues({ description: '   ' }),
        currentCampaign(),
        { budgetLocked: false },
        UPDATE_NOW,
      ),
    ).toStrictEqual({ ok: true, body: { description: null } });
  });

  it('includes a description when the current description is null', () => {
    expect(
      prepareCampaignUpdate(
        updateValues({ description: 'New copy' }),
        currentCampaign({ description: null }),
        { budgetLocked: false },
        UPDATE_NOW,
      ),
    ).toStrictEqual({ ok: true, body: { description: 'New copy' } });
  });

  it('includes a changed budget normalised to two decimals', () => {
    expect(
      prepareCampaignUpdate(
        updateValues({ budget: '\u20B9 60,000.5' }),
        currentCampaign(),
        { budgetLocked: false },
        UPDATE_NOW,
      ),
    ).toStrictEqual({ ok: true, body: { totalBudget: '60000.50' } });
  });

  it('omits an unchanged budget after normalising', () => {
    expect(
      prepareCampaignUpdate(
        updateValues({ budget: '\u20B9 50,000' }),
        currentCampaign(),
        { budgetLocked: false },
        UPDATE_NOW,
      ),
    ).toStrictEqual({ ok: true, body: null });
  });

  it('omits the budget when it is locked, even if it changed', () => {
    expect(
      prepareCampaignUpdate(
        updateValues({ budget: '99999' }),
        currentCampaign({ slotCount: 1 }),
        { budgetLocked: true },
        UPDATE_NOW,
      ),
    ).toStrictEqual({ ok: true, body: null });
  });

  it('does not validate a locked budget', () => {
    expect(
      prepareCampaignUpdate(
        updateValues({ budget: 'not a budget', title: 'New title' }),
        currentCampaign({ slotCount: 1 }),
        { budgetLocked: true },
        UPDATE_NOW,
      ),
    ).toStrictEqual({ ok: true, body: { title: 'New title' } });
  });

  it('accepts an empty locked budget when nothing else changed', () => {
    expect(
      prepareCampaignUpdate(
        updateValues({ budget: '' }),
        currentCampaign({ slotCount: 2 }),
        { budgetLocked: true },
        UPDATE_NOW,
      ),
    ).toStrictEqual({ ok: true, body: null });
  });

  it('rejects a bad budget when the budget is not locked', () => {
    expect(
      prepareCampaignUpdate(
        updateValues({ budget: 'not a budget' }),
        currentCampaign(),
        { budgetLocked: false },
        UPDATE_NOW,
      ),
    ).toStrictEqual({
      ok: false,
      errors: {
        budget: 'Enter an amount in rupees, for example 50000 or 50000.50.',
      },
    });
  });

  it('sends null when the deadline is cleared', () => {
    expect(
      prepareCampaignUpdate(
        updateValues({ deadline: '' }),
        currentCampaign(),
        { budgetLocked: false },
        UPDATE_NOW,
      ),
    ).toStrictEqual({ ok: true, body: { submissionDeadline: null } });
  });

  it('includes a changed valid deadline', () => {
    expect(
      prepareCampaignUpdate(
        updateValues({ deadline: '2027-02-01' }),
        currentCampaign(),
        { budgetLocked: false },
        UPDATE_NOW,
      ),
    ).toStrictEqual({
      ok: true,
      body: { submissionDeadline: '2027-02-01T23:59:59+05:30' },
    });
  });

  it('rejects an invalid changed deadline', () => {
    expect(
      prepareCampaignUpdate(
        updateValues({ deadline: '2027-02-30' }),
        currentCampaign(),
        { budgetLocked: false },
        UPDATE_NOW,
      ),
    ).toStrictEqual({
      ok: false,
      errors: { deadline: 'Choose a valid date.' },
    });
  });

  it('rejects a changed deadline that has passed', () => {
    expect(
      prepareCampaignUpdate(
        updateValues({ deadline: '2026-12-27' }),
        currentCampaign(),
        { budgetLocked: false },
        UPDATE_NOW,
      ),
    ).toStrictEqual({
      ok: false,
      errors: { deadline: 'Choose a date that has not passed.' },
    });
  });

  it('rejects a changed deadline more than 365 days ahead', () => {
    expect(
      prepareCampaignUpdate(
        updateValues({ deadline: '2027-12-28' }),
        currentCampaign(),
        { budgetLocked: false },
        UPDATE_NOW,
      ),
    ).toStrictEqual({
      ok: false,
      errors: { deadline: 'Choose a date within 365 days.' },
    });
  });

  it('omits the currency and includes every changed field', () => {
    const result = prepareCampaignUpdate(
      updateValues({
        title: 'New title',
        description: 'New copy',
        budget: '75000',
        deadline: '2027-03-01',
      }),
      currentCampaign(),
      { budgetLocked: false },
      UPDATE_NOW,
    );

    expect(result).toStrictEqual({
      ok: true,
      body: {
        title: 'New title',
        description: 'New copy',
        totalBudget: '75000.00',
        submissionDeadline: '2027-03-01T23:59:59+05:30',
      },
    });
  });

  it('rejects an empty title', () => {
    expect(
      prepareCampaignUpdate(
        updateValues({ title: '   ' }),
        currentCampaign(),
        { budgetLocked: false },
        UPDATE_NOW,
      ),
    ).toStrictEqual({
      ok: false,
      errors: { title: 'Enter a title.' },
    });
  });

  it('rejects a title of 121 characters', () => {
    expect(
      prepareCampaignUpdate(
        updateValues({ title: 'a'.repeat(121) }),
        currentCampaign(),
        { budgetLocked: false },
        UPDATE_NOW,
      ),
    ).toStrictEqual({
      ok: false,
      errors: { title: 'Title must be 120 characters or fewer.' },
    });
  });

  it('rejects a description of 2001 characters', () => {
    expect(
      prepareCampaignUpdate(
        updateValues({ description: 'd'.repeat(2001) }),
        currentCampaign(),
        { budgetLocked: false },
        UPDATE_NOW,
      ),
    ).toStrictEqual({
      ok: false,
      errors: { description: 'Description must be 2000 characters or fewer.' },
    });
  });

  it('reports every field error at once', () => {
    expect(
      prepareCampaignUpdate(
        updateValues({
          title: ' ',
          description: 'd'.repeat(2001),
          budget: 'abc',
          deadline: '2027-02-30',
        }),
        currentCampaign(),
        { budgetLocked: false },
        UPDATE_NOW,
      ),
    ).toStrictEqual({
      ok: false,
      errors: {
        title: 'Enter a title.',
        description: 'Description must be 2000 characters or fewer.',
        budget: 'Enter an amount in rupees, for example 50000 or 50000.50.',
        deadline: 'Choose a valid date.',
      },
    });
  });
});

// -----------------------------------------------------------------------------
// campaignErrorMessage
// -----------------------------------------------------------------------------

const CODE_CASES: ReadonlyArray<readonly [string, string]> = [
  [
    'ORG_LIMIT_REACHED',
    'You have reached the limit of organizations you can own.',
  ],
  [
    'CAMPAIGN_LIMIT_REACHED',
    'You have too many draft campaigns. Activate or reuse one first.',
  ],
  [
    'CAMPAIGN_NOT_DRAFT',
    'Only draft campaigns can be changed. Reload the page.',
  ],
  ['CAMPAIGN_HAS_SLOTS', 'Budget cannot change after creators are invited.'],
  ['CAMPAIGN_CONFLICT', 'This campaign changed. Reload the page and try again.'],
  ['SUBMISSION_DEADLINE_REQUIRED', 'Add a submission deadline before activating.'],
  [
    'SUBMISSION_DEADLINE_PASSED',
    'The submission deadline has passed. Choose a later date.',
  ],
  ['UNSUPPORTED_CURRENCY', 'Only rupee campaigns are supported.'],
  ['INVALID_BUDGET', 'The budget must be greater than zero.'],
];

const STATUS_CASES: ReadonlyArray<readonly [number, unknown, string]> = [
  [400, null, 'Check the details and try again.'],
  [400, { error: 'Invalid request body' }, 'Check the details and try again.'],
  [400, 'a string', 'Check the details and try again.'],
  [401, { error: 'Unauthorized' }, 'Your session has expired. Sign in again.'],
  [401, null, 'Your session has expired. Sign in again.'],
  [403, { error: 'Account disabled' }, 'This account is disabled.'],
  [403, { error: 'Forbidden' }, 'You do not have permission to do that.'],
  [
    403,
    { error: 'Account disabled ' },
    'You do not have permission to do that.',
  ],
  [403, null, 'You do not have permission to do that.'],
  [403, 'Account disabled', 'You do not have permission to do that.'],
  [404, { error: 'Not found' }, 'Not found. Reload the page.'],
  [404, null, 'Not found. Reload the page.'],
  [409, { error: 'Something else' }, 'Something went wrong. Try again.'],
  [422, { error: 'Something else' }, 'Something went wrong. Try again.'],
  [500, { error: 'Internal server error' }, 'Something went wrong. Try again.'],
  [503, null, 'Something went wrong. Try again.'],
  [418, { error: 'Teapot' }, 'Something went wrong. Try again.'],
];

describe('campaignErrorMessage', () => {
  it.each(CODE_CASES)('maps code %s to its message', (code, message) => {
    expect(campaignErrorMessage(409, { error: 'ignored', code })).toBe(message);
  });

  it.each(CODE_CASES)('prefers code %s over the HTTP status', (code, message) => {
    expect(campaignErrorMessage(400, { code })).toBe(message);
    expect(campaignErrorMessage(500, { code })).toBe(message);
  });

  it.each(STATUS_CASES)(
    'maps status %s with body %j to %s',
    (httpStatus, body, message) => {
      expect(campaignErrorMessage(httpStatus, body)).toBe(message);
    },
  );

  it.each(['__proto__', 'constructor', 'toString', 'UNKNOWN_CODE'])(
    'ignores the unknown code %s',
    (code) => {
      expect(campaignErrorMessage(409, { code })).toBe(
        'Something went wrong. Try again.',
      );
      expect(campaignErrorMessage(400, { code })).toBe(
        'Check the details and try again.',
      );
    },
  );

  it('ignores inherited body keys', () => {
    const inheritedCode = Object.create({ code: 'CAMPAIGN_CONFLICT' });
    const inheritedError = Object.create({ error: 'Account disabled' });

    expect(campaignErrorMessage(409, inheritedCode)).toBe(
      'Something went wrong. Try again.',
    );
    expect(campaignErrorMessage(403, inheritedError)).toBe(
      'You do not have permission to do that.',
    );
  });

  it('never returns text from the body', () => {
    const sentinel = 'SENTINEL_BODY_TEXT';
    for (const status of [400, 401, 403, 404, 409, 422, 500]) {
      for (const body of [
        { error: sentinel },
        { error: sentinel, code: sentinel },
        { message: sentinel },
        sentinel,
        [sentinel],
      ]) {
        expect(campaignErrorMessage(status, body)).not.toContain(sentinel);
      }
    }
  });
});
