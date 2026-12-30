// apps/web/src/lib/creator/earnings-view.test.ts
//
// Pure unit tests for the earnings labels: no database, no React, no clock.
// Every label is asserted exactly, and every enum value is covered, so a
// changed or missing label fails here.

import { describe, expect, it } from 'vitest';
import type {
  DisbursementStatus,
  MilestoneTier,
  SlotStatus,
} from '@repo/database';

import { earningNote, milestoneLabel, payoutStatusLabel } from './earnings-view';

const MILESTONE_CASES: readonly [MilestoneTier, string][] = [
  ['BASELINE', 'Guaranteed on approval'],
  ['TIER_40', '40% of view target'],
  ['TIER_70', '70% of view target'],
  ['TIER_100', 'Full view target'],
];

describe('milestoneLabel', () => {
  it.each(MILESTONE_CASES)('labels %s', (tier, expected) => {
    expect(milestoneLabel(tier)).toBe(expected);
  });

  it('labels every tier with a distinct non-empty string', () => {
    const labels = MILESTONE_CASES.map(([, expected]) => expected);

    expect(labels).toHaveLength(4);
    expect(new Set(labels).size).toBe(labels.length);
    for (const label of labels) {
      expect(label.trim().length).toBeGreaterThan(0);
    }
  });
});

const PAYOUT_STATUS_CASES: readonly [DisbursementStatus, string][] = [
  ['PENDING', 'Not paid out'],
  ['SENT', 'Sent'],
  ['FAILED', 'Payout failed'],
];

describe('payoutStatusLabel', () => {
  it.each(PAYOUT_STATUS_CASES)('labels %s', (status, expected) => {
    expect(payoutStatusLabel(status)).toBe(expected);
  });

  it('labels every payout status with a distinct non-empty string', () => {
    const labels = PAYOUT_STATUS_CASES.map(([, expected]) => expected);

    expect(labels).toHaveLength(3);
    expect(new Set(labels).size).toBe(labels.length);
    for (const label of labels) {
      expect(label.trim().length).toBeGreaterThan(0);
    }
  });
});

const NOTE_CASES: readonly [SlotStatus, string | null][] = [
  ['INVITED', null],
  ['ACCEPTED', null],
  ['CONTENT_SUBMITTED', null],
  ['CONTENT_APPROVED', null],
  ['IN_PROGRESS', 'Views are being tracked.'],
  ['COMPLETED', 'All milestones reached.'],
  ['DISPUTED', 'Paused while SocialBucks reviews a dispute.'],
  ['CANCELLED', null],
  ['DECLINED', null],
  ['EXPIRED', null],
  ['CLOSED', 'Closed. No further milestones.'],
];

describe('earningNote', () => {
  it.each(NOTE_CASES)('returns the exact note for %s', (status, expected) => {
    expect(earningNote(status)).toBe(expected);
  });

  it('covers all eleven slot statuses exactly once', () => {
    const statuses = NOTE_CASES.map(([status]) => status);

    expect(statuses).toHaveLength(11);
    expect(new Set(statuses).size).toBe(statuses.length);
  });
});
