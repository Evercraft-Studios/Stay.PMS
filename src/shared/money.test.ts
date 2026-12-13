import test from 'node:test';
import assert from 'node:assert/strict';
import {
  calculateEarnedLoyaltyPoints,
  calculateTaxCents,
  centsToMajorInput,
  countNights,
  datesOverlapHalfOpen,
  evaluatePaymentThreshold,
  formatCents,
  getLoyaltyTierName,
  majorInputToCents,
  summarizeFolio,
  sumOnlinePaymentsCents,
} from './money.ts';
import {
  FolioEntryType,
  OnlinePaymentLimitScope,
  PaymentGatewayProvider,
  PaymentMethod,
} from './types.ts';

test('Half-open date overlap allows back-to-back check-out/check-in and catches overlaps', () => {
  assert.equal(datesOverlapHalfOpen('2026-05-10', '2026-05-12', '2026-05-12', '2026-05-14'), false);
  assert.equal(datesOverlapHalfOpen('2026-05-10', '2026-05-12', '2026-05-11', '2026-05-13'), true);
  assert.equal(datesOverlapHalfOpen('2026-05-10', '2026-05-12', '2026-05-10', '2026-05-12'), true);
  assert.equal(datesOverlapHalfOpen('2026-05-10', '2026-05-15', '2026-05-11', '2026-05-13'), true);
});

test('Integer-cent tax, formatting, and night counting are exact', () => {
  assert.equal(countNights('2026-05-10', '2026-05-13'), 3);
  assert.equal(countNights('2026-05-12', '2026-05-12'), 0);
  assert.equal(calculateTaxCents(25000, 1200), 3000);
  assert.equal(formatCents(28000, 'USD'), '$280.00');
});

test('Major currency input conversions avoid float drift and handle decimals cleanly', () => {
  assert.equal(centsToMajorInput(12000), '120.00');
  assert.equal(centsToMajorInput(1), '0.01');
  assert.equal(centsToMajorInput(0), '0.00');
  assert.equal(majorInputToCents('120'), 12000);
  assert.equal(majorInputToCents('120.00'), 12000);
  assert.equal(majorInputToCents('120.5'), 12050);
  assert.equal(majorInputToCents('19.99'), 1999);
  assert.equal(majorInputToCents('0.01'), 1);
  assert.equal(majorInputToCents(''), 0);
  assert.equal(majorInputToCents('-50'), 0);
});

test('Folio ledger summarization computes integer cents with voids and counter payments', () => {
  const entries = [
    {
      id: '1',
      reservationId: 'r1',
      entryType: FolioEntryType.ROOM_NIGHT,
      description: '2 nights Courtyard King',
      amountCents: 50000,
      paymentMethod: null,
      referenceEntryId: null,
      createdByEmail: 'desk@hotel.test',
      createdAt: '2026-05-10T12:00:00Z',
    },
    {
      id: '2',
      reservationId: 'r1',
      entryType: FolioEntryType.TAX,
      description: 'Occupancy tax 12%',
      amountCents: 6000,
      paymentMethod: null,
      referenceEntryId: null,
      createdByEmail: 'desk@hotel.test',
      createdAt: '2026-05-10T12:00:00Z',
    },
    {
      id: '3',
      reservationId: 'r1',
      entryType: FolioEntryType.ACTIVITY,
      description: 'Thermal Spa Session',
      amountCents: 12000,
      paymentMethod: null,
      referenceEntryId: null,
      createdByEmail: 'desk@hotel.test',
      createdAt: '2026-05-10T12:05:00Z',
    },
    {
      id: '4',
      reservationId: 'r1',
      entryType: FolioEntryType.VOID,
      description: 'Void Thermal Spa Session',
      amountCents: -12000,
      paymentMethod: null,
      referenceEntryId: '3',
      createdByEmail: 'mgr@hotel.test',
      createdAt: '2026-05-10T12:06:00Z',
    },
    {
      id: '5',
      reservationId: 'r1',
      entryType: FolioEntryType.PAYMENT,
      description: 'Stripe online payment',
      amountCents: -56000,
      paymentMethod: PaymentMethod.STRIPE_ONLINE,
      referenceEntryId: null,
      createdByEmail: 'stripe-webhook',
      createdAt: '2026-05-10T12:10:00Z',
    },
  ];
  const summary = summarizeFolio(entries);
  assert.equal(summary.chargesCents, 62000);
  assert.equal(summary.taxCents, 6000);
  assert.equal(summary.paymentsAndCreditsCents, 68000);
  assert.equal(summary.balanceDueCents, 0);
  assert.equal(sumOnlinePaymentsCents(entries), 56000);
});

test('Payment threshold routing enforces PER_TRANSACTION and PER_STAY_TOTAL limits', () => {
  const perTxOk = evaluatePaymentThreshold({
    provider: PaymentGatewayProvider.STRIPE,
    amountCents: 15000,
    alreadyPaidOnlineCents: 40000,
    onlinePaymentLimitCents: 20000,
    scope: OnlinePaymentLimitScope.PER_TRANSACTION,
  });
  assert.equal(perTxOk.route, 'HOSTED_CHECKOUT');

  const perTxOver = evaluatePaymentThreshold({
    provider: PaymentGatewayProvider.STRIPE,
    amountCents: 25000,
    alreadyPaidOnlineCents: 0,
    onlinePaymentLimitCents: 20000,
    scope: OnlinePaymentLimitScope.PER_TRANSACTION,
  });
  assert.equal(perTxOver.route, 'PAY_AT_COUNTER');

  const perStayOver = evaluatePaymentThreshold({
    provider: PaymentGatewayProvider.AIRWALLEX,
    amountCents: 12000,
    alreadyPaidOnlineCents: 15000,
    onlinePaymentLimitCents: 20000,
    scope: OnlinePaymentLimitScope.PER_STAY_TOTAL,
  });
  assert.equal(perStayOver.route, 'PAY_AT_COUNTER');

  const disabled = evaluatePaymentThreshold({
    provider: PaymentGatewayProvider.NONE,
    amountCents: 5000,
    alreadyPaidOnlineCents: 0,
    onlinePaymentLimitCents: 50000,
    scope: OnlinePaymentLimitScope.PER_TRANSACTION,
  });
  assert.equal(disabled.route, 'PAY_AT_COUNTER');
});

test('Loyalty points and dynamic tier calculations', () => {
  assert.equal(calculateEarnedLoyaltyPoints(56000, 10), 5600);
  assert.equal(calculateEarnedLoyaltyPoints(56000, 10, 150), 8400);

  const tiers = [
    {
      id: 't1',
      name: 'Silver',
      minPoints: 0,
      badgeColor: '#94A3B8',
      earnMultiplierBps: 100,
      benefits: 'Base earn',
      sortOrder: 0,
    },
    {
      id: 't2',
      name: 'Gold',
      minPoints: 1000,
      badgeColor: '#C59B27',
      earnMultiplierBps: 125,
      benefits: '1.25x earn',
      sortOrder: 1,
    },
    {
      id: 't3',
      name: 'Platinum',
      minPoints: 5000,
      badgeColor: '#1E3A2F',
      earnMultiplierBps: 150,
      benefits: '1.50x earn',
      sortOrder: 2,
    },
  ];

  assert.equal(getLoyaltyTierName(5600, tiers), 'Platinum');
  assert.equal(getLoyaltyTierName(1200, tiers), 'Gold');
  assert.equal(getLoyaltyTierName(200, []), 'Member');
});
