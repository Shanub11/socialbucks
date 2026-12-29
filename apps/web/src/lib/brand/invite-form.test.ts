// apps/web/src/lib/brand/invite-form.test.ts
//
// Unit tests for the pure brand invite form helpers. No database, no React:
// these run in the normal web suite and fail if an email rule, an escrow rule,
// a view target rule, a prepared body or an error mapping changes.

import { describe, expect, it } from 'vitest';

import {
  prepareInvite,
  slotErrorMessage,
  type InviteFormValues,
  type InviteLimits,
} from './invite-form';

const LIMITS: InviteLimits = {
  minEscrow: '500.00',
  minViewTarget: 100,
  maxViewTarget: 100_000_000,
};

const REMAINING_BUDGET = '10000.00';

const EMAIL_MESSAGE = 'Enter the creator\'s email address.';
const ESCROW_FORMAT_MESSAGE =
  'Enter an amount in rupees, for example 5000.';
const VIEW_TARGET_MESSAGE =
  'Enter a view target between 100 and 100000000.';

function formValues(
  overrides: Partial<InviteFormValues> = {},
): InviteFormValues {
  return {
    email: 'creator@example.com',
    escrow: '500',
    viewTarget: '1000',
    ...overrides,
  };
}

// -----------------------------------------------------------------------------
// prepareInvite
// -----------------------------------------------------------------------------

describe('prepareInvite', () => {
  it('builds the invite body for valid values', () => {
    expect(prepareInvite(formValues(), LIMITS, REMAINING_BUDGET)).toStrictEqual(
      {
        ok: true,
        body: {
          creatorEmail: 'creator@example.com',
          escrowAmount: '500.00',
          viewTarget: 1000,
        },
      },
    );
  });

  it('trims and lowercases the email', () => {
    expect(
      prepareInvite(
        formValues({ email: '  Creator@Example.COM  ' }),
        LIMITS,
        REMAINING_BUDGET,
      ),
    ).toStrictEqual({
      ok: true,
      body: {
        creatorEmail: 'creator@example.com',
        escrowAmount: '500.00',
        viewTarget: 1000,
      },
    });
  });

  it('accepts an email of exactly 254 characters', () => {
    const email = `${'a'.repeat(242)}@example.com`;
    expect(email.length).toBe(254);

    expect(
      prepareInvite(formValues({ email }), LIMITS, REMAINING_BUDGET),
    ).toStrictEqual({
      ok: true,
      body: {
        creatorEmail: email,
        escrowAmount: '500.00',
        viewTarget: 1000,
      },
    });
  });

  it('rejects an email of 255 characters', () => {
    const email = `${'a'.repeat(243)}@example.com`;
    expect(email.length).toBe(255);

    expect(
      prepareInvite(formValues({ email }), LIMITS, REMAINING_BUDGET),
    ).toStrictEqual({
      ok: false,
      errors: { email: EMAIL_MESSAGE },
    });
  });

  it.each([
    '',
    '   ',
    'plainaddress',
    'a@b',
    '@example.com',
    'a@.com',
    'a@b.',
    'a b@example.com',
    'a@b c.com',
    'a@@example.com',
  ])('rejects the email %j', (email) => {
    expect(
      prepareInvite(formValues({ email }), LIMITS, REMAINING_BUDGET),
    ).toStrictEqual({
      ok: false,
      errors: { email: EMAIL_MESSAGE },
    });
  });

  it.each([
    ['500', '500.00'],
    ['500.5', '500.50'],
    ['500.00', '500.00'],
    ['\u20B9 5,000.5', '5000.50'],
    ['1 000', '1000.00'],
    ['10,000', '10000.00'],
  ])('normalises the escrow %j to %j', (escrow, expected) => {
    expect(
      prepareInvite(formValues({ escrow }), LIMITS, REMAINING_BUDGET),
    ).toStrictEqual({
      ok: true,
      body: {
        creatorEmail: 'creator@example.com',
        escrowAmount: expected,
        viewTarget: 1000,
      },
    });
  });

  it('accepts the escrow exactly at the minimum', () => {
    expect(
      prepareInvite(formValues({ escrow: '500.00' }), LIMITS, REMAINING_BUDGET),
    ).toStrictEqual({
      ok: true,
      body: {
        creatorEmail: 'creator@example.com',
        escrowAmount: '500.00',
        viewTarget: 1000,
      },
    });
  });

  it('accepts the escrow exactly at the remaining budget', () => {
    expect(
      prepareInvite(formValues({ escrow: '10000' }), LIMITS, REMAINING_BUDGET),
    ).toStrictEqual({
      ok: true,
      body: {
        creatorEmail: 'creator@example.com',
        escrowAmount: '10000.00',
        viewTarget: 1000,
      },
    });
  });

  it('rejects an escrow one paisa below the minimum', () => {
    expect(
      prepareInvite(formValues({ escrow: '499.99' }), LIMITS, REMAINING_BUDGET),
    ).toStrictEqual({
      ok: false,
      errors: { escrow: 'Each creator needs at least 500.00 rupees.' },
    });
  });

  it('rejects an escrow one paisa above the remaining budget', () => {
    expect(
      prepareInvite(formValues({ escrow: '10000.01' }), LIMITS, REMAINING_BUDGET),
    ).toStrictEqual({
      ok: false,
      errors: { escrow: 'This is more than the remaining budget.' },
    });
  });

  it('compares large amounts without floats', () => {
    expect(
      prepareInvite(
        formValues({ escrow: '9999999999.98' }),
        LIMITS,
        '9999999999.99',
      ).ok,
    ).toBe(true);
    expect(
      prepareInvite(
        formValues({ escrow: '9999999999.99' }),
        LIMITS,
        '9999999999.98',
      ),
    ).toStrictEqual({
      ok: false,
      errors: { escrow: 'This is more than the remaining budget.' },
    });
  });

  it('uses limits.minEscrow in the minimum message', () => {
    expect(
      prepareInvite(
        formValues({ escrow: '599.99' }),
        { ...LIMITS, minEscrow: '600.00' },
        REMAINING_BUDGET,
      ),
    ).toStrictEqual({
      ok: false,
      errors: { escrow: 'Each creator needs at least 600.00 rupees.' },
    });
  });

  it('reports the minimum error before the remaining budget error', () => {
    expect(
      prepareInvite(formValues({ escrow: '300' }), LIMITS, '400.00'),
    ).toStrictEqual({
      ok: false,
      errors: { escrow: 'Each creator needs at least 500.00 rupees.' },
    });
  });

  it('rejects an escrow above a remaining budget that is below the minimum', () => {
    expect(
      prepareInvite(formValues({ escrow: '500' }), LIMITS, '400.00'),
    ).toStrictEqual({
      ok: false,
      errors: { escrow: 'This is more than the remaining budget.' },
    });
  });

  it.each([
    '',
    '   ',
    'abc',
    '0',
    '0.00',
    '-500',
    '500.001',
    '1e3',
    '1,00,00,00,00,000',
  ])('rejects the invalid escrow %j', (escrow) => {
    expect(
      prepareInvite(formValues({ escrow }), LIMITS, REMAINING_BUDGET),
    ).toStrictEqual({
      ok: false,
      errors: { escrow: ESCROW_FORMAT_MESSAGE },
    });
  });

  it.each([
    ['100', 100],
    ['100000000', 100000000],
    [' 1,000,000 ', 1000000],
    ['1 000', 1000],
    ['00100', 100],
  ])('accepts the view target %j as %d', (viewTarget, expected) => {
    expect(
      prepareInvite(formValues({ viewTarget }), LIMITS, REMAINING_BUDGET),
    ).toStrictEqual({
      ok: true,
      body: {
        creatorEmail: 'creator@example.com',
        escrowAmount: '500.00',
        viewTarget: expected,
      },
    });
  });

  it.each([
    '99',
    '100000001',
    '',
    '   ',
    'abc',
    '1.5',
    '-100',
    '+100',
    '1e3',
    '9'.repeat(30),
  ])('rejects the view target %j', (viewTarget) => {
    expect(
      prepareInvite(formValues({ viewTarget }), LIMITS, REMAINING_BUDGET),
    ).toStrictEqual({
      ok: false,
      errors: { viewTarget: VIEW_TARGET_MESSAGE },
    });
  });

  it('uses the limits in the view target message', () => {
    expect(
      prepareInvite(
        formValues({ viewTarget: '100' }),
        { ...LIMITS, minViewTarget: 10, maxViewTarget: 99 },
        REMAINING_BUDGET,
      ),
    ).toStrictEqual({
      ok: false,
      errors: { viewTarget: 'Enter a view target between 10 and 99.' },
    });
  });

  it('reports every field error at once', () => {
    expect(
      prepareInvite(
        { email: 'bad', escrow: 'abc', viewTarget: 'x' },
        LIMITS,
        REMAINING_BUDGET,
      ),
    ).toStrictEqual({
      ok: false,
      errors: {
        email: EMAIL_MESSAGE,
        escrow: ESCROW_FORMAT_MESSAGE,
        viewTarget: VIEW_TARGET_MESSAGE,
      },
    });
  });

  it('returns only the failing field keys', () => {
    expect(
      prepareInvite(
        { email: 'creator@example.com', escrow: '100', viewTarget: 'x' },
        LIMITS,
        REMAINING_BUDGET,
      ),
    ).toStrictEqual({
      ok: false,
      errors: {
        escrow: 'Each creator needs at least 500.00 rupees.',
        viewTarget: VIEW_TARGET_MESSAGE,
      },
    });
  });
});

// -----------------------------------------------------------------------------
// slotErrorMessage
// -----------------------------------------------------------------------------

const SLOT_CODE_CASES: ReadonlyArray<readonly [string, string]> = [
  [
    'CAMPAIGN_NOT_ACTIVE',
    'This campaign is not active, so creators cannot be invited.',
  ],
  [
    'SUBMISSION_DEADLINE_PASSED',
    'The submission deadline has passed, so creators can no longer be invited.',
  ],
  ['SLOT_LIMIT_REACHED', 'This campaign has reached its invite limit.'],
  ['BUDGET_EXCEEDED', 'This is more than the remaining budget.'],
  [
    'CREATOR_NOT_ELIGIBLE',
    'We could not invite that email. The creator needs a SocialBucks account with YouTube connected, cannot be in your organization, and can be invited once per campaign.',
  ],
  ['SLOT_NOT_CANCELLABLE', 'This slot can no longer be cancelled.'],
  ['SLOT_CONFLICT', 'This slot changed. Reload the page and try again.'],
  ['SELF_ACTION_NOT_ALLOWED', 'You cannot cancel your own slot.'],
];

const FALLBACK_CASES: ReadonlyArray<readonly [number, unknown, string]> = [
  [400, null, 'Check the details and try again.'],
  [400, { error: 'Invalid request body' }, 'Check the details and try again.'],
  [400, 'a string', 'Check the details and try again.'],
  [401, { error: 'Unauthorized' }, 'Your session has expired. Sign in again.'],
  [401, null, 'Your session has expired. Sign in again.'],
  [403, { error: 'Account disabled' }, 'This account is disabled.'],
  [403, { error: 'Forbidden' }, 'You do not have permission to do that.'],
  [403, null, 'You do not have permission to do that.'],
  [404, { error: 'Not found' }, 'Not found. Reload the page.'],
  [404, null, 'Not found. Reload the page.'],
  [409, null, 'Something went wrong. Try again.'],
  [422, { error: 'Something else' }, 'Something went wrong. Try again.'],
  [500, { error: 'Internal server error' }, 'Something went wrong. Try again.'],
  [503, null, 'Something went wrong. Try again.'],
  [418, { error: 'Teapot' }, 'Something went wrong. Try again.'],
  [
    409,
    { code: 'CAMPAIGN_CONFLICT' },
    'This campaign changed. Reload the page and try again.',
  ],
  [
    400,
    { code: 'CAMPAIGN_NOT_DRAFT' },
    'Only draft campaigns can be changed. Reload the page.',
  ],
];

describe('slotErrorMessage', () => {
  it.each(SLOT_CODE_CASES)('maps code %s to its message', (code, message) => {
    expect(slotErrorMessage(409, { error: 'ignored', code })).toBe(message);
  });

  it.each(SLOT_CODE_CASES)(
    'prefers code %s over the HTTP status',
    (code, message) => {
      expect(slotErrorMessage(400, { code })).toBe(message);
      expect(slotErrorMessage(500, { code })).toBe(message);
      expect(slotErrorMessage(403, { code })).toBe(message);
    },
  );

  it.each(FALLBACK_CASES)(
    'falls back to campaignErrorMessage for status %s with body %j',
    (httpStatus, body, message) => {
      expect(slotErrorMessage(httpStatus, body)).toBe(message);
    },
  );

  it.each([
    '__proto__',
    'constructor',
    'toString',
    'valueOf',
    'hasOwnProperty',
    'UNKNOWN_CODE',
  ])('ignores the unknown or hostile code %s', (code) => {
    expect(slotErrorMessage(400, { code })).toBe(
      'Check the details and try again.',
    );
    expect(slotErrorMessage(409, { code })).toBe(
      'Something went wrong. Try again.',
    );
  });

  it('ignores inherited body keys', () => {
    const inheritedSlotCode = Object.create({ code: 'SLOT_CONFLICT' });
    const inheritedInviteCode = Object.create({ code: 'CAMPAIGN_NOT_ACTIVE' });
    const inheritedError = Object.create({ error: 'Account disabled' });

    expect(slotErrorMessage(409, inheritedSlotCode)).toBe(
      'Something went wrong. Try again.',
    );
    expect(slotErrorMessage(400, inheritedInviteCode)).toBe(
      'Check the details and try again.',
    );
    expect(slotErrorMessage(403, inheritedError)).toBe(
      'You do not have permission to do that.',
    );
  });

  it('ignores a code inside an array body', () => {
    expect(slotErrorMessage(409, [{ code: 'SLOT_CONFLICT' }])).toBe(
      'Something went wrong. Try again.',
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
        expect(slotErrorMessage(status, body)).not.toContain(sentinel);
      }
    }
  });
});
