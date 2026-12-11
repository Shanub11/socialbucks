// apps/web/src/lib/creator/invite-view.ts
//
// Pure helpers for the invitations UI: the error-code to message mapping, basis
// points to a percent label, an IST timestamp, and the confirm/accept reducer.
//
// No Prisma, Next or React imports, so the client component and the unit tests
// can both import this module without pulling the database into the browser.

export type InviteAction = 'accept' | 'decline';

/**
 * Server error codes and the sentence the creator sees.
 *
 * A plain object with own-property checks only: `code` comes from a response
 * body the browser did not create, so '__proto__' or 'toString' must fall
 * through to the generic message, never to an inherited member.
 */
const ERROR_MESSAGES: Record<string, string> = {
  SLOT_NOT_INVITED: 'This invitation is no longer pending.',
  INVITE_EXPIRED: 'This invitation has expired.',
  CAMPAIGN_NOT_ACTIVE: 'This campaign is no longer active.',
  SUBMISSION_DEADLINE_PASSED:
    'The submission deadline for this campaign has passed.',
  YOUTUBE_ACCOUNT_REQUIRED: 'Connect a YouTube account before accepting.',
  SLOT_CONFLICT: 'This invitation changed. Please review it and try again.',
};

const GENERIC_MESSAGES: Record<InviteAction, string> = {
  accept: 'Could not accept the invitation. Please try again.',
  decline: 'Could not decline the invitation. Please try again.',
};

/**
 * The codes that mean the invite on screen is stale, so the page should reload
 * its data. YOUTUBE_ACCOUNT_REQUIRED is not one of them: nothing changed on the
 * server, the creator has to visit their account settings instead.
 */
const REFRESH_CODES: Record<string, true> = {
  SLOT_NOT_INVITED: true,
  INVITE_EXPIRED: true,
  CAMPAIGN_NOT_ACTIVE: true,
  SUBMISSION_DEADLINE_PASSED: true,
  SLOT_CONFLICT: true,
};

/** The sentence for one server error code, or the generic one for that action. */
export function inviteErrorMessage(code: unknown, action: InviteAction): string {
  if (typeof code === 'string' && Object.hasOwn(ERROR_MESSAGES, code)) {
    return ERROR_MESSAGES[code];
  }
  return GENERIC_MESSAGES[action];
}

/** True only for the codes that mean this invite is no longer actionable. */
export function shouldRefreshAfterError(code: unknown): boolean {
  return typeof code === 'string' && Object.hasOwn(REFRESH_CODES, code);
}

/**
 * Basis points as a percent label, with integer maths only.
 *
 * 200n -> "2%", 250n -> "2.5%", 5n -> "0.05%", 1n -> "0.01%". Two decimal
 * places is all the accuracy a rate label needs, and trimming trailing zeros
 * keeps "2%" instead of "2.00%".
 */
export function formatBpsAsPercent(bps: bigint): string {
  if (typeof bps !== 'bigint') {
    throw new RangeError('bps must be a bigint');
  }
  if (bps < 0n || bps > 10000n) {
    throw new RangeError('bps must be between 0 and 10000');
  }
  if (bps === 0n) {
    return '0%';
  }

  const whole = bps / 100n;
  const fraction = bps % 100n;
  if (fraction === 0n) {
    return `${whole}%`;
  }

  const hundredths = fraction.toString().padStart(2, '0').replace(/0+$/, '');
  return `${whole}.${hundredths}%`;
}

/**
 * Invite and deadline timestamps, always in India Standard Time.
 *
 * The zone is fixed rather than taken from the server, so the same row reads
 * the same in every environment; the launch market is India.
 */
const INVITE_DATE_FORMAT = new Intl.DateTimeFormat('en-IN', {
  day: 'numeric',
  month: 'short',
  year: 'numeric',
  hour: 'numeric',
  minute: '2-digit',
  hour12: true,
  timeZone: 'Asia/Kolkata',
});

/** A display timestamp for an ISO string, or "Unknown date" for anything else. */
export function formatInviteDateTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return 'Unknown date';
  }
  return `${INVITE_DATE_FORMAT.format(date)} IST`;
}

/**
 * The confirm step for one card.
 *
 * Accept and Decline are destructive-ish and a double click is common, so the
 * phase is explicit: only 'confirming' can move to 'submitting', which makes a
 * second request from the same card impossible by construction.
 */
export type ConfirmState =
  | { phase: 'idle' }
  | { phase: 'confirming'; action: InviteAction }
  | { phase: 'submitting'; action: InviteAction }
  | { phase: 'error'; message: string };

export type ConfirmEvent =
  | { type: 'ask'; action: InviteAction }
  | { type: 'cancel' }
  | { type: 'submit' }
  | { type: 'fail'; message: string }
  | { type: 'done' };

/**
 * The reducer for one card's confirm flow. An event that does not apply in the
 * current phase returns the SAME state object, so React never re-renders and no
 * button can start a second request.
 */
export function inviteActionReducer(
  state: ConfirmState,
  event: ConfirmEvent,
): ConfirmState {
  switch (event.type) {
    case 'ask':
      return state.phase === 'idle' || state.phase === 'error'
        ? { phase: 'confirming', action: event.action }
        : state;
    case 'cancel':
      return state.phase === 'confirming' || state.phase === 'error'
        ? { phase: 'idle' }
        : state;
    case 'submit':
      return state.phase === 'confirming'
        ? { phase: 'submitting', action: state.action }
        : state;
    case 'fail':
      return state.phase === 'submitting'
        ? { phase: 'error', message: event.message }
        : state;
    case 'done':
      return state.phase === 'submitting' ? { phase: 'idle' } : state;
    default:
      return state;
  }
}
