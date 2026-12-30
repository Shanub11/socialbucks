// apps/web/src/app/(protected)/creator/earnings/loading.tsx
//
// The placeholder shown while the earnings query runs. Static blocks in the
// page's own palette, so the layout does not jump when the real cards arrive,
// and one status line for screen readers.

export default function EarningsLoading() {
  return (
    <div className="mx-auto max-w-4xl space-y-7">
      <p role="status" className="text-sm text-slate-500">
        Loading earnings
      </p>

      <div className="space-y-3">
        <div className="h-3 w-44 rounded-full bg-slate-800" />
        <div className="h-8 w-64 rounded-full bg-slate-800" />
        <div className="h-4 w-full max-w-xl rounded-full bg-slate-800" />
      </div>

      <div className="rounded-2xl border border-[#23323d] bg-[#101820] p-5">
        <div className="h-3 w-36 rounded-full bg-slate-800" />
        <div className="mt-3 h-8 w-48 rounded-full bg-slate-800" />
        <div className="mt-4 h-3 w-64 rounded-full bg-slate-800" />
      </div>

      <div className="space-y-4">
        {[0, 1].map((key) => (
          <div
            key={key}
            className="rounded-2xl border border-[#23323d] bg-[#101820] p-5"
          >
            <div className="flex items-center justify-between gap-3">
              <div className="h-5 w-56 rounded-full bg-slate-800" />
              <div className="h-5 w-24 rounded-full bg-slate-800" />
            </div>
            <div className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <div className="h-9 rounded-lg bg-slate-800" />
              <div className="h-9 rounded-lg bg-slate-800" />
              <div className="h-9 rounded-lg bg-slate-800" />
              <div className="h-9 rounded-lg bg-slate-800" />
            </div>
            <div className="mt-5 h-3 w-40 rounded-full bg-slate-800" />
          </div>
        ))}
      </div>
    </div>
  );
}
