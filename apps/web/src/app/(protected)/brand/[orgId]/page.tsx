// apps/web/src/app/(protected)/brand/[orgId]/page.tsx
//
// One organization: its campaigns, the create-campaign form for a manager, and
// a notice when the draft limit is reached.
//
// The list comes from listBrandCampaigns. Title, budget, status and deadline
// are rendered as plain React text.

import Link from 'next/link';
import { notFound } from 'next/navigation';

import { ensureUserProvisioned } from '@/lib/auth/ensure-user';
import { requireAuth } from '@/lib/auth/require-auth';
import { campaignErrorMessage } from '@/lib/brand/campaign-form';
import { listBrandCampaigns } from '@/lib/brand/campaigns';
import { CAMPAIGN_STATUS_LABEL } from '@/lib/brand/campaign-view';
import { formatMoney } from '@/lib/creator/format';
import { formatInviteDateTime } from '@/lib/creator/invite-view';

import { CampaignCreateForm } from './campaign-create-form';

export const dynamic = 'force-dynamic';

function Detail({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <p className="text-xs text-slate-500">{label}</p>
      <p className="mt-1 text-sm font-medium text-slate-200">{value}</p>
    </div>
  );
}

export default async function BrandOrgPage({
  params,
}: {
  params: Promise<{ orgId: string }>;
}) {
  const { orgId } = await params;
  const { userId } = await requireAuth();
  const provisioned = await ensureUserProvisioned(userId);

  if (!provisioned.ok) {
    return (
      <p className="text-sm text-amber-300">
        Account setup is incomplete. Reference: {provisioned.reason}
      </p>
    );
  }

  const result = await listBrandCampaigns(provisioned.userId, orgId);
  if (!result.ok) {
    notFound();
  }

  const { org, items, hasMore, canCreateCampaign } = result;
  const orgHref = `/brand/${encodeURIComponent(org.id)}`;

  return (
    <div className="mx-auto max-w-4xl space-y-7">
      <div>
        <Link
          href="/brand"
          className="text-xs text-slate-400 hover:text-slate-200"
        >
          All organizations
        </Link>
        <p className="mt-3 text-xs font-semibold uppercase tracking-[.18em] text-emerald-400">
          {org.role}
        </p>
        <h1 className="mt-2 text-3xl font-semibold text-white">{org.name}</h1>
        <p className="mt-2 max-w-2xl text-sm leading-6 text-slate-400">
          Campaigns for this organization.
        </p>
      </div>

      {items.length > 0 ? (
        <div className="space-y-4">
          {items.map((campaign) => (
            <article
              key={campaign.id}
              className="rounded-2xl border border-[#23323d] bg-[#101820]"
            >
              <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[#23323d] px-5 py-5">
                <Link
                  href={`${orgHref}/campaigns/${encodeURIComponent(campaign.id)}`}
                  className="min-w-0 text-lg font-semibold text-white hover:text-emerald-300"
                >
                  {campaign.title}
                </Link>
                <span className="inline-flex rounded-full border border-[#2a3a45] px-2.5 py-1 text-[10px] font-semibold uppercase tracking-[.12em] text-slate-300">
                  {CAMPAIGN_STATUS_LABEL[campaign.status]}
                </span>
              </div>

              <div className="grid gap-4 px-5 py-5 sm:grid-cols-3">
                <Detail
                  label="Budget"
                  value={formatMoney(campaign.totalBudget, campaign.currency)}
                />
                <Detail
                  label="Submission deadline"
                  value={
                    campaign.submissionDeadline === null
                      ? 'No deadline'
                      : formatInviteDateTime(campaign.submissionDeadline)
                  }
                />
                <Detail
                  label="Creator slots"
                  value={String(campaign.slotCount)}
                />
              </div>
            </article>
          ))}

          {hasMore && (
            <p className="text-xs text-slate-500">
              More campaigns exist than this page shows.
            </p>
          )}
        </div>
      ) : (
        <div className="rounded-2xl border border-[#23323d] bg-[#101820] px-6 py-12 text-center">
          <h2 className="font-medium text-white">No campaigns yet</h2>
          <p className="mx-auto mt-2 max-w-sm text-sm leading-6 text-slate-500">
            {canCreateCampaign
              ? 'Create a draft campaign to get started.'
              : 'Campaigns for this organization appear here.'}
          </p>
        </div>
      )}

      {org.canManage && !canCreateCampaign && (
        <p
          role="alert"
          className="rounded-xl border border-amber-400/20 bg-amber-400/5 px-4 py-3 text-sm text-amber-200"
        >
          {campaignErrorMessage(409, { code: 'CAMPAIGN_LIMIT_REACHED' })}
        </p>
      )}

      {canCreateCampaign && <CampaignCreateForm orgId={org.id} />}
    </div>
  );
}
