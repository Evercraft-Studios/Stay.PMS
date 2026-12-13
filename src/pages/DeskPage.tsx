import { useEffect, useState, type FormEvent } from 'react';
import { BedDouble, CalendarRange, Plus, X } from 'lucide-react';
import { api, ApiError, type TapeChartResponse } from '../lib/api.ts';
import {
  addDaysIso,
  centsToMajorInput,
  enumerateDates,
  formatCents,
  majorInputToCents,
} from '../shared/money.ts';
import { canOverrideRoomRates } from '../shared/rbac.ts';
import {
  HousekeepingStatus,
  ReservationStatus,
  type ReservationRecord,
  type RoomRecord,
  type StayPricingQuote,
  type UserPublic,
} from '../shared/types.ts';
import { ReservationDrawer } from '../components/ReservationDrawer.tsx';
import { FieldError, fieldInputBorderClass } from '../components/FieldError.tsx';
import {
  validateEmailInput,
  validateIntegerInput,
  validateMoneyInput,
  validateRequiredTextInput,
} from '../shared/form-validation.ts';

interface DeskPageProps {
  token: string;
  user: UserPublic;
}

function getHousekeepingBadgeClasses(status: HousekeepingStatus): string {
  switch (status) {
    case HousekeepingStatus.INSPECTED:
      return 'border-emerald-200 bg-emerald-50 text-emerald-800';
    case HousekeepingStatus.CLEAN:
      return 'border-stone-200 bg-stone-50 text-stone-700';
    case HousekeepingStatus.DIRTY:
      return 'border-amber-200 bg-amber-50 text-amber-800';
    case HousekeepingStatus.OUT_OF_ORDER:
      return 'border-red-200 bg-red-50 text-red-800';
  }
}

function getReservationBarClasses(status: ReservationStatus): string {
  switch (status) {
    case ReservationStatus.CHECKED_IN:
      return 'border-[#1E3A2F] bg-[#1E3A2F] text-white';
    case ReservationStatus.CONFIRMED:
      return 'border-[#9A6B3E] bg-[#FAF9F6] text-[#1C1917]';
    case ReservationStatus.PENDING_PAYMENT:
      return 'border-amber-400 border-dashed bg-amber-50 text-amber-900';
    case ReservationStatus.CHECKED_OUT:
      return 'border-stone-300 bg-stone-200 text-stone-700';
    case ReservationStatus.CANCELLED:
    case ReservationStatus.EXPIRED:
      return 'border-red-200 bg-red-50 text-red-700';
  }
}

export function DeskPage({ token, user }: DeskPageProps) {
  const [data, setData] = useState<TapeChartResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [horizonDays, setHorizonDays] = useState<14 | 30>(14);
  const [startDate, setStartDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [selectedFloor, setSelectedFloor] = useState<string>('ALL');
  const [groupBy, setGroupBy] = useState<'ROOM_TYPE' | 'FLOOR'>('ROOM_TYPE');
  const [selectedReservationId, setSelectedReservationId] = useState<string | null>(null);

  // New Booking Modal
  const canOverrideRate = canOverrideRoomRates(user.role);
  const [bookingModalOpen, setBookingModalOpen] = useState(false);
  const [bkRoomId, setBkRoomId] = useState('');
  const [bkCheckIn, setBkCheckIn] = useState(() => new Date().toISOString().slice(0, 10));
  const [bkCheckOut, setBkCheckOut] = useState(() =>
    addDaysIso(new Date().toISOString().slice(0, 10), 2)
  );
  const [bkGuestName, setBkGuestName] = useState('');
  const [bkGuestEmail, setBkGuestEmail] = useState('');
  const [bkGuestPhone, setBkGuestPhone] = useState('');
  const [bkAdultsInput, setBkAdultsInput] = useState('2');
  const [bkChildrenInput, setBkChildrenInput] = useState('0');
  const [bkNotes, setBkNotes] = useState('');
  const [bkOverrideEnabled, setBkOverrideEnabled] = useState(false);
  const [bkOverrideRateInput, setBkOverrideRateInput] = useState('');
  const [bkOverrideReason, setBkOverrideReason] = useState('');
  const [bkQuote, setBkQuote] = useState<StayPricingQuote | null>(null);
  const [bkQuoteLoading, setBkQuoteLoading] = useState(false);
  const [bkQuoteError, setBkQuoteError] = useState<string | null>(null);
  const [bkSaving, setBkSaving] = useState(false);
  const [bkError, setBkError] = useState<string | null>(null);
  const [bkFieldErrors, setBkFieldErrors] = useState<Record<string, string>>({});

  const todayIso = new Date().toISOString().slice(0, 10);

  async function loadChart() {
    setLoading(true);
    try {
      const res = await api.getTapeChart(token);
      setData(res);
      setError(null);
      if (res.rooms.length > 0 && !bkRoomId) {
        setBkRoomId(res.rooms[0].id);
      }
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to load front desk tape chart');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadChart();
  }, [token]);

  useEffect(() => {
    if (!bookingModalOpen || !bkRoomId || !bkCheckIn || !bkCheckOut || bkCheckOut <= bkCheckIn) {
      setBkQuote(null);
      setBkQuoteError(null);
      return;
    }
    let cancelled = false;
    setBkQuoteLoading(true);
    setBkQuoteError(null);
    void api
      .quoteDeskPricing(token, {
        roomId: bkRoomId,
        checkInDate: bkCheckIn,
        checkOutDate: bkCheckOut,
        overrideNightlyRateCents:
          canOverrideRate && bkOverrideEnabled
            ? majorInputToCents(bkOverrideRateInput)
            : null,
      })
      .then((res) => {
        if (!cancelled) {
          setBkQuote(res.quote);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setBkQuote(null);
          setBkQuoteError(err instanceof ApiError ? err.message : 'Unable to quote nightly rates');
        }
      })
      .finally(() => {
        if (!cancelled) {
          setBkQuoteLoading(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [
    token,
    bookingModalOpen,
    bkRoomId,
    bkCheckIn,
    bkCheckOut,
    canOverrideRate,
    bkOverrideEnabled,
    bkOverrideRateInput,
  ]);

  function clearBkFieldError(field: string) {
    setBkFieldErrors((prev) => {
      if (!(field in prev)) return prev;
      const next = { ...prev };
      delete next[field];
      return next;
    });
  }

  function setSingleBkFieldError(field: string, error: string | null) {
    setBkFieldErrors((prev) => {
      const next = { ...prev };
      if (error) {
        next[field] = error;
      } else {
        delete next[field];
      }
      return next;
    });
  }

  function openNewBookingAt(roomId: string, dateIso: string) {
    const roomObj = data?.rooms.find((r) => r.id === roomId);
    setBkRoomId(roomId);
    setBkCheckIn(dateIso);
    setBkCheckOut(addDaysIso(dateIso, 2));
    setBkAdultsInput('2');
    setBkChildrenInput('0');
    setBkOverrideEnabled(false);
    setBkOverrideRateInput(centsToMajorInput(roomObj?.baseRateCents ?? 0));
    setBkOverrideReason('');
    setBkQuote(null);
    setBkQuoteError(null);
    setBkError(null);
    setBkFieldErrors({});
    setBookingModalOpen(true);
  }

  async function handleCreateBooking(e: FormEvent) {
    e.preventDefault();
    const errs: Record<string, string> = {};

    if (!bkCheckIn.trim()) errs.bkCheckIn = 'Check-in date is required';
    if (!bkCheckOut.trim()) {
      errs.bkCheckOut = 'Check-out date is required';
    } else if (bkCheckIn.trim() && bkCheckOut <= bkCheckIn) {
      errs.bkCheckOut = 'Check-out must be after check-in';
    }

    const adultsRes = validateIntegerInput(bkAdultsInput, {
      label: 'Adults',
      min: 1,
      max: 16,
    });
    if (!adultsRes.valid) errs.bkAdults = adultsRes.error;

    const childrenRes = validateIntegerInput(bkChildrenInput, {
      label: 'Children',
      min: 0,
      max: 16,
    });
    if (!childrenRes.valid) errs.bkChildren = childrenRes.error;

    const nameRes = validateRequiredTextInput(bkGuestName, {
      label: 'Guest name',
      minLength: 2,
      maxLength: 100,
    });
    if (!nameRes.valid) errs.bkGuestName = nameRes.error;

    const emailRes = validateEmailInput(bkGuestEmail, {
      label: 'Guest email',
      required: true,
    });
    if (!emailRes.valid) errs.bkGuestEmail = emailRes.error;

    let overrideCents = 0;
    if (canOverrideRate && bkOverrideEnabled) {
      const rateRes = validateMoneyInput(bkOverrideRateInput, {
        label: 'Nightly override rate',
        minCents: 0,
        maxCents: 100_000_000,
      });
      if (!rateRes.valid) {
        errs.bkOverrideRate = rateRes.error;
      } else {
        overrideCents = rateRes.value;
      }
    }

    setBkFieldErrors(errs);
    if (
      Object.keys(errs).length > 0 ||
      !adultsRes.valid ||
      !childrenRes.valid ||
      !nameRes.valid ||
      !emailRes.valid
    ) {
      return;
    }

    setBkSaving(true);
    setBkError(null);
    try {
      const created = await api.createReservation(token, {
        roomId: bkRoomId,
        guestName: nameRes.value,
        guestEmail: emailRes.value,
        guestPhone: bkGuestPhone.trim(),
        checkInDate: bkCheckIn,
        checkOutDate: bkCheckOut,
        adults: adultsRes.value,
        children: childrenRes.value,
        notes: bkNotes,
        ...(canOverrideRate && bkOverrideEnabled
          ? {
              overrideNightlyRateCents: overrideCents,
              overrideReason: bkOverrideReason.trim() || undefined,
            }
          : {}),
      });
      setBookingModalOpen(false);
      setBkGuestName('');
      setBkGuestEmail('');
      setBkGuestPhone('');
      setBkNotes('');
      setBkOverrideEnabled(false);
      setBkOverrideReason('');
      await loadChart();
      setSelectedReservationId(created.reservation.id);
    } catch (err) {
      setBkError(err instanceof ApiError ? err.message : 'Unable to create booking');
    } finally {
      setBkSaving(false);
    }
  }

  const dates = enumerateDates(startDate, horizonDays);
  const currency = data?.property.currency ?? 'USD';

  const uniqueFloors = Array.from(
    new Set((data?.rooms ?? []).map((r) => r.floor || '1'))
  ).sort((a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' }));

  const filteredRooms = (data?.rooms ?? []).filter(
    (r) => selectedFloor === 'ALL' || r.floor === selectedFloor
  );

  // Group rooms by roomTypeId or floor
  const roomsByType = new Map<string, RoomRecord[]>();
  const roomsByFloor = new Map<string, RoomRecord[]>();
  for (const room of filteredRooms) {
    const typeArr = roomsByType.get(room.roomTypeId) ?? [];
    typeArr.push(room);
    roomsByType.set(room.roomTypeId, typeArr);

    const floorKey = room.floor || '1';
    const floorArr = roomsByFloor.get(floorKey) ?? [];
    floorArr.push(room);
    roomsByFloor.set(floorKey, floorArr);
  }

  const activeReservations = (data?.reservations ?? []).filter(
    (r) => r.status !== ReservationStatus.CANCELLED && r.status !== ReservationStatus.EXPIRED
  );

  function renderRoomRow(room: RoomRecord, subtitleMode: 'floor' | 'type') {
    const roomBookings = activeReservations.filter((b) => b.roomId === room.id);
    return (
      <div key={room.id} className="contents">
        {/* Room Label Column */}
        <div className="sticky left-0 z-10 flex items-center justify-between gap-2 border-b border-r border-stone-200 bg-white px-3 py-2">
          <div className="min-w-0">
            <span className="font-mono text-xs font-semibold text-[#1C1917] tabular-nums">
              {room.roomNumber}
            </span>
            <span className="ml-1.5 font-mono text-[10px] text-stone-500">
              {subtitleMode === 'floor'
                ? `Fl ${room.floor}`
                : room.roomTypeCode ?? ''}
            </span>
          </div>
          <span
            className={`shrink-0 rounded border px-1.5 py-0.5 font-mono text-[10px] font-medium ${getHousekeepingBadgeClasses(
              room.housekeepingStatus
            )}`}
          >
            {room.housekeepingStatus === HousekeepingStatus.OUT_OF_ORDER
              ? 'OOO'
              : room.housekeepingStatus}
          </span>
        </div>

        {/* Date Timeline Cells */}
        <div
          style={{
            gridColumn: `2 / span ${dates.length}`,
            display: 'grid',
            gridTemplateColumns: `repeat(${dates.length}, minmax(74px, 1fr))`,
          }}
          className="relative border-b border-stone-200"
        >
          {dates.map((d) => (
            <button
              key={d}
              type="button"
              aria-label={`Book Room ${room.roomNumber} starting ${d}`}
              onClick={() => openNewBookingAt(room.id, d)}
              className={`h-11 cursor-pointer border-r border-stone-100 transition-colors hover:bg-stone-100/80 ${
                d === todayIso ? 'bg-amber-50/40' : ''
              }`}
            />
          ))}

          {/* Overlay Reservation Bars */}
          {roomBookings.map((b: ReservationRecord) => {
            const chartStart = dates[0];
            const chartEnd = addDaysIso(dates[dates.length - 1], 1);
            if (b.checkOutDate <= chartStart || b.checkInDate >= chartEnd) {
              return null;
            }
            const clampedStart = b.checkInDate < chartStart ? chartStart : b.checkInDate;
            const clampedEnd = b.checkOutDate > chartEnd ? chartEnd : b.checkOutDate;
            const startIdx = dates.indexOf(clampedStart);
            if (startIdx < 0) return null;
            const span = Math.max(
              1,
              Math.round(
                (Date.parse(`${clampedEnd}T00:00:00Z`) - Date.parse(`${clampedStart}T00:00:00Z`)) /
                  86_400_000
              )
            );
            const leftPct = (startIdx / dates.length) * 100;
            const widthPct = (span / dates.length) * 100;

            return (
              <button
                key={b.id}
                type="button"
                onClick={(ev) => {
                  ev.stopPropagation();
                  setSelectedReservationId(b.id);
                }}
                style={{
                  left: `calc(${leftPct}% + 2px)`,
                  width: `calc(${widthPct}% - 4px)`,
                }}
                title={`${b.guestName} (${b.confirmationCode}) ${b.checkInDate} – ${b.checkOutDate}`}
                className={`absolute top-1.5 bottom-1.5 z-10 flex cursor-pointer items-center justify-between overflow-hidden rounded border px-2 text-left text-[11px] font-medium transition-opacity hover:opacity-90 ${getReservationBarClasses(
                  b.status
                )}`}
              >
                <span className="truncate">{b.guestName}</span>
                <span className="ml-1 hidden font-mono text-[10px] opacity-80 sm:inline">
                  {b.status === ReservationStatus.CHECKED_IN
                    ? b.accessCode ?? 'IN'
                    : b.confirmationCode}
                </span>
              </button>
            );
          })}
        </div>
      </div>
    );
  }

  return (
    <main className="min-h-[calc(100vh-57px)] bg-[#F8FAFC] px-4 py-6 text-[#0F172A] sm:px-6">
      <div className="mx-auto max-w-7xl space-y-6">
        {/* Top Desk Bar */}
        <div className="flex flex-wrap items-end justify-between gap-4 border-b border-stone-200 pb-5">
          <div>
            <div className="text-xs text-stone-500">
              {data?.property.hotelName ?? 'Property'} · Front Desk PMS · {user.fullName}
            </div>
            <h1 className="mt-1 text-2xl font-semibold tracking-tight text-[#1C1917]">
              Visual Tape Chart &amp; Folios
            </h1>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {uniqueFloors.length > 0 && (
              <select
                aria-label="Filter by Floor"
                value={selectedFloor}
                onChange={(e) => setSelectedFloor(e.target.value)}
                className="rounded-md border border-stone-300 bg-white px-2.5 py-1.5 text-xs font-medium text-[#1C1917]"
              >
                <option value="ALL">All Floors</option>
                {uniqueFloors.map((fl) => (
                  <option key={fl} value={fl}>
                    Floor {fl}
                  </option>
                ))}
              </select>
            )}

            <div className="flex rounded-md border border-stone-200 bg-white p-0.5">
              <button
                type="button"
                onClick={() => setGroupBy('ROOM_TYPE')}
                className={`cursor-pointer rounded px-2.5 py-1 text-xs font-medium ${
                  groupBy === 'ROOM_TYPE' ? 'bg-[#1C1917] text-white' : 'text-stone-600'
                }`}
              >
                By Type
              </button>
              <button
                type="button"
                onClick={() => setGroupBy('FLOOR')}
                className={`cursor-pointer rounded px-2.5 py-1 text-xs font-medium ${
                  groupBy === 'FLOOR' ? 'bg-[#1C1917] text-white' : 'text-stone-600'
                }`}
              >
                By Floor
              </button>
            </div>

            <input
              type="date"
              aria-label="Tape Chart Start Date"
              value={startDate}
              onChange={(e) => e.target.value && setStartDate(e.target.value)}
              className="rounded-md border border-stone-300 bg-white px-2.5 py-1.5 font-mono text-xs tabular-nums"
            />

            <div className="flex rounded-md border border-stone-200 bg-white p-0.5">
              <button
                type="button"
                onClick={() => setHorizonDays(14)}
                className={`cursor-pointer rounded px-2.5 py-1 text-xs font-medium ${
                  horizonDays === 14 ? 'bg-[#1C1917] text-white' : 'text-stone-600'
                }`}
              >
                14 Days
              </button>
              <button
                type="button"
                onClick={() => setHorizonDays(30)}
                className={`cursor-pointer rounded px-2.5 py-1 text-xs font-medium ${
                  horizonDays === 30 ? 'bg-[#1C1917] text-white' : 'text-stone-600'
                }`}
              >
                30 Days
              </button>
            </div>

            {data && data.rooms.length > 0 && (
              <button
                type="button"
                onClick={() => openNewBookingAt((filteredRooms[0] ?? data.rooms[0]).id, startDate)}
                className="inline-flex cursor-pointer items-center gap-1.5 rounded-md bg-[#1C1917] px-3.5 py-2 text-xs font-medium text-white hover:bg-stone-800"
              >
                <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                <span>New Reservation</span>
              </button>
            )}
          </div>
        </div>

        {/* 4-Column KPI Strip */}
        <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
          <div className="rounded-lg border border-stone-200 bg-white p-4">
            <div className="text-xs font-medium text-stone-500">Arrivals Today</div>
            <div className="mt-1.5 font-mono text-2xl font-semibold text-[#1C1917] tabular-nums">
              {loading ? '—' : data?.stats.arrivalsToday ?? 0}
            </div>
          </div>
          <div className="rounded-lg border border-stone-200 bg-white p-4">
            <div className="text-xs font-medium text-stone-500">Departures Today</div>
            <div className="mt-1.5 font-mono text-2xl font-semibold text-[#1C1917] tabular-nums">
              {loading ? '—' : data?.stats.departuresToday ?? 0}
            </div>
          </div>
          <div className="rounded-lg border border-stone-200 bg-white p-4">
            <div className="text-xs font-medium text-stone-500">In-House Guests</div>
            <div className="mt-1.5 font-mono text-2xl font-semibold text-[#1E3A2F] tabular-nums">
              {loading ? '—' : data?.stats.inHouseGuests ?? 0}
            </div>
          </div>
          <div className="rounded-lg border border-stone-200 bg-white p-4">
            <div className="text-xs font-medium text-stone-500">Active Suites / Rooms</div>
            <div className="mt-1.5 font-mono text-2xl font-semibold text-[#1C1917] tabular-nums">
              {loading ? '—' : data?.stats.totalRooms ?? 0}
            </div>
          </div>
        </div>

        {error && (
          <div
            role="alert"
            className="rounded-md border border-red-200 bg-red-50 px-4 py-3 text-xs font-medium text-red-900"
          >
            {error}
          </div>
        )}

        {/* Tape Chart Grid or Empty State */}
        {!loading && data && data.rooms.length === 0 ? (
          <div className="rounded-lg border border-stone-200 bg-white p-10 text-center">
            <BedDouble className="mx-auto h-7 w-7 text-stone-400" aria-hidden="true" />
            <h2 className="mt-3 text-base font-semibold text-[#1C1917]">
              No rooms in inventory yet
            </h2>
            <p className="mx-auto mt-1 max-w-md text-xs leading-relaxed text-stone-600">
              Room Types and physical rooms must be configured in the Administration panel before
              placing reservations on the Tape Chart.
            </p>
          </div>
        ) : (
          <div className="overflow-hidden rounded-lg border border-stone-200 bg-white">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-stone-200 bg-stone-50 px-4 py-2.5 text-xs text-stone-600">
              <div className="inline-flex items-center gap-2 font-medium text-[#1C1917]">
                <CalendarRange className="h-3.5 w-3.5 text-stone-500" aria-hidden="true" />
                <span>Click any empty cell to create a reservation · Click a stay bar for Folio</span>
              </div>
              <div className="flex items-center gap-3 text-[11px]">
                <span className="inline-flex items-center gap-1.5">
                  <span className="h-2.5 w-2.5 rounded-sm border border-[#9A6B3E] bg-[#FAF9F6]" />
                  <span>Confirmed</span>
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="h-2.5 w-2.5 rounded-sm bg-[#1E3A2F]" />
                  <span>Checked In</span>
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="h-2.5 w-2.5 rounded-sm bg-stone-300" />
                  <span>Checked Out</span>
                </span>
              </div>
            </div>

            <div className="overflow-x-auto">
              <div
                className="min-w-max"
                style={{
                  display: 'grid',
                  gridTemplateColumns: `210px repeat(${dates.length}, minmax(74px, 1fr))`,
                }}
              >
                {/* Header Row */}
                <div className="sticky left-0 z-20 border-b border-r border-stone-200 bg-stone-50 px-3 py-2 text-xs font-semibold text-stone-700">
                  Suite / HK Status
                </div>
                {dates.map((d) => {
                  const isToday = d === todayIso;
                  const dayObj = new Date(`${d}T00:00:00Z`);
                  const wk = dayObj.toLocaleDateString('en-US', {
                    weekday: 'short',
                    timeZone: 'UTC',
                  });
                  return (
                    <div
                      key={d}
                      className={`border-b border-r border-stone-200 px-1.5 py-2 text-center font-mono text-[11px] tabular-nums ${
                        isToday ? 'bg-[#1C1917] text-white font-semibold' : 'bg-stone-50 text-stone-600'
                      }`}
                    >
                      <div>{wk}</div>
                      <div>{d.slice(5)}</div>
                    </div>
                  );
                })}

                {/* Room Type or Floor Groups + Room Rows */}
                {groupBy === 'ROOM_TYPE'
                  ? (data?.roomTypes ?? []).map((rt) => {
                      const typeRooms = roomsByType.get(rt.id) ?? [];
                      if (typeRooms.length === 0) return null;
                      return (
                        <div key={rt.id} className="contents">
                          <div
                            style={{ gridColumn: `1 / span ${dates.length + 1}` }}
                            className="border-b border-stone-200 bg-stone-100/80 px-3 py-1.5 text-xs font-semibold text-stone-700"
                          >
                            {rt.name} ({rt.code}) ·{' '}
                            <span className="font-mono tabular-nums">
                              {formatCents(rt.baseRateCents, currency)}/nt
                            </span>
                          </div>
                          {typeRooms.map((room) => renderRoomRow(room, 'floor'))}
                        </div>
                      );
                    })
                  : uniqueFloors.map((floor) => {
                      const floorRooms = roomsByFloor.get(floor) ?? [];
                      if (floorRooms.length === 0) return null;
                      return (
                        <div key={floor} className="contents">
                          <div
                            style={{ gridColumn: `1 / span ${dates.length + 1}` }}
                            className="border-b border-stone-200 bg-stone-100/80 px-3 py-1.5 text-xs font-semibold text-stone-700"
                          >
                            Floor {floor} ·{' '}
                            <span className="font-mono tabular-nums">
                              {floorRooms.length} {floorRooms.length === 1 ? 'room' : 'rooms'}
                            </span>
                          </div>
                          {floorRooms.map((room) => renderRoomRow(room, 'type'))}
                        </div>
                      );
                    })}
              </div>
            </div>
          </div>
        )}
      </div>

      {/* New Booking Modal */}
      {bookingModalOpen && data && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
          <div className="max-h-[90vh] w-full max-w-xl overflow-y-auto rounded-xl border border-stone-200 bg-white p-6">
            <div className="flex items-center justify-between border-b border-stone-200 pb-3">
              <h2 className="text-base font-semibold text-[#1C1917]">New Suite Reservation</h2>
              <button
                type="button"
                onClick={() => setBookingModalOpen(false)}
                className="cursor-pointer rounded p-1 text-stone-500 hover:bg-stone-100"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>

            {bkError && (
              <div
                role="alert"
                className="mt-4 rounded-md border border-red-200 bg-red-50 px-3 py-2 text-xs font-medium text-red-900"
              >
                {bkError}
              </div>
            )}

            <form noValidate onSubmit={handleCreateBooking} className="mt-4 space-y-4">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <div className="sm:col-span-3">
                  <label htmlFor="bk-room" className="block text-xs font-medium text-stone-700">
                    Suite / Room
                  </label>
                  <select
                    id="bk-room"
                    value={bkRoomId}
                    onChange={(e) => {
                      const nextId = e.target.value;
                      setBkRoomId(nextId);
                      if (!bkOverrideEnabled) {
                        const rObj = data.rooms.find((rm) => rm.id === nextId);
                        if (rObj) setBkOverrideRateInput(centsToMajorInput(rObj.baseRateCents ?? 0));
                      }
                    }}
                    className="mt-1 block w-full rounded-md border border-stone-300 bg-white px-3 py-2 text-sm"
                  >
                    {data.rooms.map((r) => (
                      <option key={r.id} value={r.id}>
                        Room {r.roomNumber} · Fl {r.floor} — {r.roomTypeName} (
                        {formatCents(r.baseRateCents ?? 0, currency)}/nt)
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label htmlFor="bk-in" className="block text-xs font-medium text-stone-700">
                    Check-In Date
                  </label>
                  <input
                    id="bk-in"
                    type="date"
                    value={bkCheckIn}
                    onChange={(e) => {
                      setBkCheckIn(e.target.value);
                      clearBkFieldError('bkCheckIn');
                    }}
                    onBlur={() =>
                      setSingleBkFieldError(
                        'bkCheckIn',
                        bkCheckIn.trim() ? null : 'Check-in date is required'
                      )
                    }
                    aria-invalid={Boolean(bkFieldErrors.bkCheckIn)}
                    className={`mt-1 block w-full rounded-md border px-2.5 py-2 font-mono text-xs tabular-nums ${fieldInputBorderClass(
                      Boolean(bkFieldErrors.bkCheckIn)
                    )}`}
                  />
                  <FieldError error={bkFieldErrors.bkCheckIn} />
                </div>
                <div>
                  <label htmlFor="bk-out" className="block text-xs font-medium text-stone-700">
                    Check-Out Date
                  </label>
                  <input
                    id="bk-out"
                    type="date"
                    value={bkCheckOut}
                    onChange={(e) => {
                      setBkCheckOut(e.target.value);
                      clearBkFieldError('bkCheckOut');
                    }}
                    onBlur={() => {
                      if (!bkCheckOut.trim()) {
                        setSingleBkFieldError('bkCheckOut', 'Check-out date is required');
                      } else if (bkCheckIn.trim() && bkCheckOut <= bkCheckIn) {
                        setSingleBkFieldError('bkCheckOut', 'Check-out must be after check-in');
                      } else {
                        setSingleBkFieldError('bkCheckOut', null);
                      }
                    }}
                    aria-invalid={Boolean(bkFieldErrors.bkCheckOut)}
                    className={`mt-1 block w-full rounded-md border px-2.5 py-2 font-mono text-xs tabular-nums ${fieldInputBorderClass(
                      Boolean(bkFieldErrors.bkCheckOut)
                    )}`}
                  />
                  <FieldError error={bkFieldErrors.bkCheckOut} />
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label htmlFor="bk-adults" className="block text-xs font-medium text-stone-700">
                      Adults
                    </label>
                    <input
                      id="bk-adults"
                      type="text"
                      inputMode="numeric"
                      value={bkAdultsInput}
                      onChange={(e) => {
                        setBkAdultsInput(e.target.value);
                        clearBkFieldError('bkAdults');
                      }}
                      onBlur={() =>
                        setSingleBkFieldError(
                          'bkAdults',
                          validateIntegerInput(bkAdultsInput, {
                            label: 'Adults',
                            min: 1,
                            max: 16,
                          }).error
                        )
                      }
                      aria-invalid={Boolean(bkFieldErrors.bkAdults)}
                      placeholder="2"
                      className={`mt-1 block w-full rounded-md border px-2 py-2 font-mono text-xs tabular-nums ${fieldInputBorderClass(
                        Boolean(bkFieldErrors.bkAdults)
                      )}`}
                    />
                    <FieldError error={bkFieldErrors.bkAdults} />
                  </div>
                  <div>
                    <label htmlFor="bk-kids" className="block text-xs font-medium text-stone-700">
                      Children
                    </label>
                    <input
                      id="bk-kids"
                      type="text"
                      inputMode="numeric"
                      value={bkChildrenInput}
                      onChange={(e) => {
                        setBkChildrenInput(e.target.value);
                        clearBkFieldError('bkChildren');
                      }}
                      onBlur={() =>
                        setSingleBkFieldError(
                          'bkChildren',
                          validateIntegerInput(bkChildrenInput, {
                            label: 'Children',
                            min: 0,
                            max: 16,
                          }).error
                        )
                      }
                      aria-invalid={Boolean(bkFieldErrors.bkChildren)}
                      placeholder="0"
                      className={`mt-1 block w-full rounded-md border px-2 py-2 font-mono text-xs tabular-nums ${fieldInputBorderClass(
                        Boolean(bkFieldErrors.bkChildren)
                      )}`}
                    />
                    <FieldError error={bkFieldErrors.bkChildren} />
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label htmlFor="bk-gname" className="block text-xs font-medium text-stone-700">
                    Guest Full Name
                  </label>
                  <input
                    id="bk-gname"
                    type="text"
                    value={bkGuestName}
                    onChange={(e) => {
                      setBkGuestName(e.target.value);
                      clearBkFieldError('bkGuestName');
                    }}
                    onBlur={() =>
                      setSingleBkFieldError(
                        'bkGuestName',
                        validateRequiredTextInput(bkGuestName, {
                          label: 'Guest name',
                          minLength: 2,
                          maxLength: 100,
                        }).error
                      )
                    }
                    aria-invalid={Boolean(bkFieldErrors.bkGuestName)}
                    placeholder="Guest full name"
                    className={`mt-1 block w-full rounded-md border px-3 py-2 text-sm ${fieldInputBorderClass(
                      Boolean(bkFieldErrors.bkGuestName)
                    )}`}
                  />
                  <FieldError error={bkFieldErrors.bkGuestName} />
                </div>
                <div>
                  <label htmlFor="bk-gemail" className="block text-xs font-medium text-stone-700">
                    Guest Email
                  </label>
                  <input
                    id="bk-gemail"
                    type="email"
                    value={bkGuestEmail}
                    onChange={(e) => {
                      setBkGuestEmail(e.target.value);
                      clearBkFieldError('bkGuestEmail');
                    }}
                    onBlur={() =>
                      setSingleBkFieldError(
                        'bkGuestEmail',
                        validateEmailInput(bkGuestEmail, {
                          label: 'Guest email',
                          required: true,
                        }).error
                      )
                    }
                    aria-invalid={Boolean(bkFieldErrors.bkGuestEmail)}
                    placeholder="guest@example.com"
                    className={`mt-1 block w-full rounded-md border px-3 py-2 text-sm ${fieldInputBorderClass(
                      Boolean(bkFieldErrors.bkGuestEmail)
                    )}`}
                  />
                  <FieldError error={bkFieldErrors.bkGuestEmail} />
                </div>
                <div>
                  <label htmlFor="bk-gphone" className="block text-xs font-medium text-stone-700">
                    Phone
                  </label>
                  <input
                    id="bk-gphone"
                    type="text"
                    value={bkGuestPhone}
                    onChange={(e) => setBkGuestPhone(e.target.value)}
                    placeholder="Phone number"
                    className="mt-1 block w-full rounded-md border border-stone-300 px-3 py-2 font-mono text-sm tabular-nums"
                  />
                </div>
                <div>
                  <label htmlFor="bk-notes" className="block text-xs font-medium text-stone-700">
                    Arrival Notes
                  </label>
                  <input
                    id="bk-notes"
                    type="text"
                    value={bkNotes}
                    onChange={(e) => setBkNotes(e.target.value)}
                    placeholder="Optional notes"
                    className="mt-1 block w-full rounded-md border border-stone-300 px-3 py-2 text-sm"
                  />
                </div>
              </div>

              {/* Live Yield Pricing Quote & Optional Manager/Admin Override */}
              <div className="space-y-3 rounded-lg border border-stone-200 bg-stone-50/70 p-3.5">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-[#1C1917]">
                    Live Nightly Rate Quote
                  </span>
                  {bkQuoteLoading && (
                    <span className="text-[11px] text-stone-500">Calculating...</span>
                  )}
                </div>

                {bkQuoteError ? (
                  <div className="text-xs text-red-700">{bkQuoteError}</div>
                ) : bkQuote ? (
                  <div className="space-y-2">
                    <div className="max-h-32 divide-y divide-stone-200 overflow-y-auto rounded border border-stone-200 bg-white text-[11px]">
                      {bkQuote.nights.map((n) => (
                        <div
                          key={n.date}
                          className="flex items-center justify-between gap-2 px-2.5 py-1.5"
                        >
                          <div className="min-w-0">
                            <span className="font-mono font-medium text-[#1C1917] tabular-nums">
                              {n.date}
                            </span>
                            {bkQuote.rateOverrideCents != null ? (
                              <span className="ml-2 rounded border border-amber-200 bg-amber-50 px-1.5 py-0.5 text-[10px] font-medium text-amber-800">
                                Manual Override
                              </span>
                            ) : n.appliedModifiers.length > 0 ? (
                              <span className="ml-2 text-stone-600">
                                {n.appliedModifiers
                                  .map(
                                    (m) =>
                                      `${m.name} (${m.percentageBps > 0 ? '+' : ''}${(
                                        m.percentageBps / 100
                                      ).toFixed(2).replace(/\.00$/, '')}%)`
                                  )
                                  .join(', ')}
                              </span>
                            ) : (
                              <span className="ml-2 text-stone-400">Base rate</span>
                            )}
                          </div>
                          <span className="shrink-0 font-mono font-semibold text-[#1C1917] tabular-nums">
                            {formatCents(n.finalRateCents, currency)}
                          </span>
                        </div>
                      ))}
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2 font-mono text-xs tabular-nums">
                      <span className="text-stone-600">
                        {bkQuote.nightsCount} {bkQuote.nightsCount === 1 ? 'night' : 'nights'} · Room{' '}
                        {formatCents(bkQuote.roomSubtotalCents, currency)} + Tax{' '}
                        {formatCents(bkQuote.taxCents, currency)}
                      </span>
                      <span className="font-semibold text-[#1C1917]">
                        Total: {formatCents(bkQuote.totalWithTaxCents, currency)}
                      </span>
                    </div>
                  </div>
                ) : (
                  <div className="text-xs text-stone-500">
                    Select check-out after check-in to preview dynamic nightly rates.
                  </div>
                )}

                {canOverrideRate && (
                  <div className="border-t border-stone-200 pt-2.5 space-y-2">
                    <label className="inline-flex cursor-pointer items-center gap-2 text-xs font-medium text-[#1C1917]">
                      <input
                        type="checkbox"
                        checked={bkOverrideEnabled}
                        onChange={(e) => {
                          const checked = e.target.checked;
                          setBkOverrideEnabled(checked);
                          if (checked && majorInputToCents(bkOverrideRateInput) <= 0) {
                            const rm = data.rooms.find((r) => r.id === bkRoomId);
                            setBkOverrideRateInput(centsToMajorInput(rm?.baseRateCents ?? 0));
                          }
                        }}
                        className="h-3.5 w-3.5 rounded border-stone-300"
                      />
                      <span>Override nightly rate (Manager / Admin)</span>
                    </label>

                    {bkOverrideEnabled && (
                      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                        <div>
                          <label
                            htmlFor="bk-override-cents"
                            className="block text-[11px] font-medium text-stone-600"
                          >
                            Nightly Rate ({currency}) ·{' '}
                            {validateMoneyInput(bkOverrideRateInput, { minCents: 0 }).valid
                              ? `${formatCents(majorInputToCents(bkOverrideRateInput), currency)}/nt`
                              : '—'}
                          </label>
                          <input
                            id="bk-override-cents"
                            type="text"
                            inputMode="decimal"
                            value={bkOverrideRateInput}
                            onChange={(e) => {
                              setBkOverrideRateInput(e.target.value);
                              clearBkFieldError('bkOverrideRate');
                            }}
                            onBlur={() =>
                              setSingleBkFieldError(
                                'bkOverrideRate',
                                validateMoneyInput(bkOverrideRateInput, {
                                  label: 'Nightly override rate',
                                  minCents: 0,
                                  maxCents: 100_000_000,
                                }).error
                              )
                            }
                            aria-invalid={Boolean(bkFieldErrors.bkOverrideRate)}
                            placeholder="0.00"
                            className={`mt-1 block w-full rounded-md border bg-white px-2.5 py-1.5 font-mono text-xs tabular-nums ${fieldInputBorderClass(
                              Boolean(bkFieldErrors.bkOverrideRate)
                            )}`}
                          />
                          <FieldError error={bkFieldErrors.bkOverrideRate} />
                        </div>
                        <div>
                          <label
                            htmlFor="bk-override-reason"
                            className="block text-[11px] font-medium text-stone-600"
                          >
                            Override Reason (Audit)
                          </label>
                          <input
                            id="bk-override-reason"
                            type="text"
                            value={bkOverrideReason}
                            onChange={(e) => setBkOverrideReason(e.target.value)}
                            placeholder="Corporate rate / VIP comp"
                            className="mt-1 block w-full rounded-md border border-stone-300 bg-white px-2.5 py-1.5 text-xs"
                          />
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </div>

              <div className="flex justify-end gap-2 border-t border-stone-200 pt-4">
                <button
                  type="button"
                  onClick={() => setBookingModalOpen(false)}
                  className="cursor-pointer rounded-md border border-stone-200 px-3.5 py-2 text-xs font-medium text-stone-700 hover:bg-stone-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={bkSaving}
                  className="cursor-pointer rounded-md bg-[#1C1917] px-4 py-2 text-xs font-medium text-white hover:bg-stone-800 disabled:opacity-60"
                >
                  {bkSaving ? 'Confirming...' : 'Confirm Reservation'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Side Drawer for Reservation Lifecycle & Folio */}
      {selectedReservationId && data && (
        <ReservationDrawer
          token={token}
          currentUser={user}
          reservationId={selectedReservationId}
          rooms={data.rooms}
          activities={data.activities}
          loyaltyConfig={data.loyaltyConfig}
          currency={currency}
          onClose={() => setSelectedReservationId(null)}
          onUpdated={() => void loadChart()}
        />
      )}
    </main>
  );
}
