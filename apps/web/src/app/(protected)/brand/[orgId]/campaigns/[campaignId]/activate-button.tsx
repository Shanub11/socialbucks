'use client';

// apps/web/src/app/(protected)/brand/[orgId]/campaigns/[campaignId]/activate-button.tsx
//
// The two-step activation control for a draft campaign. It sends a POST with
// no body and refreshes the page on success and on a conflict.

import { useRef, useState } from 'react';
import { useRouter } from 'next/navigation';

import { campaignErrorMessage } from '@/lib/brand/campaign-form';

const NETWORK_ERROR =
  'Could not reach the server. Check your connection and try again.';

const PRIMARY_BUTTON =
  'rounded-lg bg-emerald-400 px-4 py-2.5 text-xs font-semibold text-slate-950 hover:bg-emerald-300 disabled:cursor-not-allowed disabled:opacity-60';
const QUIET_BUTTON =
  'rounded-lg border border-[#2a3a45] px-4 py-2.5 text-xs text-slate-400 hover:text-slate-200 disabled:cursor-not-allowed disabled:opacity-60';

async function readBody(response: Response): Promise<unknown> {
  try {
    return await response.json();
  } catch {
    return undefined;
  }
}

export function ActivateButton({
  orgId,
  campaignId,
}: {
  orgId: string;
  campaignId: string;
}) {
  const router = useRouter();
  const [phase, setPhase] = useState<'idle' | 'confirming' | 'submitting'>(
    'idle',
  );
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const inFlight = useRef(false);

  async function activate() {
    if (inFlight.current) return;
    inFlight.current = true;
    setPhase('submitting');
    setErrorMessage(null);

    try {
      const response = await fetch(
        `/api/orgs/${encodeURIComponent(orgId)}/campaigns/${encodeURIComponent(campaignId)}/activate`,
        { method: 'POST' },
      );

      if (response.ok) {
        router.refresh();
        return;
      }

      const body = await readBody(response);
      inFlight.current = false;
      setPhase('idle');
      setErrorMessage(campaignErrorMessage(response.status, body));
      if (response.status === 409) {
        router.refresh();
      }
    } catch {
      inFlight.current = false;
      setPhase('idle');
      setErrorMessage(NETWORK_ERROR);
    }
  }

  return (
    <div className="space-y-3">
      {errorMessage !== null && (
        <p
          role="alert"
          className="rounded-xl border border-rose-400/20 bg-rose-400/5 px-4 py-3 text-sm text-rose-200"
        >
          {errorMessage}
        </p>
      )}

      {phase === 'confirming' || phase === 'submitting' ? (
        <>
          <p className="text-sm leading-6 text-slate-300">
            Activate this campaign now? Activation uses the saved campaign
            details.
          </p>
          <p className="text-xs leading-5 text-slate-500">
            Once active, the campaign details cannot be changed. Activating does
            not collect any payment.
          </p>
          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              aria-busy={phase === 'submitting'}
              disabled={phase === 'submitting'}
              onClick={() => void activate()}
              className={PRIMARY_BUTTON}
            >
              {phase === 'submitting' ? 'Activating...' : 'Confirm'}
            </button>
            <button
              type="button"
              disabled={phase === 'submitting'}
              onClick={() => setPhase('idle')}
              className={QUIET_BUTTON}
            >
              Cancel
            </button>
          </div>
        </>
      ) : (
        <button
          type="button"
          onClick={() => {
            setErrorMessage(null);
            setPhase('confirming');
          }}
          className={PRIMARY_BUTTON}
        >
          Activate
        </button>
      )}
    </div>
  );
}
