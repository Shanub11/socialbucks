'use client';

// apps/web/src/app/(protected)/brand/[orgId]/campaigns/[campaignId]/campaign-edit-form.tsx
//
// The edit form for a draft campaign. It sends only changed fields, built by
// the pure prepareCampaignUpdate helper.

import { useRef, useState, type FormEvent } from 'react';
import { useRouter } from 'next/navigation';

import {
  campaignErrorMessage,
  prepareCampaignUpdate,
  type CampaignFormValues,
} from '@/lib/brand/campaign-form';
import type { BrandCampaign } from '@/lib/brand/campaigns';
import { toDeadlineDateInput } from '@/lib/brand/campaign-view';

const NETWORK_ERROR =
  'Could not reach the server. Check your connection and try again.';

const PRIMARY_BUTTON =
  'rounded-lg bg-emerald-400 px-4 py-2.5 text-xs font-semibold text-slate-950 hover:bg-emerald-300 disabled:cursor-not-allowed disabled:opacity-60';
const INPUT =
  'mt-2 w-full rounded-lg border border-[#2a3a45] bg-[#0b131a] px-3 py-2.5 text-sm text-slate-100 placeholder:text-slate-600 focus:border-emerald-400 focus:outline-none disabled:cursor-not-allowed disabled:opacity-60';
const LABEL = 'block text-xs font-medium text-slate-300';
const FIELD_ERROR = 'mt-2 text-xs text-rose-300';

type FieldErrors = Partial<Record<keyof CampaignFormValues, string>>;

async function readBody(response: Response): Promise<unknown> {
  try {
    return await response.json();
  } catch {
    return undefined;
  }
}

export function CampaignEditForm({
  orgId,
  campaign,
  budgetLocked,
}: {
  orgId: string;
  campaign: BrandCampaign;
  budgetLocked: boolean;
}) {
  const router = useRouter();
  const [values, setValues] = useState<CampaignFormValues>(() => ({
    title: campaign.title,
    description: campaign.description ?? '',
    budget: campaign.totalBudget,
    deadline: toDeadlineDateInput(campaign.submissionDeadline),
  }));
  const [errors, setErrors] = useState<FieldErrors>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const inFlight = useRef(false);

  function updateField(field: keyof CampaignFormValues, value: string) {
    setValues((current) => ({ ...current, [field]: value }));
  }

  async function submit() {
    if (inFlight.current) return;

    const prepared = prepareCampaignUpdate(
      values,
      campaign,
      { budgetLocked },
      new Date(),
    );
    if (!prepared.ok) {
      setErrors(prepared.errors);
      setFormError(null);
      setStatusMessage(null);
      return;
    }
    if (prepared.body === null) {
      setErrors({});
      setFormError(null);
      setStatusMessage('Nothing to save.');
      return;
    }

    setErrors({});
    setFormError(null);
    setStatusMessage(null);
    inFlight.current = true;
    setSubmitting(true);

    try {
      const response = await fetch(
        `/api/orgs/${encodeURIComponent(orgId)}/campaigns/${encodeURIComponent(campaign.id)}`,
        {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(prepared.body),
        },
      );

      if (response.ok) {
        inFlight.current = false;
        setSubmitting(false);
        setStatusMessage('Saved.');
        router.refresh();
        return;
      }

      const body = await readBody(response);
      inFlight.current = false;
      setSubmitting(false);
      setFormError(campaignErrorMessage(response.status, body));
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
        <label htmlFor="edit-title" className={LABEL}>
          Title
        </label>
        <input
          id="edit-title"
          type="text"
          autoComplete="off"
          value={values.title}
          onChange={(event) => updateField('title', event.target.value)}
          aria-invalid={errors.title !== undefined}
          disabled={submitting}
          className={INPUT}
        />
        {errors.title !== undefined && (
          <p role="alert" className={FIELD_ERROR}>
            {errors.title}
          </p>
        )}
      </div>

      <div>
        <label htmlFor="edit-description" className={LABEL}>
          Description
        </label>
        <textarea
          id="edit-description"
          rows={4}
          value={values.description}
          onChange={(event) => updateField('description', event.target.value)}
          aria-invalid={errors.description !== undefined}
          disabled={submitting}
          className={INPUT}
        />
        {errors.description !== undefined && (
          <p role="alert" className={FIELD_ERROR}>
            {errors.description}
          </p>
        )}
      </div>

      <div>
        <label htmlFor="edit-budget" className={LABEL}>
          Budget in rupees
        </label>
        <input
          id="edit-budget"
          type="text"
          inputMode="decimal"
          autoComplete="off"
          value={values.budget}
          onChange={(event) => updateField('budget', event.target.value)}
          aria-invalid={errors.budget !== undefined}
          disabled={budgetLocked || submitting}
          className={INPUT}
        />
        {budgetLocked && (
          <p className="mt-2 text-xs text-slate-500">
            Budget cannot change after creators are invited.
          </p>
        )}
        {errors.budget !== undefined && (
          <p role="alert" className={FIELD_ERROR}>
            {errors.budget}
          </p>
        )}
      </div>

      <div>
        <label htmlFor="edit-deadline" className={LABEL}>
          Submission deadline (optional)
        </label>
        <input
          id="edit-deadline"
          type="date"
          value={values.deadline}
          onChange={(event) => updateField('deadline', event.target.value)}
          aria-invalid={errors.deadline !== undefined}
          disabled={submitting}
          className={INPUT}
        />
        {errors.deadline !== undefined && (
          <p role="alert" className={FIELD_ERROR}>
            {errors.deadline}
          </p>
        )}
      </div>

      <button
        type="submit"
        aria-busy={submitting}
        disabled={submitting}
        className={PRIMARY_BUTTON}
      >
        {submitting ? 'Saving...' : 'Save changes'}
      </button>
    </form>
  );
}
