// apps/web/src/app/(protected)/creator/earnings/page.tsx
//
// The creator Earnings page: recorded earnings per campaign slot, the
// per-currency total, and the ledger events behind each slot.
//
// Data comes only from listCreatorEarningsForUser, which resolves ownership
// from the internal user id and returns preformatted money strings. Every
// brand-supplied string is rendered as plain React text.

import type { Metadata } from 'next';

import { ensureUserProvisioned } from '@/lib/auth/ensure-user';
import { requireAuth } from '@/lib/auth/require-auth';
import { listCreatorEarningsForUser } from '@/lib/creator/earnings';
import type { EarningItem } from '@/lib/creator/earnings';
import {
  earningNote,
  milestoneLabel,
  payoutStatusLabel,
} from '@/lib/creator/earnings-view';
import { formatMoney, slotStatusLabel } from '@/lib/creator/format';
import { formatInviteDateTime } from '@/lib/creator/invite-view';

export const metadata: Metadata = { title: 'Earnings' };
export const dynamic = 'force-dynamic';

function Detail({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <p className="text-xs text-slate-500">{label}</p>
      <p className="mt-1 text-sm font-medium text-slate-200">{value}</p>
    </div>
  );
}

/** The view count in en-IN grouping, or the given missing state. */
function countLabel(count: number | null, emptyLabel: string): string {
  return count === null ? emptyLabel : count.toLocaleString('en-IN');
}

function EarningCard({ item }: { item: EarningItem }) {
  const note = earningNote(item.status);
  const nextMilestone = item.nextMilestone;
  const showTracking = item.trackingEndsAt !== null && item.status === 'IN_PROGRESS';
  const showMeta =
    item.lastCheckedAt !== null || showTracking || nextMilestone !== null;

  return (
    <article className="rounded-2xl border border-[#23323d] bg-[#101820]">
      <div className="border-b border-[#23323d] px-5 py-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <h2 className="min-w-0 text-lg font-semibold text-white">
            {item.campaignTitle}
          </h2>
          <span className="inline-flex rounded-full border border-slate-700 bg-slate-900 px-2.5 py-1 text-[10px] font-semibold uppercase tracking-[.12em] text-slate-300">
            {slotStatusLabel(item.status)}
          </span>
        </div>
        {note !== null && (
          <p className="mt-2 text-sm leading-6 text-slate-400">{note}</p>
        )}
      </div>

      <div className="grid gap-4 px-5 py-5 sm:grid-cols-2 lg:grid-cols-4">
        <Detail
          label="Slot amount"
          value={formatMoney(item.slotAmount, item.currency)}
        />
        <Detail
          label="Recorded as earned"
          value={formatMoney(item.recorded, item.currency)}
        />
        <Detail
          label="Current views"
          value={countLabel(item.currentViewCount, 'Not checked yet')}
        />
        <Detail
          label="View target"
          value={countLabel(item.viewTarget, 'Not set')}
        />
      </div>

      {showMeta && (
        <div className="space-y-1 border-t border-[#23323d] px-5 py-4 text-xs text-slate-500">
          {item.lastCheckedAt !== null && (
            <p>Last checked {formatInviteDateTime(item.lastCheckedAt)}</p>
          )}
          {showTracking && item.trackingEndsAt !== null && (
            <p>Tracking ends {formatInviteDateTime(item.trackingEndsAt)}</p>
          )}
          {nextMilestone !== null && (
            <p className="text-sm text-emerald-300">
              Next: {formatMoney(nextMilestone.amount, item.currency)} more at{' '}
              {nextMilestone.views.toLocaleString('en-IN')} views
            </p>
          )}
        </div>
      )}

      <div className="border-t border-[#23323d] px-5 py-4">
        <p className="text-xs font-semibold uppercase tracking-[.16em] text-slate-500">
          Recorded releases
        </p>
        {item.events.length > 0 ? (
          <ul className="mt-3 space-y-2">
            {item.events.map((event) => (
              <li
                key={event.id}
                className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 text-sm"
              >
                <span className="text-slate-200">
                  {milestoneLabel(event.tier)}
                </span>
                <span className="font-medium text-slate-100">
                  {formatMoney(event.amount, event.currency)}
                </span>
                <span className="text-xs text-slate-500">
                  {formatInviteDateTime(event.recordedAt)}
                </span>
                <span className="rounded-full border border-[#2a3a45] px-2.5 py-0.5 text-[10px] text-slate-400">
                  {payoutStatusLabel(event.payoutStatus)}
                </span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="mt-2 text-xs text-slate-500">
            No recorded releases for this slot.
          </p>
        )}
      </div>
    </article>
  );
}

export default async function Earnings() {
  const { userId } = await requireAuth();
  const provisioned = await ensureUserProvisioned(userId);

  if (!provisioned.ok) {
    return (
      <p className="text-sm text-amber-300">
        Account setup is incomplete. Reference: {provisioned.reason}
      </p>
    );
  }

  const earnings = await listCreatorEarningsForUser(provisioned.userId);
  const recordedTotal =
    earnings.totals.length === 0
      ? formatMoney(0, 'INR')
      : earnings.totals
          .map((total) => formatMoney(total.recorded, total.currency))
          .join(' / ');

  return (
    <div className="mx-auto max-w-4xl space-y-7">
      <div>
        <p className="text-xs font-semibold uppercase tracking-[.18em] text-emerald-400">
          CREATOR EARNINGS
        </p>
        <h1 className="mt-3 text-3xl font-semibold text-white">Earnings</h1>
        <p className="mt-2 max-w-2xl text-sm leading-6 text-slate-400">
          What you have recorded as earned from campaign slots, and what is
          still being tracked.
        </p>
      </div>

      <section className="rounded-2xl border border-[#23323d] bg-[#101820] p-5">
        <p className="text-xs text-slate-500">Recorded as earned</p>
        <p className="mt-2 text-3xl font-semibold tracking-tight text-white">
          {recordedTotal}
        </p>
        <p className="mt-3 text-xs text-slate-500">
          Not paid out yet: withdrawals are not available.
        </p>
        <p className="mt-1 text-xs text-slate-500">
          A platform fee will be deducted when you are paid.
        </p>
      </section>

      {earnings.items.length > 0 ? (
        <div className="space-y-4">
          {earnings.items.map((item) => (
            <EarningCard key={item.slotId} item={item} />
          ))}

          {earnings.hasMore && (
            <p className="text-xs text-slate-500">
              Showing your most recently updated earnings.
            </p>
          )}
        </div>
      ) : (
        <div className="rounded-2xl border border-[#23323d] bg-[#101820] px-6 py-12 text-center">
          <p className="mx-auto max-w-sm text-sm leading-6 text-slate-400">
            No earnings yet. They appear when a brand approves your content.
          </p>
        </div>
      )}
    </div>
  );
}
