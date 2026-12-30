'use client';

// apps/web/src/app/(protected)/brand/[orgId]/campaigns/[campaignId]/review-actions.tsx
//
// The approve, reject and dispute controls for one reviewed slot. Approve
// opens one confirm step and sends a POST with no body. Reject and dispute
// open one labelled reason box, checked by prepareReason, and send the
// trimmed reason. One request runs at a time per slot. Server error text is
// never shown: only the fixed sentences from approveErrorMessage and
// reviewErrorMessage.

import { useRef, useState } from 'react';
import { useRouter } from 'next/navigation';

import {
  approveErrorMessage,
  prepareReason,
  reviewErrorMessage,
} from '@/lib/brand/review-form';

const NETWORK_ERROR =
  'Could not reach the server. Check your connection and try again.';

const PRIMARY_BUTTON =
  'rounded-lg bg-emerald-400 px-4 py-2.5 text-xs font-semibold text-slate-950 hover:bg-emerald-300 disabled:cursor-not-allowed disabled:opacity-60';
const DANGER_BUTTON =
  'rounded-lg border border-rose-400/20 px-4 py-2.5 text-xs font-medium text-rose-300 hover:bg-rose-400/5 disabled:cursor-not-allowed disabled:opacity-60';
const QUIET_BUTTON =
  'rounded-lg border border-[#2a3a45] px-4 py-2.5 text-xs text-slate-400 hover:text-slate-200 disabled:cursor-not-allowed disabled:opacity-60';
const INPUT =
  'mt-2 w-full rounded-lg border border-[#2a3a45] bg-[#0b131a] px-3 py-2.5 text-sm text-slate-100 placeholder:text-slate-600 focus:border-emerald-400 focus:outline-none disabled:cursor-not-allowed disabled:opacity-60';
const LABEL = 'block text-xs font-medium text-slate-300';
const FIELD_ERROR = 'mt-2 text-xs text-rose-300';

type Step = 'none' | 'approve' | 'reject' | 'dispute';
type Action = 'approve' | 'reject' | 'dispute';
type ReasonAction = 'reject' | 'dispute';

async function readBody(response: Response): Promise<unknown> {
  try {
    return await response.json();
  } catch {
    return undefined;
  }
}

export function ReviewActions({
  slotId,
  baselineLabel,
  canApprove,
  canReject,
  canDispute,
  rejectMaxLength,
  disputeMaxLength,
}: {
  slotId: string;
  baselineLabel: string;
  canApprove: boolean;
  canReject: boolean;
  canDispute: boolean;
  rejectMaxLength: number;
  disputeMaxLength: number;
}) {
  const router = useRouter();
  const [step, setStep] = useState<Step>('none');
  const [reason, setReason] = useState('');
  const [fieldError, setFieldError] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState<Action | null>(null);
  const inFlight = useRef(false);

  if (!canApprove && !canReject && !canDispute) {
    return null;
  }

  const activeStep: Step =
    (step === 'approve' && canApprove) ||
    (step === 'reject' && canReject) ||
    (step === 'dispute' && canDispute)
      ? step
      : 'none';
  const reasonAction: ReasonAction | null =
    activeStep === 'reject' || activeStep === 'dispute' ? activeStep : null;
  const busyNow = busy !== null;

  function openStep(next: Exclude<Step, 'none'>) {
    if (inFlight.current) return;
    setStep(next);
    setReason('');
    setFieldError(null);
    setErrorMessage(null);
  }

  function closeStep() {
    if (inFlight.current) return;
    setStep('none');
    setReason('');
    setFieldError(null);
    setErrorMessage(null);
  }

  async function approve() {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy('approve');
    setErrorMessage(null);

    try {
      const response = await fetch(
        `/api/campaigns/slots/${encodeURIComponent(slotId)}/approve`,
        { method: 'POST' },
      );

      if (response.ok) {
        inFlight.current = false;
        setBusy(null);
        setStep('none');
        router.refresh();
        return;
      }

      const body = await readBody(response);
      inFlight.current = false;
      setBusy(null);
      setErrorMessage(approveErrorMessage(response.status, body));
      if (response.status === 409) {
        setStep('none');
        router.refresh();
      }
    } catch {
      inFlight.current = false;
      setBusy(null);
      setErrorMessage(NETWORK_ERROR);
    }
  }

  async function submitReason(action: ReasonAction) {
    if (inFlight.current) return;

    const maxLength = action === 'reject' ? rejectMaxLength : disputeMaxLength;
    const prepared = prepareReason(reason, maxLength);
    if (!prepared.ok) {
      setFieldError(prepared.message);
      return;
    }

    setFieldError(null);
    setErrorMessage(null);
    inFlight.current = true;
    setBusy(action);

    try {
      const response = await fetch(
        `/api/campaigns/slots/${encodeURIComponent(slotId)}/${action}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ reason: prepared.reason }),
        },
      );

      if (response.ok) {
        inFlight.current = false;
        setBusy(null);
        setStep('none');
        setReason('');
        router.refresh();
        return;
      }

      const body = await readBody(response);
      inFlight.current = false;
      setBusy(null);
      setErrorMessage(reviewErrorMessage(response.status, body));
      if (response.status === 409) {
        setStep('none');
        setReason('');
        router.refresh();
      }
    } catch {
      inFlight.current = false;
      setBusy(null);
      setErrorMessage(NETWORK_ERROR);
    }
  }

  const rejectId = `reject-reason-${slotId}`;
  const disputeId = `dispute-reason-${slotId}`;
  const reasonId = reasonAction === 'reject' ? rejectId : disputeId;
  const reasonTitle =
    reasonAction === 'reject' ? 'Reason for rejection' : 'Reason for dispute';
  const reasonNote =
    reasonAction === 'reject'
      ? 'The creator sees this reason and can submit again.'
      : 'Disputing pauses this slot while SocialBucks reviews it.';
  const reasonButtonLabel =
    busy === 'reject'
      ? 'Rejecting...'
      : busy === 'dispute'
        ? 'Disputing...'
        : reasonAction === 'reject'
          ? 'Confirm reject'
          : 'Confirm dispute';

  return (
    <div className="mt-4 space-y-3">
      {errorMessage !== null && (
        <p
          role="alert"
          className="rounded-xl border border-rose-400/20 bg-rose-400/5 px-4 py-3 text-sm text-rose-200"
        >
          {errorMessage}
        </p>
      )}

      {activeStep === 'none' && (
        <div className="flex flex-wrap items-center gap-3">
          {canApprove && (
            <button
              type="button"
              disabled={busyNow}
              onClick={() => openStep('approve')}
              className={PRIMARY_BUTTON}
            >
              Approve
            </button>
          )}
          {canReject && (
            <button
              type="button"
              disabled={busyNow}
              onClick={() => openStep('reject')}
              className={DANGER_BUTTON}
            >
              Reject
            </button>
          )}
          {canDispute && (
            <button
              type="button"
              disabled={busyNow}
              onClick={() => openStep('dispute')}
              className={DANGER_BUTTON}
            >
              Dispute
            </button>
          )}
        </div>
      )}

      {activeStep === 'approve' && (
        <div className="space-y-3">
          <p className="text-sm leading-6 text-slate-300">
            Approving cannot be undone. It records {baselineLabel} as the
            creator&apos;s guaranteed earnings and starts 30 days of view
            tracking. No money moves yet.
          </p>
          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              aria-busy={busy === 'approve'}
              disabled={busyNow}
              onClick={() => void approve()}
              className={PRIMARY_BUTTON}
            >
              {busy === 'approve'
                ? 'Checking with YouTube...'
                : 'Confirm approve'}
            </button>
            <button
              type="button"
              disabled={busyNow}
              onClick={closeStep}
              className={QUIET_BUTTON}
            >
              Keep reviewing
            </button>
          </div>
        </div>
      )}

      {reasonAction !== null && (
        <div className="space-y-3">
          <div>
            <label htmlFor={reasonId} className={LABEL}>
              {reasonTitle}
            </label>
            <textarea
              id={reasonId}
              rows={3}
              value={reason}
              onChange={(event) => {
                setReason(event.target.value);
                setFieldError(null);
              }}
              aria-invalid={fieldError !== null}
              disabled={busyNow}
              className={INPUT}
            />
            <p className="mt-2 text-xs leading-5 text-slate-500">
              {reasonNote}
            </p>
            {fieldError !== null && (
              <p role="alert" className={FIELD_ERROR}>
                {fieldError}
              </p>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              aria-busy={busy === reasonAction}
              disabled={busyNow}
              onClick={() => void submitReason(reasonAction)}
              className={DANGER_BUTTON}
            >
              {reasonButtonLabel}
            </button>
            <button
              type="button"
              disabled={busyNow}
              onClick={closeStep}
              className={QUIET_BUTTON}
            >
              Keep reviewing
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
