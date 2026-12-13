import { useEffect, useState, type FormEvent } from 'react';
import {
  ArrowRightLeft,
  Award,
  Ban,
  CheckCircle2,
  CreditCard,
  FileText,
  KeyRound,
  LogIn,
  LogOut,
  Plus,
  X,
} from 'lucide-react';
import { api, ApiError, downloadAuthenticatedFile } from '../lib/api.ts';
import {
  centsToMajorInput,
  formatCents,
  majorInputToCents,
  matchLoyaltyTier,
} from '../shared/money.ts';
import { canManageOperations, canModifyFolioBilling } from '../shared/rbac.ts';
import {
  safeParseIntOrZero,
  validateIntegerInput,
  validateMoneyInput,
  validateRequiredTextInput,
} from '../shared/form-validation.ts';
import { FieldError, fieldInputBorderClass } from './FieldError.tsx';
import {
  PaymentMethod,
  ReservationStatus,
  type ActivityRecord,
  type LoyaltyConfig,
  type ReservationWithFolio,
  type RoomRecord,
  type UserPublic,
} from '../shared/types.ts';

interface ReservationDrawerProps {
  token: string;
  currentUser: UserPublic;
  reservationId: string;
  rooms: RoomRecord[];
  activities: ActivityRecord[];
  loyaltyConfig: LoyaltyConfig;
  currency: string;
  onClose: () => void;
  onUpdated: () => void;
}

export function ReservationDrawer({
  token,
  currentUser,
  reservationId,
  rooms,
  activities,
  loyaltyConfig,
  currency,
  onClose,
  onUpdated,
}: ReservationDrawerProps) {
  const canBill = canModifyFolioBilling(currentUser.role);
  const canVoidCredit = canManageOperations(currentUser.role);

  const [stay, setStay] = useState<ReservationWithFolio | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [banner, setBanner] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  // Move room
  const [targetRoomId, setTargetRoomId] = useState('');

  // Counter payment form
  const [payAmountInput, setPayAmountInput] = useState('0.00');
  const [payMethod, setPayMethod] = useState<
    PaymentMethod.CASH | PaymentMethod.EFTPOS | PaymentMethod.BANK_TRANSFER
  >(PaymentMethod.EFTPOS);
  const [payNote, setPayNote] = useState('');

  // Post activity form
  const [actId, setActId] = useState(activities[0]?.id ?? '');
  const [actQtyInput, setActQtyInput] = useState('1');

  // Redeem loyalty form
  const [redeemPtsInput, setRedeemPtsInput] = useState('100');

  // Void / Credit note form
  const [adjMode, setAdjMode] = useState<'CREDIT_NOTE' | 'VOID'>('CREDIT_NOTE');
  const [adjAmountInput, setAdjAmountInput] = useState('');
  const [adjReason, setAdjReason] = useState('');

  const [fieldErrors, setFieldErrors] = useState<
    Partial<Record<'payAmount' | 'actQty' | 'redeemPts' | 'adjAmount' | 'adjReason', string>>
  >({});

  function clearFieldError(
    field: 'payAmount' | 'actQty' | 'redeemPts' | 'adjAmount' | 'adjReason'
  ) {
    setFieldErrors((prev) => (prev[field] ? { ...prev, [field]: undefined } : prev));
  }

  async function refresh() {
    setLoading(true);
    try {
      const data = await api.getReservation(token, reservationId);
      setStay(data);
      setPayAmountInput(centsToMajorInput(Math.max(0, data.summary.balanceDueCents)));
      setFieldErrors({});
      const otherRoom = rooms.find((r) => r.id !== data.reservation.roomId);
      if (otherRoom && !targetRoomId) {
        setTargetRoomId(otherRoom.id);
      }
      if (activities.length > 0 && !actId) {
        setActId(activities[0].id);
      }
    } catch (err) {
      setBanner({
        type: 'error',
        text: err instanceof ApiError ? err.message : 'Unable to load reservation folio',
      });
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void refresh();
  }, [reservationId, token]);

  async function runAction(fn: () => Promise<ReservationWithFolio>, successMsg: string) {
    setBusy(true);
    setBanner(null);
    try {
      const updated = await fn();
      setStay(updated);
      setPayAmountInput(centsToMajorInput(Math.max(0, updated.summary.balanceDueCents)));
      onUpdated();
      setBanner({ type: 'success', text: successMsg });
    } catch (err) {
      setBanner({
        type: 'error',
        text: err instanceof ApiError ? err.message : 'Action failed',
      });
    } finally {
      setBusy(false);
    }
  }

  async function handleCounterPayment(e: FormEvent) {
    e.preventDefault();
    const res = validateMoneyInput(payAmountInput, {
      label: 'Payment amount',
      minCents: 1,
      maxCents: 100_000_000,
    });
    if (!res.valid) {
      setFieldErrors((prev) => ({ ...prev, payAmount: res.error }));
      return;
    }
    clearFieldError('payAmount');
    await runAction(
      () =>
        api.addCounterPayment(token, reservationId, {
          amountCents: res.value,
          paymentMethod: payMethod,
          referenceNote: payNote,
        }),
      'Counter payment posted to folio.'
    );
    setPayNote('');
  }

  async function handleAddActivity(e: FormEvent) {
    e.preventDefault();
    if (!actId) return;
    const res = validateIntegerInput(actQtyInput, {
      label: 'Quantity',
      min: 1,
      max: 20,
    });
    if (!res.valid) {
      setFieldErrors((prev) => ({ ...prev, actQty: res.error }));
      return;
    }
    clearFieldError('actQty');
    await runAction(
      () =>
        api.addFolioActivity(token, reservationId, {
          activityId: actId,
          quantity: res.value,
        }),
      'Activity charge posted to folio.'
    );
  }

  async function handleRedeemLoyalty(e: FormEvent) {
    e.preventDefault();
    const maxPoints = Math.max(1, stay?.reservation.guestLoyaltyPoints ?? 0);
    const res = validateIntegerInput(redeemPtsInput, {
      label: 'Points to redeem',
      min: 1,
      max: maxPoints,
    });
    if (!res.valid) {
      setFieldErrors((prev) => ({ ...prev, redeemPts: res.error }));
      return;
    }
    clearFieldError('redeemPts');
    await runAction(
      () => api.redeemLoyaltyPoints(token, reservationId, res.value),
      'Loyalty points redeemed against folio balance.'
    );
  }

  async function handleVoidOrCredit(e: FormEvent) {
    e.preventDefault();
    const amountRes = validateMoneyInput(adjAmountInput, {
      label: 'Adjustment amount',
      minCents: 1,
      maxCents: 100_000_000,
    });
    const reasonRes = validateRequiredTextInput(adjReason, {
      label: 'Audit reason',
      minLength: 3,
    });
    if (!amountRes.valid || !reasonRes.valid) {
      setFieldErrors((prev) => ({
        ...prev,
        adjAmount: amountRes.valid ? undefined : amountRes.error,
        adjReason: reasonRes.valid ? undefined : reasonRes.error,
      }));
      return;
    }
    setFieldErrors((prev) => ({ ...prev, adjAmount: undefined, adjReason: undefined }));
    await runAction(
      () =>
        api.addVoidOrCreditNote(token, reservationId, {
          mode: adjMode,
          amountCents: amountRes.value,
          reason: reasonRes.value,
        }),
      `${adjMode === 'VOID' ? 'Void adjustment' : 'Credit note'} posted to folio.`
    );
    setAdjAmountInput('');
    setAdjReason('');
  }

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-black/35">
      <div className="flex h-full w-full max-w-2xl flex-col border-l border-stone-200 bg-white">
        {/* Drawer Header */}
        <div className="flex items-center justify-between border-b border-stone-200 px-6 py-4">
          <div>
            <div className="font-mono text-xs text-stone-500">
              {stay?.reservation.confirmationCode ?? 'Reservation Folio'}
            </div>
            <h2 className="text-lg font-semibold text-[#1C1917]">
              {stay ? stay.reservation.guestName : 'Loading Reservation...'}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close reservation drawer"
            className="cursor-pointer rounded-md border border-stone-200 p-1.5 text-stone-500 hover:bg-stone-50 hover:text-[#1C1917]"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        {/* Scrollable Content */}
        <div className="flex-1 overflow-y-auto p-6 space-y-6">
          {banner && (
            <div
              role={banner.type === 'error' ? 'alert' : 'status'}
              className={`flex items-center gap-2 rounded-md border px-3.5 py-2.5 text-xs font-medium ${
                banner.type === 'success'
                  ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
                  : 'border-red-200 bg-red-50 text-red-900'
              }`}
            >
              {banner.type === 'success' && (
                <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-700" aria-hidden="true" />
              )}
              <span>{banner.text}</span>
            </div>
          )}

          {loading || !stay ? (
            <div className="text-xs text-stone-500">Loading reservation and folio ledger...</div>
          ) : (
            <>
              {/* Summary Strip */}
              <div className="grid grid-cols-2 gap-3 rounded-lg border border-stone-200 bg-stone-50/70 p-4 sm:grid-cols-4">
                <div>
                  <div className="text-[11px] font-medium text-stone-500">Room</div>
                  <div className="mt-0.5 font-mono text-sm font-semibold text-[#1C1917] tabular-nums">
                    {stay.reservation.roomNumber}
                  </div>
                  <div className="text-[11px] text-stone-500">
                    {stay.reservation.roomTypeName}
                    {(() => {
                      const rm = rooms.find((r) => r.id === stay.reservation.roomId);
                      return rm ? ` · Fl ${rm.floor}` : '';
                    })()}
                  </div>
                </div>
                <div>
                  <div className="text-[11px] font-medium text-stone-500">Stay Dates</div>
                  <div className="mt-0.5 font-mono text-xs font-medium text-[#1C1917] tabular-nums">
                    {stay.reservation.checkInDate}
                  </div>
                  <div className="font-mono text-xs text-stone-500 tabular-nums">
                    to {stay.reservation.checkOutDate}
                  </div>
                </div>
                <div>
                  <div className="text-[11px] font-medium text-stone-500">Status</div>
                  <div className="mt-1">
                    <span className="inline-flex rounded border border-stone-300 bg-white px-2 py-0.5 font-mono text-[11px] font-semibold text-[#1C1917]">
                      {stay.reservation.status}
                    </span>
                  </div>
                </div>
                <div>
                  <div className="text-[11px] font-medium text-stone-500">Balance Due</div>
                  <div
                    className={`mt-0.5 font-mono text-base font-semibold tabular-nums ${
                      stay.summary.balanceDueCents > 0 ? 'text-amber-800' : 'text-[#1E3A2F]'
                    }`}
                  >
                    {formatCents(stay.summary.balanceDueCents, currency)}
                  </div>
                </div>
              </div>

              {/* Portal Access Code / Invoice Callout */}
              {stay.reservation.status === ReservationStatus.CHECKED_IN &&
                stay.reservation.accessCode && (
                  <div className="flex flex-wrap items-center justify-between gap-4 rounded-lg border border-stone-200 bg-[#FAF9F6] p-4">
                    <div className="flex items-center gap-3">
                      <KeyRound className="h-5 w-5 text-[#9A6B3E]" aria-hidden="true" />
                      <div>
                        <div className="text-[11px] font-semibold uppercase tracking-wide text-[#9A6B3E]">
                          Guest Portal Check-In Code
                        </div>
                        <div className="font-mono text-xl font-bold tracking-widest text-[#1C1917] tabular-nums">
                          {stay.reservation.accessCode}
                        </div>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() =>
                        void downloadAuthenticatedFile(
                          `/api/reservations/${stay.reservation.id}/pdf/receipt`,
                          token,
                          `receipt-${stay.reservation.confirmationCode}.pdf`
                        )
                      }
                      className="inline-flex cursor-pointer items-center gap-1.5 rounded-md border border-stone-200 bg-white px-3 py-1.5 text-xs font-medium text-[#1C1917] hover:bg-stone-50"
                    >
                      <FileText className="h-3.5 w-3.5 text-stone-500" aria-hidden="true" />
                      <span>Check-In Receipt PDF</span>
                    </button>
                  </div>
                )}

              {stay.reservation.status === ReservationStatus.CHECKED_OUT && (
                <div className="flex flex-wrap items-center justify-between gap-4 rounded-lg border border-emerald-200 bg-emerald-50/70 p-4">
                  <div>
                    <div className="text-[11px] font-semibold uppercase tracking-wide text-emerald-800">
                      Settled &amp; Checked Out
                    </div>
                    <div className="font-mono text-sm font-semibold text-[#1C1917] tabular-nums">
                      Invoice: {stay.reservation.finalInvoiceNumber ?? 'Issued'} · Awarded{' '}
                      {stay.reservation.loyaltyPointsAwarded} Loyalty Pts
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      void downloadAuthenticatedFile(
                        `/api/reservations/${stay.reservation.id}/pdf/invoice`,
                        token,
                        `invoice-${stay.reservation.finalInvoiceNumber ?? stay.reservation.confirmationCode}.pdf`
                      )
                    }
                    className="inline-flex cursor-pointer items-center gap-1.5 rounded-md bg-[#1E3A2F] px-3 py-1.5 text-xs font-medium text-white hover:bg-[#162C23]"
                  >
                    <FileText className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Final Tax Invoice PDF</span>
                  </button>
                </div>
              )}

              {stay.reservation.status === ReservationStatus.PENDING_PAYMENT && (
                <div className="rounded-lg border border-amber-200 bg-amber-50 p-4 text-xs leading-relaxed text-amber-950">
                  <div className="font-semibold uppercase tracking-wide text-amber-900">
                    Online Payment Hold (20-Minute Window)
                  </div>
                  <p className="mt-1 tabular-nums">
                    This online booking is awaiting verified payment confirmation
                    {stay.reservation.paymentExpiresAt
                      ? ` (expires at ${stay.reservation.paymentExpiresAt
                          .replace('T', ' ')
                          .slice(0, 19)} UTC).`
                      : '.'}{' '}
                    Check-in is locked until payment settles via webhook.
                  </p>
                </div>
              )}

              {/* Lifecycle Controls */}
              {canBill &&
                (stay.reservation.status === ReservationStatus.CONFIRMED ||
                  stay.reservation.status === ReservationStatus.CHECKED_IN ||
                  stay.reservation.status === ReservationStatus.PENDING_PAYMENT) && (
                  <div className="space-y-3 rounded-lg border border-stone-200 bg-white p-4">
                    <div className="flex flex-wrap items-center gap-2">
                      {stay.reservation.status === ReservationStatus.CONFIRMED && (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() =>
                            void runAction(
                              () => api.checkInReservation(token, reservationId),
                              'Guest checked in and 6-character Portal Access Code issued.'
                            )
                          }
                          className="inline-flex cursor-pointer items-center gap-1.5 rounded-md bg-[#1E3A2F] px-3.5 py-2 text-xs font-medium text-white hover:bg-[#162C23] disabled:opacity-50"
                        >
                          <LogIn className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>Check In Guest</span>
                        </button>
                      )}

                      {stay.reservation.status === ReservationStatus.CHECKED_IN && (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() =>
                            void runAction(
                              () => api.checkOutReservation(token, reservationId),
                              'Checked out! Final Tax Invoice issued, loyalty points awarded, and access code expired.'
                            )
                          }
                          className="inline-flex cursor-pointer items-center gap-1.5 rounded-md bg-[#1C1917] px-3.5 py-2 text-xs font-medium text-white hover:bg-stone-800 disabled:opacity-50"
                        >
                          <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>Check Out</span>
                        </button>
                      )}

                      <button
                        type="button"
                        onClick={() =>
                          void downloadAuthenticatedFile(
                            `/api/reservations/${stay.reservation.id}/pdf/receipt`,
                            token,
                            `receipt-${stay.reservation.confirmationCode}.pdf`
                          )
                        }
                        className="inline-flex cursor-pointer items-center gap-1.5 rounded-md border border-stone-200 bg-white px-3 py-2 text-xs font-medium text-[#1C1917] hover:bg-stone-50"
                      >
                        <FileText className="h-3.5 w-3.5 text-stone-500" aria-hidden="true" />
                        <span>Receipt PDF</span>
                      </button>

                      <button
                        type="button"
                        disabled={busy}
                        onClick={() =>
                          void runAction(
                            () => api.cancelReservation(token, reservationId),
                            'Reservation cancelled.'
                          )
                        }
                        className="inline-flex cursor-pointer items-center gap-1.5 rounded-md border border-red-200 bg-white px-3 py-2 text-xs font-medium text-red-700 hover:bg-red-50 disabled:opacity-50"
                      >
                        <Ban className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Cancel Booking</span>
                      </button>
                    </div>

                    {rooms.length > 1 && (
                      <div className="flex flex-wrap items-center gap-2 border-t border-stone-100 pt-3">
                        <span className="text-xs font-medium text-stone-600">Move Room:</span>
                        <select
                          value={targetRoomId}
                          onChange={(e) => setTargetRoomId(e.target.value)}
                          className="rounded-md border border-stone-300 bg-white px-2.5 py-1 text-xs"
                        >
                          {rooms
                            .filter((r) => r.id !== stay.reservation.roomId)
                            .map((r) => (
                              <option key={r.id} value={r.id}>
                                Room {r.roomNumber} ({r.roomTypeCode} · {r.housekeepingStatus})
                              </option>
                            ))}
                        </select>
                        <button
                          type="button"
                          disabled={busy || !targetRoomId}
                          onClick={() =>
                            void runAction(
                              () => api.moveReservationRoom(token, reservationId, targetRoomId),
                              'Reservation moved to new room.'
                            )
                          }
                          className="inline-flex cursor-pointer items-center gap-1 rounded-md border border-stone-200 bg-white px-2.5 py-1 text-xs font-medium text-[#1C1917] hover:bg-stone-50 disabled:opacity-50"
                        >
                          <ArrowRightLeft className="h-3 w-3" aria-hidden="true" />
                          <span>Confirm Move</span>
                        </button>
                      </div>
                    )}
                  </div>
                )}

              {/* Nightly Rate Snapshot (Locked at Booking) */}
              {stay.reservation.nightlyPricing &&
                stay.reservation.nightlyPricing.nights.length > 0 && (
                  <div>
                    <div className="flex items-center justify-between">
                      <h3 className="text-sm font-semibold text-[#1C1917]">
                        Nightly Rate Snapshot
                      </h3>
                      <span className="font-mono text-[11px] text-stone-500 tabular-nums">
                        {stay.reservation.rateOverrideCents != null
                          ? `Override: ${formatCents(stay.reservation.rateOverrideCents, currency)}/nt`
                          : `${stay.reservation.nightlyPricing.nightsCount} nights · Subtotal ${formatCents(
                              stay.reservation.nightlyPricing.roomSubtotalCents,
                              currency
                            )}`}
                      </span>
                    </div>
                    <div className="mt-2 overflow-hidden rounded-lg border border-stone-200">
                      <table className="w-full border-collapse text-left text-xs">
                        <thead>
                          <tr className="border-b border-stone-200 bg-stone-50 font-medium text-stone-500">
                            <th className="px-3 py-1.5">Night</th>
                            <th className="px-3 py-1.5">Applied Adjustments</th>
                            <th className="px-3 py-1.5 text-right">Base</th>
                            <th className="px-3 py-1.5 text-right">Final</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-stone-200">
                          {stay.reservation.nightlyPricing.nights.map((n) => (
                            <tr key={n.date}>
                              <td className="px-3 py-1.5 font-mono text-[11px] text-[#1C1917] tabular-nums">
                                {n.date}
                              </td>
                              <td className="px-3 py-1.5 text-[11px] text-stone-600">
                                {stay.reservation.rateOverrideCents != null
                                  ? 'Manual Rate Override'
                                  : n.appliedModifiers.length > 0
                                  ? n.appliedModifiers
                                      .map(
                                        (m) =>
                                          `${m.name} (${m.percentageBps > 0 ? '+' : ''}${(
                                            m.percentageBps / 100
                                          )
                                            .toFixed(2)
                                            .replace(/\.00$/, '')}%)`
                                      )
                                      .join(', ')
                                  : 'Standard Base Rate'}
                              </td>
                              <td className="px-3 py-1.5 text-right font-mono text-[11px] text-stone-500 tabular-nums">
                                {formatCents(n.baseRateCents, currency)}
                              </td>
                              <td className="px-3 py-1.5 text-right font-mono text-[11px] font-semibold text-[#1C1917] tabular-nums">
                                {formatCents(n.finalRateCents, currency)}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                )}

              {/* Append-Only Folio Ledger */}
              <div>
                <h3 className="text-sm font-semibold text-[#1C1917]">
                  Itemized Folio Ledger (Append-Only)
                </h3>
                <div className="mt-2 overflow-hidden rounded-lg border border-stone-200">
                  <table className="w-full border-collapse text-left text-xs">
                    <thead>
                      <tr className="border-b border-stone-200 bg-stone-50 font-medium text-stone-500">
                        <th className="px-3 py-2">Type</th>
                        <th className="px-3 py-2">Description</th>
                        <th className="px-3 py-2 text-right">Amount</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-stone-200">
                      {stay.folioEntries.map((fe) => (
                        <tr key={fe.id}>
                          <td className="px-3 py-2 font-mono text-[11px] text-stone-600">
                            {fe.entryType}
                          </td>
                          <td className="px-3 py-2 text-[#1C1917]">
                            <div>{fe.description}</div>
                            <div className="text-[10px] text-stone-400">
                              {fe.createdAt.slice(0, 16).replace('T', ' ')} · {fe.createdByEmail}
                            </div>
                          </td>
                          <td
                            className={`px-3 py-2 text-right font-mono font-medium tabular-nums ${
                              fe.amountCents < 0 ? 'text-[#1E3A2F]' : 'text-[#1C1917]'
                            }`}
                          >
                            {fe.amountCents < 0
                              ? `-${formatCents(Math.abs(fe.amountCents), currency)}`
                              : formatCents(fe.amountCents, currency)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                    <tfoot className="border-t border-stone-200 bg-stone-50 font-mono text-xs tabular-nums">
                      <tr>
                        <td colSpan={2} className="px-3 py-2 text-right text-stone-600">
                          Charges ({formatCents(stay.summary.chargesCents, currency)}) + Tax (
                          {formatCents(stay.summary.taxCents, currency)}) − Credits (
                          {formatCents(stay.summary.paymentsAndCreditsCents, currency)})
                        </td>
                        <td className="px-3 py-2 text-right font-bold text-[#1C1917]">
                          {formatCents(stay.summary.balanceDueCents, currency)}
                        </td>
                      </tr>
                    </tfoot>
                  </table>
                </div>
              </div>

              {/* Financial Settlement & Posting Forms */}
              {canBill &&
                stay.reservation.status !== ReservationStatus.CANCELLED &&
                stay.reservation.status !== ReservationStatus.EXPIRED && (
                <div className="grid grid-cols-1 gap-4">
                  {/* Counter Payment */}
                  <form
                    onSubmit={handleCounterPayment}
                    noValidate
                    className="rounded-lg border border-stone-200 bg-white p-4 space-y-3"
                  >
                    <div className="flex items-center justify-between">
                      <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#1C1917]">
                        <CreditCard className="h-3.5 w-3.5 text-stone-500" aria-hidden="true" />
                        <span>Record Counter Payment</span>
                      </span>
                      {stay.summary.balanceDueCents > 0 && (
                        <button
                          type="button"
                          onClick={() => {
                            setPayAmountInput(centsToMajorInput(stay.summary.balanceDueCents));
                            clearFieldError('payAmount');
                          }}
                          className="cursor-pointer font-mono text-[11px] font-medium text-[#1E3A2F] underline"
                        >
                          Fill Balance ({formatCents(stay.summary.balanceDueCents, currency)})
                        </button>
                      )}
                    </div>
                    <div className="grid grid-cols-1 items-start gap-2 sm:grid-cols-3">
                      <div>
                        <input
                          id="drawer-pay-amount"
                          type="text"
                          inputMode="decimal"
                          aria-label={`Payment amount in ${currency}`}
                          aria-invalid={Boolean(fieldErrors.payAmount)}
                          aria-describedby={fieldErrors.payAmount ? 'drawer-pay-amount-error' : undefined}
                          value={payAmountInput}
                          onChange={(e) => {
                            setPayAmountInput(e.target.value);
                            clearFieldError('payAmount');
                          }}
                          onBlur={() => {
                            const res = validateMoneyInput(payAmountInput, {
                              label: 'Payment amount',
                              minCents: 1,
                              maxCents: 100_000_000,
                            });
                            setFieldErrors((prev) => ({
                              ...prev,
                              payAmount: res.valid ? undefined : res.error,
                            }));
                          }}
                          placeholder={`Amount (${currency})`}
                          className={`w-full rounded-md border px-2.5 py-1.5 font-mono text-xs tabular-nums ${fieldInputBorderClass(
                            Boolean(fieldErrors.payAmount)
                          )}`}
                        />
                        <FieldError id="drawer-pay-amount-error" error={fieldErrors.payAmount} />
                      </div>
                      <select
                        value={payMethod}
                        onChange={(e) =>
                          setPayMethod(
                            e.target.value as
                              | PaymentMethod.CASH
                              | PaymentMethod.EFTPOS
                              | PaymentMethod.BANK_TRANSFER
                          )
                        }
                        className="rounded-md border border-stone-300 bg-white px-2.5 py-1.5 text-xs"
                      >
                        <option value={PaymentMethod.EFTPOS}>EFTPOS</option>
                        <option value={PaymentMethod.CASH}>Cash</option>
                        <option value={PaymentMethod.BANK_TRANSFER}>Bank Transfer</option>
                      </select>
                      <input
                        type="text"
                        value={payNote}
                        onChange={(e) => setPayNote(e.target.value)}
                        placeholder="Receipt / Terminal ref"
                        className="rounded-md border border-stone-300 px-2.5 py-1.5 text-xs"
                      />
                    </div>
                    <div className="flex items-center justify-between">
                      <span className="font-mono text-[11px] text-stone-500 tabular-nums">
                        Collecting{' '}
                        {(() => {
                          const previewRes = validateMoneyInput(payAmountInput, { minCents: 0 });
                          return previewRes.valid
                            ? formatCents(previewRes.value, currency)
                            : formatCents(0, currency);
                        })()}
                      </span>
                      <button
                        type="submit"
                        disabled={busy}
                        className="cursor-pointer rounded-md bg-[#1C1917] px-3 py-1.5 text-xs font-medium text-white hover:bg-stone-800 disabled:opacity-50"
                      >
                        Post Payment
                      </button>
                    </div>
                  </form>

                  {/* Post Activity Charge */}
                  {activities.length > 0 && (
                    <form
                      onSubmit={handleAddActivity}
                      noValidate
                      className="rounded-lg border border-stone-200 bg-white p-4 space-y-3"
                    >
                      <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#1C1917]">
                        <Plus className="h-3.5 w-3.5 text-stone-500" aria-hidden="true" />
                        <span>Post Concierge Activity to Folio</span>
                      </div>
                      <div className="flex flex-wrap items-start gap-2">
                        <select
                          value={actId}
                          onChange={(e) => setActId(e.target.value)}
                          className="min-w-0 flex-1 rounded-md border border-stone-300 bg-white px-2.5 py-1.5 text-xs"
                        >
                          {activities.map((a) => (
                            <option key={a.id} value={a.id}>
                              {a.name} ({formatCents(a.priceCents, currency)})
                            </option>
                          ))}
                        </select>
                        <div className="w-24">
                          <input
                            id="drawer-act-qty"
                            type="text"
                            inputMode="numeric"
                            aria-label="Activity quantity"
                            aria-invalid={Boolean(fieldErrors.actQty)}
                            aria-describedby={fieldErrors.actQty ? 'drawer-act-qty-error' : undefined}
                            value={actQtyInput}
                            onChange={(e) => {
                              setActQtyInput(e.target.value);
                              clearFieldError('actQty');
                            }}
                            onBlur={() => {
                              const res = validateIntegerInput(actQtyInput, {
                                label: 'Quantity',
                                min: 1,
                                max: 20,
                              });
                              setFieldErrors((prev) => ({
                                ...prev,
                                actQty: res.valid ? undefined : res.error,
                              }));
                            }}
                            className={`w-full rounded-md border px-2 py-1.5 font-mono text-xs tabular-nums ${fieldInputBorderClass(
                              Boolean(fieldErrors.actQty)
                            )}`}
                          />
                          <FieldError id="drawer-act-qty-error" error={fieldErrors.actQty} />
                        </div>
                        <button
                          type="submit"
                          disabled={busy}
                          className="cursor-pointer rounded-md border border-stone-200 bg-white px-3 py-1.5 text-xs font-medium text-[#1C1917] hover:bg-stone-50"
                        >
                          Add Charge
                        </button>
                      </div>
                    </form>
                  )}

                  {/* Loyalty Points Redemption */}
                  {loyaltyConfig.loyaltyEnabled && (stay.reservation.guestLoyaltyPoints ?? 0) > 0 && (
                    <form
                      onSubmit={handleRedeemLoyalty}
                      noValidate
                      className="rounded-lg border border-stone-200 bg-white p-4 space-y-2"
                    >
                      <div className="flex items-center justify-between text-xs">
                        <span className="inline-flex items-center gap-1.5 font-semibold text-[#1C1917]">
                          <Award className="h-3.5 w-3.5 text-[#9A6B3E]" aria-hidden="true" />
                          <span>Redeem Guest Loyalty Points</span>
                          {(() => {
                            const tier = matchLoyaltyTier(
                              stay.reservation.guestLoyaltyPoints ?? 0,
                              loyaltyConfig.tiers
                            );
                            if (!tier) return null;
                            return (
                              <span className="inline-flex items-center gap-1 rounded border border-stone-200 bg-stone-50 px-1.5 py-0.5 text-[10px] font-medium text-stone-700">
                                <span
                                  className="h-2 w-2 rounded-sm"
                                  style={{ backgroundColor: tier.badgeColor }}
                                />
                                {tier.name}
                              </span>
                            );
                          })()}
                        </span>
                        <span className="font-mono text-stone-600 tabular-nums">
                          Available: {stay.reservation.guestLoyaltyPoints} pts
                        </span>
                      </div>
                      <div className="flex items-start gap-2">
                        <div className="w-36">
                          <input
                            id="drawer-redeem-pts"
                            type="text"
                            inputMode="numeric"
                            aria-label="Loyalty points to redeem"
                            aria-invalid={Boolean(fieldErrors.redeemPts)}
                            aria-describedby={
                              fieldErrors.redeemPts ? 'drawer-redeem-pts-error' : undefined
                            }
                            value={redeemPtsInput}
                            onChange={(e) => {
                              setRedeemPtsInput(e.target.value);
                              clearFieldError('redeemPts');
                            }}
                            onBlur={() => {
                              const res = validateIntegerInput(redeemPtsInput, {
                                label: 'Points to redeem',
                                min: 1,
                                max: Math.max(1, stay.reservation.guestLoyaltyPoints ?? 0),
                              });
                              setFieldErrors((prev) => ({
                                ...prev,
                                redeemPts: res.valid ? undefined : res.error,
                              }));
                            }}
                            className={`w-full rounded-md border px-2.5 py-1.5 font-mono text-xs tabular-nums ${fieldInputBorderClass(
                              Boolean(fieldErrors.redeemPts)
                            )}`}
                          />
                          <FieldError id="drawer-redeem-pts-error" error={fieldErrors.redeemPts} />
                        </div>
                        <button
                          type="submit"
                          disabled={busy}
                          className="cursor-pointer rounded-md border border-stone-200 bg-white px-3 py-1.5 text-xs font-medium text-[#1C1917] hover:bg-stone-50"
                        >
                          Apply (
                          {formatCents(
                            Math.max(0, safeParseIntOrZero(redeemPtsInput)) *
                              loyaltyConfig.loyaltyRedemptionCentsPerPoint,
                            currency
                          )}
                          )
                        </button>
                      </div>
                    </form>
                  )}

                  {/* Void / Credit Note (Manager & Admin Only) */}
                  {canVoidCredit && (
                    <form
                      onSubmit={handleVoidOrCredit}
                      noValidate
                      className="rounded-lg border border-stone-200 bg-stone-50/60 p-4 space-y-3"
                    >
                      <div className="text-xs font-semibold text-[#1C1917]">
                        Post Credit Note or Void Entry (Manager / Admin Only)
                      </div>
                      <div className="grid grid-cols-1 items-start gap-2 sm:grid-cols-3">
                        <select
                          value={adjMode}
                          onChange={(e) => setAdjMode(e.target.value as 'CREDIT_NOTE' | 'VOID')}
                          className="rounded-md border border-stone-300 bg-white px-2.5 py-1.5 text-xs"
                        >
                          <option value="CREDIT_NOTE">Credit Note</option>
                          <option value="VOID">Void Entry</option>
                        </select>
                        <div>
                          <input
                            id="drawer-adj-amount"
                            type="text"
                            inputMode="decimal"
                            aria-label={`Adjustment amount in ${currency}`}
                            aria-invalid={Boolean(fieldErrors.adjAmount)}
                            aria-describedby={
                              fieldErrors.adjAmount ? 'drawer-adj-amount-error' : undefined
                            }
                            value={adjAmountInput}
                            onChange={(e) => {
                              setAdjAmountInput(e.target.value);
                              clearFieldError('adjAmount');
                            }}
                            onBlur={() => {
                              const res = validateMoneyInput(adjAmountInput, {
                                label: 'Adjustment amount',
                                minCents: 1,
                                maxCents: 100_000_000,
                              });
                              setFieldErrors((prev) => ({
                                ...prev,
                                adjAmount: res.valid ? undefined : res.error,
                              }));
                            }}
                            placeholder={`Amount (${currency})`}
                            className={`w-full rounded-md border bg-white px-2.5 py-1.5 font-mono text-xs tabular-nums ${fieldInputBorderClass(
                              Boolean(fieldErrors.adjAmount)
                            )}`}
                          />
                          <FieldError id="drawer-adj-amount-error" error={fieldErrors.adjAmount} />
                        </div>
                        <div>
                          <input
                            id="drawer-adj-reason"
                            type="text"
                            aria-label="Audit reason"
                            aria-invalid={Boolean(fieldErrors.adjReason)}
                            aria-describedby={
                              fieldErrors.adjReason ? 'drawer-adj-reason-error' : undefined
                            }
                            value={adjReason}
                            onChange={(e) => {
                              setAdjReason(e.target.value);
                              clearFieldError('adjReason');
                            }}
                            onBlur={() => {
                              const res = validateRequiredTextInput(adjReason, {
                                label: 'Audit reason',
                                minLength: 3,
                              });
                              setFieldErrors((prev) => ({
                                ...prev,
                                adjReason: res.valid ? undefined : res.error,
                              }));
                            }}
                            placeholder="Audit reason (required)"
                            className={`w-full rounded-md border bg-white px-2.5 py-1.5 text-xs ${fieldInputBorderClass(
                              Boolean(fieldErrors.adjReason)
                            )}`}
                          />
                          <FieldError id="drawer-adj-reason-error" error={fieldErrors.adjReason} />
                        </div>
                      </div>
                      <div className="flex justify-end">
                        <button
                          type="submit"
                          disabled={busy}
                          className="cursor-pointer rounded-md border border-stone-300 bg-white px-3 py-1.5 text-xs font-medium text-[#1C1917] hover:bg-stone-100"
                        >
                          Record Adjustment
                        </button>
                      </div>
                    </form>
                  )}
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
