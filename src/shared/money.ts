import {
  FolioEntryType,
  OnlinePaymentLimitScope,
  PaymentGatewayProvider,
  PaymentMethod,
  type FolioEntryRecord,
  type FolioSummary,
  type LoyaltyTierRecord,
} from './types.ts';

export function formatCents(amountCents: number, currency: string = 'USD'): string {
  const safeCents = Number.isFinite(amountCents) ? Math.round(amountCents) : 0;
  try {
    return new Intl.NumberFormat('en-US', {
      style: 'currency',
      currency: currency.toUpperCase(),
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    }).format(safeCents / 100);
  } catch {
    return `${currency.toUpperCase()} ${(safeCents / 100).toFixed(2)}`;
  }
}

export function centsToMajorInput(amountCents: number): string {
  const safeCents = Number.isFinite(amountCents) ? Math.max(0, Math.round(amountCents)) : 0;
  return (safeCents / 100).toFixed(2);
}

export function majorInputToCents(raw: string | number): number {
  if (typeof raw === 'number') {
    if (!Number.isFinite(raw) || raw <= 0) return 0;
    return Math.round(raw * 100);
  }
  const cleaned = raw.trim().replace(/,/g, '');
  if (!cleaned) return 0;
  if (/^\d+(\.\d*)?$/.test(cleaned)) {
    const [wholePart, fracPart = ''] = cleaned.split('.');
    const padded = `${fracPart}000`;
    const centsDigits = Number(padded.slice(0, 2));
    const roundDigit = Number(padded[2] ?? '0');
    const wholeCents = Number(wholePart) * 100;
    if (!Number.isFinite(wholeCents)) return 0;
    return wholeCents + centsDigits + (roundDigit >= 5 ? 1 : 0);
  }
  const parsed = Number(cleaned);
  if (!Number.isFinite(parsed) || parsed <= 0) return 0;
  return Math.round(parsed * 100);
}

export function calculateTaxCents(subtotalCents: number, taxRateBasisPoints: number): number {
  if (subtotalCents <= 0 || taxRateBasisPoints <= 0) {
    return 0;
  }
  return Math.round((subtotalCents * taxRateBasisPoints) / 10000);
}

export function datesOverlapHalfOpen(
  checkInA: string,
  checkOutA: string,
  checkInB: string,
  checkOutB: string
): boolean {
  return checkInA < checkOutB && checkOutA > checkInB;
}

export function countNights(checkInDate: string, checkOutDate: string): number {
  const start = Date.parse(`${checkInDate}T00:00:00Z`);
  const end = Date.parse(`${checkOutDate}T00:00:00Z`);
  if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) {
    return 0;
  }
  return Math.round((end - start) / (24 * 60 * 60 * 1000));
}

export function addDaysIso(dateIso: string, days: number): string {
  const ms = Date.parse(`${dateIso}T00:00:00Z`);
  const next = new Date(ms + days * 24 * 60 * 60 * 1000);
  return next.toISOString().slice(0, 10);
}

export function enumerateDates(startDateIso: string, days: number): string[] {
  const out: string[] = [];
  for (let i = 0; i < days; i += 1) {
    out.push(addDaysIso(startDateIso, i));
  }
  return out;
}

export function summarizeFolio(entries: FolioEntryRecord[]): FolioSummary {
  let chargesCents = 0;
  let taxCents = 0;
  let paymentsAndCreditsCents = 0;

  for (const entry of entries) {
    if (entry.entryType === FolioEntryType.TAX) {
      taxCents += entry.amountCents;
    } else if (
      entry.entryType === FolioEntryType.PAYMENT ||
      entry.entryType === FolioEntryType.CREDIT_NOTE ||
      entry.entryType === FolioEntryType.LOYALTY_REDEMPTION ||
      entry.entryType === FolioEntryType.VOID
    ) {
      if (entry.amountCents < 0) {
        paymentsAndCreditsCents += Math.abs(entry.amountCents);
      } else {
        chargesCents += entry.amountCents;
      }
    } else {
      chargesCents += entry.amountCents;
    }
  }

  const balanceDueCents = chargesCents + taxCents - paymentsAndCreditsCents;
  return {
    chargesCents,
    taxCents,
    paymentsAndCreditsCents,
    balanceDueCents,
  };
}

export function sumOnlinePaymentsCents(entries: FolioEntryRecord[]): number {
  let total = 0;
  for (const entry of entries) {
    if (
      entry.entryType === FolioEntryType.PAYMENT &&
      (entry.paymentMethod === PaymentMethod.STRIPE_ONLINE ||
        entry.paymentMethod === PaymentMethod.AIRWALLEX_ONLINE) &&
      entry.amountCents < 0
    ) {
      total += Math.abs(entry.amountCents);
    }
  }
  return total;
}

export interface ThresholdRoutingDecision {
  route: 'HOSTED_CHECKOUT' | 'PAY_AT_COUNTER';
  reason: string;
}

export function evaluatePaymentThreshold(params: {
  provider: PaymentGatewayProvider;
  amountCents: number;
  alreadyPaidOnlineCents: number;
  onlinePaymentLimitCents: number;
  scope: OnlinePaymentLimitScope;
}): ThresholdRoutingDecision {
  if (params.provider === PaymentGatewayProvider.NONE) {
    return {
      route: 'PAY_AT_COUNTER',
      reason: 'Online payment gateway is disabled; settled at Front Desk.',
    };
  }
  if (params.amountCents <= 0) {
    return {
      route: 'PAY_AT_COUNTER',
      reason: 'Zero-balance item settled on Folio.',
    };
  }
  if (params.onlinePaymentLimitCents <= 0) {
    return {
      route: 'PAY_AT_COUNTER',
      reason: 'Online payment limit is set to zero; routed to Front Desk settlement.',
    };
  }
  if (
    params.scope === OnlinePaymentLimitScope.PER_TRANSACTION &&
    params.amountCents > params.onlinePaymentLimitCents
  ) {
    return {
      route: 'PAY_AT_COUNTER',
      reason: `Amount (${formatCents(params.amountCents)}) exceeds per-transaction online limit (${formatCents(params.onlinePaymentLimitCents)}). Posted to Folio for Front Desk settlement.`,
    };
  }
  if (
    params.scope === OnlinePaymentLimitScope.PER_STAY_TOTAL &&
    params.alreadyPaidOnlineCents + params.amountCents > params.onlinePaymentLimitCents
  ) {
    return {
      route: 'PAY_AT_COUNTER',
      reason: `Cumulative stay online payments would exceed limit (${formatCents(params.onlinePaymentLimitCents)}). Posted to Folio for Front Desk settlement.`,
    };
  }
  return {
    route: 'HOSTED_CHECKOUT',
    reason: 'Eligible for online hosted checkout.',
  };
}

export function calculateEarnedLoyaltyPoints(
  totalPaidCents: number,
  pointsPerCurrencyUnit: number,
  earnMultiplierBps: number = 100
): number {
  if (totalPaidCents <= 0 || pointsPerCurrencyUnit <= 0 || earnMultiplierBps <= 0) {
    return 0;
  }
  return Math.floor((totalPaidCents * pointsPerCurrencyUnit * earnMultiplierBps) / 10000);
}

export function matchLoyaltyTier(
  points: number,
  tiers: LoyaltyTierRecord[]
): LoyaltyTierRecord | null {
  if (!tiers || tiers.length === 0) return null;
  const eligible = tiers
    .filter((t) => points >= t.minPoints)
    .slice()
    .sort((a, b) => b.minPoints - a.minPoints || b.sortOrder - a.sortOrder);
  return eligible[0] ?? null;
}

export function getLoyaltyTierName(points: number, tiers: LoyaltyTierRecord[]): string {
  const matched = matchLoyaltyTier(points, tiers);
  if (matched) return matched.name;
  return tiers.length === 0 ? 'Member' : 'Standard';
}
