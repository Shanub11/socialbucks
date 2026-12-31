// apps/web/src/lib/brand/campaigns.ts
//
// Server-only data access for the brand home page campaigns list and one
// campaign.
//
// Every campaign query is scoped to the organization id from the verified
// getOrgAccess result and to live (non-deleted) rows, so a campaign of another
// organization or a soft-deleted campaign cannot be read through this module.

import { CampaignStatus, OrganizationRole, prisma } from '@repo/database';
import { cache } from 'react';

import { ORG_MANAGER_ROLES, getOrgAccess } from '@/lib/auth/org-access';
import { MAX_DRAFT_CAMPAIGNS_PER_ORG } from '@/lib/campaigns/constants';
import { CampaignIdParamSchema } from '@/lib/campaigns/schemas';
import {
  CAMPAIGN_SELECT,
  serializeCampaign,
  type SerializedCampaign,
} from '@/lib/campaigns/serialize';
import { DEFAULT_PAGE_SIZE, MAX_PAGE_SIZE } from '@/lib/orgs/constants';
import { OrgIdParamSchema } from '@/lib/orgs/schemas';

import type { BrandOrg } from './orgs';

/** A serialized campaign plus the number of slots attached to it. */
export type BrandCampaign = SerializedCampaign & { slotCount: number };

export type BrandCampaignList =
  | { ok: false }
  | {
      ok: true;
      org: BrandOrg;
      items: BrandCampaign[];
      hasMore: boolean;
      canCreateCampaign: boolean;
    };

export type BrandCampaignDetail =
  | { ok: false }
  | { ok: true; org: BrandOrg; campaign: BrandCampaign };

/**
 * A usable page size from an untrusted number: a non-integer or a value below
 * 1 falls back to the default, anything above the maximum is clamped. Same
 * rule as resolveLimit in lib/creator/slots.ts.
 */
function resolveLimit(limit: number | undefined): number {
  if (limit === undefined || !Number.isInteger(limit) || limit < 1) {
    return DEFAULT_PAGE_SIZE;
  }
  return Math.min(limit, MAX_PAGE_SIZE);
}

/**
 * The organization behind a granted access result. getOrgAccess already
 * checked that the organization is live; the extra filter keeps the select
 * safe on its own. Returns null if the organization is gone.
 */
async function loadBrandOrg(
  organizationId: string,
  role: OrganizationRole,
): Promise<BrandOrg | null> {
  const organization = await prisma.organization.findFirst({
    where: { id: organizationId, deletedAt: null },
    select: { name: true },
  });
  if (organization === null) return null;
  return {
    id: organizationId,
    name: organization.name,
    role,
    canManage: ORG_MANAGER_ROLES.includes(role),
  };
}

/**
 * One page of the organization's live campaigns, newest created first, plus
 * the organization and the create-campaign flag.
 *
 * `userId` is the INTERNAL user id, not the Clerk id. A malformed orgId, an
 * unknown or soft-deleted organization, and a non-member are all { ok: false }.
 * Any member (including MEMBER) may read. Errors propagate.
 */
export async function listBrandCampaigns(
  userId: string,
  orgId: string,
  limit?: number,
): Promise<BrandCampaignList> {
  const parsedOrgId = OrgIdParamSchema.safeParse(orgId);
  if (!parsedOrgId.success) return { ok: false };

  const access = await getOrgAccess(userId, parsedOrgId.data);
  if (!access.ok) return { ok: false };

  const org = await loadBrandOrg(access.organizationId, access.role);
  if (org === null) return { ok: false };

  const pageSize = resolveLimit(limit);

  const rows = await prisma.campaign.findMany({
    where: { organizationId: access.organizationId, deletedAt: null },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    take: pageSize + 1,
    select: {
      ...CAMPAIGN_SELECT,
      _count: { select: { slots: true } },
    },
  });

  const hasMore = rows.length > pageSize;
  const page = hasMore ? rows.slice(0, pageSize) : rows;

  const items: BrandCampaign[] = page.map((row) => ({
    ...serializeCampaign(row),
    slotCount: row._count.slots,
  }));

  let canCreateCampaign = false;
  if (org.canManage) {
    // Same soft guard as the create-campaign route: live DRAFT campaigns only.
    const draftCount = await prisma.campaign.count({
      where: {
        organizationId: access.organizationId,
        status: CampaignStatus.DRAFT,
        deletedAt: null,
      },
    });
    canCreateCampaign = draftCount < MAX_DRAFT_CAMPAIGNS_PER_ORG;
  }

  return { ok: true, org, items, hasMore, canCreateCampaign };
}

/**
 * One live campaign of the organization, with its slot count.
 *
 * `userId` is the INTERNAL user id, not the Clerk id. A malformed id, an
 * unknown or soft-deleted organization, a non-member, a campaign of another
 * organization, and a soft-deleted campaign are all { ok: false }. Any member
 * (including MEMBER) may read. Errors propagate.
 */
async function loadBrandCampaign(
  userId: string,
  orgId: string,
  campaignId: string,
): Promise<BrandCampaignDetail> {
  const parsedOrgId = OrgIdParamSchema.safeParse(orgId);
  if (!parsedOrgId.success) return { ok: false };

  const access = await getOrgAccess(userId, parsedOrgId.data);
  if (!access.ok) return { ok: false };

  const parsedCampaignId = CampaignIdParamSchema.safeParse(campaignId);
  if (!parsedCampaignId.success) return { ok: false };

  const row = await prisma.campaign.findFirst({
    where: {
      id: parsedCampaignId.data,
      organizationId: access.organizationId,
      deletedAt: null,
    },
    select: {
      ...CAMPAIGN_SELECT,
      _count: { select: { slots: true } },
    },
  });
  if (row === null) return { ok: false };

  const org = await loadBrandOrg(access.organizationId, access.role);
  if (org === null) return { ok: false };

  return {
    ok: true,
    org,
    campaign: { ...serializeCampaign(row), slotCount: row._count.slots },
  };
}

// Share the authorized read only within a React server request. The internal
// user, organization and campaign IDs are all part of the key.
export const getBrandCampaign = cache(loadBrandCampaign);
