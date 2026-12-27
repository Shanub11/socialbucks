'use client';

// apps/web/src/app/(protected)/creator/campaigns/submit-form.tsx
//
// The submit-content control for one accepted campaign.
//
// The phases come from the pure reducer in submit-state.ts, so a second click
// cannot start a second request. The API stays the authority on whether the
// submission is allowed: this component only shows its answer.

import { useReducer, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';

import { prepareContentUrl, submitErrorInfo } from '@/lib/creator/slot-view';
import { submitReducer } from '@/lib/creator/submit-state';

const PRIMARY_BUTTON =
  'rounded-lg bg-emerald-400 px-4 py-2.5 text-xs font-semibold text-slate-950 hover:bg-emerald-300 disabled:cursor-not-allowed disabled:opacity-60';
const QUIET_BUTTON =
  'rounded-lg border border-[#2a3a45] px-4 py-2.5 text-xs text-slate-400 hover:text-slate-200 disabled:cursor-not-allowed disabled:opacity-60';

export function SubmitForm({
  slotId,
  campaignTitle,
  canSubmit,
  isResubmission,
}: {
  slotId: string;
  campaignTitle: string;
  canSubmit: boolean;
  isResubmission: boolean;
}) {
  const router = useRouter();
  const [state, dispatch] = useReducer(submitReducer, { phase: 'idle' });
  const [url, setUrl] = useState('');
  const [fieldError, setFieldError] = useState<string | null>(null);
  const [needsReload, setNeedsReload] = useState(false);
  // A synchronous guard in addition to the reducer phase: a fast double click
  // can deliver two events before React re-renders with 'submitting'.
  const inFlight = useRef(false);

  const inputId = `submit-url-${slotId}`;

  function ask() {
    const prepared = prepareContentUrl(url);
    if (!prepared.ok) {
      setFieldError(prepared.message);
      return;
    }
    setFieldError(null);
    setNeedsReload(false);
    dispatch({ type: 'ask', url: prepared.url });
  }

  async function submit(link: string) {
    if (inFlight.current) return;
    inFlight.current = true;

    dispatch({ type: 'submit' });

    try {
      const response = await fetch(
        `/api/campaigns/slots/${encodeURIComponent(slotId)}/submit`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ contentUrl: link }),
        },
      );

      if (response.ok) {
        // Leave the form locked: this card is about to re-render in its
        // submitted state.
        router.refresh();
        return;
      }

      let body: unknown;
      try {
        body = await response.json();
      } catch {
        body = undefined;
      }

      const info = submitErrorInfo(response.status, body);
      inFlight.current = false;
      dispatch({ type: 'fail', message: info.message });
      setNeedsReload(info.refresh);
    } catch {
      inFlight.current = false;
      dispatch({
        type: 'fail',
        message:
          'Could not reach the server. Check your connection and try again.',
      });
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

      {state.phase === 'confirming' || state.phase === 'submitting' ? (
        <>
          <p className="text-sm leading-6 text-slate-300">
            {`Submit this link for ${campaignTitle}?`}
          </p>
          <p className="break-all rounded-xl border border-[#2a3a45] bg-[#0b131a] px-4 py-3 text-sm text-slate-200">
            {state.url}
          </p>
          <p className="text-xs leading-5 text-slate-500">
            The brand reviews it next. You can only send a new link if the brand
            asks for changes.
          </p>
          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              aria-busy={state.phase === 'submitting'}
              disabled={state.phase === 'submitting'}
              onClick={() => void submit(state.url)}
              className={PRIMARY_BUTTON}
            >
              {state.phase === 'submitting' ? 'Submitting...' : 'Yes, submit'}
            </button>
            <button
              type="button"
              disabled={state.phase === 'submitting'}
              onClick={() => dispatch({ type: 'cancel' })}
              className={QUIET_BUTTON}
            >
              Edit link
            </button>
          </div>
        </>
      ) : (
        <>
          <div>
            <label
              htmlFor={inputId}
              className="block text-xs font-medium text-slate-300"
            >
              Link to your YouTube video
            </label>
            <input
              id={inputId}
              type="text"
              inputMode="url"
              autoComplete="off"
              spellCheck={false}
              placeholder="https://www.youtube.com/watch?v=..."
              value={url}
              onChange={(event) => setUrl(event.target.value)}
              disabled={!canSubmit}
              className="mt-2 w-full rounded-lg border border-[#2a3a45] bg-[#0b131a] px-3 py-2.5 text-sm text-slate-100 placeholder:text-slate-600 focus:border-emerald-400 focus:outline-none disabled:cursor-not-allowed disabled:opacity-60"
            />
            {fieldError !== null && (
              <p role="alert" className="mt-2 text-xs text-rose-300">
                {fieldError}
              </p>
            )}
            <p className="mt-2 text-xs text-slate-500">
              Paste the link to a video on your connected YouTube channel.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              disabled={!canSubmit}
              title={canSubmit ? undefined : 'Connect a YouTube account first'}
              onClick={ask}
              className={PRIMARY_BUTTON}
            >
              {isResubmission ? 'Submit new link' : 'Submit content'}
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
          </div>
        </>
      )}
    </div>
  );
}
