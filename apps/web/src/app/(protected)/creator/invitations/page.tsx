// apps/web/src/app/(protected)/creator/invitations/page.tsx
//
// The creator invitations page: the pending invites, the terms of each one, and
// the accept or decline controls.
//
// The list comes from listPendingInvitesForUser, which reads with the same
// "pending" rule the accept route enforces, so the page cannot offer an invite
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
import { listPendingInvitesForUser } from '@/lib/creator/invites';
import type { InviteCard } from '@/lib/creator/invites';
import { FEE_RATES_BPS } from '@/lib/fees/config';

import { InviteActions } from './invite-actions';

export const metadata: Metadata = { title: 'Invitations' };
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
function viewTargetLabel(invite: InviteCard): string {
  if (invite.viewTarget === null) {
    return 'Not set by the brand';
  }

  const metric = invite.metric === null ? 'views' : invite.metric;
  return `${invite.viewTarget.toLocaleString('en-IN')} ${metric}`;
}

function InviteRow({
  invite,
  canAccept,
}: {
  invite: InviteCard;
  canAccept: boolean;
}) {
  const description = invite.campaignDescription?.trim() ?? '';

  return (
    <article className="rounded-2xl border border-[#23323d] bg-[#101820]">
      <div className="border-b border-[#23323d] px-5 py-5">
        <p className="text-xs font-semibold uppercase tracking-[.16em] text-emerald-400">
          {invite.organizationName}
        </p>
        <h2 className="mt-2 text-lg font-semibold text-white">
          {invite.campaignTitle}
        </h2>
        <p className="mt-1 text-xs text-slate-500">
          Invited {formatInviteDateTime(invite.invitedAt)}
        </p>
        {description.length > 0 && (
          <p className="mt-3 whitespace-pre-line text-sm leading-6 text-slate-400">
            {description}
          </p>
        )}
      </div>

      <div className="grid gap-4 px-5 py-5 sm:grid-cols-2 lg:grid-cols-4">
        <Detail
          label="You can earn up to"
          value={formatMoney(invite.escrowAmount, invite.currency)}
        />
        <Detail label="View target" value={viewTargetLabel(invite)} />
        <Detail
          label="Submission deadline"
          value={
            invite.submissionDeadline === null
              ? 'Not set by the brand'
              : formatInviteDateTime(invite.submissionDeadline)
          }
        />
        <Detail label="Reply by" value={formatInviteDateTime(invite.inviteExpiresAt)} />
      </div>

      <p className="px-5 pb-4 text-xs text-slate-500">
        A {formatBpsAsPercent(FEE_RATES_BPS.creator)} platform fee is deducted
        from each payout.
      </p>

      <div className="border-t border-[#23323d] px-5 py-4">
        <InviteActions
          slotId={invite.id}
          campaignTitle={invite.campaignTitle}
          canAccept={canAccept}
        />
      </div>
    </article>
  );
}

export default async function Invitations() {
  const { userId } = await requireAuth();
  const provisioned = await ensureUserProvisioned(userId);

  if (!provisioned.ok) {
    return (
      <p className="text-sm text-amber-300">
        Account setup is incomplete. Reference: {provisioned.reason}
      </p>
    );
  }

  const invites = await listPendingInvitesForUser(provisioned.userId);

  return (
    <div className="mx-auto max-w-4xl space-y-7">
      <div>
        <p className="text-xs font-semibold uppercase tracking-[.18em] text-emerald-400">
          CAMPAIGN INVITATIONS
        </p>
        <h1 className="mt-3 text-3xl font-semibold text-white">Invitations</h1>
        <p className="mt-2 max-w-2xl text-sm leading-6 text-slate-400">
          Brands invite you to a campaign slot. Accepting agrees to the terms
          shown on the invitation. Declining closes the invitation.
        </p>
      </div>

      {invites.items.length > 0 && !invites.hasYouTubeAccount && (
        <div className="rounded-2xl border border-amber-400/15 bg-amber-400/[.04] p-5">
          <p className="text-sm font-semibold text-amber-200">
            Connect a YouTube channel first
          </p>
          <p className="mt-2 text-sm leading-6 text-slate-400">
            You can read every invitation now, but accepting one needs a
            connected YouTube channel. Declining works without one.
          </p>
          <Link
            href="/creator/accounts"
            className="mt-4 inline-flex rounded-lg bg-emerald-400 px-4 py-2.5 text-xs font-semibold text-slate-950 hover:bg-emerald-300"
          >
            Set up accounts
          </Link>
        </div>
      )}

      {invites.items.length > 0 ? (
        <div className="space-y-4">
          {invites.items.map((invite) => (
            <InviteRow
              key={invite.id}
              invite={invite}
              canAccept={invites.hasYouTubeAccount}
            />
          ))}

          {invites.hasMore && (
            <p className="text-xs text-slate-500">
              More invitations are waiting than this page shows.
            </p>
          )}
        </div>
      ) : (
        <div className="rounded-2xl border border-[#23323d] bg-[#101820] px-6 py-12 text-center">
          <h2 className="font-medium text-white">No pending invitations</h2>
          <p className="mx-auto mt-2 max-w-sm text-sm leading-6 text-slate-500">
            When a brand invites you to a campaign, the terms and what you can
            earn appear here.
          </p>
        </div>
      )}
    </div>
  );
}
