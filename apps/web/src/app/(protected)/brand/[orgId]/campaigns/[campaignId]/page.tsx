// apps/web/src/app/(protected)/brand/[orgId]/campaigns/[campaignId]/page.tsx
//
// One campaign: its details, the edit form for a draft, and the activation
// section for a manager.

import Link from 'next/link';
import { notFound } from 'next/navigation';

import { ensureUserProvisioned } from '@/lib/auth/ensure-user';
import { requireAuth } from '@/lib/auth/require-auth';
import { campaignErrorMessage } from '@/lib/brand/campaign-form';
import { getBrandCampaign } from '@/lib/brand/campaigns';
import {
  CAMPAIGN_STATUS_LABEL,
  editability,
  resolveActivationBlock,
} from '@/lib/brand/campaign-view';
import { listBrandReviews } from '@/lib/brand/review';
import { listBrandSlots } from '@/lib/brand/slots';
import { formatMoney } from '@/lib/creator/format';
import { formatInviteDateTime } from '@/lib/creator/invite-view';

import { ActivateButton } from './activate-button';
import { CampaignEditForm } from './campaign-edit-form';
import { ReviewsSection } from './reviews-section';
import { SlotsSection } from './slots-section';

export const dynamic = 'force-dynamic';

function Detail({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <p className="text-xs text-slate-500">{label}</p>
      <p className="mt-1 text-sm font-medium text-slate-200">{value}</p>
    </div>
  );
}

export default async function BrandCampaignPage({
  params,
}: {
  params: Promise<{ orgId: string; campaignId: string }>;
}) {
  const { orgId, campaignId } = await params;
  const { userId } = await requireAuth();
  const provisioned = await ensureUserProvisioned(userId);

  if (!provisioned.ok) {
    return (
      <p className="text-sm text-amber-300">
        Account setup is incomplete. Reference: {provisioned.reason}
      </p>
    );
  }

  const result = await getBrandCampaign(provisioned.userId, orgId, campaignId);
  if (!result.ok) {
    notFound();
  }

  const { org, campaign } = result;
  const slots = await listBrandSlots(
    provisioned.userId,
    orgId,
    campaignId,
    new Date(),
  );
  if (!slots.ok) {
    notFound();
  }
  const reviews = await listBrandReviews(provisioned.userId, orgId, campaignId);
  if (!reviews.ok) {
    notFound();
  }
  const { canEdit, budgetLocked } = editability(campaign, org.canManage);
  const showActivation = org.canManage && campaign.status === 'DRAFT';
  const activationBlock = showActivation
    ? resolveActivationBlock(campaign, new Date())
    : null;
  const description = campaign.description?.trim() ?? '';
  const orgHref = `/brand/${encodeURIComponent(org.id)}`;

  return (
    <div className="mx-auto max-w-4xl space-y-7">
      <div>
        <Link
          href={orgHref}
          className="text-xs text-slate-400 hover:text-slate-200"
        >
          Back to {org.name}
        </Link>
        <div className="mt-3 flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="text-xs font-semibold uppercase tracking-[.18em] text-emerald-400">
              {org.name}
            </p>
            <h1 className="mt-2 text-3xl font-semibold text-white">
              {campaign.title}
            </h1>
          </div>
          <span className="inline-flex rounded-full border border-[#2a3a45] px-2.5 py-1 text-[10px] font-semibold uppercase tracking-[.12em] text-slate-300">
            {CAMPAIGN_STATUS_LABEL[campaign.status]}
          </span>
        </div>
        {description.length > 0 && (
          <p className="mt-3 whitespace-pre-line text-sm leading-6 text-slate-400">
            {description}
          </p>
        )}
      </div>

      <div className="rounded-2xl border border-[#23323d] bg-[#101820]">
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
          <Detail label="Creator slots" value={String(campaign.slotCount)} />
        </div>
        <p className="border-t border-[#23323d] px-5 py-4 text-xs leading-5 text-amber-200">
          Not funded: no payment has been collected for this campaign.
        </p>
      </div>

      {canEdit && (
        <section className="rounded-2xl border border-[#23323d] bg-[#101820] p-5">
          <h2 className="text-base font-semibold text-white">Edit campaign</h2>
          <p className="mt-1 text-sm leading-6 text-slate-400">
            Changes apply to the draft campaign. Fields you do not change are
            not sent.
          </p>
          <div className="mt-4">
            <CampaignEditForm
              orgId={org.id}
              campaign={campaign}
              budgetLocked={budgetLocked}
            />
          </div>
        </section>
      )}

      {showActivation && (
        <section className="rounded-2xl border border-[#23323d] bg-[#101820] p-5">
          <h2 className="text-base font-semibold text-white">
            Activate campaign
          </h2>
          <p className="mt-1 text-sm leading-6 text-slate-400">
            Activation publishes the campaign with the saved details. It does
            not collect any payment.
          </p>
          <div className="mt-4">
            {activationBlock === null ? (
              <ActivateButton orgId={org.id} campaignId={campaign.id} />
            ) : (
              <p
                role="alert"
                className="rounded-xl border border-rose-400/20 bg-rose-400/5 px-4 py-3 text-sm text-rose-200"
              >
                {campaignErrorMessage(409, { code: activationBlock })}
              </p>
            )}
          </div>
        </section>
      )}

      <SlotsSection
        orgId={org.id}
        campaignId={campaign.id}
        currency={campaign.currency}
        campaignStatus={campaign.status}
        canManage={slots.canManage}
        items={slots.items}
        remainingBudget={slots.remainingBudget}
        inviteBlock={slots.inviteBlock}
        limits={slots.limits}
      />

      <ReviewsSection currency={campaign.currency} items={reviews.items} />
    </div>
  );
}
