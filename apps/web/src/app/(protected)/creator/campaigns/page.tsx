// apps/web/src/app/(protected)/creator/campaigns/page.tsx
//
// The creator Campaigns page: every campaign slot the creator has engaged with,
// the terms of each one, and the submit-content control.
//
// The list comes from listCreatorSlotsForUser, which reads with the same
// preconditions the submit route enforces, so the page cannot offer a submit
// the server would reject. Every brand-supplied string is rendered as plain
// React text.

import type { Metadata } from 'next';
import Link from 'next/link';

import { ensureUserProvisioned } from '@/lib/auth/ensure-user';
import { requireAuth } from '@/lib/auth/require-auth';
import { formatMoney } from '@/lib/creator/format';
import {
  formatBpsAsPercent,
  formatInviteDateTime,
} from '@/lib/creator/invite-view';
import { listCreatorSlotsForUser } from '@/lib/creator/slots';
import type { SlotCard } from '@/lib/creator/slots';
import { slotStatusLabel } from '@/lib/creator/slot-view';
import { safeContentHref } from '@/lib/creator/submit-state';
import { FEE_RATES_BPS } from '@/lib/fees/config';

import { SubmitForm } from './submit-form';

export const metadata: Metadata = { title: 'Campaigns' };
export const dynamic = 'force-dynamic';

function Detail({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <p className="text-xs text-slate-500">{label}</p>
      <p className="mt-1 text-sm font-medium text-slate-200">{value}</p>
    </div>
  );
}

/** The view target in the brand's own metric, or a plain missing state. */
function viewTargetLabel(slot: SlotCard): string {
  if (slot.viewTarget === null) {
    return 'Not set by the brand';
  }

  const metric = slot.metric === null ? 'views' : slot.metric;
  return `${slot.viewTarget.toLocaleString('en-IN')} ${metric}`;
}

function SlotStatusBadge({ status }: { status: SlotCard['status'] }) {
  let tone: string;
  switch (status) {
    case 'ACCEPTED':
      tone = 'border-amber-400/20 bg-amber-400/5 text-amber-200';
      break;
    case 'CONTENT_SUBMITTED':
      tone = 'border-sky-400/20 bg-sky-400/5 text-sky-200';
      break;
    case 'CONTENT_APPROVED':
    case 'IN_PROGRESS':
    case 'COMPLETED':
      tone = 'border-emerald-400/20 bg-emerald-400/5 text-emerald-200';
      break;
    case 'DISPUTED':
      tone = 'border-rose-400/20 bg-rose-400/5 text-rose-200';
      break;
    case 'CANCELLED':
    case 'CLOSED':
      tone = 'border-[#2a3a45] text-slate-400';
      break;
    default:
      tone = 'border-[#2a3a45] text-slate-400';
      break;
  }

  return (
    <span
      className={`inline-flex rounded-full border px-2.5 py-1 text-[10px] font-semibold uppercase tracking-[.12em] ${tone}`}
    >
      {slotStatusLabel(status)}
    </span>
  );
}

function VideoLine({ contentUrl }: { contentUrl: string }) {
  const href = safeContentHref(contentUrl);

  return (
    <div>
      <p className="text-xs text-slate-500">Your submitted video</p>
      {href !== null ? (
        <a
          href={href}
          target="_blank"
          rel="noopener noreferrer"
          className="mt-1 block break-all text-sm text-emerald-300 underline"
        >
          {contentUrl}
        </a>
      ) : (
        <p className="mt-1 break-all text-sm text-slate-300">{contentUrl}</p>
      )}
    </div>
  );
}

function SlotStatusArea({
  slot,
  hasYouTubeAccount,
}: {
  slot: SlotCard;
  hasYouTubeAccount: boolean;
}) {
  if (slot.status === 'ACCEPTED') {
    return (
      <div className="space-y-3">
        {slot.rejectedAt !== null && (
          <div className="rounded-xl border border-rose-400/20 bg-rose-400/5 px-4 py-3">
            <p className="text-sm font-semibold text-rose-200">
              The brand asked for changes
            </p>
            <p className="mt-2 whitespace-pre-line text-sm leading-6 text-slate-300">
              {slot.rejectionReason === null
                ? 'No reason was given.'
                : slot.rejectionReason}
            </p>
            <p className="mt-2 text-xs text-slate-500">
              Requested {formatInviteDateTime(slot.rejectedAt)}
            </p>
          </div>
        )}

        {slot.submitBlock === null && (
          <SubmitForm
            slotId={slot.id}
            campaignTitle={slot.campaignTitle}
            canSubmit={hasYouTubeAccount}
            isResubmission={slot.rejectedAt !== null}
          />
        )}

        {slot.submitBlock === 'SUBMISSION_DEADLINE_PASSED' && (
          <p className="text-sm leading-6 text-slate-300">
            The submission deadline has passed, so content can no longer be
            submitted for this campaign.
          </p>
        )}

        {slot.submitBlock === 'CAMPAIGN_NOT_ACTIVE' && (
          <p className="text-sm leading-6 text-slate-300">
            This campaign is no longer active, so content cannot be submitted.
          </p>
        )}
      </div>
    );
  }

  return (
    <div className="space-y-3">
      {slot.status === 'CONTENT_SUBMITTED' && (
        <p className="text-sm leading-6 text-slate-300">
          Waiting for the brand to review your content.
        </p>
      )}
      {slot.contentUrl !== null && <VideoLine contentUrl={slot.contentUrl} />}
    </div>
  );
}

function CampaignRow({
  slot,
  hasYouTubeAccount,
}: {
  slot: SlotCard;
  hasYouTubeAccount: boolean;
}) {
  return (
    <article className="rounded-2xl border border-[#23323d] bg-[#101820]">
      <div className="border-b border-[#23323d] px-5 py-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="text-xs font-semibold uppercase tracking-[.16em] text-emerald-400">
              {slot.organizationName}
            </p>
            <h2 className="mt-2 text-lg font-semibold text-white">
              {slot.campaignTitle}
            </h2>
          </div>
          <SlotStatusBadge status={slot.status} />
        </div>
        {slot.acceptedAt !== null && (
          <p className="mt-1 text-xs text-slate-500">
            Accepted {formatInviteDateTime(slot.acceptedAt)}
          </p>
        )}
      </div>

      <div className="grid gap-4 px-5 py-5 sm:grid-cols-2 lg:grid-cols-4">
        <Detail
          label="You can earn up to"
          value={formatMoney(slot.escrowAmount, slot.currency)}
        />
        <Detail label="View target" value={viewTargetLabel(slot)} />
        <Detail
          label="Submission deadline"
          value={
            slot.submissionDeadline === null
              ? 'Not set by the brand'
              : formatInviteDateTime(slot.submissionDeadline)
          }
        />
        {slot.submittedAt !== null && (
          <Detail
            label="Submitted"
            value={formatInviteDateTime(slot.submittedAt)}
          />
        )}
      </div>

      <p className="px-5 pb-4 text-xs text-slate-500">
        A {formatBpsAsPercent(FEE_RATES_BPS.creator)} platform fee is deducted
        from each payout.
      </p>

      <div className="border-t border-[#23323d] px-5 py-4">
        <SlotStatusArea slot={slot} hasYouTubeAccount={hasYouTubeAccount} />
      </div>
    </article>
  );
}

export default async function Campaigns() {
  const { userId } = await requireAuth();
  const provisioned = await ensureUserProvisioned(userId);

  if (!provisioned.ok) {
    return (
      <p className="text-sm text-amber-300">
        Account setup is incomplete. Reference: {provisioned.reason}
      </p>
    );
  }

  const slots = await listCreatorSlotsForUser(provisioned.userId);

  return (
    <div className="mx-auto max-w-4xl space-y-7">
      <div>
        <p className="text-xs font-semibold uppercase tracking-[.18em] text-emerald-400">
          MY CAMPAIGNS
        </p>
        <h1 className="mt-3 text-3xl font-semibold text-white">Campaigns</h1>
        <p className="mt-2 max-w-2xl text-sm leading-6 text-slate-400">
          Campaigns you have accepted. For each one, submit the link to your
          YouTube video so the brand can review it.
        </p>
      </div>

      {slots.awaitingSubmissionCount > 0 && !slots.hasYouTubeAccount && (
        <div className="rounded-2xl border border-amber-400/15 bg-amber-400/[.04] p-5">
          <p className="text-sm font-semibold text-amber-200">
            Connect a YouTube channel first
          </p>
          <p className="mt-2 text-sm leading-6 text-slate-400">
            Submitting content needs a connected YouTube channel, because we
            check that the video belongs to it. You can still see every campaign
            below.
          </p>
          <Link
            href="/creator/accounts"
            className="mt-4 inline-flex rounded-lg bg-emerald-400 px-4 py-2.5 text-xs font-semibold text-slate-950 hover:bg-emerald-300"
          >
            Set up accounts
          </Link>
        </div>
      )}

      {slots.awaitingSubmissionCount > 0 && (
        <p className="text-xs text-slate-500">
          {`${slots.awaitingSubmissionCount} ${
            slots.awaitingSubmissionCount === 1 ? 'campaign is' : 'campaigns are'
          } waiting for your content.`}
        </p>
      )}

      {slots.items.length > 0 ? (
        <div className="space-y-4">
          {slots.items.map((slot) => (
            <CampaignRow
              key={slot.id}
              slot={slot}
              hasYouTubeAccount={slots.hasYouTubeAccount}
            />
          ))}

          {slots.hasMore && (
            <p className="text-xs text-slate-500">
              More campaigns exist than this page shows.
            </p>
          )}
        </div>
      ) : (
        <div className="rounded-2xl border border-[#23323d] bg-[#101820] px-6 py-12 text-center">
          <h2 className="font-medium text-white">No campaigns yet</h2>
          <p className="mx-auto mt-2 max-w-sm text-sm leading-6 text-slate-500">
            When you accept an invitation, the campaign appears here so you can
            submit your content.
          </p>
          <Link
            href="/creator/invitations"
            className="mt-5 inline-flex rounded-lg bg-emerald-400 px-4 py-2.5 text-xs font-semibold text-slate-950 hover:bg-emerald-300"
          >
            View invitations
          </Link>
        </div>
      )}
    </div>
  );
}
