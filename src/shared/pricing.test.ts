import test from 'node:test';
import assert from 'node:assert/strict';
import { calculateStayPricing, isReservationBlockingInventory } from './pricing.ts';
import {
  AvailabilityEvaluationScope,
  AvailabilityThresholdOperator,
  HousekeepingStatus,
  ModifierConditionType,
  ModifierStackMode,
  ModifierTargetScope,
  ReservationStatus,
  type PriceModifierRecord,
  type ReservationRecord,
  type RoomRecord,
} from './types.ts';

function makeRoom(overrides: Partial<RoomRecord> = {}): RoomRecord {
  return {
    id: 'rm-101',
    roomNumber: '101',
    floor: '1',
    roomTypeId: 'rt-std',
    roomTypeName: 'Standard King',
    roomTypeCode: 'STD',
    baseRateCents: 20000,
    maxOccupancy: 2,
    housekeepingStatus: HousekeepingStatus.CLEAN,
    notes: '',
    archivedAt: null,
    createdAt: '2026-01-01T00:00:00Z',
    updatedAt: '2026-01-01T00:00:00Z',
    ...overrides,
  };
}

function makeModifier(overrides: Partial<PriceModifierRecord> = {}): PriceModifierRecord {
  return {
    id: 'mod-1',
    name: 'Test Modifier',
    isActive: true,
    priority: 10,
    stackMode: ModifierStackMode.STACKABLE,
    percentageBps: 1000,
    targetScope: ModifierTargetScope.ENTIRE_HOTEL,
    targetRoomTypeId: null,
    targetFloor: null,
    targetRoomId: null,
    conditionType: ModifierConditionType.SEASONAL,
    startDate: '2026-07-01',
    endDate: '2026-07-31',
    daysOfWeek: [],
    evaluationScope: null,
    thresholdOperator: null,
    thresholdValue: null,
    createdAt: '2026-01-01T00:00:00Z',
    updatedAt: '2026-01-01T00:00:00Z',
    ...overrides,
  };
}

function makeReservation(overrides: Partial<ReservationRecord> = {}): ReservationRecord {
  return {
    id: 'res-1',
    confirmationCode: 'RES-1001',
    roomId: 'rm-102',
    guestId: 'g-1',
    guestName: 'Test Guest',
    guestEmail: 'guest@example.com',
    guestPhone: '',
    checkInDate: '2026-07-10',
    checkOutDate: '2026-07-12',
    adults: 1,
    children: 0,
    status: ReservationStatus.CONFIRMED,
    accessCode: null,
    accessCodeExpiredAt: null,
    finalInvoiceNumber: null,
    notes: '',
    loyaltyPointsAwarded: 0,
    rateOverrideCents: null,
    nightlyPricing: null,
    createdAt: '2026-01-01T00:00:00Z',
    updatedAt: '2026-01-01T00:00:00Z',
    ...overrides,
  };
}

test('SEASONAL modifiers match inclusive date range and daysOfWeek filter cleanly', () => {
  const room = makeRoom({ baseRateCents: 20000 });
  // 2026-07-10 is Friday (5), 2026-07-11 is Saturday (6), 2026-07-12 is Sunday (0)
  const weekendSurge = makeModifier({
    id: 'wknd',
    name: 'Weekend Surge',
    percentageBps: 1500, // +15%
    startDate: '2026-07-01',
    endDate: '2026-07-15',
    daysOfWeek: [5, 6], // Fri & Sat
  });

  const quote = calculateStayPricing({
    room,
    rooms: [room],
    reservations: [],
    modifiers: [weekendSurge],
    checkInDate: '2026-07-10',
    checkOutDate: '2026-07-13', // Fri, Sat, Sun
    taxRateBasisPoints: 1000,
  });

  assert.equal(quote.nightsCount, 3);
  assert.equal(quote.nights[0].finalRateCents, 23000); // Fri +15%
  assert.equal(quote.nights[1].finalRateCents, 23000); // Sat +15%
  assert.equal(quote.nights[2].finalRateCents, 20000); // Sun base
  assert.equal(quote.baseSubtotalCents, 60000);
  assert.equal(quote.roomSubtotalCents, 66000);
  assert.equal(quote.taxCents, 6600);
  assert.equal(quote.totalWithTaxCents, 72600);
});

test('AVAILABILITY modifiers evaluate real-time occupancy ignoring CANCELLED, OUT_OF_ORDER, and archived rooms', () => {
  const rm101 = makeRoom({ id: 'rm-101', roomNumber: '101', floor: '1', baseRateCents: 20000 });
  const rm102 = makeRoom({ id: 'rm-102', roomNumber: '102', floor: '1', baseRateCents: 20000 });
  const rm103Ooo = makeRoom({
    id: 'rm-103',
    roomNumber: '103',
    floor: '1',
    housekeepingStatus: HousekeepingStatus.OUT_OF_ORDER,
  });
  const rm201 = makeRoom({ id: 'rm-201', roomNumber: '201', floor: '2', roomTypeId: 'rt-dlx', baseRateCents: 30000 });

  const floorSurge = makeModifier({
    id: 'fl1-surge',
    name: 'Floor 1 Occupancy Surge',
    conditionType: ModifierConditionType.AVAILABILITY,
    targetScope: ModifierTargetScope.FLOOR,
    targetFloor: '1',
    evaluationScope: AvailabilityEvaluationScope.TARGET_FLOOR,
    thresholdOperator: AvailabilityThresholdOperator.OCCUPIED_PCT_GTE,
    thresholdValue: 50, // >= 50% of active floor 1 rooms (rm101 & rm102 => 1 of 2 = 50%)
    percentageBps: 2000, // +20%
    startDate: null,
    endDate: null,
  });

  // rm102 is occupied on 2026-08-01 only; rm103 OOO is excluded; CANCELLED booking on rm102 on 2026-08-02 ignored
  const resActive = makeReservation({
    id: 'r-act',
    roomId: 'rm-102',
    checkInDate: '2026-08-01',
    checkOutDate: '2026-08-02',
    status: ReservationStatus.CHECKED_IN,
  });
  const resCancelled = makeReservation({
    id: 'r-can',
    roomId: 'rm-102',
    checkInDate: '2026-08-02',
    checkOutDate: '2026-08-03',
    status: ReservationStatus.CANCELLED,
  });

  const quote = calculateStayPricing({
    room: rm101,
    rooms: [rm101, rm102, rm103Ooo, rm201],
    reservations: [resActive, resCancelled],
    modifiers: [floorSurge],
    checkInDate: '2026-08-01',
    checkOutDate: '2026-08-03',
    taxRateBasisPoints: 1000,
  });

  assert.equal(quote.nights[0].finalRateCents, 24000); // 50% occupied -> +20%
  assert.equal(quote.nights[1].finalRateCents, 20000); // cancelled booking ignored -> 0% occupied
});

test('STACKABLE rules combine deltas against baseRateCents while EXCLUSIVE overrides earlier rules by priority', () => {
  const room = makeRoom({ id: 'rm-1', baseRateCents: 20000 });
  const stack1 = makeModifier({
    id: 's1',
    name: 'Summer Demand',
    priority: 1,
    stackMode: ModifierStackMode.STACKABLE,
    percentageBps: 1000, // +2000
    startDate: '2026-07-01',
    endDate: '2026-07-31',
  });
  const stack2 = makeModifier({
    id: 's2',
    name: 'Floor 1 Uplift',
    priority: 5,
    stackMode: ModifierStackMode.STACKABLE,
    targetScope: ModifierTargetScope.FLOOR,
    targetFloor: '1',
    percentageBps: 500, // +1000
    startDate: '2026-07-01',
    endDate: '2026-07-31',
  });

  const stacked = calculateStayPricing({
    room,
    rooms: [room],
    reservations: [],
    modifiers: [stack2, stack1],
    checkInDate: '2026-07-05',
    checkOutDate: '2026-07-06',
    taxRateBasisPoints: 0,
  });
  assert.equal(stacked.nights[0].appliedModifiers.length, 2);
  assert.equal(stacked.nights[0].finalRateCents, 23000); // 20000 + 2000 + 1000

  const exclusivePromo = makeModifier({
    id: 'ex',
    name: 'Exclusive Promo',
    priority: 10,
    stackMode: ModifierStackMode.EXCLUSIVE,
    percentageBps: -2500, // -5000 -> 15000
    startDate: '2026-07-01',
    endDate: '2026-07-31',
  });

  const withExclusive = calculateStayPricing({
    room,
    rooms: [room],
    reservations: [],
    modifiers: [stack1, stack2, exclusivePromo],
    checkInDate: '2026-07-05',
    checkOutDate: '2026-07-06',
    taxRateBasisPoints: 0,
  });
  assert.equal(withExclusive.nights[0].appliedModifiers.length, 1);
  assert.equal(withExclusive.nights[0].appliedModifiers[0].id, 'ex');
  assert.equal(withExclusive.nights[0].finalRateCents, 15000);
});

test('Markdowns clamp at 0 cents and manual override bypasses modifiers cleanly', () => {
  const room = makeRoom({ baseRateCents: 10000 });
  const deepCut1 = makeModifier({
    id: 'd1',
    percentageBps: -6000,
    startDate: '2026-07-01',
    endDate: '2026-07-31',
  });
  const deepCut2 = makeModifier({
    id: 'd2',
    percentageBps: -6000,
    startDate: '2026-07-01',
    endDate: '2026-07-31',
  });

  const clamped = calculateStayPricing({
    room,
    rooms: [room],
    reservations: [],
    modifiers: [deepCut1, deepCut2],
    checkInDate: '2026-07-05',
    checkOutDate: '2026-07-06',
    taxRateBasisPoints: 1000,
  });
  assert.equal(clamped.nights[0].finalRateCents, 0);

  const overridden = calculateStayPricing({
    room,
    rooms: [room],
    reservations: [],
    modifiers: [deepCut1, deepCut2],
    checkInDate: '2026-07-05',
    checkOutDate: '2026-07-07',
    taxRateBasisPoints: 1000,
    overrideNightlyRateCents: 17500,
  });
  assert.equal(overridden.rateOverrideCents, 17500);
  assert.equal(overridden.roomSubtotalCents, 35000);
  assert.equal(overridden.taxCents, 3500);
  assert.equal(overridden.totalWithTaxCents, 38500);
  assert.equal(overridden.nights[0].appliedModifiers.length, 0);
});

test('isReservationBlockingInventory blocks active PENDING_PAYMENT holds and frees expired or EXPIRED holds', () => {
  const nowIso = '2026-08-01T12:00:00.000Z';
  const activeHold = makeReservation({
    status: ReservationStatus.PENDING_PAYMENT,
    paymentExpiresAt: '2026-08-01T12:19:00.000Z',
  });
  const expiredHoldByClock = makeReservation({
    status: ReservationStatus.PENDING_PAYMENT,
    paymentExpiresAt: '2026-08-01T11:59:00.000Z',
  });
  const sweptExpired = makeReservation({
    status: ReservationStatus.EXPIRED,
    paymentExpiresAt: '2026-08-01T11:59:00.000Z',
  });

  assert.equal(isReservationBlockingInventory(activeHold, nowIso), true);
  assert.equal(isReservationBlockingInventory(expiredHoldByClock, nowIso), false);
  assert.equal(isReservationBlockingInventory(sweptExpired, nowIso), false);
});

