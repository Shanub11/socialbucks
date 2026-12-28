'use client';

// apps/web/src/app/(protected)/brand/create-org-form.tsx
//
// The create-organization form on the brand home page. It sends the trimmed
// name to POST /api/orgs and opens the new organization on 201.

import { useRef, useState, type FormEvent } from 'react';
import { useRouter } from 'next/navigation';

import { campaignErrorMessage } from '@/lib/brand/campaign-form';
import { MAX_ORG_NAME_LENGTH } from '@/lib/orgs/constants';

const NETWORK_ERROR =
  'Could not reach the server. Check your connection and try again.';

const PRIMARY_BUTTON =
  'rounded-lg bg-emerald-400 px-4 py-2.5 text-xs font-semibold text-slate-950 hover:bg-emerald-300 disabled:cursor-not-allowed disabled:opacity-60';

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

export function CreateOrgForm() {
  const router = useRouter();
  const [name, setName] = useState('');
  const [fieldError, setFieldError] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const inFlight = useRef(false);

  async function submit() {
    if (inFlight.current) return;

    const trimmed = name.trim();
    if (trimmed.length === 0) {
      setFieldError('Enter an organization name.');
      return;
    }
    if (trimmed.length > MAX_ORG_NAME_LENGTH) {
      setFieldError(`Name must be ${MAX_ORG_NAME_LENGTH} characters or fewer.`);
      return;
    }

    setFieldError(null);
    setFormError(null);
    inFlight.current = true;
    setSubmitting(true);

    try {
      const response = await fetch('/api/orgs', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: trimmed }),
      });
      const body = await readBody(response);

      if (response.status === 201) {
        const id = readId(body);
        if (id !== null) {
          router.push(`/brand/${encodeURIComponent(id)}`);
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
          Create an organization
        </h2>
        <p className="mt-1 text-sm leading-6 text-slate-400">
          Campaigns belong to an organization. You become its owner.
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
        <label
          htmlFor="org-name"
          className="block text-xs font-medium text-slate-300"
        >
          Organization name
        </label>
        <input
          id="org-name"
          type="text"
          autoComplete="organization"
          value={name}
          onChange={(event) => setName(event.target.value)}
          aria-invalid={fieldError !== null}
          disabled={submitting}
          className="mt-2 w-full rounded-lg border border-[#2a3a45] bg-[#0b131a] px-3 py-2.5 text-sm text-slate-100 placeholder:text-slate-600 focus:border-emerald-400 focus:outline-none disabled:cursor-not-allowed disabled:opacity-60"
        />
        {fieldError !== null && (
          <p role="alert" className="mt-2 text-xs text-rose-300">
            {fieldError}
          </p>
        )}
        <p className="mt-2 text-xs text-slate-500">
          At most {MAX_ORG_NAME_LENGTH} characters.
        </p>
      </div>

      <button
        type="submit"
        aria-busy={submitting}
        disabled={submitting}
        className={PRIMARY_BUTTON}
      >
        {submitting ? 'Creating...' : 'Create organization'}
      </button>
    </form>
  );
}
