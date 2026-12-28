// apps/web/src/app/(protected)/brand/page.tsx
//
// The brand home page: the organizations the signed-in user belongs to, and
// the create-organization form when the user can own another organization.
//
// The list comes from listBrandOrgsForUser, which mirrors the access rules of
// the organization API. Brand-supplied names are rendered as plain React text.

import type { Metadata } from 'next';
import Link from 'next/link';

import { ensureUserProvisioned } from '@/lib/auth/ensure-user';
import { requireAuth } from '@/lib/auth/require-auth';
import { listBrandOrgsForUser } from '@/lib/brand/orgs';

import { CreateOrgForm } from './create-org-form';

export const metadata: Metadata = { title: 'Brand home' };
export const dynamic = 'force-dynamic';

export default async function BrandHome() {
  const { userId } = await requireAuth();
  const provisioned = await ensureUserProvisioned(userId);

  if (!provisioned.ok) {
    return (
      <p className="text-sm text-amber-300">
        Account setup is incomplete. Reference: {provisioned.reason}
      </p>
    );
  }

  const orgs = await listBrandOrgsForUser(provisioned.userId);

  return (
    <div className="mx-auto max-w-4xl space-y-7">
      <div>
        <p className="text-xs font-semibold uppercase tracking-[.18em] text-emerald-400">
          BRAND HOME
        </p>
        <h1 className="mt-3 text-3xl font-semibold text-white">
          Your organizations
        </h1>
        <p className="mt-2 max-w-2xl text-sm leading-6 text-slate-400">
          Brands create campaigns under an organization. Open one to see its
          campaigns.
        </p>
      </div>

      {orgs.items.length > 0 ? (
        <div className="space-y-4">
          {orgs.items.map((org) => (
            <Link
              key={org.id}
              href={`/brand/${encodeURIComponent(org.id)}`}
              className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[#23323d] bg-[#101820] px-5 py-5 hover:border-emerald-400/40"
            >
              <span className="text-lg font-semibold text-white">
                {org.name}
              </span>
              <span className="inline-flex rounded-full border border-[#2a3a45] px-2.5 py-1 text-[10px] font-semibold uppercase tracking-[.12em] text-slate-300">
                {org.role}
              </span>
            </Link>
          ))}

          {orgs.hasMore && (
            <p className="text-xs text-slate-500">
              More organizations exist than this page shows.
            </p>
          )}
        </div>
      ) : (
        <div className="rounded-2xl border border-[#23323d] bg-[#101820] px-6 py-12 text-center">
          <h2 className="font-medium text-white">No organizations yet</h2>
          <p className="mx-auto mt-2 max-w-sm text-sm leading-6 text-slate-500">
            Create an organization to start a campaign.
          </p>
        </div>
      )}

      {orgs.canCreate && <CreateOrgForm />}
    </div>
  );
}
