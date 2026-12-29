'use client';

// apps/web/src/app/(protected)/brand/[orgId]/campaigns/[campaignId]/invite-form.tsx
//
// The invite form for one brand campaign. It validates with the pure
// prepareInvite helper, shows each field error under its field, and sends one
// invite at a time. Server error text is never shown: only the fixed sentences
// from slotErrorMessage.

import { useRef, useState, type FormEvent } from 'react';
import { useRouter } from 'next/navigation';

import {
  prepareInvite,
  slotErrorMessage,
  type InviteFormErrors,
  type InviteFormValues,
  type InviteLimits,
} from '@/lib/brand/invite-form';

const NETWORK_ERROR =
  'Could not reach the server. Check your connection and try again.';

const PRIMARY_BUTTON =
  'rounded-lg bg-emerald-400 px-4 py-2.5 text-xs font-semibold text-slate-950 hover:bg-emerald-300 disabled:cursor-not-allowed disabled:opacity-60';
const INPUT =
  'mt-2 w-full rounded-lg border border-[#2a3a45] bg-[#0b131a] px-3 py-2.5 text-sm text-slate-100 placeholder:text-slate-600 focus:border-emerald-400 focus:outline-none disabled:cursor-not-allowed disabled:opacity-60';
const LABEL = 'block text-xs font-medium text-slate-300';
const FIELD_ERROR = 'mt-2 text-xs text-rose-300';

async function readBody(response: Response): Promise<unknown> {
  try {
    return await response.json();
  } catch {
    return undefined;
  }
}

export function InviteForm({
  orgId,
  campaignId,
  limits,
  remainingBudget,
}: {
  orgId: string;
  campaignId: string;
  limits: InviteLimits;
  remainingBudget: string;
}) {
  const router = useRouter();
  const [values, setValues] = useState<InviteFormValues>({
    email: '',
    escrow: '',
    viewTarget: '',
  });
  const [errors, setErrors] = useState<InviteFormErrors>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const inFlight = useRef(false);

  function updateField(field: keyof InviteFormValues, value: string) {
    setValues((current) => ({ ...current, [field]: value }));
  }

  async function submit() {
    if (inFlight.current) return;

    const prepared = prepareInvite(values, limits, remainingBudget);
    if (!prepared.ok) {
      setErrors(prepared.errors);
      setFormError(null);
      setStatusMessage(null);
      return;
    }

    setErrors({});
    setFormError(null);
    setStatusMessage(null);
    inFlight.current = true;
    setSubmitting(true);

    try {
      const response = await fetch(
        `/api/orgs/${encodeURIComponent(orgId)}/campaigns/${encodeURIComponent(campaignId)}/invites`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(prepared.body),
        },
      );

      if (response.status === 201) {
        inFlight.current = false;
        setSubmitting(false);
        setValues({ email: '', escrow: '', viewTarget: '' });
        setStatusMessage(
          'Invite created. The creator sees it on their Invitations page. No email is sent.',
        );
        router.refresh();
        return;
      }

      const body = await readBody(response);
      inFlight.current = false;
      setSubmitting(false);
      setFormError(slotErrorMessage(response.status, body));
      if (response.status === 409) {
        router.refresh();
      }
    } catch {
      inFlight.current = false;
      setSubmitting(false);
      setFormError(NETWORK_ERROR);
    }
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void submit();
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-4">
      <div>
        <h3 className="text-sm font-semibold text-white">Invite a creator</h3>
        <p className="mt-1 text-xs leading-5 text-slate-500">
          The creator needs a SocialBucks account with YouTube connected.
        </p>
      </div>

      {formError !== null && (
        <p
          role="alert"
          className="rounded-xl border border-rose-400/20 bg-rose-400/5 px-4 py-3 text-sm text-rose-200"
        >
          {formError}
        </p>
      )}

      {statusMessage !== null && (
        <p
          role="status"
          className="rounded-xl border border-emerald-400/20 bg-emerald-400/5 px-4 py-3 text-sm text-emerald-200"
        >
          {statusMessage}
        </p>
      )}

      <div>
        <label htmlFor="invite-email" className={LABEL}>
          Creator&apos;s email
        </label>
        <input
          id="invite-email"
          type="email"
          autoComplete="off"
          value={values.email}
          onChange={(event) => updateField('email', event.target.value)}
          aria-invalid={errors.email !== undefined}
          disabled={submitting}
          className={INPUT}
        />
        {errors.email !== undefined && (
          <p role="alert" className={FIELD_ERROR}>
            {errors.email}
          </p>
        )}
      </div>

      <div>
        <label htmlFor="invite-escrow" className={LABEL}>
          Amount for this creator (rupees)
        </label>
        <input
          id="invite-escrow"
          type="text"
          inputMode="decimal"
          autoComplete="off"
          value={values.escrow}
          onChange={(event) => updateField('escrow', event.target.value)}
          aria-invalid={errors.escrow !== undefined}
          disabled={submitting}
          className={INPUT}
        />
        {errors.escrow !== undefined && (
          <p role="alert" className={FIELD_ERROR}>
            {errors.escrow}
          </p>
        )}
      </div>

      <div>
        <label htmlFor="invite-view-target" className={LABEL}>
          View target (engaged views)
        </label>
        <input
          id="invite-view-target"
          type="text"
          inputMode="numeric"
          autoComplete="off"
          value={values.viewTarget}
          onChange={(event) => updateField('viewTarget', event.target.value)}
          aria-invalid={errors.viewTarget !== undefined}
          disabled={submitting}
          className={INPUT}
        />
        {errors.viewTarget !== undefined && (
          <p role="alert" className={FIELD_ERROR}>
            {errors.viewTarget}
          </p>
        )}
      </div>

      <button
        type="submit"
        aria-busy={submitting}
        disabled={submitting}
        className={PRIMARY_BUTTON}
      >
        {submitting ? 'Sending...' : 'Send invite'}
      </button>
    </form>
  );
}
