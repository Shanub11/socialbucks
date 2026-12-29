// apps/web/src/app/(protected)/brand/[orgId]/campaigns/[campaignId]/slots-section.tsx
//
// The Creators section of one brand campaign: the remaining budget, the slot
// list, the cancel control where the server allows it, and the invite form or
// the reason invites are blocked. All data comes from listBrandSlots through
// the page; every creator-supplied string is rendered as plain React text.

import type { CampaignStatus } from '@repo/database';

import type {
  BrandSlot,
  InviteBlock,
  InviteLimits,
} from '@/lib/brand/slots';
import { slotErrorMessage } from '@/lib/brand/invite-form';
import { formatMoney, slotStatusLabel } from '@/lib/creator/format';
import { formatInviteDateTime } from '@/lib/creator/invite-view';

import { CancelSlotButton } from './cancel-slot-button';
import { InviteForm } from './invite-form';

function Detail({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <p className="text-xs text-slate-500">{label}</p>
      <p className="mt-1 text-sm font-medium text-slate-200">{value}</p>
    </div>
  );
}

function inviteBlockMessage(
  inviteBlock: InviteBlock,
  campaignStatus: CampaignStatus,
): string {
  if (inviteBlock === 'CAMPAIGN_NOT_ACTIVE' && campaignStatus === 'DRAFT') {
    return 'Activate the campaign to invite creators.';
  }
  if (inviteBlock === 'BUDGET_TOO_LOW') {
    return 'The remaining budget is below the minimum for one creator.';
  }
  return slotErrorMessage(409, { code: inviteBlock });
}

export function SlotsSection({
  orgId,
  campaignId,
  currency,
  campaignStatus,
  canManage,
  items,
  remainingBudget,
  inviteBlock,
  limits,
}: {
  orgId: string;
  campaignId: string;
  currency: string;
  campaignStatus: CampaignStatus;
  canManage: boolean;
  items: BrandSlot[];
  remainingBudget: string;
  inviteBlock: InviteBlock | null;
  limits: InviteLimits;
}) {
  return (
    <section className="rounded-2xl border border-[#23323d] bg-[#101820] p-5">
      <h2 className="text-base font-semibold text-white">Creators</h2>
      <p className="mt-1 text-sm leading-6 text-slate-400">
        Remaining budget: {formatMoney(remainingBudget, currency)}
      </p>

      {items.length > 0 ? (
        <div className="mt-4 space-y-4">
          {items.map((slot) => {
            const statusLabel = slot.inviteExpired
              ? 'Invite expired'
              : slotStatusLabel(slot.status);
            return (
              <article
                key={slot.id}
                className="rounded-xl border border-[#23323d] bg-[#0b131a] p-4"
              >
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0">
                    <h3 className="text-sm font-semibold text-white">
                      {slot.channelName}
                    </h3>
                    <p className="mt-1 text-xs text-slate-500">
                      Invited {formatInviteDateTime(slot.invitedAt)}
                      {slot.status === 'INVITED' &&
                        !slot.inviteExpired &&
                        slot.inviteExpiresAt !== null && (
                          <span>
                            {' '}
                            / Expires {formatInviteDateTime(slot.inviteExpiresAt)}
                          </span>
                        )}
                    </p>
                  </div>
                  <span className="inline-flex rounded-full border border-[#2a3a45] px-2.5 py-1 text-[10px] font-semibold uppercase tracking-[.12em] text-slate-300">
                    {statusLabel}
                  </span>
                </div>

                <div className="mt-4 grid gap-4 sm:grid-cols-2">
                  <Detail
                    label="Amount"
                    value={formatMoney(slot.escrowAmount, currency)}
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

                {slot.canCancel && (
                  <div className="mt-4">
                    <CancelSlotButton
                      slotId={slot.id}
                      isInvited={slot.status === 'INVITED'}
                    />
                  </div>
                )}
              </article>
            );
          })}
        </div>
      ) : (
        <div className="mt-4 rounded-xl border border-[#23323d] bg-[#0b131a] px-5 py-8 text-center">
          <p className="text-sm font-medium text-white">No creators yet</p>
          <p className="mx-auto mt-2 max-w-sm text-xs leading-5 text-slate-500">
            Invited creators appear here with their terms and status.
          </p>
        </div>
      )}

      {canManage && (
        <div className="mt-5 border-t border-[#23323d] pt-5">
          {inviteBlock === null ? (
            <InviteForm
              orgId={orgId}
              campaignId={campaignId}
              limits={limits}
              remainingBudget={remainingBudget}
            />
          ) : (
            <p
              role="alert"
              className="rounded-xl border border-amber-400/20 bg-amber-400/5 px-4 py-3 text-sm text-amber-200"
            >
              {inviteBlockMessage(inviteBlock, campaignStatus)}
            </p>
          )}
        </div>
      )}
    </section>
  );
}
