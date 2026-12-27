// apps/web/src/lib/creator/submit-state.test.ts
//
// Unit tests for the pure submit-content helpers. No database, no React: these
// run in the normal web suite and fail if a reducer transition or the link
// check changes.

import { describe, expect, it } from 'vitest';

import {
  safeContentHref,
  submitReducer,
  type SubmitEvent,
  type SubmitState,
} from './submit-state';

const WATCH_URL = 'https://www.youtube.com/watch?v=abc123';
const NEXT_URL = 'https://www.youtube.com/watch?v=def456';

const IDLE: SubmitState = { phase: 'idle' };
const CONFIRMING: SubmitState = { phase: 'confirming', url: WATCH_URL };
const SUBMITTING: SubmitState = { phase: 'submitting', url: WATCH_URL };
const ERROR: SubmitState = { phase: 'error', message: 'try again' };

const ASK: SubmitEvent = { type: 'ask', url: WATCH_URL };
const CANCEL: SubmitEvent = { type: 'cancel' };
const SUBMIT: SubmitEvent = { type: 'submit' };
const FAIL: SubmitEvent = { type: 'fail', message: 'server said no' };

type TransitionCase = {
  name: string;
  state: SubmitState;
  event: SubmitEvent;
  expected: SubmitState | null;
};

const TRANSITION_CASES: ReadonlyArray<TransitionCase> = [
  {
    name: 'idle + ask -> confirming with the url',
    state: IDLE,
    event: ASK,
    expected: { phase: 'confirming', url: WATCH_URL },
  },
  {
    name: 'idle + cancel -> same state',
    state: IDLE,
    event: CANCEL,
    expected: null,
  },
  {
    name: 'idle + submit -> same state',
    state: IDLE,
    event: SUBMIT,
    expected: null,
  },
  {
    name: 'idle + fail -> same state',
    state: IDLE,
    event: FAIL,
    expected: null,
  },
  {
    name: 'confirming + ask -> same state',
    state: CONFIRMING,
    event: ASK,
    expected: null,
  },
  {
    name: 'confirming + cancel -> idle',
    state: CONFIRMING,
    event: CANCEL,
    expected: { phase: 'idle' },
  },
  {
    name: 'confirming + submit -> submitting with the same url',
    state: CONFIRMING,
    event: SUBMIT,
    expected: { phase: 'submitting', url: WATCH_URL },
  },
  {
    name: 'confirming + fail -> same state',
    state: CONFIRMING,
    event: FAIL,
    expected: null,
  },
  {
    name: 'submitting + ask -> same state',
    state: SUBMITTING,
    event: ASK,
    expected: null,
  },
  {
    name: 'submitting + cancel -> same state',
    state: SUBMITTING,
    event: CANCEL,
    expected: null,
  },
  {
    name: 'submitting + submit -> same state',
    state: SUBMITTING,
    event: SUBMIT,
    expected: null,
  },
  {
    name: 'submitting + fail -> error with the message',
    state: SUBMITTING,
    event: FAIL,
    expected: { phase: 'error', message: 'server said no' },
  },
  {
    name: 'error + ask -> confirming with the new url',
    state: ERROR,
    event: ASK,
    expected: { phase: 'confirming', url: WATCH_URL },
  },
  {
    name: 'error + cancel -> idle',
    state: ERROR,
    event: CANCEL,
    expected: { phase: 'idle' },
  },
  {
    name: 'error + submit -> same state',
    state: ERROR,
    event: SUBMIT,
    expected: null,
  },
  {
    name: 'error + fail -> same state',
    state: ERROR,
    event: FAIL,
    expected: null,
  },
];

describe('submitReducer', () => {
  it.each(TRANSITION_CASES)('$name', ({ state, event, expected }) => {
    const next = submitReducer(state, event);

    if (expected === null) {
      expect(next).toBe(state);
    } else {
      expect(next).toEqual(expected);
    }
  });

  it('walks the happy path and retries after an error', () => {
    const confirming = submitReducer(IDLE, { type: 'ask', url: WATCH_URL });
    expect(confirming).toEqual({ phase: 'confirming', url: WATCH_URL });

    const submitting = submitReducer(confirming, { type: 'submit' });
    expect(submitting).toEqual({ phase: 'submitting', url: WATCH_URL });

    const failed = submitReducer(submitting, {
      type: 'fail',
      message: 'Please try again.',
    });
    expect(failed).toEqual({ phase: 'error', message: 'Please try again.' });

    const retry = submitReducer(failed, { type: 'ask', url: NEXT_URL });
    expect(retry).toEqual({ phase: 'confirming', url: NEXT_URL });
  });

  it('keeps the url through confirming -> submitting', () => {
    const confirming = submitReducer(IDLE, { type: 'ask', url: WATCH_URL });
    const submitting = submitReducer(confirming, { type: 'submit' });

    expect(submitting).toEqual({ phase: 'submitting', url: WATCH_URL });
  });

  it('returns the same object for a stale fail while idle', () => {
    expect(
      submitReducer(IDLE, { type: 'fail', message: 'stale' }),
    ).toBe(IDLE);
  });

  it('returns the same object for a stale submit while idle', () => {
    expect(submitReducer(IDLE, { type: 'submit' })).toBe(IDLE);
  });
});

describe('safeContentHref', () => {
  it('returns the same href for a normal https YouTube watch URL', () => {
    expect(safeContentHref(WATCH_URL)).toBe(WATCH_URL);
  });

  it('returns the same href for a youtu.be URL', () => {
    const short = 'https://youtu.be/dQw4w9WgXcQ';

    expect(safeContentHref(short)).toBe(short);
  });

  it('normalises an uppercase scheme and host to lowercase', () => {
    expect(safeContentHref('HTTPS://WWW.YOUTUBE.COM/watch?v=abc123')).toBe(
      WATCH_URL,
    );
  });

  it.each([
    'javascript:alert(1)',
    'data:text/html,x',
    'http://www.youtube.com/watch?v=a',
    'https://user:pw@example.com/',
    'https://user@example.com/',
    '//evil.example/x',
    '/relative/path',
    'not a url',
    '',
    '   ',
  ])('returns null for %s', (raw) => {
    expect(safeContentHref(raw)).toBeNull();
  });
});
