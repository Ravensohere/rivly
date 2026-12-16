/**
 * plans.ts
 * ─────────────────────────────────────────────────────────────────────────────
 * Server-side plan catalog — the only place a price is decided.
 *
 * The client sends a plan id and nothing else. Amount, tier and duration are
 * all looked up here, so a tampered request buys nothing.
 *
 * Keep in sync with apps/web/src/constants/pricing.ts, which is display-only.
 */

export interface PlanDefinition {
  /** Tier granted on successful payment. */
  tierId: 'student' | 'plus' | 'pro';
  /** Price in INR. Authoritative. */
  amount: number;
  currency: 'INR';
  /** Subscription length granted, in days. */
  periodDays: number;
  label: string;
}

export const PLAN_CATALOG = {
  student_monthly: { tierId: 'student', amount: 49, currency: 'INR', periodDays: 30, label: 'Student Monthly' },
  plus_monthly: { tierId: 'plus', amount: 149, currency: 'INR', periodDays: 30, label: 'Plus Monthly' },
  plus_annual: { tierId: 'plus', amount: 999, currency: 'INR', periodDays: 365, label: 'Plus Annual' },
  pro_monthly: { tierId: 'pro', amount: 349, currency: 'INR', periodDays: 30, label: 'Pro Monthly' },
  pro_annual: { tierId: 'pro', amount: 2499, currency: 'INR', periodDays: 365, label: 'Pro Annual' },
} as const satisfies Record<string, PlanDefinition>;

export type PlanId = keyof typeof PLAN_CATALOG;

export function getPlan(planId: unknown): (PlanDefinition & { id: PlanId }) | null {
  if (typeof planId !== 'string') return null;
  const plan = (PLAN_CATALOG as Record<string, PlanDefinition>)[planId];
  return plan ? { ...plan, id: planId as PlanId } : null;
}

/**
 * G10 (family-care entitlements): member-count limit per tier. Reuses the tier ids
 * that already exist (user_preferences.tier, PlanDefinition.tierId above) rather than
 * inventing a new tier system — 'free' is user_preferences' own default for a user with
 * no subscription row. Counts non-revoked family_members rows (invited + accepted);
 * revoking one frees the slot. These are placeholder limits (no existing catalogue of
 * family-tier counts to copy, confirmed by this session) — the master doc explicitly
 * warns against treating any historical tier count as a forced new default, so this is
 * a deliberate choice, not a found value.
 */
export const FAMILY_MEMBER_LIMITS: Record<string, number> = {
  free: 1,
  student: 2,
  plus: 5,
  pro: 10,
};

export function familyMemberLimitForTier(tier: string | null | undefined): number {
  return FAMILY_MEMBER_LIMITS[tier ?? 'free'] ?? FAMILY_MEMBER_LIMITS.free;
}
