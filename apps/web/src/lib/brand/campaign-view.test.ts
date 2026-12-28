// apps/web/src/lib/brand/campaign-view.test.ts
//
// Unit tests for the pure brand campaign view helpers. No database, no React:
// these run in the normal web suite and fail if a label, a block rule, an
// editability flag or a date helper changes.

import { describe, expect, it } from 'vitest';

import {
  CAMPAIGN_STATUS_LABEL,
  editability,
  resolveActivationBlock,
  toDeadlineDateInput,
  toDeadlineIso,
} from './campaign-view';

const NOW = new Date('2026-12-28T12:00:00.000Z');

// -----------------------------------------------------------------------------
// CAMPAIGN_STATUS_LABEL
// -----------------------------------------------------------------------------

describe('CAMPAIGN_STATUS_LABEL', () => {
  it('labels every campaign status', () => {
    expect(CAMPAIGN_STATUS_LABEL).toStrictEqual({
      DRAFT: 'Draft',
      ACTIVE: 'Active',
      PAUSED: 'Paused',
      COMPLETED: 'Completed',
      CANCELLED: 'Cancelled',
    });
  });
});

// -----------------------------------------------------------------------------
// resolveActivationBlock
// -----------------------------------------------------------------------------

const BASE = {
  status: 'DRAFT' as const,
  submissionDeadline: '2027-01-15T23:59:59+05:30',
  currency: 'INR',
  totalBudget: '50000.00',
};

describe('resolveActivationBlock', () => {
  it('returns null for an activatable draft', () => {
    expect(resolveActivationBlock(BASE, NOW)).toBeNull();
  });

  it.each(['ACTIVE', 'PAUSED', 'COMPLETED', 'CANCELLED'] as const)(
    'blocks with CAMPAIGN_NOT_DRAFT for status %s',
    (status) => {
      expect(
        resolveActivationBlock(
          {
            ...BASE,
            status,
            submissionDeadline: null,
            currency: 'USD',
            totalBudget: '0.00',
          },
          NOW,
        ),
      ).toBe('CAMPAIGN_NOT_DRAFT');
    },
  );

  it('blocks with SUBMISSION_DEADLINE_REQUIRED for a null deadline', () => {
    expect(
      resolveActivationBlock(
        {
          ...BASE,
          submissionDeadline: null,
          currency: 'USD',
          totalBudget: '0.00',
        },
        NOW,
      ),
    ).toBe('SUBMISSION_DEADLINE_REQUIRED');
  });

  it('blocks with SUBMISSION_DEADLINE_PASSED when the deadline equals now', () => {
    expect(
      resolveActivationBlock(
        { ...BASE, submissionDeadline: NOW.toISOString() },
        NOW,
      ),
    ).toBe('SUBMISSION_DEADLINE_PASSED');
  });

  it('blocks with SUBMISSION_DEADLINE_PASSED when the deadline is before now', () => {
    expect(
      resolveActivationBlock(
        { ...BASE, submissionDeadline: '2026-12-01T23:59:59+05:30' },
        NOW,
      ),
    ).toBe('SUBMISSION_DEADLINE_PASSED');
  });

  it('allows a deadline one millisecond after now', () => {
    expect(
      resolveActivationBlock(
        {
          ...BASE,
          submissionDeadline: new Date(NOW.getTime() + 1).toISOString(),
        },
        NOW,
      ),
    ).toBeNull();
  });

  it('blocks with UNSUPPORTED_CURRENCY for a currency outside the allowlist', () => {
    expect(resolveActivationBlock({ ...BASE, currency: 'USD' }, NOW)).toBe(
      'UNSUPPORTED_CURRENCY',
    );
    expect(resolveActivationBlock({ ...BASE, currency: 'inr' }, NOW)).toBe(
      'UNSUPPORTED_CURRENCY',
    );
  });

  it.each(['0', '0.0', '0.00', '-0.01', '-100.00'])(
    'blocks with INVALID_BUDGET for totalBudget %s',
    (totalBudget) => {
      expect(
        resolveActivationBlock({ ...BASE, totalBudget }, NOW),
      ).toBe('INVALID_BUDGET');
    },
  );

  it.each(['0.01', '1', '50000.00', '9999999999.99'])(
    'returns null for positive totalBudget %s',
    (totalBudget) => {
      expect(
        resolveActivationBlock({ ...BASE, totalBudget }, NOW),
      ).toBeNull();
    },
  );

  it('checks the draft status before every other rule', () => {
    expect(
      resolveActivationBlock(
        {
          status: 'ACTIVE',
          submissionDeadline: null,
          currency: 'USD',
          totalBudget: '0.00',
        },
        NOW,
      ),
    ).toBe('CAMPAIGN_NOT_DRAFT');
  });

  it('checks the deadline presence before the deadline value', () => {
    expect(
      resolveActivationBlock(
        {
          status: 'DRAFT',
          submissionDeadline: null,
          currency: 'USD',
          totalBudget: '0.00',
        },
        NOW,
      ),
    ).toBe('SUBMISSION_DEADLINE_REQUIRED');
  });

  it('checks the deadline value before the currency and the budget', () => {
    expect(
      resolveActivationBlock(
        {
          status: 'DRAFT',
          submissionDeadline: '2026-12-01T23:59:59+05:30',
          currency: 'USD',
          totalBudget: '0.00',
        },
        NOW,
      ),
    ).toBe('SUBMISSION_DEADLINE_PASSED');
  });

  it('checks the currency before the budget', () => {
    expect(
      resolveActivationBlock(
        {
          status: 'DRAFT',
          submissionDeadline: '2027-01-15T23:59:59+05:30',
          currency: 'USD',
          totalBudget: '0.00',
        },
        NOW,
      ),
    ).toBe('UNSUPPORTED_CURRENCY');
  });
});

// -----------------------------------------------------------------------------
// editability
// -----------------------------------------------------------------------------

describe('editability', () => {
  it('allows a manager to edit a draft with no slots', () => {
    expect(editability({ status: 'DRAFT', slotCount: 0 }, true)).toStrictEqual(
      { canEdit: true, budgetLocked: false },
    );
  });

  it.each(['ACTIVE', 'PAUSED', 'COMPLETED', 'CANCELLED'] as const)(
    'does not allow editing a %s campaign even for a manager',
    (status) => {
      expect(editability({ status, slotCount: 0 }, true)).toStrictEqual({
        canEdit: false,
        budgetLocked: false,
      });
    },
  );

  it('does not allow a non-manager to edit a draft', () => {
    expect(editability({ status: 'DRAFT', slotCount: 0 }, false)).toStrictEqual(
      { canEdit: false, budgetLocked: false },
    );
  });

  it('locks the budget when a slot exists for a draft', () => {
    expect(editability({ status: 'DRAFT', slotCount: 1 }, true)).toStrictEqual(
      { canEdit: true, budgetLocked: true },
    );
  });

  it('locks the budget when a slot exists for a non-draft', () => {
    expect(
      editability({ status: 'ACTIVE', slotCount: 3 }, false),
    ).toStrictEqual({ canEdit: false, budgetLocked: true });
  });
});

// -----------------------------------------------------------------------------
// toDeadlineIso
// -----------------------------------------------------------------------------

describe('toDeadlineIso', () => {
  it('returns the end of the day in India', () => {
    expect(toDeadlineIso('2027-01-15')).toBe('2027-01-15T23:59:59+05:30');
  });

  it('accepts a leap day', () => {
    expect(toDeadlineIso('2028-02-29')).toBe('2028-02-29T23:59:59+05:30');
  });

  it.each([
    '2027-02-30',
    '2027-02-29',
    '2028-02-30',
    '2027-04-31',
    '2027-13-01',
    '2027-00-10',
    '2027-01-00',
    '2027-01-32',
    '2027-1-5',
    '2027-01-5',
    '27-01-15',
    '2027/01/15',
    '2027-01-15T10:00:00Z',
    ' 2027-01-15',
    '',
    '   ',
    'not-a-date',
  ])('returns null for %j', (date) => {
    expect(toDeadlineIso(date)).toBeNull();
  });
});

// -----------------------------------------------------------------------------
// toDeadlineDateInput
// -----------------------------------------------------------------------------

describe('toDeadlineDateInput', () => {
  it('returns an empty string for null', () => {
    expect(toDeadlineDateInput(null)).toBe('');
  });

  it('returns the India date of a stored deadline', () => {
    expect(toDeadlineDateInput('2027-01-15T23:59:59+05:30')).toBe(
      '2027-01-15',
    );
  });

  it('uses Asia/Kolkata, not UTC', () => {
    expect(toDeadlineDateInput('2027-01-15T18:29:59.000Z')).toBe('2027-01-15');
    expect(toDeadlineDateInput('2027-01-15T18:30:00.000Z')).toBe('2027-01-16');
    expect(toDeadlineDateInput('2026-12-31T20:00:00.000Z')).toBe('2027-01-01');
  });

  it('round-trips with toDeadlineIso', () => {
    expect(toDeadlineDateInput(toDeadlineIso('2027-03-01'))).toBe('2027-03-01');
  });

  it('returns an empty string for an unreadable value', () => {
    expect(toDeadlineDateInput('not-a-date')).toBe('');
  });
});
