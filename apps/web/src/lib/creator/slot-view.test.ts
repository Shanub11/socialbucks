// apps/web/src/lib/creator/slot-view.test.ts
//
// Unit tests for the pure Campaigns page helpers. No database, no React: these
// run in the normal web suite and fail if a mapping, a block rule or a label
// changes.

import { describe, expect, it } from 'vitest';

import {
  prepareContentUrl,
  resolveSubmitBlock,
  slotStatusLabel,
  submitErrorInfo,
} from './slot-view';

const MS_PER_DAY = 86_400_000;
const NOW = new Date('2026-12-26T12:00:00.000Z');
const FUTURE = new Date(NOW.getTime() + 7 * MS_PER_DAY);
const PAST = new Date(NOW.getTime() - MS_PER_DAY);
const MAX_URL_LENGTH = 2048;

const DEFAULT_MESSAGE = 'Could not submit your content. Please try again.';

// -----------------------------------------------------------------------------
// submitErrorInfo
// -----------------------------------------------------------------------------

const ERROR_CASES: ReadonlyArray<
  readonly [number, unknown, string, boolean]
> = [
  [401, null, 'Please sign in again.', false],
  [401, { error: 'Unauthorized' }, 'Please sign in again.', false],
  [
    400,
    { error: 'Invalid request body' },
    'That does not look like a YouTube video link. Paste the full link to your video.',
    false,
  ],
  [
    400,
    { error: 'Invalid JSON' },
    'That does not look like a YouTube video link. Paste the full link to your video.',
    false,
  ],
  [
    400,
    { error: 'Unsupported or malformed content URL' },
    'That does not look like a YouTube video link. Paste the full link to your video.',
    false,
  ],
  [
    404,
    { error: 'Not found' },
    'This campaign slot could not be found. Refreshing the list.',
    true,
  ],
  [
    404,
    null,
    'This campaign slot could not be found. Refreshing the list.',
    true,
  ],
  [
    409,
    { error: 'Campaign is not active', code: 'CAMPAIGN_NOT_ACTIVE' },
    'This campaign is no longer active, so content cannot be submitted.',
    true,
  ],
  [
    409,
    { error: 'The submission deadline has passed', code: 'SUBMISSION_DEADLINE_PASSED' },
    'The submission deadline has passed.',
    true,
  ],
  [
    409,
    { error: 'YouTube connection needs to be re-authorized', code: 'REAUTH_REQUIRED' },
    'Your YouTube connection needs to be reconnected. Open Social accounts and reconnect, then try again.',
    false,
  ],
  [
    409,
    { error: 'Slot not in accepted state', currentStatus: 'ACCEPTED', expectedStatus: 'ACCEPTED' },
    'This slot was already submitted or has changed. Refreshing the list.',
    true,
  ],
  [
    409,
    { error: 'Slot already submitted', currentStatus: 'CONTENT_SUBMITTED' },
    'This slot was already submitted or has changed. Refreshing the list.',
    true,
  ],
  [
    409,
    { error: 'No active social account for platform', platform: 'YOUTUBE', message: 'Connect your youtube account first' },
    'Connect your YouTube channel first, on Social accounts.',
    false,
  ],
  [
    422,
    { error: 'Submission is not yet available for this platform', code: 'PLATFORM_NOT_SUPPORTED', platform: 'INSTAGRAM' },
    'Only YouTube videos can be submitted right now.',
    false,
  ],
  [
    422,
    { error: 'Video not found or not accessible', code: 'CONTENT_NOT_FOUND' },
    'We could not find that video. Check the link and try again.',
    false,
  ],
  [
    422,
    { error: 'This video does not belong to your connected YouTube channel', code: 'CONTENT_OWNERSHIP_MISMATCH' },
    'That video does not belong to your connected YouTube channel.',
    false,
  ],
  [
    502,
    { error: 'Could not verify video ownership with YouTube. Please try again.' },
    'We could not verify the video with YouTube just now. Please try again in a minute.',
    false,
  ],
  [500, { error: 'Platform not supported' }, DEFAULT_MESSAGE, false],
  [403, { error: 'Account disabled' }, DEFAULT_MESSAGE, false],
  [503, { error: 'Service temporarily unavailable' }, DEFAULT_MESSAGE, false],
  [418, { error: 'Teapot' }, DEFAULT_MESSAGE, false],
  [409, { error: 'Something else' }, DEFAULT_MESSAGE, false],
  [422, { error: 'Something else' }, DEFAULT_MESSAGE, false],
  [409, { error: 'Something else', code: 'UNKNOWN_CODE' }, DEFAULT_MESSAGE, false],
];

describe('submitErrorInfo', () => {
  it.each(ERROR_CASES)(
    'maps status %s with body %j to its message and refresh flag',
    (httpStatus, body, message, refresh) => {
      expect(submitErrorInfo(httpStatus, body)).toEqual({ message, refresh });
    },
  );

  it.each([null, undefined, 'a string', 42, true, ['CAMPAIGN_NOT_ACTIVE']])(
    'returns the default for a non-object body %j',
    (body) => {
      expect(submitErrorInfo(409, body)).toEqual({
        message: DEFAULT_MESSAGE,
        refresh: false,
      });
      expect(submitErrorInfo(422, body)).toEqual({
        message: DEFAULT_MESSAGE,
        refresh: false,
      });
    },
  );

  it.each(['__proto__', 'constructor', 'toString'])(
    'never resolves the prototype key code %s',
    (code) => {
      expect(submitErrorInfo(409, { code })).toEqual({
        message: DEFAULT_MESSAGE,
        refresh: false,
      });
      expect(submitErrorInfo(422, { code })).toEqual({
        message: DEFAULT_MESSAGE,
        refresh: false,
      });
    },
  );

  it.each([Number.NaN, 0, -1, 599, Number.POSITIVE_INFINITY])(
    'returns the default for the unmapped status %s',
    (httpStatus) => {
      expect(submitErrorInfo(httpStatus, null)).toEqual({
        message: DEFAULT_MESSAGE,
        refresh: false,
      });
    },
  );
});

// -----------------------------------------------------------------------------
// resolveSubmitBlock
// -----------------------------------------------------------------------------

const BASE_INPUT = {
  status: 'ACCEPTED',
  campaignStatus: 'ACTIVE',
  campaignDeleted: false,
  organizationDeleted: false,
  submissionDeadline: FUTURE,
};

describe('resolveSubmitBlock', () => {
  it.each([
    'INVITED',
    'CONTENT_SUBMITTED',
    'CONTENT_APPROVED',
    'IN_PROGRESS',
    'COMPLETED',
    'DISPUTED',
    'CANCELLED',
    'DECLINED',
    'EXPIRED',
    'CLOSED',
    'SOMETHING_ELSE',
  ])('returns null for the non-ACCEPTED status %s', (status) => {
    expect(
      resolveSubmitBlock(
        {
          status,
          campaignStatus: 'PAUSED',
          campaignDeleted: true,
          organizationDeleted: true,
          submissionDeadline: PAST,
        },
        NOW,
      ),
    ).toBeNull();
  });

  it('returns null for ACCEPTED with an active campaign and a future deadline', () => {
    expect(resolveSubmitBlock(BASE_INPUT, NOW)).toBeNull();
  });

  it.each([
    { label: 'DRAFT', campaignStatus: 'DRAFT' },
    { label: 'PAUSED', campaignStatus: 'PAUSED' },
    { label: 'COMPLETED', campaignStatus: 'COMPLETED' },
    { label: 'CANCELLED', campaignStatus: 'CANCELLED' },
  ])('blocks with CAMPAIGN_NOT_ACTIVE when the campaign is $label', (testCase) => {
    expect(
      resolveSubmitBlock(
        { ...BASE_INPUT, campaignStatus: testCase.campaignStatus },
        NOW,
      ),
    ).toBe('CAMPAIGN_NOT_ACTIVE');
  });

  it('blocks with CAMPAIGN_NOT_ACTIVE when the campaign is soft-deleted', () => {
    expect(
      resolveSubmitBlock({ ...BASE_INPUT, campaignDeleted: true }, NOW),
    ).toBe('CAMPAIGN_NOT_ACTIVE');
  });

  it('blocks with CAMPAIGN_NOT_ACTIVE when the organization is soft-deleted', () => {
    expect(
      resolveSubmitBlock({ ...BASE_INPUT, organizationDeleted: true }, NOW),
    ).toBe('CAMPAIGN_NOT_ACTIVE');
  });

  it('checks the campaign before the deadline', () => {
    expect(
      resolveSubmitBlock(
        { ...BASE_INPUT, campaignDeleted: true, submissionDeadline: PAST },
        NOW,
      ),
    ).toBe('CAMPAIGN_NOT_ACTIVE');
  });

  it('blocks with SUBMISSION_DEADLINE_PASSED when the deadline is past', () => {
    expect(
      resolveSubmitBlock({ ...BASE_INPUT, submissionDeadline: PAST }, NOW),
    ).toBe('SUBMISSION_DEADLINE_PASSED');
  });

  it('blocks with SUBMISSION_DEADLINE_PASSED when the deadline equals now', () => {
    expect(
      resolveSubmitBlock(
        { ...BASE_INPUT, submissionDeadline: new Date(NOW.getTime()) },
        NOW,
      ),
    ).toBe('SUBMISSION_DEADLINE_PASSED');
  });

  it('blocks with SUBMISSION_DEADLINE_PASSED when the deadline is null', () => {
    expect(
      resolveSubmitBlock({ ...BASE_INPUT, submissionDeadline: null }, NOW),
    ).toBe('SUBMISSION_DEADLINE_PASSED');
  });

  it('allows a deadline one millisecond after now', () => {
    expect(
      resolveSubmitBlock(
        {
          ...BASE_INPUT,
          submissionDeadline: new Date(NOW.getTime() + 1),
        },
        NOW,
      ),
    ).toBeNull();
  });
});

// -----------------------------------------------------------------------------
// prepareContentUrl
// -----------------------------------------------------------------------------

describe('prepareContentUrl', () => {
  it('rejects an empty string', () => {
    expect(prepareContentUrl('')).toEqual({
      ok: false,
      message: 'Paste the link to your video.',
    });
  });

  it('rejects spaces only', () => {
    expect(prepareContentUrl('     ')).toEqual({
      ok: false,
      message: 'Paste the link to your video.',
    });
  });

  it('rejects tabs and newlines only', () => {
    expect(prepareContentUrl('\t\n\r\t')).toEqual({
      ok: false,
      message: 'Paste the link to your video.',
    });
  });

  it('trims surrounding whitespace', () => {
    expect(
      prepareContentUrl('  https://www.youtube.com/watch?v=abc123 \n'),
    ).toEqual({ ok: true, url: 'https://www.youtube.com/watch?v=abc123' });
  });

  it('accepts a URL of exactly the maximum length', () => {
    const url = `https://example.com/${'a'.repeat(MAX_URL_LENGTH - 20)}`;
    expect(url.length).toBe(MAX_URL_LENGTH);
    expect(prepareContentUrl(url)).toEqual({ ok: true, url });
  });

  it('rejects a URL one over the maximum length', () => {
    const url = `https://example.com/${'a'.repeat(MAX_URL_LENGTH - 19)}`;
    expect(url.length).toBe(MAX_URL_LENGTH + 1);
    expect(prepareContentUrl(url)).toEqual({
      ok: false,
      message: 'That link is too long.',
    });
  });

  it('measures the length after trimming', () => {
    const url = `https://example.com/${'a'.repeat(MAX_URL_LENGTH - 20)}`;
    expect(prepareContentUrl(`  ${url}  `)).toEqual({ ok: true, url });
  });

  it('accepts an unrelated https URL without judging the platform', () => {
    expect(prepareContentUrl('https://vimeo.com/123456')).toEqual({
      ok: true,
      url: 'https://vimeo.com/123456',
    });
  });
});

// -----------------------------------------------------------------------------
// slotStatusLabel
// -----------------------------------------------------------------------------

const STATUS_CASES: ReadonlyArray<readonly [string, string]> = [
  ['ACCEPTED', 'Waiting for your content'],
  ['CONTENT_SUBMITTED', 'Submitted, waiting for brand review'],
  ['CONTENT_APPROVED', 'Approved'],
  ['IN_PROGRESS', 'Approved, views are being tracked'],
  ['COMPLETED', 'Completed'],
  ['DISPUTED', 'In dispute'],
  ['CANCELLED', 'Cancelled'],
  ['CLOSED', 'Closed'],
  ['INVITED', 'Unknown status'],
  ['DECLINED', 'Unknown status'],
  ['EXPIRED', 'Unknown status'],
];

describe('slotStatusLabel', () => {
  it.each(STATUS_CASES)('labels %s as %s', (status, label) => {
    expect(slotStatusLabel(status)).toBe(label);
  });

  it('returns Unknown status for an unknown string', () => {
    expect(slotStatusLabel('NOT_A_STATUS')).toBe('Unknown status');
  });

  it('returns Unknown status for __proto__', () => {
    expect(slotStatusLabel('__proto__')).toBe('Unknown status');
  });

  it('returns Unknown status for constructor and toString', () => {
    expect(slotStatusLabel('constructor')).toBe('Unknown status');
    expect(slotStatusLabel('toString')).toBe('Unknown status');
  });
});
