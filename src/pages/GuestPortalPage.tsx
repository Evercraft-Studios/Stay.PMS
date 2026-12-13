import { useCallback, useEffect, useState, type FormEvent } from 'react';
import {
  Award,
  BedDouble,
  Calendar,
  CheckCircle2,
  Clock,
  CreditCard,
  Download,
  ExternalLink,
  KeyRound,
  LogOut,
  Mail,
  MapPin,
  Phone,
  RefreshCw,
  ShieldCheck,
  Sparkles,
} from 'lucide-react';
import {
  api,
  ApiError,
  downloadAuthenticatedFile,
  type GuestActivityBookingResponse,
} from '../lib/api.ts';
import {
  calculateTaxCents,
  countNights,
  formatCents,
  getLoyaltyTierName,
  matchLoyaltyTier,
} from '../shared/money.ts';
import {
  PaymentGatewayProvider,
  type ActivityRecord,
  type AppRoute,
  type GuestPortalBranding,
  type GuestSessionInfo,
  type PublicLegalConfig,
  type SlotAvailability,
} from '../shared/types.ts';
import { CaptchaWidget } from '../components/CaptchaWidget.tsx';
import { FieldError, fieldInputBorderClass } from '../components/FieldError.tsx';
import { LegalConsentCheckbox } from '../components/LegalConsentCheckbox.tsx';
import { SiteFooter } from '../components/SiteFooter.tsx';
import {
  safeParseIntOrZero,
  validateIntegerInput,
  validateRequiredTextInput,
} from '../shared/form-validation.ts';

interface GuestPortalPageProps {
  branding: GuestPortalBranding;
  brandingLoaded: boolean;
  legalConfig: PublicLegalConfig | null;
  onNavigate: (route: AppRoute) => void;
}

export function GuestPortalPage({
  branding,
  brandingLoaded,
  legalConfig,
  onNavigate,
}: GuestPortalPageProps) {
  const [guestSession, setGuestSession] = useState<GuestSessionInfo | null>(null);
  const [activities, setActivities] = useState<ActivityRecord[]>([]);

  // 100% Local Check-In Code Login Form
  const [roomNumber, setRoomNumber] = useState('');
  const [accessCode, setAccessCode] = useState('');
  const [signingIn, setSigningIn] = useState(false);

  // Banner / Notice State
  const [banner, setBanner] = useState<{
    type: 'success' | 'info' | 'warning' | 'error';
    text: string;
  } | null>(null);

  // Activity Booking State
  const [selectedActivity, setSelectedActivity] = useState<ActivityRecord | null>(null);
  const [slotDate, setSlotDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [slots, setSlots] = useState<SlotAvailability[]>([]);
  const [loadingSlots, setLoadingSlots] = useState(false);
  const [selectedSlotTime, setSelectedSlotTime] = useState<string>('');
  const [quantityInput, setQuantityInput] = useState<string>('1');
  const [loginErrors, setLoginErrors] = useState<
    Partial<Record<'roomNumber' | 'accessCode', string>>
  >({});
  const [activityErrors, setActivityErrors] = useState<Partial<Record<'quantity', string>>>({});
  const [bookingBusy, setBookingBusy] = useState(false);
  const [payingBalance, setPayingBalance] = useState(false);
  const [downloadingPdf, setDownloadingPdf] = useState<'receipt' | 'invoice' | null>(null);

  // Bot protection tokens per action (auto-reset on error)
  const [loginCaptchaToken, setLoginCaptchaToken] = useState<string | null>(null);
  const [loginCaptchaRequired, setLoginCaptchaRequired] = useState(false);
  const [loginCaptchaResetKey, setLoginCaptchaResetKey] = useState(0);
  const [activityCaptchaToken, setActivityCaptchaToken] = useState<string | null>(null);
  const [activityCaptchaRequired, setActivityCaptchaRequired] = useState(false);
  const [activityCaptchaResetKey, setActivityCaptchaResetKey] = useState(0);
  const [payCaptchaToken, setPayCaptchaToken] = useState<string | null>(null);
  const [payCaptchaRequired, setPayCaptchaRequired] = useState(false);
  const [payCaptchaResetKey, setPayCaptchaResetKey] = useState(0);

  // Conditional Legal & Compliance consent checkboxes
  const [loginConsentAccepted, setLoginConsentAccepted] = useState(false);
  const [activityConsentAccepted, setActivityConsentAccepted] = useState(false);
  const [payConsentAccepted, setPayConsentAccepted] = useState(false);
  const consentRequired = Boolean(legalConfig?.consentRequired);

  const loadPublicActivities = useCallback(async () => {
    try {
      const res = await api.guestListActivities();
      setActivities(res.activities);
    } catch {
      // Ignore silent activity fetch failure on initial render
    }
  }, []);

  useEffect(() => {
    void loadPublicActivities();

    const params = new URLSearchParams(window.location.search);
    const paymentStatus = params.get('payment');

    if (paymentStatus === 'success') {
      setBanner({
        type: 'info',
        text: 'Checkout session completed. Your folio updates automatically once payment verification settles.',
      });
      window.history.replaceState({}, '', '/');
    } else if (paymentStatus === 'cancelled') {
      setBanner({
        type: 'warning',
        text: 'Online checkout was cancelled. Any reserved activities remain posted to your room folio.',
      });
      window.history.replaceState({}, '', '/');
    }
  }, [loadPublicActivities]);

  const refreshStay = useCallback(async () => {
    if (!guestSession) return;
    try {
      const updated = await api.guestGetMe(guestSession.token);
      setGuestSession(updated);
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        setGuestSession(null);
        setBanner({ type: 'warning', text: err.message });
      }
    }
  }, [guestSession]);

  useEffect(() => {
    if (!selectedActivity) {
      setSlots([]);
      setSelectedSlotTime('');
      return;
    }
    let active = true;
    setLoadingSlots(true);
    api
      .guestGetActivityAvailability(selectedActivity.id, slotDate)
      .then((res) => {
        if (!active) return;
        setSlots(res.slots);
        const firstAvailable = res.slots.find((s) => s.remaining > 0);
        setSelectedSlotTime(firstAvailable ? firstAvailable.slotTime : '');
      })
      .catch((err) => {
        if (!active) return;
        setBanner({
          type: 'error',
          text: err instanceof ApiError ? err.message : 'Unable to check slot availability',
        });
      })
      .finally(() => {
        if (active) setLoadingSlots(false);
      });
    return () => {
      active = false;
    };
  }, [selectedActivity, slotDate]);

  async function handleCheckInCodeSubmit(e: FormEvent) {
    e.preventDefault();
    const roomRes = validateRequiredTextInput(roomNumber, { label: 'Room number' });
    const codeRes = validateRequiredTextInput(accessCode, {
      label: 'Check-In access code',
      exactLength: 6,
    });
    if (!roomRes.valid || !codeRes.valid) {
      setLoginErrors({
        roomNumber: roomRes.valid ? undefined : roomRes.error,
        accessCode: codeRes.valid ? undefined : codeRes.error,
      });
      return;
    }
    setLoginErrors({});
    if (consentRequired && !loginConsentAccepted) {
      setBanner({
        type: 'error',
        text: 'Please accept the Terms of Service and Privacy Policy before continuing.',
      });
      return;
    }
    if (loginCaptchaRequired && !loginCaptchaToken) {
      setBanner({
        type: 'error',
        text: 'Please complete the human verification check before signing in.',
      });
      return;
    }
    setBanner(null);
    setSigningIn(true);
    try {
      const session = await api.guestLoginWithCode({
        roomNumber: roomRes.value,
        accessCode: codeRes.value.toUpperCase(),
        ...(loginCaptchaToken ? { captchaToken: loginCaptchaToken } : {}),
        ...(consentRequired ? { legalConsentAccepted: loginConsentAccepted } : {}),
      });
      setGuestSession(session);
      setRoomNumber('');
      setAccessCode('');
      setLoginErrors({});
      setLoginConsentAccepted(false);
      setLoginCaptchaToken(null);
      setLoginCaptchaResetKey((k) => k + 1);
      if (session.stay) {
        setSlotDate(new Date().toISOString().slice(0, 10));
      }
    } catch (err) {
      setLoginCaptchaToken(null);
      setLoginCaptchaResetKey((k) => k + 1);
      setBanner({
        type: 'error',
        text:
          err instanceof ApiError
            ? err.message
            : 'Unable to verify Room Number and Check-In Code.',
      });
    } finally {
      setSigningIn(false);
    }
  }

  async function handleGuestSignOut() {
    if (guestSession) {
      try {
        await api.guestLogout(guestSession.token);
      } catch {
        // Ignore logout errors
      }
    }
    setGuestSession(null);
    setSelectedActivity(null);
    setBanner(null);
  }

  async function handleBookActivity(payNowOnline: boolean) {
    if (!guestSession || !selectedActivity || !selectedSlotTime) return;
    const activeSlotRemaining =
      slots.find((s) => s.slotTime === selectedSlotTime)?.remaining ?? 0;
    const maxAllowed = Math.max(1, activeSlotRemaining || selectedActivity.maxCapacityPerSlot);
    const qtyRes = validateIntegerInput(quantityInput, {
      label: 'Number of guests',
      min: 1,
      max: maxAllowed,
    });
    if (!qtyRes.valid) {
      setActivityErrors({ quantity: qtyRes.error });
      return;
    }
    setActivityErrors({});
    if (consentRequired && !activityConsentAccepted) {
      setBanner({
        type: 'error',
        text: 'Please accept the Terms of Service and Privacy Policy before confirming your booking.',
      });
      return;
    }
    if (activityCaptchaRequired && !activityCaptchaToken) {
      setBanner({
        type: 'error',
        text: 'Please complete the human verification check before reserving.',
      });
      return;
    }
    setBookingBusy(true);
    setBanner(null);
    try {
      const result: GuestActivityBookingResponse = await api.guestBookActivity(
        guestSession.token,
        {
          activityId: selectedActivity.id,
          slotDate,
          slotTime: selectedSlotTime,
          quantity: qtyRes.value,
          payNowOnline,
          ...(activityCaptchaToken ? { captchaToken: activityCaptchaToken } : {}),
          ...(consentRequired ? { legalConsentAccepted: activityConsentAccepted } : {}),
        }
      );

      setGuestSession((prev) => (prev ? { ...prev, stay: result.stay } : prev));
      setSelectedActivity(null);
      setActivityConsentAccepted(false);
      setActivityCaptchaToken(null);
      setActivityCaptchaResetKey((k) => k + 1);

      if (result.routing === 'HOSTED_CHECKOUT' && result.checkoutUrl) {
        setBanner({
          type: 'info',
          text: 'Redirecting to secure online checkout for your reservation.',
        });
        window.location.assign(result.checkoutUrl);
        return;
      }

      if (result.routing === 'PAY_AT_COUNTER') {
        setBanner({
          type: 'warning',
          text:
            result.routingReason ||
            'Online payment limit exceeded; activity reserved and routed to Front Desk settlement.',
        });
      } else {
        setBanner({
          type: 'success',
          text: `${selectedActivity.name} (${qtyRes.value}x on ${slotDate} at ${selectedSlotTime}) added to your folio.`,
        });
      }
    } catch (err) {
      setActivityCaptchaToken(null);
      setActivityCaptchaResetKey((k) => k + 1);
      setBanner({
        type: 'error',
        text: err instanceof ApiError ? err.message : 'Unable to complete activity booking.',
      });
    } finally {
      setBookingBusy(false);
    }
  }

  async function handlePayBalanceOnline() {
    if (!guestSession) return;
    if (consentRequired && !payConsentAccepted) {
      setBanner({
        type: 'error',
        text: 'Please accept the Terms of Service and Privacy Policy before proceeding to payment.',
      });
      return;
    }
    if (payCaptchaRequired && !payCaptchaToken) {
      setBanner({
        type: 'error',
        text: 'Please complete the human verification check before paying online.',
      });
      return;
    }
    setPayingBalance(true);
    setBanner(null);
    try {
      const res = await api.guestPayBalance(
        guestSession.token,
        payCaptchaToken ?? undefined,
        consentRequired ? payConsentAccepted : undefined
      );
      setPayConsentAccepted(false);
      setPayCaptchaToken(null);
      setPayCaptchaResetKey((k) => k + 1);
      if (res.routing === 'HOSTED_CHECKOUT' && res.checkoutUrl) {
        window.location.assign(res.checkoutUrl);
        return;
      }
      if (res.routing === 'SETTLED') {
        setBanner({ type: 'success', text: res.routingReason || 'Folio balance is already $0.00.' });
      } else {
        setBanner({
          type: 'warning',
          text:
            res.routingReason ||
            'This folio balance exceeds the online payment threshold and must be settled at the Front Desk counter.',
        });
      }
    } catch (err) {
      setPayCaptchaToken(null);
      setPayCaptchaResetKey((k) => k + 1);
      setBanner({
        type: 'error',
        text: err instanceof ApiError ? err.message : 'Unable to start online payment.',
      });
    } finally {
      setPayingBalance(false);
    }
  }

  async function handleDownloadPdf(kind: 'receipt' | 'invoice') {
    if (!guestSession || !guestSession.stay) return;
    setDownloadingPdf(kind);
    try {
      const conf = guestSession.stay.reservation.confirmationCode;
      const inv = guestSession.stay.reservation.finalInvoiceNumber ?? conf;
      await downloadAuthenticatedFile(
        kind === 'receipt' ? '/api/guest/pdf/receipt' : '/api/guest/pdf/invoice',
        guestSession.token,
        kind === 'receipt' ? `receipt-${conf}.pdf` : `invoice-${inv}.pdf`
      );
    } catch (err) {
      setBanner({
        type: 'error',
        text: err instanceof ApiError ? err.message : 'Unable to download PDF document.',
      });
    } finally {
      setDownloadingPdf(null);
    }
  }

  const showLoyaltyLink = branding.loyaltyEnabled && branding.workosConfigured;
  const formattedAddress = [branding.address, branding.city, branding.country]
    .map((part) => part.trim())
    .filter(Boolean)
    .join(', ');

  if (!brandingLoaded && !guestSession) {
    return <main className="min-h-screen bg-[#FAF9F6]" aria-busy="true" />;
  }

  // ---------------------------------------------------------------------------
  // AUTHENTICATED GUEST STAY DASHBOARD
  // ---------------------------------------------------------------------------
  if (guestSession && guestSession.stay) {
    const stay = guestSession.stay;
    const res = stay.reservation;
    const currency = guestSession.currency || branding.currency;
    const nights = countNights(res.checkInDate, res.checkOutDate);
    const guestPts = res.guestLoyaltyPoints ?? 0;
    const matchedTier = matchLoyaltyTier(guestPts, guestSession.loyaltyConfig.tiers);
    const tierName = getLoyaltyTierName(guestPts, guestSession.loyaltyConfig.tiers);
    const tierPerks = matchedTier?.benefits ?? '';
    const tierMultiplierBps = matchedTier?.earnMultiplierBps ?? 100;
    const slotRemaining = slots.find((s) => s.slotTime === selectedSlotTime)?.remaining ?? 0;

    return (
      <div className="flex min-h-screen flex-col justify-between bg-[#FAF9F6] text-[#1C1917]">
        <main className="flex-1">
        <header className="border-b border-stone-200 bg-white">
          <div className="mx-auto flex h-14 max-w-6xl items-center justify-between gap-4 px-4 sm:px-6">
            <div className="flex min-w-0 items-center gap-3">
              {branding.logoUrl && (
                <img
                  src={branding.logoUrl}
                  alt={branding.hotelName || 'Property logo'}
                  className="h-8 w-8 rounded border border-stone-200 object-cover"
                />
              )}
              {branding.hotelName && (
                <span className="truncate font-serif text-lg font-medium text-[#1C1917]">
                  {branding.hotelName}
                </span>
              )}
            </div>

            <div className="flex items-center gap-2">
              {showLoyaltyLink && (
                <button
                  type="button"
                  onClick={() => onNavigate('/loyalty')}
                  className="inline-flex cursor-pointer items-center gap-1.5 rounded-md border border-stone-200 bg-[#FAF9F6] px-3 py-1.5 text-xs font-medium text-[#9A6B3E] hover:bg-stone-100"
                >
                  <Award className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Loyalty</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => void refreshStay()}
                className="inline-flex cursor-pointer items-center gap-1.5 rounded-md border border-stone-200 bg-white px-3 py-1.5 text-xs font-medium text-stone-700 hover:bg-stone-50"
              >
                <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                <span className="hidden sm:inline">Refresh</span>
              </button>
              <button
                type="button"
                onClick={() => void handleGuestSignOut()}
                className="inline-flex cursor-pointer items-center gap-1.5 rounded-md border border-stone-200 bg-white px-3 py-1.5 text-xs font-medium text-[#1C1917] hover:bg-stone-50"
              >
                <LogOut className="h-3.5 w-3.5 text-stone-500" aria-hidden="true" />
                <span>Sign Out</span>
              </button>
            </div>
          </div>
        </header>

        <div className="mx-auto max-w-6xl space-y-8 px-4 py-8 sm:px-6 lg:py-10">
          {banner && (
            <div
              role={banner.type === 'error' ? 'alert' : 'status'}
              className={`flex items-start gap-2.5 rounded-lg border px-4 py-3 text-xs leading-relaxed ${
                banner.type === 'error'
                  ? 'border-red-200 bg-red-50 text-red-900'
                  : banner.type === 'warning'
                    ? 'border-amber-200 bg-amber-50 text-amber-900'
                    : banner.type === 'success'
                      ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
                      : 'border-stone-300 bg-white text-stone-800'
              }`}
            >
              <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              <span>{banner.text}</span>
            </div>
          )}

          {/* Stay Summary Header */}
          <div className="border-b border-stone-200 pb-6">
            <div className="flex flex-wrap items-center gap-2.5 text-xs text-[#9A6B3E]">
              {branding.hotelName && <span className="font-medium">{branding.hotelName}</span>}
              {branding.hotelName && <span aria-hidden="true">·</span>}
              <span className="font-mono uppercase tabular-nums">{res.confirmationCode}</span>
              <span aria-hidden="true">·</span>
              <span className="rounded border border-emerald-200 bg-emerald-50 px-2 py-0.5 font-medium text-emerald-800">
                {res.status.replace(/_/g, ' ')}
              </span>
            </div>
            <h1 className="mt-2 font-serif text-3xl font-medium tracking-tight text-[#1C1917] sm:text-4xl">
              Welcome, {res.guestName}
            </h1>
            <p className="mt-1.5 text-sm text-stone-600 tabular-nums">
              Room {res.roomNumber ?? res.roomId}
              {res.roomTypeName ? ` · ${res.roomTypeName}` : ''} · {res.checkInDate} to{' '}
              {res.checkOutDate} ({nights} {nights === 1 ? 'night' : 'nights'})
            </p>
          </div>

          {/* Summary Cards */}
          <div
            className={`grid grid-cols-1 gap-5 ${
              guestSession.loyaltyConfig.loyaltyEnabled ? 'md:grid-cols-3' : 'md:grid-cols-2'
            }`}
          >
            {/* Card 1: Live Folio Balance */}
            <section className="flex flex-col justify-between rounded-xl border border-stone-200 bg-white p-6">
              <div>
                <div className="flex items-center justify-between text-xs font-medium text-stone-500">
                  <span>Live Folio Balance</span>
                  <CreditCard className="h-4 w-4 text-[#9A6B3E]" aria-hidden="true" />
                </div>
                <div className="mt-2 font-serif text-3xl font-medium text-[#1C1917] tabular-nums">
                  {formatCents(stay.summary.balanceDueCents, currency)}
                </div>
                <dl className="mt-3 space-y-1 border-t border-stone-100 pt-3 text-xs text-stone-600 tabular-nums">
                  <div className="flex justify-between">
                    <dt>Room &amp; Experiences</dt>
                    <dd>{formatCents(stay.summary.chargesCents, currency)}</dd>
                  </div>
                  <div className="flex justify-between">
                    <dt>Taxes</dt>
                    <dd>{formatCents(stay.summary.taxCents, currency)}</dd>
                  </div>
                  <div className="flex justify-between">
                    <dt>Payments &amp; Credits</dt>
                    <dd className="text-emerald-800">
                      -{formatCents(stay.summary.paymentsAndCreditsCents, currency)}
                    </dd>
                  </div>
                </dl>
              </div>

              <div className="mt-5 space-y-2 border-t border-stone-100 pt-4">
                {stay.summary.balanceDueCents > 0 && (
                  <>
                    <LegalConsentCheckbox
                      id="guest-pay-legal-consent"
                      legalConfig={legalConfig}
                      checked={payConsentAccepted}
                      onChange={setPayConsentAccepted}
                    />
                    <CaptchaWidget
                      action="guestPayment"
                      resetKey={payCaptchaResetKey}
                      onTokenChange={setPayCaptchaToken}
                      onRequiredChange={setPayCaptchaRequired}
                    />
                    <button
                      type="button"
                      disabled={
                        payingBalance ||
                        (consentRequired && !payConsentAccepted) ||
                        (payCaptchaRequired && !payCaptchaToken)
                      }
                      onClick={() => void handlePayBalanceOnline()}
                      className="inline-flex w-full cursor-pointer items-center justify-center gap-2 rounded-md bg-[#1E3A2F] px-3.5 py-2 text-xs font-medium text-white hover:bg-[#162C23] disabled:opacity-60"
                    >
                      <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>
                        {payingBalance
                          ? 'Evaluating Settlement...'
                          : guestSession.paymentProvider === PaymentGatewayProvider.NONE
                            ? 'Review Counter Settlement'
                            : `Pay ${formatCents(stay.summary.balanceDueCents, currency)} Online`}
                      </span>
                    </button>
                  </>
                )}
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    disabled={downloadingPdf === 'receipt'}
                    onClick={() => void handleDownloadPdf('receipt')}
                    className="inline-flex cursor-pointer items-center justify-center gap-1.5 rounded-md border border-stone-200 bg-[#FAF9F6] px-2.5 py-1.5 text-[11px] font-medium text-stone-800 hover:bg-stone-100"
                  >
                    <Download className="h-3 w-3" aria-hidden="true" />
                    <span>Receipt PDF</span>
                  </button>
                  <button
                    type="button"
                    disabled={downloadingPdf === 'invoice'}
                    onClick={() => void handleDownloadPdf('invoice')}
                    className="inline-flex cursor-pointer items-center justify-center gap-1.5 rounded-md border border-stone-200 bg-[#FAF9F6] px-2.5 py-1.5 text-[11px] font-medium text-stone-800 hover:bg-stone-100"
                  >
                    <Download className="h-3 w-3" aria-hidden="true" />
                    <span>Tax Invoice</span>
                  </button>
                </div>
              </div>
            </section>

            {/* Card 2: Loyalty Card (only if enabled in Admin DB) */}
            {guestSession.loyaltyConfig.loyaltyEnabled && (
              <section className="flex flex-col justify-between rounded-xl border border-stone-200 bg-white p-6">
                <div>
                  <div className="flex items-center justify-between text-xs font-medium text-stone-500">
                    <span>Loyalty Balance</span>
                    <Award className="h-4 w-4 text-[#9A6B3E]" aria-hidden="true" />
                  </div>
                  <div className="mt-2 flex items-baseline gap-2.5">
                    <span className="font-serif text-3xl font-medium text-[#1C1917] tabular-nums">
                      {guestPts.toLocaleString()}
                    </span>
                    <span className="text-xs text-stone-500">pts</span>
                  </div>
                  <div className="mt-2 flex flex-wrap items-center gap-2 text-xs">
                    {matchedTier ? (
                      <span
                        className="inline-flex items-center gap-1.5 rounded border px-2.5 py-0.5 font-medium"
                        style={{
                          borderColor: `${matchedTier.badgeColor}40`,
                          color: matchedTier.badgeColor,
                          backgroundColor: '#FAF9F6',
                        }}
                      >
                        <span
                          className="inline-block h-2 w-2 rounded-sm"
                          style={{ backgroundColor: matchedTier.badgeColor }}
                          aria-hidden="true"
                        />
                        <span>{tierName}</span>
                      </span>
                    ) : (
                      <span className="font-medium text-stone-700">{tierName}</span>
                    )}
                    {tierMultiplierBps !== 100 && (
                      <span className="font-mono text-[11px] text-stone-500 tabular-nums">
                        {(tierMultiplierBps / 100).toFixed(2)}x earn
                      </span>
                    )}
                  </div>
                  {tierPerks && (
                    <p className="mt-3 text-xs leading-relaxed text-stone-600">{tierPerks}</p>
                  )}
                </div>

                <div className="mt-5 border-t border-stone-100 pt-3 text-[11px] text-stone-500 tabular-nums">
                  Earn {guestSession.loyaltyConfig.loyaltyPointsPerDollar} pts per 1 {currency}{' '}
                  settled
                </div>
              </section>
            )}

            {/* Card 3: Stay Logistics & DB Property Details */}
            <section className="flex flex-col justify-between rounded-xl border border-stone-200 bg-white p-6">
              <div className="space-y-3">
                <div className="flex items-center justify-between text-xs font-medium text-stone-500">
                  <span>Stay Details</span>
                  <KeyRound className="h-4 w-4 text-[#1E3A2F]" aria-hidden="true" />
                </div>
                {res.accessCode && (
                  <div>
                    <div className="text-[11px] text-stone-500">Active Check-In Code</div>
                    <div className="mt-0.5 font-mono text-xl font-semibold tracking-widest text-[#1E3A2F] tabular-nums">
                      {res.accessCode}
                    </div>
                  </div>
                )}
                <div className="space-y-1.5 text-xs text-stone-600">
                  {(branding.checkInTime || branding.checkOutTime) && (
                    <div className="flex items-center gap-2 tabular-nums">
                      <Clock className="h-3.5 w-3.5 text-stone-400" aria-hidden="true" />
                      <span>
                        {branding.checkInTime ? `Check-in ${branding.checkInTime}` : ''}
                        {branding.checkInTime && branding.checkOutTime ? ' · ' : ''}
                        {branding.checkOutTime ? `Check-out ${branding.checkOutTime}` : ''}
                      </span>
                    </div>
                  )}
                  {formattedAddress && (
                    <div className="flex items-center gap-2">
                      <MapPin className="h-3.5 w-3.5 text-stone-400" aria-hidden="true" />
                      <span>{formattedAddress}</span>
                    </div>
                  )}
                  {branding.phone && (
                    <div className="flex items-center gap-2 tabular-nums">
                      <Phone className="h-3.5 w-3.5 text-stone-400" aria-hidden="true" />
                      <span>{branding.phone}</span>
                    </div>
                  )}
                  {branding.contactEmail && (
                    <div className="flex items-center gap-2">
                      <Mail className="h-3.5 w-3.5 text-stone-400" aria-hidden="true" />
                      <span>{branding.contactEmail}</span>
                    </div>
                  )}
                </div>
              </div>

              <div className="mt-5 border-t border-stone-100 pt-3 text-[11px] text-stone-500 tabular-nums">
                Online settlement:{' '}
                {guestSession.paymentProvider === PaymentGatewayProvider.NONE
                  ? 'Front Desk Counter Only'
                  : `Up to ${formatCents(guestSession.onlinePaymentLimitCents, currency)} (${guestSession.onlinePaymentLimitScope === 'PER_STAY_TOTAL' ? 'per stay' : 'per transaction'})`}
              </div>
            </section>
          </div>

          {/* DB Activities Catalog */}
          {activities.length > 0 && (
            <section className="space-y-4">
              <div className="flex flex-wrap items-end justify-between gap-2 border-b border-stone-200 pb-3">
                <h2 className="font-serif text-2xl font-medium text-[#1C1917]">
                  Activities &amp; Services
                </h2>
                <span className="text-xs text-stone-500">Real-time slot capacity</span>
              </div>

              <div className="grid grid-cols-1 gap-5 md:grid-cols-2 lg:grid-cols-3">
                {activities.map((act) => {
                  const isSelected = selectedActivity?.id === act.id;
                  return (
                    <article
                      key={act.id}
                      className={`flex flex-col justify-between overflow-hidden rounded-xl border bg-white transition-colors ${
                        isSelected ? 'border-[#1E3A2F]' : 'border-stone-200'
                      }`}
                    >
                      <div>
                        {act.imageUrl ? (
                          <img
                            src={act.imageUrl}
                            alt={act.name}
                            className="h-44 w-full border-b border-stone-100 object-cover"
                          />
                        ) : (
                          <div className="flex h-32 w-full items-center justify-center border-b border-stone-100 bg-[#FAF9F6]">
                            <Sparkles className="h-5 w-5 text-[#9A6B3E]/70" aria-hidden="true" />
                          </div>
                        )}
                        <div className="p-5">
                          <div className="flex items-center justify-between gap-2 text-[11px] font-medium uppercase tracking-wider text-[#9A6B3E]">
                            <span>{act.category}</span>
                            <span className="font-mono text-stone-500 tabular-nums">
                              {act.durationMinutes} min · max {act.maxCapacityPerSlot}
                            </span>
                          </div>
                          <h3 className="mt-1.5 font-serif text-lg font-medium text-[#1C1917]">
                            {act.name}
                          </h3>
                          {act.description && (
                            <p className="mt-1.5 text-xs leading-relaxed text-stone-600">
                              {act.description}
                            </p>
                          )}
                        </div>
                      </div>

                      <div className="flex items-center justify-between border-t border-stone-100 px-5 py-3.5">
                        <span className="font-mono text-sm font-semibold text-[#1C1917] tabular-nums">
                          {formatCents(act.priceCents, currency)}
                          <span className="text-[11px] font-normal text-stone-500"> / guest</span>
                        </span>
                        <button
                          type="button"
                          onClick={() => {
                            setSelectedActivity(isSelected ? null : act);
                            setQuantityInput('1');
                            setActivityErrors({});
                            setActivityCaptchaToken(null);
                            setActivityCaptchaResetKey((k) => k + 1);
                          }}
                          className={`cursor-pointer rounded-md px-3 py-1.5 text-xs font-medium transition-colors ${
                            isSelected
                              ? 'border border-stone-300 bg-stone-100 text-stone-800'
                              : 'bg-[#1E3A2F] text-white hover:bg-[#162C23]'
                          }`}
                        >
                          {isSelected ? 'Close' : 'Select Slot'}
                        </button>
                      </div>
                    </article>
                  );
                })}
              </div>

              {selectedActivity && (
                <div className="rounded-xl border border-[#1E3A2F]/40 bg-white p-6">
                  <div className="flex flex-wrap items-start justify-between gap-4 border-b border-stone-200 pb-4">
                    <div>
                      <div className="text-xs font-medium text-[#9A6B3E]">Reserve Slot</div>
                      <h3 className="mt-0.5 font-serif text-xl font-medium text-[#1C1917]">
                        {selectedActivity.name}
                      </h3>
                    </div>
                    <div className="font-mono text-sm font-semibold text-[#1C1917] tabular-nums">
                      {formatCents(selectedActivity.priceCents, currency)} per guest
                    </div>
                  </div>

                  <div className="mt-5 grid grid-cols-1 gap-5 md:grid-cols-3">
                    <div>
                      <label
                        htmlFor="guest-slot-date"
                        className="block text-xs font-medium text-stone-700"
                      >
                        Preferred Date
                      </label>
                      <input
                        id="guest-slot-date"
                        type="date"
                        value={slotDate}
                        min={res.checkInDate}
                        max={res.checkOutDate}
                        onChange={(e) => setSlotDate(e.target.value)}
                        className="mt-1 block w-full rounded-md border border-stone-300 bg-white px-3 py-2 text-sm tabular-nums text-[#1C1917] focus:border-[#1E3A2F] focus:outline-none"
                      />
                    </div>

                    <div>
                      <label
                        htmlFor="guest-slot-qty"
                        className="block text-xs font-medium text-stone-700"
                      >
                        Number of Guests
                      </label>
                      <input
                        id="guest-slot-qty"
                        type="text"
                        inputMode="numeric"
                        aria-invalid={Boolean(activityErrors.quantity)}
                        aria-describedby={
                          activityErrors.quantity ? 'guest-slot-qty-error' : undefined
                        }
                        value={quantityInput}
                        onChange={(e) => {
                          setQuantityInput(e.target.value);
                          if (activityErrors.quantity) {
                            setActivityErrors({});
                          }
                        }}
                        onBlur={() => {
                          const maxAllowed = Math.max(
                            1,
                            slotRemaining || selectedActivity.maxCapacityPerSlot
                          );
                          const res = validateIntegerInput(quantityInput, {
                            label: 'Number of guests',
                            min: 1,
                            max: maxAllowed,
                          });
                          setActivityErrors({
                            quantity: res.valid ? undefined : res.error,
                          });
                        }}
                        className={`mt-1 block w-full rounded-md border bg-white px-3 py-2 text-sm tabular-nums text-[#1C1917] focus:border-[#1E3A2F] focus:outline-none ${fieldInputBorderClass(
                          Boolean(activityErrors.quantity)
                        )}`}
                      />
                      <FieldError id="guest-slot-qty-error" error={activityErrors.quantity} />
                    </div>

                    <div className="rounded-lg border border-stone-200 bg-[#FAF9F6] p-3.5 text-xs tabular-nums">
                      {(() => {
                        const parsedQty = Math.max(0, safeParseIntOrZero(quantityInput));
                        const sub = selectedActivity.priceCents * parsedQty;
                        const tax = calculateTaxCents(sub, guestSession.taxRateBasisPoints);
                        const total = sub + tax;
                        return (
                          <>
                            <div className="flex justify-between text-stone-600">
                              <span>Subtotal ({parsedQty}x)</span>
                              <span>{formatCents(sub, currency)}</span>
                            </div>
                            <div className="mt-1 flex justify-between text-stone-600">
                              <span>Estimated Tax</span>
                              <span>{formatCents(tax, currency)}</span>
                            </div>
                            <div className="mt-2 flex justify-between border-t border-stone-200 pt-2 text-sm font-semibold text-[#1C1917]">
                              <span>Total</span>
                              <span>{formatCents(total, currency)}</span>
                            </div>
                          </>
                        );
                      })()}
                    </div>
                  </div>

                  <div className="mt-5">
                    <div className="text-xs font-medium text-stone-700">
                      Available Time Slots ({slotDate})
                    </div>
                    {loadingSlots ? (
                      <p className="mt-2 text-xs text-stone-500">
                        Checking real-time slot capacity...
                      </p>
                    ) : (
                      <div className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-3 md:grid-cols-6">
                        {slots.map((slot) => {
                          const soldOut = slot.remaining <= 0;
                          const active = selectedSlotTime === slot.slotTime;
                          return (
                            <button
                              key={slot.slotTime}
                              type="button"
                              disabled={soldOut}
                              onClick={() => setSelectedSlotTime(slot.slotTime)}
                              className={`cursor-pointer rounded-md border px-3 py-2 text-left transition-colors disabled:cursor-not-allowed disabled:opacity-45 ${
                                active
                                  ? 'border-[#1E3A2F] bg-[#1E3A2F] text-white'
                                  : 'border-stone-200 bg-[#FAF9F6] text-[#1C1917] hover:bg-stone-100'
                              }`}
                            >
                              <div className="font-mono text-xs font-semibold tabular-nums">
                                {slot.slotTime}
                              </div>
                              <div
                                className={`mt-0.5 text-[11px] tabular-nums ${
                                  active ? 'text-stone-200' : 'text-stone-500'
                                }`}
                              >
                                {soldOut ? 'Full' : `${slot.remaining} left`}
                              </div>
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </div>

                  <div className="mt-5 max-w-md space-y-3">
                    <LegalConsentCheckbox
                      id="guest-activity-legal-consent"
                      legalConfig={legalConfig}
                      checked={activityConsentAccepted}
                      onChange={setActivityConsentAccepted}
                    />
                    <CaptchaWidget
                      action="activityBooking"
                      resetKey={activityCaptchaResetKey}
                      onTokenChange={setActivityCaptchaToken}
                      onRequiredChange={setActivityCaptchaRequired}
                    />
                  </div>

                  <div className="mt-6 flex flex-wrap items-center justify-end gap-3 border-t border-stone-200 pt-4">
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedActivity(null);
                        setActivityConsentAccepted(false);
                        setActivityCaptchaToken(null);
                      }}
                      className="cursor-pointer rounded-md border border-stone-200 bg-white px-4 py-2 text-xs font-medium text-stone-700 hover:bg-stone-50"
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      disabled={
                        bookingBusy ||
                        !selectedSlotTime ||
                        (consentRequired && !activityConsentAccepted) ||
                        (activityCaptchaRequired && !activityCaptchaToken)
                      }
                      onClick={() => void handleBookActivity(false)}
                      className="cursor-pointer rounded-md border border-[#1E3A2F] bg-white px-4 py-2 text-xs font-medium text-[#1E3A2F] hover:bg-[#FAF9F6] disabled:opacity-50"
                    >
                      {bookingBusy ? 'Processing...' : 'Charge to Folio'}
                    </button>
                    <button
                      type="button"
                      disabled={
                        bookingBusy ||
                        !selectedSlotTime ||
                        (consentRequired && !activityConsentAccepted) ||
                        (activityCaptchaRequired && !activityCaptchaToken)
                      }
                      onClick={() => void handleBookActivity(true)}
                      className="inline-flex cursor-pointer items-center gap-1.5 rounded-md bg-[#1E3A2F] px-4 py-2 text-xs font-medium text-white hover:bg-[#162C23] disabled:opacity-50"
                    >
                      <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>{bookingBusy ? 'Processing...' : 'Reserve & Pay Online'}</span>
                    </button>
                  </div>
                </div>
              )}
            </section>
          )}

          {/* Booked Activities + Itemized Folio Statement */}
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
            <section className="rounded-xl border border-stone-200 bg-white p-6 lg:col-span-5">
              <h2 className="font-serif text-xl font-medium text-[#1C1917]">
                Scheduled Activities
              </h2>
              {!stay.activityBookings || stay.activityBookings.length === 0 ? (
                <p className="mt-4 text-xs leading-relaxed text-stone-500">
                  No activities scheduled on this stay yet.
                </p>
              ) : (
                <ul className="mt-4 divide-y divide-stone-100">
                  {stay.activityBookings.map((b) => (
                    <li key={b.id} className="flex items-start justify-between gap-3 py-3">
                      <div>
                        <div className="text-sm font-medium text-[#1C1917]">
                          {b.activityName || 'Activity'}
                        </div>
                        <div className="mt-0.5 flex items-center gap-1.5 text-xs text-stone-500 tabular-nums">
                          <Calendar className="h-3 w-3" aria-hidden="true" />
                          <span>
                            {b.slotDate} at {b.slotTime} · {b.quantity}{' '}
                            {b.quantity === 1 ? 'guest' : 'guests'}
                          </span>
                        </div>
                      </div>
                      <span className="font-mono text-xs font-semibold text-[#1C1917] tabular-nums">
                        {formatCents(b.totalCents, currency)}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </section>

            <section className="rounded-xl border border-stone-200 bg-white p-6 lg:col-span-7">
              <div className="flex items-center justify-between gap-3">
                <h2 className="font-serif text-xl font-medium text-[#1C1917]">
                  Itemized Folio Statement
                </h2>
                <span className="font-mono text-xs text-stone-500 tabular-nums">
                  {stay.folioEntries.length} entries
                </span>
              </div>

              <div className="mt-4 overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-stone-200 text-stone-500">
                    <tr>
                      <th className="py-2 pr-3 font-medium">Description</th>
                      <th className="px-2 py-2 font-medium">Type</th>
                      <th className="py-2 pl-2 text-right font-medium">Amount</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-stone-100">
                    {stay.folioEntries.map((entry) => (
                      <tr key={entry.id}>
                        <td className="py-2.5 pr-3 text-[#1C1917]">
                          <div>{entry.description}</div>
                          <div className="text-[11px] text-stone-400 tabular-nums">
                            {entry.createdAt.slice(0, 10)}
                            {entry.paymentMethod
                              ? ` · ${entry.paymentMethod.replace(/_/g, ' ')}`
                              : ''}
                          </div>
                        </td>
                        <td className="px-2 py-2.5 font-mono text-[11px] text-stone-600">
                          {entry.entryType.replace(/_/g, ' ')}
                        </td>
                        <td
                          className={`py-2.5 pl-2 text-right font-mono font-medium tabular-nums ${
                            entry.amountCents < 0 ? 'text-emerald-800' : 'text-[#1C1917]'
                          }`}
                        >
                          {entry.amountCents < 0
                            ? `-${formatCents(Math.abs(entry.amountCents), currency)}`
                            : formatCents(entry.amountCents, currency)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          </div>
        </div>
        </main>
        <SiteFooter legalConfig={legalConfig} onNavigate={onNavigate} />
      </div>
    );
  }

  // ---------------------------------------------------------------------------
  // GUEST PORTAL PUBLIC / SIGN-IN VIEW (/)
  // Zero Staff/Admin links, Zero WorkOS, Zero stock images, Zero invented branding
  // ---------------------------------------------------------------------------
  return (
    <div className="flex min-h-screen flex-col justify-between bg-[#FAF9F6] text-[#1C1917]">
      <main className="flex flex-1 flex-col justify-between">
      {branding.propertyConfigured && (
        <header className="border-b border-stone-200 bg-white">
          <div className="mx-auto flex h-14 max-w-4xl items-center justify-between gap-4 px-4 sm:px-6">
            <div className="flex min-w-0 items-center gap-3">
              {branding.logoUrl && (
                <img
                  src={branding.logoUrl}
                  alt={branding.hotelName}
                  className="h-8 w-8 rounded border border-stone-200 object-cover"
                />
              )}
              <span className="truncate font-serif text-lg font-medium text-[#1C1917]">
                {branding.hotelName}
              </span>
            </div>

            <div className="flex items-center gap-2">
              {branding.publicBookingEnabled && (
                <button
                  type="button"
                  onClick={() => onNavigate('/book')}
                  className="inline-flex cursor-pointer items-center gap-1.5 rounded-md bg-[#1E3A2F] px-3 py-1.5 text-xs font-medium text-white hover:bg-[#162C23]"
                >
                  <BedDouble className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Book a Room</span>
                </button>
              )}
              {showLoyaltyLink && (
                <button
                  type="button"
                  onClick={() => onNavigate('/loyalty')}
                  className="inline-flex cursor-pointer items-center gap-1.5 rounded-md border border-stone-200 bg-[#FAF9F6] px-3 py-1.5 text-xs font-medium text-[#9A6B3E] hover:bg-stone-100"
                >
                  <Award className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Loyalty Members</span>
                </button>
              )}
            </div>
          </div>
        </header>
      )}

      <div className="mx-auto flex w-full max-w-2xl flex-1 flex-col justify-center px-4 py-12 sm:px-6">
        {banner && (
          <div
            role={banner.type === 'error' ? 'alert' : 'status'}
            className={`mb-6 flex items-start gap-2.5 rounded-lg border px-4 py-3 text-xs leading-relaxed ${
              banner.type === 'error'
                ? 'border-red-200 bg-red-50 text-red-900'
                : banner.type === 'warning'
                  ? 'border-amber-200 bg-amber-50 text-amber-900'
                  : 'border-emerald-200 bg-emerald-50 text-emerald-900'
            }`}
          >
            <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{banner.text}</span>
          </div>
        )}

        {!branding.propertyConfigured ? (
          <section className="rounded-xl border border-stone-200 bg-white p-8 text-center">
            <h1 className="font-serif text-2xl font-medium tracking-tight text-[#1C1917]">
              Property Not Yet Configured
            </h1>
            <p className="mt-2 text-sm text-stone-600">
              Guest stay services will become available once property settings are saved.
            </p>
            {branding.publicBookingEnabled && (
              <div className="mt-5">
                <button
                  type="button"
                  onClick={() => onNavigate('/book')}
                  className="inline-flex cursor-pointer items-center gap-1.5 rounded-md bg-[#1E3A2F] px-4 py-2 text-xs font-medium text-white hover:bg-[#162C23]"
                >
                  <BedDouble className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Book a Room</span>
                </button>
              </div>
            )}
          </section>
        ) : (
          <div className="space-y-8">
            {/* Property Heading (strictly from Admin DB) */}
            <div className="text-center">
              <h1 className="font-serif text-4xl font-medium tracking-tight text-[#1C1917] sm:text-5xl">
                {branding.hotelName}
              </h1>
              {branding.hotelTagline && (
                <p className="mt-3 text-base text-stone-600">{branding.hotelTagline}</p>
              )}
              {(formattedAddress || branding.phone || branding.contactEmail) && (
                <div className="mt-4 flex flex-wrap items-center justify-center gap-x-4 gap-y-1 text-xs text-stone-500">
                  {formattedAddress && <span>{formattedAddress}</span>}
                  {branding.phone && <span className="font-mono tabular-nums">{branding.phone}</span>}
                  {branding.contactEmail && <span>{branding.contactEmail}</span>}
                </div>
              )}
            </div>

            {/* 100% Local Room Number + 6-Char Check-In Code Card */}
            <section className="rounded-xl border border-stone-200 bg-white p-6 sm:p-8">
              <h2 className="font-serif text-xl font-medium text-[#1C1917]">
                Access Your Stay
              </h2>
              <p className="mt-1 text-xs text-stone-500">
                Enter your room number and 6-character check-in code provided at arrival.
              </p>

              <form onSubmit={handleCheckInCodeSubmit} noValidate className="mt-5 space-y-4">
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <div>
                    <label
                      htmlFor="guest-room-number"
                      className="block text-xs font-medium text-stone-700"
                    >
                      Room Number
                    </label>
                    <input
                      id="guest-room-number"
                      type="text"
                      aria-invalid={Boolean(loginErrors.roomNumber)}
                      aria-describedby={
                        loginErrors.roomNumber ? 'guest-room-number-error' : undefined
                      }
                      value={roomNumber}
                      onChange={(e) => {
                        setRoomNumber(e.target.value);
                        if (loginErrors.roomNumber) {
                          setLoginErrors((prev) => ({ ...prev, roomNumber: undefined }));
                        }
                      }}
                      onBlur={() => {
                        const res = validateRequiredTextInput(roomNumber, {
                          label: 'Room number',
                        });
                        setLoginErrors((prev) => ({
                          ...prev,
                          roomNumber: res.valid ? undefined : res.error,
                        }));
                      }}
                      placeholder="Room number"
                      className={`mt-1 block w-full rounded-md border bg-white px-3 py-2 font-mono text-sm text-[#1C1917] tabular-nums placeholder:text-stone-400 focus:border-[#1E3A2F] focus:outline-none ${fieldInputBorderClass(
                        Boolean(loginErrors.roomNumber)
                      )}`}
                    />
                    <FieldError id="guest-room-number-error" error={loginErrors.roomNumber} />
                  </div>
                  <div>
                    <label
                      htmlFor="guest-access-code"
                      className="block text-xs font-medium text-stone-700"
                    >
                      Check-In Access Code
                    </label>
                    <input
                      id="guest-access-code"
                      type="text"
                      aria-invalid={Boolean(loginErrors.accessCode)}
                      aria-describedby={
                        loginErrors.accessCode ? 'guest-access-code-error' : undefined
                      }
                      value={accessCode}
                      onChange={(e) => {
                        setAccessCode(e.target.value);
                        if (loginErrors.accessCode) {
                          setLoginErrors((prev) => ({ ...prev, accessCode: undefined }));
                        }
                      }}
                      onBlur={() => {
                        const res = validateRequiredTextInput(accessCode, {
                          label: 'Check-In access code',
                          exactLength: 6,
                        });
                        setLoginErrors((prev) => ({
                          ...prev,
                          accessCode: res.valid ? undefined : res.error,
                        }));
                      }}
                      placeholder="6-char code"
                      className={`mt-1 block w-full rounded-md border bg-white px-3 py-2 font-mono text-sm uppercase tracking-widest text-[#1C1917] tabular-nums placeholder:text-stone-400 focus:border-[#1E3A2F] focus:outline-none ${fieldInputBorderClass(
                        Boolean(loginErrors.accessCode)
                      )}`}
                    />
                    <FieldError id="guest-access-code-error" error={loginErrors.accessCode} />
                  </div>
                </div>

                <LegalConsentCheckbox
                  id="guest-login-legal-consent"
                  legalConfig={legalConfig}
                  checked={loginConsentAccepted}
                  onChange={setLoginConsentAccepted}
                />

                <CaptchaWidget
                  action="guestStayLogin"
                  resetKey={loginCaptchaResetKey}
                  onTokenChange={setLoginCaptchaToken}
                  onRequiredChange={setLoginCaptchaRequired}
                />

                <button
                  type="submit"
                  disabled={
                    signingIn ||
                    (consentRequired && !loginConsentAccepted) ||
                    (loginCaptchaRequired && !loginCaptchaToken)
                  }
                  className="inline-flex w-full cursor-pointer items-center justify-center gap-2 rounded-md bg-[#1E3A2F] px-4 py-2.5 text-xs font-medium text-white transition-colors hover:bg-[#162C23] disabled:opacity-60"
                >
                  <KeyRound className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>{signingIn ? 'Verifying Stay...' : 'Open Stay Portal'}</span>
                </button>
              </form>

              {branding.publicBookingEnabled && (
                <div className="mt-5 flex flex-wrap items-center justify-between gap-3 border-t border-stone-100 pt-4">
                  <span className="text-xs text-stone-500">
                    Planning an upcoming stay?
                  </span>
                  <button
                    type="button"
                    onClick={() => onNavigate('/book')}
                    className="inline-flex cursor-pointer items-center gap-1.5 rounded-md border border-[#1E3A2F] bg-[#FAF9F6] px-3.5 py-2 text-xs font-medium text-[#1E3A2F] hover:bg-stone-100"
                  >
                    <BedDouble className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Book a Room</span>
                  </button>
                </div>
              )}

              {(branding.checkInTime || branding.checkOutTime) && (
                <div className="mt-4 flex items-center justify-center gap-3 border-t border-stone-100 pt-4 font-mono text-xs text-stone-500 tabular-nums">
                  {branding.checkInTime && <span>Check-in: {branding.checkInTime}</span>}
                  {branding.checkInTime && branding.checkOutTime && <span aria-hidden="true">·</span>}
                  {branding.checkOutTime && <span>Check-out: {branding.checkOutTime}</span>}
                </div>
              )}
            </section>

            {/* DB-configured Activities Preview (only if admin created activities) */}
            {activities.length > 0 && (
              <section className="space-y-3">
                <h2 className="font-serif text-xl font-medium text-[#1C1917]">
                  Available Experiences
                </h2>
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  {activities.map((act) => (
                    <div
                      key={act.id}
                      className="flex flex-col justify-between rounded-xl border border-stone-200 bg-white p-5"
                    >
                      <div>
                        <div className="flex items-center justify-between text-[11px] font-medium uppercase tracking-wider text-[#9A6B3E]">
                          <span>{act.category}</span>
                          <span className="font-mono text-stone-500 tabular-nums">
                            {act.durationMinutes} min
                          </span>
                        </div>
                        <h3 className="mt-1.5 font-serif text-lg font-medium text-[#1C1917]">
                          {act.name}
                        </h3>
                        {act.description && (
                          <p className="mt-1 text-xs leading-relaxed text-stone-600">
                            {act.description}
                          </p>
                        )}
                      </div>
                      <div className="mt-4 border-t border-stone-100 pt-3 font-mono text-xs font-semibold text-[#1C1917] tabular-nums">
                        {formatCents(act.priceCents, branding.currency)}
                      </div>
                    </div>
                  ))}
                </div>
              </section>
            )}

            {showLoyaltyLink && (
              <div className="text-center">
                <button
                  type="button"
                  onClick={() => onNavigate('/loyalty')}
                  className="inline-flex cursor-pointer items-center gap-1.5 text-xs font-medium text-[#9A6B3E] underline-offset-4 hover:underline"
                >
                  <Award className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Sign in to Loyalty Members</span>
                </button>
              </div>
            )}
          </div>
        )}
      </div>
      </main>
      <SiteFooter legalConfig={legalConfig} onNavigate={onNavigate} />
    </div>
  );
}
