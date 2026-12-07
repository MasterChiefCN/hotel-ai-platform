import type { Prisma } from '@prisma/client';
import { z } from 'zod';
import {
  DEFAULT_PLAN_FEATURES,
  VIDEO_DISABLED,
  type PlanFeatures,
} from '../../contracts/src/billing';
import { REFERENCE_MAX_FILES } from '../../contracts/src/references';
import { BillingError } from './calendar';
import { findActiveSubscriptionPeriod } from './credits';

export const planFeaturesSchema = z.strictObject({
  batchRetouchLimit: z.number().int().min(0).max(REFERENCE_MAX_FILES).nullable(),
  videoEnabled: z.boolean(),
});

const storedFeaturesSchema = z.object({
  schemaVersion: z.literal(1),
  features: planFeaturesSchema.optional(),
});

export function readPlanFeatures(entitlements: unknown): Readonly<PlanFeatures> {
  const stored = storedFeaturesSchema.safeParse(entitlements);
  return stored.success && stored.data.features ? stored.data.features : DEFAULT_PLAN_FEATURES;
}

export function requireVideoEntitlement(entitlements: unknown) {
  if (!readPlanFeatures(entitlements).videoEnabled) throw new BillingError(403, VIDEO_DISABLED);
}

export async function videoPlanBlock(db: Prisma.TransactionClient, userId: string) {
  const period = await findActiveSubscriptionPeriod(db, userId, new Date());
  if (!period) return '请先开通订阅套餐';
  return readPlanFeatures(period.entitlements).videoEnabled ? null : VIDEO_DISABLED;
}
