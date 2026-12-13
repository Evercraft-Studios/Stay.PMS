import { calculateTaxCents, countNights, enumerateDates } from './money.ts';
import {
  AvailabilityEvaluationScope,
  AvailabilityThresholdOperator,
  HousekeepingStatus,
  ModifierConditionType,
  ModifierStackMode,
  ModifierTargetScope,
  ReservationStatus,
  type AppliedModifierDetail,
  type NightlyPricingBreakdown,
  type PriceModifierRecord,
  type ReservationRecord,
  type RoomRecord,
  type StayPricingQuote,
} from './types.ts';

function doesModifierTargetRoom(modifier: PriceModifierRecord, room: RoomRecord): boolean {
  switch (modifier.targetScope) {
    case ModifierTargetScope.ENTIRE_HOTEL:
      return true;
    case ModifierTargetScope.ROOM_TYPE:
      return Boolean(modifier.targetRoomTypeId && modifier.targetRoomTypeId === room.roomTypeId);
    case ModifierTargetScope.FLOOR:
      return Boolean(
        modifier.targetFloor &&
          modifier.targetFloor.trim().toLowerCase() === room.floor.trim().toLowerCase()
      );
    case ModifierTargetScope.SPECIFIC_ROOM:
      return Boolean(modifier.targetRoomId && modifier.targetRoomId === room.id);
    default:
      return false;
  }
}

function getScopedRoomIds(
  modifier: PriceModifierRecord,
  targetRoom: RoomRecord,
  activeRooms: RoomRecord[]
): Set<string> {
  const scope = modifier.evaluationScope ?? AvailabilityEvaluationScope.ENTIRE_HOTEL;
  const ids = new Set<string>();
  for (const r of activeRooms) {
    if (scope === AvailabilityEvaluationScope.ENTIRE_HOTEL) {
      ids.add(r.id);
    } else if (scope === AvailabilityEvaluationScope.TARGET_ROOM_TYPE) {
      const rtId =
        modifier.targetScope === ModifierTargetScope.ROOM_TYPE && modifier.targetRoomTypeId
          ? modifier.targetRoomTypeId
          : targetRoom.roomTypeId;
      if (r.roomTypeId === rtId) {
        ids.add(r.id);
      }
    } else if (scope === AvailabilityEvaluationScope.TARGET_FLOOR) {
      const floor =
        modifier.targetScope === ModifierTargetScope.FLOOR && modifier.targetFloor
          ? modifier.targetFloor
          : targetRoom.floor;
      if (r.floor.trim().toLowerCase() === floor.trim().toLowerCase()) {
        ids.add(r.id);
      }
    }
  }
  return ids;
}

export function isReservationBlockingInventory(
  res: Pick<ReservationRecord, 'status' | 'paymentExpiresAt'>,
  nowIso: string = new Date().toISOString()
): boolean {
  if (res.status === ReservationStatus.CONFIRMED || res.status === ReservationStatus.CHECKED_IN) {
    return true;
  }
  if (res.status === ReservationStatus.PENDING_PAYMENT) {
    return !res.paymentExpiresAt || res.paymentExpiresAt > nowIso;
  }
  return false;
}

function doesAvailabilityConditionMatch(params: {
  modifier: PriceModifierRecord;
  dateIso: string;
  targetRoom: RoomRecord;
  activeRooms: RoomRecord[];
  activeReservations: ReservationRecord[];
  nowIso: string;
}): boolean {
  const { modifier, dateIso, targetRoom, activeRooms, activeReservations, nowIso } = params;
  const operator = modifier.thresholdOperator;
  const threshold = modifier.thresholdValue;
  if (!operator || threshold == null) return false;

  const scopedIds = getScopedRoomIds(modifier, targetRoom, activeRooms);
  const totalRooms = scopedIds.size;
  if (totalRooms === 0) return false;

  const occupiedRoomIds = new Set<string>();
  for (const res of activeReservations) {
    if (
      isReservationBlockingInventory(res, nowIso) &&
      scopedIds.has(res.roomId) &&
      res.checkInDate <= dateIso &&
      dateIso < res.checkOutDate
    ) {
      occupiedRoomIds.add(res.roomId);
    }
  }

  const occupiedCount = occupiedRoomIds.size;
  const availableCount = Math.max(0, totalRooms - occupiedCount);
  const availablePct = (availableCount * 100) / totalRooms;
  const occupiedPct = (occupiedCount * 100) / totalRooms;

  switch (operator) {
    case AvailabilityThresholdOperator.AVAILABLE_PCT_LTE:
      return availablePct <= threshold;
    case AvailabilityThresholdOperator.AVAILABLE_PCT_GTE:
      return availablePct >= threshold;
    case AvailabilityThresholdOperator.OCCUPIED_PCT_GTE:
      return occupiedPct >= threshold;
    case AvailabilityThresholdOperator.AVAILABLE_COUNT_LTE:
      return availableCount <= threshold;
    default:
      return false;
  }
}

function doesSeasonalConditionMatch(modifier: PriceModifierRecord, dateIso: string): boolean {
  if (!modifier.startDate || !modifier.endDate) return false;
  if (dateIso < modifier.startDate || dateIso > modifier.endDate) return false;
  if (modifier.daysOfWeek.length > 0) {
    const dow = new Date(`${dateIso}T00:00:00Z`).getUTCDay();
    if (!modifier.daysOfWeek.includes(dow)) return false;
  }
  return true;
}

export function calculateStayPricing(params: {
  room: RoomRecord;
  rooms: RoomRecord[];
  reservations: ReservationRecord[];
  modifiers: PriceModifierRecord[];
  checkInDate: string;
  checkOutDate: string;
  taxRateBasisPoints: number;
  overrideNightlyRateCents?: number | null;
  nowIso?: string;
}): StayPricingQuote {
  const {
    room,
    rooms,
    reservations,
    modifiers,
    checkInDate,
    checkOutDate,
    taxRateBasisPoints,
    overrideNightlyRateCents = null,
    nowIso = new Date().toISOString(),
  } = params;

  const nightsCount = countNights(checkInDate, checkOutDate);
  const nightDates = nightsCount > 0 ? enumerateDates(checkInDate, nightsCount) : [];
  const baseRateCents = Math.max(0, room.baseRateCents ?? 0);

  const activeRooms = rooms.filter(
    (r) => r.archivedAt === null && r.housekeepingStatus !== HousekeepingStatus.OUT_OF_ORDER
  );
  const activeReservations = reservations.filter((r) => isReservationBlockingInventory(r, nowIso));

  const orderedModifiers = modifiers
    .filter((m) => m.isActive && doesModifierTargetRoom(m, room))
    .slice()
    .sort((a, b) => a.priority - b.priority || a.createdAt.localeCompare(b.createdAt));

  const nights: NightlyPricingBreakdown[] = [];

  for (const dateIso of nightDates) {
    if (overrideNightlyRateCents != null) {
      nights.push({
        date: dateIso,
        baseRateCents,
        appliedModifiers: [],
        finalRateCents: Math.max(0, Math.round(overrideNightlyRateCents)),
      });
      continue;
    }

    let applied: AppliedModifierDetail[] = [];

    for (const mod of orderedModifiers) {
      const matches =
        mod.conditionType === ModifierConditionType.SEASONAL
          ? doesSeasonalConditionMatch(mod, dateIso)
          : doesAvailabilityConditionMatch({
              modifier: mod,
              dateIso,
              targetRoom: room,
              activeRooms,
              activeReservations,
              nowIso,
            });

      if (!matches) continue;

      const detail: AppliedModifierDetail = {
        id: mod.id,
        name: mod.name,
        percentageBps: mod.percentageBps,
        stackMode: mod.stackMode,
        deltaCents: Math.round((baseRateCents * mod.percentageBps) / 10000),
      };

      if (mod.stackMode === ModifierStackMode.EXCLUSIVE) {
        applied = [detail];
        break;
      }

      applied.push(detail);
    }

    const totalDelta = applied.reduce((sum, m) => sum + m.deltaCents, 0);
    nights.push({
      date: dateIso,
      baseRateCents,
      appliedModifiers: applied,
      finalRateCents: Math.max(0, baseRateCents + totalDelta),
    });
  }

  const baseSubtotalCents = baseRateCents * nights.length;
  const roomSubtotalCents = nights.reduce((sum, n) => sum + n.finalRateCents, 0);
  const taxCents = calculateTaxCents(roomSubtotalCents, taxRateBasisPoints);

  return {
    roomId: room.id,
    roomNumber: room.roomNumber,
    roomTypeId: room.roomTypeId,
    roomTypeName: room.roomTypeName ?? '',
    floor: room.floor,
    checkInDate,
    checkOutDate,
    nightsCount: nights.length,
    baseSubtotalCents,
    roomSubtotalCents,
    taxRateBasisPoints,
    taxCents,
    totalWithTaxCents: roomSubtotalCents + taxCents,
    rateOverrideCents: overrideNightlyRateCents != null ? Math.max(0, Math.round(overrideNightlyRateCents)) : null,
    nights,
  };
}
