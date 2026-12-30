// apps/web/src/app/(protected)/brand/[orgId]/campaigns/[campaignId]/reviews-section.tsx
//
// The Submissions section of one brand campaign: the reviewed creator slots,
// their status, video link, views, money summary and the approve, reject and
// dispute controls where the server allows them. All data comes from
// listBrandReviews through the page; every creator-supplied string is
// rendered as plain React text.

import type { BrandReview } from '@/lib/brand/review';
import { formatMoney, slotStatusLabel } from '@/lib/creator/format';
import { formatInviteDateTime } from '@/lib/creator/invite-view';
import { MAX_DISPUTE_REASON_LENGTH } from '@/lib/slots/dispute-schemas';
import { MAX_REJECTION_REASON_LENGTH } from '@/lib/slots/reject-schemas';

import { ReviewActions } from './review-actions';

function Detail({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <p className="text-xs text-slate-500">{label}</p>
      <p className="mt-1 text-sm font-medium text-slate-200">{value}</p>
    </div>
  );
}

export function ReviewsSection({
  currency,
  items,
}: {
  currency: string;
  items: BrandReview[];
}) {
  if (items.length === 0) {
    return null;
  }

  return (
    <section className="rounded-2xl border border-[#23323d] bg-[#101820] p-5">
      <h2 className="text-base font-semibold text-white">Submissions</h2>

      <div className="mt-4 space-y-4">
        {items.map((slot) => (
          <article
            key={slot.slotId}
            className="rounded-xl border border-[#23323d] bg-[#0b131a] p-4"
          >
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0">
                <h3 className="text-sm font-semibold text-white">
                  {slot.channelName}
                </h3>
                {slot.submittedAt !== null && (
                  <p className="mt-1 text-xs text-slate-500">
                    Submitted {formatInviteDateTime(slot.submittedAt)}
                  </p>
                )}
              </div>
              <span className="inline-flex rounded-full border border-[#2a3a45] px-2.5 py-1 text-[10px] font-semibold uppercase tracking-[.12em] text-slate-300">
                {slotStatusLabel(slot.status)}
              </span>
            </div>

            <div className="mt-3">
              {slot.contentHref === null ? (
                <p className="text-xs text-slate-500">No video link</p>
              ) : (
                <a
                  href={slot.contentHref}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-xs font-medium text-emerald-400 hover:text-emerald-300"
                >
                  Open video
                </a>
              )}
            </div>

            <div className="mt-4 grid gap-4 sm:grid-cols-2">
              <Detail
                label="Current views"
                value={
                  slot.currentViewCount === null
                    ? 'Not available'
                    : slot.currentViewCount.toLocaleString('en-IN')
                }
              />
              <Detail
                label="View target"
                value={
                  slot.viewTarget === null
                    ? 'Not set'
                    : slot.viewTarget.toLocaleString('en-IN')
                }
              />
            </div>

            <div className="mt-4 grid gap-4 sm:grid-cols-3">
              <Detail
                label="Slot amount"
                value={formatMoney(slot.escrowAmount, currency)}
              />
              <Detail
                label="Guaranteed on approval"
                value={formatMoney(slot.baselineAmount, currency)}
              />
              <Detail
                label="Recorded as earned"
                value={formatMoney(slot.recordedToDate, currency)}
              />
            </div>

            {slot.settlementEndsAt !== null && (
              <p className="mt-3 text-xs text-slate-500">
                Tracking ends {formatInviteDateTime(slot.settlementEndsAt)}
              </p>
            )}

            {slot.rejectionReason !== null && (
              <p className="mt-3 whitespace-pre-line rounded-xl border border-[#23323d] bg-[#101820] px-4 py-3 text-xs leading-5 text-slate-300">
                Rejected: {slot.rejectionReason}
              </p>
            )}

            {slot.disputeReason !== null && (
              <p className="mt-3 whitespace-pre-line rounded-xl border border-[#23323d] bg-[#101820] px-4 py-3 text-xs leading-5 text-slate-300">
                Disputed: {slot.disputeReason}
              </p>
            )}

            <ReviewActions
              slotId={slot.slotId}
              baselineLabel={formatMoney(slot.baselineAmount, currency)}
              canApprove={slot.canApprove}
              canReject={slot.canReject}
              canDispute={slot.canDispute}
              rejectMaxLength={MAX_REJECTION_REASON_LENGTH}
              disputeMaxLength={MAX_DISPUTE_REASON_LENGTH}
            />
          </article>
        ))}
      </div>
    </section>
  );
}
