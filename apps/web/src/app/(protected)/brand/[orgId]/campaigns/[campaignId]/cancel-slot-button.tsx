'use client';

// apps/web/src/app/(protected)/brand/[orgId]/campaigns/[campaignId]/cancel-slot-button.tsx
//
// The two-step cancel control for one creator slot. It sends a POST with no
// body and refreshes the page on success and on a conflict. The API stays the
// authority on whether the slot can be cancelled.

import { useRef, useState } from 'react';
import { useRouter } from 'next/navigation';

import { slotErrorMessage } from '@/lib/brand/invite-form';

const NETWORK_ERROR =
  'Could not reach the server. Check your connection and try again.';

const DANGER_BUTTON =
  'rounded-lg border border-rose-400/20 px-4 py-2.5 text-xs font-medium text-rose-300 hover:bg-rose-400/5 disabled:cursor-not-allowed disabled:opacity-60';
const QUIET_BUTTON =
  'rounded-lg border border-[#2a3a45] px-4 py-2.5 text-xs text-slate-400 hover:text-slate-200 disabled:cursor-not-allowed disabled:opacity-60';

async function readBody(response: Response): Promise<unknown> {
  try {
    return await response.json();
  } catch {
    return undefined;
  }
}

export function CancelSlotButton({
  slotId,
  isInvited,
}: {
  slotId: string;
  isInvited: boolean;
}) {
  const router = useRouter();
  const [phase, setPhase] = useState<'idle' | 'confirming' | 'submitting'>(
    'idle',
  );
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const inFlight = useRef(false);

  async function cancel() {
    if (inFlight.current) return;
    inFlight.current = true;
    setPhase('submitting');
    setErrorMessage(null);

    try {
      const response = await fetch(
        `/api/campaigns/slots/${encodeURIComponent(slotId)}/cancel`,
        { method: 'POST' },
      );

      if (response.ok) {
        router.refresh();
        return;
      }

      const body = await readBody(response);
      inFlight.current = false;
      setPhase('idle');
      setErrorMessage(slotErrorMessage(response.status, body));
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

      {phase === 'idle' ? (
        <button
          type="button"
          onClick={() => {
            setErrorMessage(null);
            setPhase('confirming');
          }}
          className={DANGER_BUTTON}
        >
          {isInvited ? 'Cancel invite' : 'Cancel slot'}
        </button>
      ) : (
        <>
          <p className="text-sm leading-6 text-slate-300">
            Cancel this creator slot? No payment has been collected, so nothing
            is charged or refunded.
          </p>
          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              aria-busy={phase === 'submitting'}
              disabled={phase === 'submitting'}
              onClick={() => void cancel()}
              className={DANGER_BUTTON}
            >
              {phase === 'submitting' ? 'Cancelling...' : 'Confirm cancel'}
            </button>
            <button
              type="button"
              disabled={phase === 'submitting'}
              onClick={() => {
                setErrorMessage(null);
                setPhase('idle');
              }}
              className={QUIET_BUTTON}
            >
              Keep
            </button>
          </div>
        </>
      )}
    </div>
  );
}
