// apps/web/src/lib/creator/submit-state.ts
//
// Pure helpers for the creator submit-content form: the submit reducer and the
// safe content link check.
//
// No Prisma, Next or React imports, so the client component and the unit tests
// can both import this module without pulling the database into the browser.

export type SubmitState =
  | { phase: 'idle' }
  | { phase: 'confirming'; url: string }
  | { phase: 'submitting'; url: string }
  | { phase: 'error'; message: string };

export type SubmitEvent =
  | { type: 'ask'; url: string }
  | { type: 'cancel' }
  | { type: 'submit' }
  | { type: 'fail'; message: string };

/**
 * The reducer for one submit form's confirm flow. An event that does not apply
 * in the current phase returns the SAME state object, so React never re-renders
 * and no button can start a second request.
 */
export function submitReducer(
  state: SubmitState,
  event: SubmitEvent,
): SubmitState {
  switch (event.type) {
    case 'ask':
      return state.phase === 'idle' || state.phase === 'error'
        ? { phase: 'confirming', url: event.url }
        : state;
    case 'cancel':
      return state.phase === 'confirming' || state.phase === 'error'
        ? { phase: 'idle' }
        : state;
    case 'submit':
      return state.phase === 'confirming'
        ? { phase: 'submitting', url: state.url }
        : state;
    case 'fail':
      return state.phase === 'submitting'
        ? { phase: 'error', message: event.message }
        : state;
    default:
      return state;
  }
}

/**
 * The href to link to for a submitted content URL, or null when the URL is not
 * a plain https link without credentials. Never throws: a malformed or empty
 * string is a null result, not an exception.
 */
export function safeContentHref(raw: string): string | null {
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    return null;
  }
  if (parsed.protocol !== 'https:') {
    return null;
  }
  if (parsed.username !== '' || parsed.password !== '') {
    return null;
  }
  return parsed.href;
}
