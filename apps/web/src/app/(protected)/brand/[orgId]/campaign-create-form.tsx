'use client';

// apps/web/src/app/(protected)/brand/[orgId]/campaign-create-form.tsx
//
// The create-campaign form on an organization page. It builds the request
// body with the pure prepareCampaignCreate helper and shows each field error
// under its field.

import { useRef, useState, type FormEvent } from 'react';
import { useRouter } from 'next/navigation';

import {
  campaignErrorMessage,
  prepareCampaignCreate,
  type CampaignFormValues,
} from '@/lib/brand/campaign-form';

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

function readId(body: unknown): string | null {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) {
    return null;
  }
  const record = body as Record<string, unknown>;
  if (
    Object.hasOwn(record, 'id') &&
    typeof record.id === 'string' &&
    record.id.length > 0
  ) {
    return record.id;
  }
  return null;
}

export function CampaignCreateForm({ orgId }: { orgId: string }) {
  const router = useRouter();
  const [values, setValues] = useState<CampaignFormValues>({
    title: '',
    description: '',
    budget: '',
    deadline: '',
  });
  const [errors, setErrors] = useState<FieldErrors>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const inFlight = useRef(false);

  function updateField(field: keyof CampaignFormValues, value: string) {
    setValues((current) => ({ ...current, [field]: value }));
  }

  async function submit() {
    if (inFlight.current) return;

    const prepared = prepareCampaignCreate(values, new Date());
    if (!prepared.ok) {
      setErrors(prepared.errors);
      setFormError(null);
      return;
    }

    setErrors({});
    setFormError(null);
    inFlight.current = true;
    setSubmitting(true);

    try {
      const response = await fetch(
        `/api/orgs/${encodeURIComponent(orgId)}/campaigns`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(prepared.body),
        },
      );
      const body = await readBody(response);

      if (response.status === 201) {
        const id = readId(body);
        if (id !== null) {
          router.push(
            `/brand/${encodeURIComponent(orgId)}/campaigns/${encodeURIComponent(id)}`,
          );
          return;
        }
      }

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
    <form
      onSubmit={handleSubmit}
      className="space-y-4 rounded-2xl border border-[#23323d] bg-[#101820] p-5"
    >
      <div>
        <h2 className="text-base font-semibold text-white">
          Create a draft campaign
        </h2>
        <p className="mt-1 text-sm leading-6 text-slate-400">
          A new campaign starts as a draft. You can edit it before activation.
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

      <div>
        <label htmlFor="campaign-title" className={LABEL}>
          Title
        </label>
        <input
          id="campaign-title"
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
        <label htmlFor="campaign-description" className={LABEL}>
          Description
        </label>
        <textarea
          id="campaign-description"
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
        <label htmlFor="campaign-budget" className={LABEL}>
          Budget in rupees
        </label>
        <input
          id="campaign-budget"
          type="text"
          inputMode="decimal"
          autoComplete="off"
          placeholder="50000"
          value={values.budget}
          onChange={(event) => updateField('budget', event.target.value)}
          aria-invalid={errors.budget !== undefined}
          disabled={submitting}
          className={INPUT}
        />
        {errors.budget !== undefined && (
          <p role="alert" className={FIELD_ERROR}>
            {errors.budget}
          </p>
        )}
      </div>

      <div>
        <label htmlFor="campaign-deadline" className={LABEL}>
          Submission deadline (optional)
        </label>
        <input
          id="campaign-deadline"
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
        {submitting ? 'Creating...' : 'Create campaign'}
      </button>
    </form>
  );
}
