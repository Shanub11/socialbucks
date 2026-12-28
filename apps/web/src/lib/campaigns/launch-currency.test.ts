// apps/web/src/lib/campaigns/launch-currency.test.ts
//
// Pins the launch money decisions: campaigns are INR only and a slot holds at
// least 500.00 rupees. Changing either is a product decision.

import { describe, expect, it } from 'vitest';

import { MIN_SLOT_ESCROW } from '@/lib/invites/constants';
import { SlotEscrowSchema } from '@/lib/invites/schemas';

import { SUPPORTED_CAMPAIGN_CURRENCIES } from './constants';
import { CreateCampaignBodySchema } from './schemas';
import { UpdateCampaignBodySchema } from './update-schemas';

const BODY = { title: 'Launch campaign', totalBudget: '10000.00' };

describe('launch currency', () => {
  it('supports INR only', () => {
    expect([...SUPPORTED_CAMPAIGN_CURRENCIES]).toEqual(['INR']);
  });

  it('defaults a new campaign to INR', () => {
    expect(CreateCampaignBodySchema.parse(BODY).currency).toBe('INR');
  });

  it('accepts an explicit INR', () => {
    expect(CreateCampaignBodySchema.safeParse({ ...BODY, currency: 'INR' }).success).toBe(true);
  });

  it.each(['USD', 'EUR', 'inr', ''])('rejects currency %j on create and update', (currency) => {
    expect(CreateCampaignBodySchema.safeParse({ ...BODY, currency }).success).toBe(false);
    expect(UpdateCampaignBodySchema.safeParse({ currency }).success).toBe(false);
  });
});

describe('minimum slot escrow', () => {
  it('is 500.00', () => {
    expect(MIN_SLOT_ESCROW).toBe('500.00');
  });

  it.each(['5.00', '499', '499.99'])('rejects %s', (amount) => {
    expect(SlotEscrowSchema.safeParse(amount).success).toBe(false);
  });

  it.each(['500', '500.00', '500.01'])('accepts %s', (amount) => {
    expect(SlotEscrowSchema.safeParse(amount).success).toBe(true);
  });
});
