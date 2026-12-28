// apps/web/src/lib/brand/orgs.ts
//
// Server-only data access for the brand home page: the live organizations the
// signed-in user belongs to, plus whether the user may create another one.

import { OrganizationRole, prisma } from '@repo/database';

import { ORG_MANAGER_ROLES } from '@/lib/auth/org-access';
import { MAX_OWNED_ORGS_PER_USER, MAX_PAGE_SIZE } from '@/lib/orgs/constants';

/** One live organization as the brand home page renders it. */
export type BrandOrg = {
  id: string;
  name: string;
  role: OrganizationRole;
  canManage: boolean;
};

/** One fixed page of the user's organizations, plus the create flag. */
export type BrandOrgList = {
  items: BrandOrg[];
  hasMore: boolean;
  canCreate: boolean;
};

/**
 * The caller's memberships in live (non-deleted) organizations, newest
 * membership first, at most MAX_PAGE_SIZE items.
 *
 * `userId` is the INTERNAL user id, not the Clerk id.
 *
 * `canCreate` mirrors the create-organization route: the user owns fewer than
 * MAX_OWNED_ORGS_PER_USER live organizations. Errors propagate.
 */
export async function listBrandOrgsForUser(
  userId: string,
): Promise<BrandOrgList> {
  const rows = await prisma.organizationMember.findMany({
    where: { userId, organization: { deletedAt: null } },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    take: MAX_PAGE_SIZE + 1,
    select: {
      role: true,
      organization: { select: { id: true, name: true } },
    },
  });

  const hasMore = rows.length > MAX_PAGE_SIZE;
  const page = hasMore ? rows.slice(0, MAX_PAGE_SIZE) : rows;

  const items: BrandOrg[] = page.map((row) => ({
    id: row.organization.id,
    name: row.organization.name,
    role: row.role,
    canManage: ORG_MANAGER_ROLES.includes(row.role),
  }));

  const ownedCount = await prisma.organizationMember.count({
    where: {
      userId,
      role: OrganizationRole.OWNER,
      organization: { deletedAt: null },
    },
  });

  return {
    items,
    hasMore,
    canCreate: ownedCount < MAX_OWNED_ORGS_PER_USER,
  };
}
