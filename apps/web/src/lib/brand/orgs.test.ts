// apps/web/src/lib/brand/orgs.test.ts
//
// Real-database tests for listBrandOrgsForUser, the data function behind the
// brand home page organization picker.
//
// REQUIRES: RUN_DB_TESTS=1 and a reachable PostgreSQL at TEST_DATABASE_URL.
// If RUN_DB_TESTS=1 but the database is unreachable, the suite FAILS LOUDLY:
// it never silently skips.
//
// No Clerk mocking: the function takes the internal user id, so users,
// organizations and memberships are seeded directly and the function is
// called with the seeded user id.

import { randomUUID } from 'node:crypto';

import { OrganizationRole, PrismaClient } from '@repo/database';
import { PrismaPg } from '@prisma/adapter-pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import {
  MAX_OWNED_ORGS_PER_USER,
  MAX_PAGE_SIZE,
} from '@/lib/orgs/constants';
import { resetTestDatabase } from '@/test/reset-test-db';

import { listBrandOrgsForUser } from './orgs';

if (process.env.RUN_DB_TESTS !== '1') {
  console.warn(
    'RUN_DB_TESTS != 1: brand orgs data tests are SKIPPED, not passing.',
  );
}
const describeDb = process.env.RUN_DB_TESTS === '1' ? describe : describe.skip;

const MS_PER_DAY = 86_400_000;

/** Descending order for cuid strings, which all have the same length. */
function byIdDescending(left: string, right: string): number {
  if (left < right) return 1;
  if (left > right) return -1;
  return 0;
}

describeDb('lib/brand/orgs', () => {
  const testDatabaseUrl = process.env.TEST_DATABASE_URL ?? '';

  if (process.env.RUN_DB_TESTS === '1' && testDatabaseUrl === '') {
    throw new Error('RUN_DB_TESTS=1 but TEST_DATABASE_URL is not set.');
  }

  const prisma = new PrismaClient({
    adapter: new PrismaPg({ connectionString: testDatabaseUrl }),
  });

  beforeAll(async () => {
    try {
      await prisma.$queryRaw`SELECT 1`;
    } catch (err) {
      throw new Error(
        `[brand/orgs] RUN_DB_TESTS=1 but database is unreachable: ${String(err)}`,
      );
    }
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  beforeEach(async () => {
    await resetTestDatabase(prisma);
  });

  // ---------------------------------------------------------------------------
  // Fixtures
  // ---------------------------------------------------------------------------

  async function createUser() {
    const suffix = randomUUID();
    return prisma.user.create({
      data: {
        clerkId: `clerk_test_brand_orgs_${suffix}`,
        email: `${suffix}@example.com`,
      },
      select: { id: true },
    });
  }

  async function createOrganization(
    overrides: { deletedAt?: Date | null } = {},
  ) {
    return prisma.organization.create({
      data: {
        name: `Org ${randomUUID()}`,
        deletedAt: overrides.deletedAt ?? null,
      },
      select: { id: true, name: true },
    });
  }

  async function addMembership(
    organizationId: string,
    userId: string,
    role: OrganizationRole,
    createdAt?: Date,
  ) {
    return prisma.organizationMember.create({
      data: {
        organizationId,
        userId,
        role,
        ...(createdAt !== undefined ? { createdAt } : {}),
      },
      select: { id: true },
    });
  }

  // ---------------------------------------------------------------------------
  // Empty case
  // ---------------------------------------------------------------------------

  it('returns nothing and canCreate true for a user with no memberships', async () => {
    const user = await createUser();

    const result = await listBrandOrgsForUser(user.id);

    expect(result).toStrictEqual({
      items: [],
      hasMore: false,
      canCreate: true,
    });
  });

  // ---------------------------------------------------------------------------
  // Shape and scoping
  // ---------------------------------------------------------------------------

  it('returns exactly the org fields for the caller memberships', async () => {
    const user = await createUser();
    const base = Date.now() - 10 * MS_PER_DAY;
    const ownerOrg = await createOrganization();
    const adminOrg = await createOrganization();
    const memberOrg = await createOrganization();
    await addMembership(
      ownerOrg.id,
      user.id,
      OrganizationRole.OWNER,
      new Date(base),
    );
    await addMembership(
      adminOrg.id,
      user.id,
      OrganizationRole.ADMIN,
      new Date(base + MS_PER_DAY),
    );
    await addMembership(
      memberOrg.id,
      user.id,
      OrganizationRole.MEMBER,
      new Date(base + 2 * MS_PER_DAY),
    );

    const result = await listBrandOrgsForUser(user.id);

    expect(Object.keys(result).sort()).toEqual([
      'canCreate',
      'hasMore',
      'items',
    ]);
    expect(result).toStrictEqual({
      items: [
        {
          id: memberOrg.id,
          name: memberOrg.name,
          role: OrganizationRole.MEMBER,
          canManage: false,
        },
        {
          id: adminOrg.id,
          name: adminOrg.name,
          role: OrganizationRole.ADMIN,
          canManage: true,
        },
        {
          id: ownerOrg.id,
          name: ownerOrg.name,
          role: OrganizationRole.OWNER,
          canManage: true,
        },
      ],
      hasMore: false,
      canCreate: true,
    });
  });

  it('excludes organizations of other users', async () => {
    const user = await createUser();
    const other = await createUser();
    const mine = await createOrganization();
    const theirs = await createOrganization();
    await addMembership(mine.id, user.id, OrganizationRole.OWNER);
    await addMembership(theirs.id, other.id, OrganizationRole.OWNER);

    const result = await listBrandOrgsForUser(user.id);

    expect(result.items.map((item) => item.id)).toEqual([mine.id]);
  });

  it('excludes soft-deleted organizations', async () => {
    const user = await createUser();
    const live = await createOrganization();
    const dead = await createOrganization({ deletedAt: new Date() });
    await addMembership(live.id, user.id, OrganizationRole.OWNER);
    await addMembership(dead.id, user.id, OrganizationRole.OWNER);

    const result = await listBrandOrgsForUser(user.id);

    expect(result.items.map((item) => item.id)).toEqual([live.id]);
  });

  // ---------------------------------------------------------------------------
  // Ordering and pagination
  // ---------------------------------------------------------------------------

  it('orders memberships by createdAt descending', async () => {
    const user = await createUser();
    const base = Date.now() - 10 * MS_PER_DAY;
    const oldest = await createOrganization();
    const middle = await createOrganization();
    const newest = await createOrganization();
    await addMembership(
      oldest.id,
      user.id,
      OrganizationRole.OWNER,
      new Date(base),
    );
    await addMembership(
      middle.id,
      user.id,
      OrganizationRole.OWNER,
      new Date(base + MS_PER_DAY),
    );
    await addMembership(
      newest.id,
      user.id,
      OrganizationRole.OWNER,
      new Date(base + 2 * MS_PER_DAY),
    );

    const result = await listBrandOrgsForUser(user.id);

    expect(result.items.map((item) => item.id)).toEqual([
      newest.id,
      middle.id,
      oldest.id,
    ]);
  });

  it('breaks a tie on createdAt by membership id, newest id first', async () => {
    const user = await createUser();
    const createdAt = new Date(Date.now() - 5 * MS_PER_DAY);
    const pairs: Array<{ membershipId: string; orgId: string }> = [];
    for (let index = 0; index < 3; index += 1) {
      const org = await createOrganization();
      const membership = await addMembership(
        org.id,
        user.id,
        OrganizationRole.OWNER,
        createdAt,
      );
      pairs.push({ membershipId: membership.id, orgId: org.id });
    }

    const result = await listBrandOrgsForUser(user.id);

    expect(pairs).toHaveLength(3);
    const expected = [...pairs]
      .sort((left, right) => byIdDescending(left.membershipId, right.membershipId))
      .map((pair) => pair.orgId);
    expect(result.items.map((item) => item.id)).toEqual(expected);
  });

  it('returns one full page and reports hasMore when more orgs remain', async () => {
    const user = await createUser();
    const base = Date.now() - 100 * MS_PER_DAY;
    const created: string[] = [];
    for (let index = 0; index < MAX_PAGE_SIZE + 1; index += 1) {
      const org = await createOrganization();
      await addMembership(
        org.id,
        user.id,
        OrganizationRole.MEMBER,
        new Date(base + index * 60_000),
      );
      created.push(org.id);
    }

    const result = await listBrandOrgsForUser(user.id);

    expect(result.items).toHaveLength(MAX_PAGE_SIZE);
    expect(result.hasMore).toBe(true);
    expect(result.items.map((item) => item.id)).toEqual(
      [...created].reverse().slice(0, MAX_PAGE_SIZE),
    );
  });

  it('reports hasMore false when exactly the maximum fits', async () => {
    const user = await createUser();
    for (let index = 0; index < MAX_PAGE_SIZE; index += 1) {
      const org = await createOrganization();
      await addMembership(org.id, user.id, OrganizationRole.MEMBER);
    }

    const result = await listBrandOrgsForUser(user.id);

    expect(result.items).toHaveLength(MAX_PAGE_SIZE);
    expect(result.hasMore).toBe(false);
  });

  // ---------------------------------------------------------------------------
  // Create flag
  // ---------------------------------------------------------------------------

  it('reports canCreate false at the ownership limit', async () => {
    const user = await createUser();
    for (let index = 0; index < MAX_OWNED_ORGS_PER_USER; index += 1) {
      const org = await createOrganization();
      await addMembership(org.id, user.id, OrganizationRole.OWNER);
    }

    const result = await listBrandOrgsForUser(user.id);

    expect(result.items).toHaveLength(MAX_OWNED_ORGS_PER_USER);
    expect(result.canCreate).toBe(false);
  });

  it('counts only live OWNER memberships toward the create limit', async () => {
    const user = await createUser();
    for (let index = 0; index < MAX_OWNED_ORGS_PER_USER - 1; index += 1) {
      const org = await createOrganization();
      await addMembership(org.id, user.id, OrganizationRole.OWNER);
    }
    // A deleted organization does not count, even as OWNER.
    const deadOrg = await createOrganization({ deletedAt: new Date() });
    await addMembership(deadOrg.id, user.id, OrganizationRole.OWNER);
    // ADMIN and MEMBER memberships never count toward ownership.
    const adminOrg = await createOrganization();
    await addMembership(adminOrg.id, user.id, OrganizationRole.ADMIN);
    const memberOrg = await createOrganization();
    await addMembership(memberOrg.id, user.id, OrganizationRole.MEMBER);

    const result = await listBrandOrgsForUser(user.id);

    expect(result.items).toHaveLength(MAX_OWNED_ORGS_PER_USER + 1);
    expect(result.canCreate).toBe(true);
  });

  it('reports canCreate true at one below the ownership limit', async () => {
    const user = await createUser();
    for (let index = 0; index < MAX_OWNED_ORGS_PER_USER - 1; index += 1) {
      const org = await createOrganization();
      await addMembership(org.id, user.id, OrganizationRole.OWNER);
    }

    const result = await listBrandOrgsForUser(user.id);

    expect(result.items).toHaveLength(MAX_OWNED_ORGS_PER_USER - 1);
    expect(result.canCreate).toBe(true);
  });
});
