// apps/web/src/lib/creator/invite-view.test.ts
//
// Unit tests for the pure invitation view helpers. No database, no React: these
// run in the normal web suite and fail if a mapping, a format or a reducer
// transition changes.

import { describe, expect, it } from 'vitest';

import {
  formatBpsAsPercent,
  formatInviteDateTime,
  inviteActionReducer,
  inviteErrorMessage,
  shouldRefreshAfterError,
  type ConfirmState,
} from './invite-view';

const KNOWN_CODES = [
  'SLOT_NOT_INVITED',
  'INVITE_EXPIRED',
  'CAMPAIGN_NOT_ACTIVE',
  'SUBMISSION_DEADLINE_PASSED',
  'YOUTUBE_ACCOUNT_REQUIRED',
  'SLOT_CONFLICT',
];

const GENERIC_ACCEPT = 'Could not accept the invitation. Please try again.';
const GENERIC_DECLINE = 'Could not decline the invitation. Please try again.';

const MESSAGE_CASES: ReadonlyArray<readonly [string, string]> = [
  ['SLOT_NOT_INVITED', 'This invitation is no longer pending.'],
  ['INVITE_EXPIRED', 'This invitation has expired.'],
  ['CAMPAIGN_NOT_ACTIVE', 'This campaign is no longer active.'],
  [
    'SUBMISSION_DEADLINE_PASSED',
    'The submission deadline for this campaign has passed.',
  ],
  ['YOUTUBE_ACCOUNT_REQUIRED', 'Connect a YouTube account before accepting.'],
  ['SLOT_CONFLICT', 'This invitation changed. Please review it and try again.'],
];

const NON_STRING_INPUTS: ReadonlyArray<unknown> = [
  undefined,
  null,
  42,
  true,
  {},
  ['SLOT_NOT_INVITED'],
];

const BPS_CASES: ReadonlyArray<readonly [bigint, string]> = [
  [200n, '2%'],
  [250n, '2.5%'],
  [100n, '1%'],
  [10n, '0.1%'],
  [5n, '0.05%'],
  [1n, '0.01%'],
  [0n, '0%'],
  [10000n, '100%'],
  [9999n, '99.99%'],
];

const INVALID_BPS_CASES: ReadonlyArray<readonly [string, bigint]> = [
  ['a number', 200 as unknown as bigint],
  ['a string', '200' as unknown as bigint],
  ['null', null as unknown as bigint],
  ['undefined', undefined as unknown as bigint],
];

describe('inviteErrorMessage', () => {
  it.each(MESSAGE_CASES)('maps %s to its message for accept', (code, message) => {
    expect(inviteErrorMessage(code, 'accept')).toBe(message);
  });

  it('returns the same message for the same code when declining', () => {
    for (const code of KNOWN_CODES) {
      expect(inviteErrorMessage(code, 'decline')).toBe(
        inviteErrorMessage(code, 'accept'),
      );
    }
  });

  it('returns the generic accept message for an unknown code', () => {
    expect(inviteErrorMessage('SOMETHING_ELSE', 'accept')).toBe(GENERIC_ACCEPT);
  });

  it('returns the generic decline message for an unknown code', () => {
    expect(inviteErrorMessage('SOMETHING_ELSE', 'decline')).toBe(
      GENERIC_DECLINE,
    );
  });

  it.each(['__proto__', 'constructor', 'toString', 'hasOwnProperty'])(
    'never resolves the prototype key %s',
    (code) => {
      expect(inviteErrorMessage(code, 'accept')).toBe(GENERIC_ACCEPT);
      expect(inviteErrorMessage(code, 'decline')).toBe(GENERIC_DECLINE);
    },
  );

  it.each(NON_STRING_INPUTS)(
    'returns the generic message for the non-string input %s',
    (code) => {
      expect(inviteErrorMessage(code, 'accept')).toBe(GENERIC_ACCEPT);
      expect(inviteErrorMessage(code, 'decline')).toBe(GENERIC_DECLINE);
    },
  );
});

describe('shouldRefreshAfterError', () => {
  it.each([
    'SLOT_NOT_INVITED',
    'INVITE_EXPIRED',
    'CAMPAIGN_NOT_ACTIVE',
    'SUBMISSION_DEADLINE_PASSED',
    'SLOT_CONFLICT',
  ])('asks for a refresh after %s', (code) => {
    expect(shouldRefreshAfterError(code)).toBe(true);
  });

  it('does not ask for a refresh after YOUTUBE_ACCOUNT_REQUIRED', () => {
    expect(shouldRefreshAfterError('YOUTUBE_ACCOUNT_REQUIRED')).toBe(false);
  });

  it('does not ask for a refresh after an unknown code', () => {
    expect(shouldRefreshAfterError('SOMETHING_ELSE')).toBe(false);
  });

  it.each(['__proto__', 'constructor', 'toString', 'hasOwnProperty'])(
    'does not ask for a refresh after the prototype key %s',
    (code) => {
      expect(shouldRefreshAfterError(code)).toBe(false);
    },
  );

  it.each([undefined, null, 0, false, {}])(
    'does not ask for a refresh after the non-string input %s',
    (code) => {
      expect(shouldRefreshAfterError(code)).toBe(false);
    },
  );
});

describe('formatBpsAsPercent', () => {
  it.each(BPS_CASES)('formats %s bps as %s', (bps, expected) => {
    expect(formatBpsAsPercent(bps)).toBe(expected);
  });

  it('never leaves a trailing dot', () => {
    for (const label of [
      formatBpsAsPercent(200n),
      formatBpsAsPercent(250n),
      formatBpsAsPercent(0n),
      formatBpsAsPercent(10000n),
    ]) {
      expect(label.endsWith('.')).toBe(false);
    }
  });

  it.each([-1n, -250n, 10001n, 999999n])('throws RangeError for %s bps', (bps) => {
    expect(() => formatBpsAsPercent(bps)).toThrow(RangeError);
  });

  it.each(INVALID_BPS_CASES)('throws RangeError for %s', (_label, bps) => {
    expect(() => formatBpsAsPercent(bps)).toThrow(RangeError);
  });
});

describe('formatInviteDateTime', () => {
  it('renders an ISO timestamp in India Standard Time', () => {
    expect(formatInviteDateTime('2026-12-12T10:00:00.000Z')).toBe(
      '12 Dec 2026, 3:30 pm IST',
    );
  });

  it('rolls the date over at midnight IST', () => {
    expect(formatInviteDateTime('2027-01-01T18:45:00.000Z')).toBe(
      '2 Jan 2027, 12:15 am IST',
    );
  });

  it.each(['not-a-date', '', ' '])('returns Unknown date for %s', (value) => {
    expect(formatInviteDateTime(value)).toBe('Unknown date');
  });
});

describe('inviteActionReducer', () => {
  const idle: ConfirmState = { phase: 'idle' };

  it('moves from idle to confirming on ask', () => {
    expect(inviteActionReducer(idle, { type: 'ask', action: 'accept' })).toEqual({
      phase: 'confirming',
      action: 'accept',
    });
  });

  it('moves from error to confirming on ask', () => {
    const error: ConfirmState = { phase: 'error', message: 'nope' };

    expect(
      inviteActionReducer(error, { type: 'ask', action: 'decline' }),
    ).toEqual({ phase: 'confirming', action: 'decline' });
  });

  it('ignores ask while confirming', () => {
    const confirming: ConfirmState = { phase: 'confirming', action: 'accept' };

    expect(
      inviteActionReducer(confirming, { type: 'ask', action: 'decline' }),
    ).toBe(confirming);
  });

  it('ignores ask while submitting', () => {
    const submitting: ConfirmState = { phase: 'submitting', action: 'accept' };

    expect(inviteActionReducer(submitting, { type: 'ask', action: 'accept' })).toBe(
      submitting,
    );
  });

  it('cancels a confirming state back to idle', () => {
    const confirming: ConfirmState = { phase: 'confirming', action: 'decline' };

    expect(inviteActionReducer(confirming, { type: 'cancel' })).toEqual({
      phase: 'idle',
    });
  });

  it('cancels an error state back to idle', () => {
    const error: ConfirmState = { phase: 'error', message: 'nope' };

    expect(inviteActionReducer(error, { type: 'cancel' })).toEqual({
      phase: 'idle',
    });
  });

  it('ignores cancel while idle', () => {
    expect(inviteActionReducer(idle, { type: 'cancel' })).toBe(idle);
  });

  it('ignores cancel while submitting', () => {
    const submitting: ConfirmState = { phase: 'submitting', action: 'accept' };

    expect(inviteActionReducer(submitting, { type: 'cancel' })).toBe(submitting);
  });

  it('submits the action that was confirmed', () => {
    const confirming: ConfirmState = { phase: 'confirming', action: 'decline' };

    expect(inviteActionReducer(confirming, { type: 'submit' })).toEqual({
      phase: 'submitting',
      action: 'decline',
    });
  });

  it('ignores submit while idle', () => {
    expect(inviteActionReducer(idle, { type: 'submit' })).toBe(idle);
  });

  it('ignores a second submit while submitting', () => {
    const submitting: ConfirmState = { phase: 'submitting', action: 'accept' };
    const once = inviteActionReducer(submitting, { type: 'submit' });

    expect(once).toBe(submitting);
    expect(inviteActionReducer(once, { type: 'submit' })).toBe(submitting);
  });

  it('records a failure while submitting', () => {
    const submitting: ConfirmState = { phase: 'submitting', action: 'accept' };

    expect(
      inviteActionReducer(submitting, { type: 'fail', message: 'try again' }),
    ).toEqual({ phase: 'error', message: 'try again' });
  });

  it('ignores fail while confirming', () => {
    const confirming: ConfirmState = { phase: 'confirming', action: 'accept' };

    expect(
      inviteActionReducer(confirming, { type: 'fail', message: 'try again' }),
    ).toBe(confirming);
  });

  it('returns to idle after done', () => {
    const submitting: ConfirmState = { phase: 'submitting', action: 'accept' };

    expect(inviteActionReducer(submitting, { type: 'done' })).toEqual({
      phase: 'idle',
    });
  });

  it('ignores done while confirming', () => {
    const confirming: ConfirmState = { phase: 'confirming', action: 'accept' };

    expect(inviteActionReducer(confirming, { type: 'done' })).toBe(confirming);
  });
});
