'use client';

// apps/web/src/app/(protected)/creator/earnings/error.tsx
//
// The error boundary for the earnings page. The list is read on the server,
// so a failed query lands here instead of showing a half-decoded earnings
// list. Nothing is logged: an error message can hold data this page must not
// print.

export default function EarningsError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <div className="mx-auto max-w-2xl">
      <div
        role="alert"
        className="rounded-2xl border border-rose-400/20 bg-rose-400/5 p-6"
      >
        <h1 className="text-lg font-semibold text-rose-200">
          Could not load your earnings
        </h1>
        <p className="mt-2 text-sm leading-6 text-slate-400">
          Something failed while reading your earnings. Nothing has changed, so
          try again in a moment.
        </p>
        {error.digest !== undefined && (
          <p className="mt-3 text-xs text-slate-600">Reference: {error.digest}</p>
        )}
        <button
          type="button"
          onClick={() => reset()}
          className="mt-5 rounded-lg bg-emerald-400 px-4 py-2.5 text-xs font-semibold text-slate-950 hover:bg-emerald-300"
        >
          Try again
        </button>
      </div>
    </div>
  );
}
