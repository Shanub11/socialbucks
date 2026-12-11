'use client';

// apps/web/src/app/(protected)/creator/invitations/invite-actions.tsx
//
// The accept and decline controls for one invitation.
//
// The phases come from the pure reducer in invite-view.ts, so a second click
// cannot start a second request. The API stays the authority on whether the
// invite is still actionable: this component only shows its answer.

import { useReducer, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';

import {
  inviteActionReducer,
  inviteErrorMessage,
  shouldRefreshAfterError,
  type InviteAction,
} from '@/lib/creator/invite-view';

/** The `code` of an error body, or undefined for a body that has none. */
async function readErrorCode(response: Response): Promise<unknown> {
  try {
    const body: unknown = await response.json();

    if (typeof body === 'object' && body !== null && 'code' in body) {
      return body.code;
    }

    return undefined;
  } catch {
    return undefined;
  }
}

const PRIMARY_BUTTON =
  'rounded-lg bg-emerald-400 px-4 py-2.5 text-xs font-semibold text-slate-950 hover:bg-emerald-300 disabled:cursor-not-allowed disabled:opacity-60';
const DANGER_BUTTON =
  'rounded-lg border border-rose-400/20 px-4 py-2.5 text-xs font-medium text-rose-300 hover:bg-rose-400/5 disabled:cursor-not-allowed disabled:opacity-60';
const QUIET_BUTTON =
  'rounded-lg border border-[#2a3a45] px-4 py-2.5 text-xs text-slate-400 hover:text-slate-200 disabled:cursor-not-allowed disabled:opacity-60';

export function InviteActions({
  slotId,
  campaignTitle,
  canAccept,
}: {
  slotId: string;
  campaignTitle: string;
  canAccept: boolean;
}) {
  const router = useRouter();
  const [state, dispatch] = useReducer(inviteActionReducer, { phase: 'idle' });
  const [needsReload, setNeedsReload] = useState(false);
  // A synchronous guard in addition to the reducer phase: a fast double click
  // can deliver two events before React re-renders with 'submitting'.
  const inFlight = useRef(false);

  const submitting = state.phase === 'submitting' ? state.action : null;

  function ask(action: InviteAction) {
    setNeedsReload(false);
    dispatch({ type: 'ask', action });
  }

  async function submit(action: InviteAction) {
    if (inFlight.current) return;
    inFlight.current = true;

    dispatch({ type: 'submit' });

    try {
      const response = await fetch(
        `/api/campaigns/slots/${encodeURIComponent(slotId)}/${action}`,
        { method: 'POST' },
      );

      if (response.ok) {
        if (action === 'accept') {
          // Leave the buttons locked: this card is about to disappear.
          router.push('/creator/dashboard');
          return;
        }

        inFlight.current = false;
        dispatch({ type: 'done' });
        router.refresh();
        return;
      }

      const code = await readErrorCode(response);
      inFlight.current = false;
      dispatch({ type: 'fail', message: inviteErrorMessage(code, action) });
      setNeedsReload(shouldRefreshAfterError(code));
    } catch {
      inFlight.current = false;
      dispatch({ type: 'fail', message: inviteErrorMessage(undefined, action) });
    }
  }

  return (
    <div className="space-y-3">
      {state.phase === 'error' && (
        <p
          role="alert"
          className="rounded-xl border border-rose-400/20 bg-rose-400/5 px-4 py-3 text-sm text-rose-200"
        >
          {state.message}
        </p>
      )}

      {state.phase === 'confirming' && (
        <p className="text-sm leading-6 text-slate-300">
          {state.action === 'accept'
            ? `Accept this invitation for ${campaignTitle}?`
            : `Decline this invitation for ${campaignTitle}?`}
        </p>
      )}

      <div className="flex flex-wrap items-center gap-3">
        {state.phase === 'confirming' ? (
          <>
            <button
              type="button"
              onClick={() => void submit(state.action)}
              className={
                state.action === 'accept' ? PRIMARY_BUTTON : DANGER_BUTTON
              }
            >
              {state.action === 'accept' ? 'Yes, accept' : 'Yes, decline'}
            </button>
            <button
              type="button"
              onClick={() => dispatch({ type: 'cancel' })}
              className={QUIET_BUTTON}
            >
              Cancel
            </button>
          </>
        ) : (
          <>
            <button
              type="button"
              aria-busy={submitting !== null}
              disabled={submitting !== null || !canAccept}
              title={
                canAccept ? undefined : 'Connect a YouTube account first'
              }
              onClick={() => ask('accept')}
              className={PRIMARY_BUTTON}
            >
              {submitting === 'accept' ? 'Accepting...' : 'Accept invitation'}
            </button>
            <button
              type="button"
              aria-busy={submitting !== null}
              disabled={submitting !== null}
              onClick={() => ask('decline')}
              className={DANGER_BUTTON}
            >
              {submitting === 'decline' ? 'Declining...' : 'Decline'}
            </button>
            {needsReload && (
              <button
                type="button"
                onClick={() => router.refresh()}
                className={QUIET_BUTTON}
              >
                Refresh list
              </button>
            )}
          </>
        )}
      </div>
    </div>
  );
}
