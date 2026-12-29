// apps/web/src/lib/brand/review-form.test.ts
//
// Unit tests for the pure review helpers: prepareReason, approveErrorMessage
// and reviewErrorMessage. No database, no network.

import { describe, expect, it } from 'vitest';

import { campaignErrorMessage } from './campaign-form';
import {
  approveErrorMessage,
  prepareReason,
  reviewErrorMessage,
} from './review-form';

const GENERIC = 'Something went wrong. Try again.';
const PERMISSION = 'You do not have permission to do that.';
const DISABLED = 'This account is disabled.';
const SENTINEL = 'SENTINEL_BODY_TEXT_9f3c';

// ---------------------------------------------------------------------------
// prepareReason
// ---------------------------------------------------------------------------

describe('prepareReason', () => {
  it('trims and NFC-normalises the reason', () => {
    expect(prepareReason('  Cafe\u0301 note \n', 100)).toStrictEqual({
      ok: true,
      reason: 'Caf\u00e9 note',
    });
  });

  it('returns Enter a reason. for an empty string', () => {
    expect(prepareReason('', 1000)).toStrictEqual({
      ok: false,
      message: 'Enter a reason.',
    });
  });

  it('returns Enter a reason. for whitespace only', () => {
    expect(prepareReason(' \n\t\r ', 1000)).toStrictEqual({
      ok: false,
      message: 'Enter a reason.',
    });
  });

  it('accepts a reason exactly at maxLength', () => {
    const reason = 'a'.repeat(1000);
    expect(prepareReason(reason, 1000)).toStrictEqual({ ok: true, reason });
  });

  it('rejects a reason one character over maxLength', () => {
    expect(prepareReason('a'.repeat(1001), 1000)).toStrictEqual({
      ok: false,
      message: 'Reason must be 1000 characters or fewer.',
    });
  });

  it('uses the given maxLength in the too-long message', () => {
    expect(prepareReason('abcde', 5)).toStrictEqual({
      ok: true,
      reason: 'abcde',
    });
    expect(prepareReason('abcdef', 5)).toStrictEqual({
      ok: false,
      message: 'Reason must be 5 characters or fewer.',
    });
  });

  it('measures length after NFC normalisation', () => {
    const decomposed = 'e\u0301'.repeat(10);
    expect(prepareReason(decomposed, 10)).toStrictEqual({
      ok: true,
      reason: '\u00e9'.repeat(10),
    });
    expect(prepareReason(decomposed, 9)).toStrictEqual({
      ok: false,
      message: 'Reason must be 9 characters or fewer.',
    });
  });

  it('measures length after trimming', () => {
    const padded = `  ${'a'.repeat(10)}  `;
    expect(prepareReason(padded, 10)).toStrictEqual({
      ok: true,
      reason: 'a'.repeat(10),
    });
  });

  it('returns Enter a reason. for whitespace only even with maxLength 0', () => {
    expect(prepareReason('   ', 0)).toStrictEqual({
      ok: false,
      message: 'Enter a reason.',
    });
  });

  it('rejects a single character when maxLength is 0', () => {
    expect(prepareReason('a', 0)).toStrictEqual({
      ok: false,
      message: 'Reason must be 0 characters or fewer.',
    });
  });
});

// ---------------------------------------------------------------------------
// approveErrorMessage
// ---------------------------------------------------------------------------

describe('approveErrorMessage', () => {
  it.each([
    ['SELF_APPROVAL_NOT_ALLOWED', 'You cannot approve your own content.'],
    ['CAMPAIGN_NOT_ACTIVE', 'This campaign is not active.'],
    [
      'SLOT_TERMS_MISSING',
      'This slot has no valid view target, so it cannot be approved.',
    ],
    ['PLATFORM_NOT_SUPPORTED', 'Approval is not available for this platform.'],
  ])('maps the %s code to its message for any status', (code, message) => {
    expect(approveErrorMessage(403, { code })).toBe(message);
    expect(approveErrorMessage(409, { code })).toBe(message);
    expect(approveErrorMessage(422, { code })).toBe(message);
    expect(approveErrorMessage(500, { code })).toBe(message);
  });

  it('maps the real approve route bodies', () => {
    expect(
      approveErrorMessage(403, {
        error: 'You cannot approve your own content',
        code: 'SELF_APPROVAL_NOT_ALLOWED',
      }),
    ).toBe('You cannot approve your own content.');
    expect(
      approveErrorMessage(409, {
        error: 'Campaign is not active',
        code: 'CAMPAIGN_NOT_ACTIVE',
      }),
    ).toBe('This campaign is not active.');
    expect(
      approveErrorMessage(409, {
        error: 'Slot terms are missing or invalid',
        code: 'SLOT_TERMS_MISSING',
      }),
    ).toBe('This slot has no valid view target, so it cannot be approved.');
    expect(
      approveErrorMessage(422, {
        error: 'Approval is not yet available for this platform',
        code: 'PLATFORM_NOT_SUPPORTED',
        platform: 'INSTAGRAM',
      }),
    ).toBe('Approval is not available for this platform.');
  });

  it('lets a known code win over the 409 social-account error', () => {
    expect(
      approveErrorMessage(409, {
        code: 'SLOT_TERMS_MISSING',
        error: 'Social account has been revoked. Please reconnect.',
      }),
    ).toBe('This slot has no valid view target, so it cannot be approved.');
  });

  it('lets a known code win over the 422 status message', () => {
    expect(
      approveErrorMessage(422, {
        code: 'PLATFORM_NOT_SUPPORTED',
        error: 'Social account has been revoked. Please reconnect.',
      }),
    ).toBe('Approval is not available for this platform.');
  });

  it.each([
    'Social account not found for YouTube content',
    'Social account has been revoked. Please reconnect.',
    'Social account token not available. Please reconnect.',
  ])(
    'maps the 409 social-account error %s to the reconnect message',
    (error) => {
      expect(approveErrorMessage(409, { error })).toBe(
        'The creator needs to reconnect their YouTube account before you can approve.',
      );
    },
  );

  it('maps a 409 with an unknown code and a social-account error to reconnect', () => {
    expect(
      approveErrorMessage(409, {
        code: 'SOME_FUTURE_CODE',
        error: 'Social account token not available. Please reconnect.',
      }),
    ).toBe(
      'The creator needs to reconnect their YouTube account before you can approve.',
    );
  });

  it.each([
    'Social account has been revoked. Please reconnect',
    'social account has been revoked. Please reconnect.',
    ' Social account has been revoked. Please reconnect.',
    'Social account has been revoked. Please reconnect. ',
    'Social account not found for YouTube content.',
    'Social account token not available. Please reconnect',
    'The creator needs to reconnect their YouTube account before you can approve.',
    'You cannot approve your own content',
    'Slot approval failed. Another request may have already approved it.',
    'Slot not in submitted state',
    SENTINEL,
  ])('returns the generic 409 message for the non-matching error %s', (error) => {
    const result = approveErrorMessage(409, { error });
    expect(result).toBe('This submission changed. Reload the page.');
    expect(result).not.toContain(SENTINEL);
  });

  it.each([
    [null],
    [undefined],
    ['plain text'],
    [42],
    [[]],
    [{}],
    [{ error: 42 }],
    [{ error: null }],
    [{ error: ['Social account has been revoked. Please reconnect.'] }],
    [{ error: { message: 'Social account has been revoked. Please reconnect.' } }],
  ])('returns the generic 409 message for the body %o', (body) => {
    expect(approveErrorMessage(409, body)).toBe(
      'This submission changed. Reload the page.',
    );
  });

  it('returns the Shorts message for a 422 without a known code', () => {
    const expected =
      'YouTube has not confirmed this video as a Short. A newly uploaded video can take a while to appear, so try again later.';
    expect(
      approveErrorMessage(422, {
        error: 'Content is not classified as a Short by YouTube',
        reason: 'creatorContentType dimension returned non-SHORTS',
      }),
    ).toBe(expected);
    expect(approveErrorMessage(422, { error: SENTINEL })).toBe(expected);
    expect(approveErrorMessage(422, { error: SENTINEL })).not.toContain(
      SENTINEL,
    );
    expect(approveErrorMessage(422, null)).toBe(expected);
  });

  it('returns the check-failed message for a 502', () => {
    const expected =
      'YouTube could not check the video. Try again later. If it keeps failing, ask the creator to reconnect YouTube.';
    expect(
      approveErrorMessage(502, {
        error: 'Could not verify content right now. Please try again later.',
      }),
    ).toBe(expected);
    expect(approveErrorMessage(502, { error: SENTINEL })).toBe(expected);
    expect(approveErrorMessage(502, null)).toBe(expected);
  });

  it.each([
    '__proto__',
    'constructor',
    'prototype',
    'toString',
    'hasOwnProperty',
    'valueOf',
    '',
  ])(
    'ignores the hostile code %s and falls back by status',
    (code) => {
      expect(approveErrorMessage(500, { code })).toBe(GENERIC);
      expect(approveErrorMessage(409, { code })).toBe(
        'This submission changed. Reload the page.',
      );
      expect(approveErrorMessage(400, { code })).toBe(
        'Check the details and try again.',
      );
    },
  );

  it('ignores a code that is an own prototype name added by JSON', () => {
    const body: unknown = JSON.parse('{"__proto__":{"code":"CAMPAIGN_NOT_ACTIVE"}}');
    expect(approveErrorMessage(500, body)).toBe(GENERIC);
    expect(approveErrorMessage(409, body)).toBe(
      'This submission changed. Reload the page.',
    );
  });

  it('ignores an inherited code', () => {
    const body = Object.create({
      code: 'SELF_APPROVAL_NOT_ALLOWED',
    }) as unknown;
    expect(approveErrorMessage(500, body)).toBe(GENERIC);
    expect(approveErrorMessage(409, body)).toBe(
      'This submission changed. Reload the page.',
    );
  });

  it.each([
    [123],
    [null],
    [['CAMPAIGN_NOT_ACTIVE']],
    [{ code: 'CAMPAIGN_NOT_ACTIVE' }],
  ])('ignores the non-matching own code %o and falls back by status', (code) => {
    expect(approveErrorMessage(500, { code })).toBe(GENERIC);
  });

  it('falls back to campaignErrorMessage for other statuses', () => {
    expect(approveErrorMessage(400, null)).toBe(
      'Check the details and try again.',
    );
    expect(approveErrorMessage(401, null)).toBe(
      'Your session has expired. Sign in again.',
    );
    expect(approveErrorMessage(403, null)).toBe(PERMISSION);
    expect(approveErrorMessage(403, { error: 'Account disabled' })).toBe(
      DISABLED,
    );
    expect(approveErrorMessage(404, null)).toBe('Not found. Reload the page.');
    expect(approveErrorMessage(500, null)).toBe(GENERIC);
    expect(approveErrorMessage(500, { error: SENTINEL, code: SENTINEL })).toBe(
      GENERIC,
    );
    expect(approveErrorMessage(500, { error: SENTINEL })).not.toContain(
      SENTINEL,
    );
  });

  it('returns the same sentence as campaignErrorMessage for an unknown status', () => {
    expect(approveErrorMessage(418, { error: SENTINEL })).toBe(
      campaignErrorMessage(418, { error: SENTINEL }),
    );
  });
});

// ---------------------------------------------------------------------------
// reviewErrorMessage
// ---------------------------------------------------------------------------

describe('reviewErrorMessage', () => {
  it.each([
    [403, 'SELF_ACTION_NOT_ALLOWED', 'You cannot review your own slot.'],
    [409, 'CAMPAIGN_NOT_ACTIVE', 'This campaign is not active.'],
    [409, 'SLOT_NOT_SUBMITTED', 'This submission changed. Reload the page.'],
    [409, 'SLOT_CONFLICT', 'This submission changed. Reload the page.'],
    [409, 'SLOT_NOT_DISPUTABLE', 'This slot can no longer be disputed.'],
  ])(
    'maps status %i with code %s to its message',
    (status, code, message) => {
      expect(reviewErrorMessage(status, { code })).toBe(message);
      expect(reviewErrorMessage(500, { code })).toBe(message);
      expect(reviewErrorMessage(403, { code, error: SENTINEL })).toBe(message);
    },
  );

  it('maps the real reject and dispute route bodies', () => {
    expect(
      reviewErrorMessage(403, {
        error: 'You cannot reject your own content',
        code: 'SELF_ACTION_NOT_ALLOWED',
      }),
    ).toBe('You cannot review your own slot.');
    expect(
      reviewErrorMessage(403, {
        error: 'You cannot dispute your own slot',
        code: 'SELF_ACTION_NOT_ALLOWED',
      }),
    ).toBe('You cannot review your own slot.');
    expect(
      reviewErrorMessage(409, {
        error: 'Campaign is not active',
        code: 'CAMPAIGN_NOT_ACTIVE',
      }),
    ).toBe('This campaign is not active.');
    expect(
      reviewErrorMessage(409, {
        error: 'Content has not been submitted for review',
        code: 'SLOT_NOT_SUBMITTED',
      }),
    ).toBe('This submission changed. Reload the page.');
    expect(
      reviewErrorMessage(409, {
        error: 'Slot changed. Reload and retry.',
        code: 'SLOT_CONFLICT',
      }),
    ).toBe('This submission changed. Reload the page.');
    expect(
      reviewErrorMessage(409, {
        error: 'Slot cannot be disputed in its current state',
        code: 'SLOT_NOT_DISPUTABLE',
      }),
    ).toBe('This slot can no longer be disputed.');
  });

  it('does not map the approve-only codes', () => {
    expect(
      reviewErrorMessage(403, { code: 'SELF_APPROVAL_NOT_ALLOWED' }),
    ).toBe(PERMISSION);
    expect(reviewErrorMessage(409, { code: 'SLOT_TERMS_MISSING' })).toBe(
      GENERIC,
    );
    expect(reviewErrorMessage(422, { code: 'PLATFORM_NOT_SUPPORTED' })).toBe(
      GENERIC,
    );
  });

  it('ignores the 409 social-account error strings', () => {
    expect(
      reviewErrorMessage(409, {
        error: 'Social account has been revoked. Please reconnect.',
      }),
    ).toBe(GENERIC);
  });

  it.each([
    '__proto__',
    'constructor',
    'prototype',
    'toString',
    'hasOwnProperty',
    'valueOf',
    'SELF_ACTION_NOT_ALLOWED ',
    'self_action_not_allowed',
    '',
  ])('ignores the hostile code %s and falls back by status', (code) => {
    expect(reviewErrorMessage(403, { code })).toBe(PERMISSION);
    expect(reviewErrorMessage(409, { code })).toBe(GENERIC);
    expect(reviewErrorMessage(500, { code })).toBe(GENERIC);
    expect(reviewErrorMessage(400, { code })).toBe(
      'Check the details and try again.',
    );
  });

  it('ignores a code that is an own prototype name added by JSON', () => {
    const body: unknown = JSON.parse(
      '{"__proto__":{"code":"SELF_ACTION_NOT_ALLOWED"}}',
    );
    expect(reviewErrorMessage(500, body)).toBe(GENERIC);
    expect(reviewErrorMessage(403, body)).toBe(PERMISSION);
  });

  it('ignores an inherited code', () => {
    const body = Object.create({
      code: 'SELF_ACTION_NOT_ALLOWED',
    }) as unknown;
    expect(reviewErrorMessage(403, body)).toBe(PERMISSION);
    expect(reviewErrorMessage(409, body)).toBe(GENERIC);
    expect(reviewErrorMessage(500, body)).toBe(GENERIC);
  });

  it.each([
    [123],
    [null],
    [['SLOT_CONFLICT']],
    [{ code: 'SLOT_CONFLICT' }],
  ])('ignores the non-matching own code %o and falls back by status', (code) => {
    expect(reviewErrorMessage(409, { code })).toBe(GENERIC);
  });

  it.each([
    [null],
    [undefined],
    ['plain text'],
    [42],
    [[]],
    [{}],
    [{ error: SENTINEL }],
    [{ error: 42 }],
  ])('falls back by status for the body %o', (body) => {
    expect(reviewErrorMessage(400, body)).toBe(
      'Check the details and try again.',
    );
    expect(reviewErrorMessage(409, body)).toBe(GENERIC);
    expect(reviewErrorMessage(500, body)).toBe(GENERIC);
    expect(reviewErrorMessage(409, body)).not.toContain(SENTINEL);
  });

  it('falls back to campaignErrorMessage for the status sentences', () => {
    expect(reviewErrorMessage(400, null)).toBe(
      'Check the details and try again.',
    );
    expect(reviewErrorMessage(401, null)).toBe(
      'Your session has expired. Sign in again.',
    );
    expect(reviewErrorMessage(403, null)).toBe(PERMISSION);
    expect(reviewErrorMessage(403, { error: 'Account disabled' })).toBe(
      DISABLED,
    );
    expect(reviewErrorMessage(404, null)).toBe('Not found. Reload the page.');
    expect(reviewErrorMessage(500, null)).toBe(GENERIC);
    expect(reviewErrorMessage(418, { error: SENTINEL })).toBe(
      campaignErrorMessage(418, { error: SENTINEL }),
    );
    expect(
      reviewErrorMessage(409, { error: SENTINEL, code: SENTINEL }),
    ).not.toContain(SENTINEL);
  });
});
