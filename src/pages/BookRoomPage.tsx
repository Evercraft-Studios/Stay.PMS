import { useCallback, useEffect, useState, type FormEvent } from 'react';
import {
  ArrowLeft,
  Award,
  BedDouble,
  Calendar,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  CreditCard,
  RefreshCw,
  Search,
  ShieldCheck,
  Users,
} from 'lucide-react';
import { api, ApiError } from '../lib/api.ts';
import { addDaysIso, evaluatePaymentThreshold, formatCents } from '../shared/money.ts';
import {
  PaymentGatewayProvider,
  ReservationStatus,
  type AppRoute,
  type GuestPortalBranding,
  type PublicBookingConfirmation,
  type PublicLegalConfig,
  type PublicRoomTypeAvailability,
} from '../shared/types.ts';
import { CaptchaWidget } from '../components/CaptchaWidget.tsx';
import { FieldError, fieldInputBorderClass } from '../components/FieldError.tsx';
import { LegalConsentCheckbox } from '../components/LegalConsentCheckbox.tsx';
import { SiteFooter } from '../components/SiteFooter.tsx';
import {
  safeParseIntOrZero,
  validateEmailInput,
  validateIntegerInput,
  validateRequiredTextInput,
} from '../shared/form-validation.ts';

interface BookRoomPageProps {
  branding: GuestPortalBranding;
  brandingLoaded: boolean;
  legalConfig: PublicLegalConfig | null;
  onNavigate: (route: AppRoute) => void;
}

export function BookRoomPage({
  branding,
  brandingLoaded,
  legalConfig,
  onNavigate,
}: BookRoomPageProps) {
  const todayIso = new Date().toISOString().slice(0, 10);

  // Search filters
  const [checkInDate, setCheckInDate] = useState(todayIso);
  const [checkOutDate, setCheckOutDate] = useState(() => addDaysIso(todayIso, 2));
  const [adultsInput, setAdultsInput] = useState('2');
  const [childrenInput, setChildrenInput] = useState('0');
  const [searchErrors, setSearchErrors] = useState<Record<string, string>>({});
  const [bookingErrors, setBookingErrors] = useState<Record<string, string>>({});

  // Search CAPTCHA
  const [searchCaptchaToken, setSearchCaptchaToken] = useState<string | null>(null);
  const [searchCaptchaRequired, setSearchCaptchaRequired] = useState(false);
  const [searchCaptchaResetKey, setSearchCaptchaResetKey] = useState(0);

  // Availability results
  const [searching, setSearching] = useState(false);
  const [hasSearched, setHasSearched] = useState(false);
  const [nightsCount, setNightsCount] = useState(2);
  const [currency, setCurrency] = useState(branding.currency || 'USD');
  const [roomTypes, setRoomTypes] = useState<PublicRoomTypeAvailability[]>([]);
  const [expandedBreakdownId, setExpandedBreakdownId] = useState<string | null>(null);

  // Guest booking form
  const [selectedRoomType, setSelectedRoomType] = useState<PublicRoomTypeAvailability | null>(null);
  const [guestName, setGuestName] = useState('');
  const [guestEmail, setGuestEmail] = useState('');
  const [guestPhone, setGuestPhone] = useState('');
  const [notes, setNotes] = useState('');
  const [legalConsentAccepted, setLegalConsentAccepted] = useState(false);
  const [bookCaptchaToken, setBookCaptchaToken] = useState<string | null>(null);
  const [bookCaptchaRequired, setBookCaptchaRequired] = useState(false);
  const [bookCaptchaResetKey, setBookCaptchaResetKey] = useState(0);
  const [submitting, setSubmitting] = useState(false);

  // Confirmation & return status
  const [confirmation, setConfirmation] = useState<PublicBookingConfirmation | null>(null);
  const [routingNote, setRoutingNote] = useState<string | null>(null);
  const [refreshingStatus, setRefreshingStatus] = useState(false);
  const [banner, setBanner] = useState<{
    type: 'success' | 'info' | 'warning' | 'error';
    text: string;
  } | null>(null);

  const consentRequired = Boolean(legalConfig?.consentRequired);
  const showLoyaltyLink = branding.loyaltyEnabled && branding.workosConfigured;

  useEffect(() => {
    if (branding.currency) {
      setCurrency(branding.currency);
    }
  }, [branding.currency]);

  const loadConfirmationStatus = useCallback(async (ref: string, showSpinner = false) => {
    if (showSpinner) setRefreshingStatus(true);
    try {
      const res = await api.getPublicBookingStatus(ref);
      setConfirmation(res.booking);
      if (res.booking.status === ReservationStatus.CONFIRMED) {
        setBanner({
          type: 'success',
          text: `Reservation ${res.booking.confirmationCode} is confirmed.`,
        });
      } else if (res.booking.status === ReservationStatus.EXPIRED) {
        setBanner({
          type: 'warning',
          text: `The 20-minute payment hold for ${res.booking.confirmationCode} expired before settlement completed.`,
        });
      }
    } catch (err) {
      setBanner({
        type: 'error',
        text: err instanceof ApiError ? err.message : 'Unable to retrieve booking status.',
      });
    } finally {
      if (showSpinner) setRefreshingStatus(false);
    }
  }, []);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const paymentStatus = params.get('payment');
    const ref = params.get('ref');
    if (ref && /^RES-[A-Z0-9]{4,12}$/i.test(ref.trim())) {
      const normalizedRef = ref.trim().toUpperCase();
      if (paymentStatus === 'success') {
        setBanner({
          type: 'info',
          text: `Checkout completed for ${normalizedRef}. Verifying final payment confirmation...`,
        });
      } else if (paymentStatus === 'cancelled') {
        setBanner({
          type: 'warning',
          text: `Online checkout was cancelled for ${normalizedRef}. Unpaid holds expire automatically after 20 minutes.`,
        });
      }
      void loadConfirmationStatus(normalizedRef, false);
      window.history.replaceState({}, '', '/book');
    }
  }, [loadConfirmationStatus]);

  function clearSearchError(field: string) {
    setSearchErrors((prev) => {
      if (!(field in prev)) return prev;
      const next = { ...prev };
      delete next[field];
      return next;
    });
  }

  function setSingleSearchError(field: string, error: string | null) {
    setSearchErrors((prev) => {
      const next = { ...prev };
      if (error) {
        next[field] = error;
      } else {
        delete next[field];
      }
      return next;
    });
  }

  function clearBookingError(field: string) {
    setBookingErrors((prev) => {
      if (!(field in prev)) return prev;
      const next = { ...prev };
      delete next[field];
      return next;
    });
  }

  function setSingleBookingError(field: string, error: string | null) {
    setBookingErrors((prev) => {
      const next = { ...prev };
      if (error) {
        next[field] = error;
      } else {
        delete next[field];
      }
      return next;
    });
  }

  async function handleSearchAvailability(e: FormEvent) {
    e.preventDefault();
    const errs: Record<string, string> = {};
    if (!checkInDate.trim()) errs.checkInDate = 'Check-in date is required';
    if (!checkOutDate.trim()) {
      errs.checkOutDate = 'Check-out date is required';
    } else if (checkInDate.trim() && checkOutDate <= checkInDate) {
      errs.checkOutDate = 'Check-out date must be after check-in';
    }

    const adultsRes = validateIntegerInput(adultsInput, {
      label: 'Adults',
      min: 1,
      max: 16,
    });
    if (!adultsRes.valid) errs.adults = adultsRes.error;

    const childrenRes = validateIntegerInput(childrenInput, {
      label: 'Children',
      min: 0,
      max: 16,
    });
    if (!childrenRes.valid) errs.children = childrenRes.error;

    setSearchErrors(errs);
    if (Object.keys(errs).length > 0 || !adultsRes.valid || !childrenRes.valid) {
      return;
    }

    if (searchCaptchaRequired && !searchCaptchaToken) {
      setBanner({
        type: 'error',
        text: 'Please complete the human verification check before searching availability.',
      });
      return;
    }
    setBanner(null);
    setSelectedRoomType(null);
    setSearching(true);
    try {
      const res = await api.searchPublicAvailability({
        checkInDate,
        checkOutDate,
        adults: adultsRes.value,
        children: childrenRes.value,
        ...(searchCaptchaToken ? { captchaToken: searchCaptchaToken } : {}),
      });
      setRoomTypes(res.roomTypes);
      setNightsCount(res.nightsCount);
      setCurrency(res.currency);
      setHasSearched(true);
      setSearchCaptchaToken(null);
      setSearchCaptchaResetKey((k) => k + 1);
    } catch (err) {
      setSearchCaptchaToken(null);
      setSearchCaptchaResetKey((k) => k + 1);
      setBanner({
        type: 'error',
        text: err instanceof ApiError ? err.message : 'Unable to check room availability.',
      });
    } finally {
      setSearching(false);
    }
  }

  async function handleConfirmBooking(e: FormEvent) {
    e.preventDefault();
    if (!selectedRoomType) return;

    const errs: Record<string, string> = {};
    const nameRes = validateRequiredTextInput(guestName, {
      label: 'Full name',
      minLength: 2,
      maxLength: 100,
    });
    if (!nameRes.valid) errs.guestName = nameRes.error;

    const emailRes = validateEmailInput(guestEmail, {
      label: 'Email address',
      required: true,
    });
    if (!emailRes.valid) errs.guestEmail = emailRes.error;

    const adultsRes = validateIntegerInput(adultsInput, {
      label: 'Adults',
      min: 1,
      max: 16,
    });
    const childrenRes = validateIntegerInput(childrenInput, {
      label: 'Children',
      min: 0,
      max: 16,
    });

    setBookingErrors(errs);
    if (!adultsRes.valid || !childrenRes.valid) {
      setSearchErrors((prev) => ({
        ...prev,
        ...(!adultsRes.valid ? { adults: adultsRes.error } : {}),
        ...(!childrenRes.valid ? { children: childrenRes.error } : {}),
      }));
      setBanner({
        type: 'error',
        text: 'Please check your party guest counts above.',
      });
      return;
    }
    if (Object.keys(errs).length > 0 || !nameRes.valid || !emailRes.valid) {
      return;
    }

    if (consentRequired && !legalConsentAccepted) {
      setBanner({
        type: 'error',
        text: 'Please accept the Terms of Service and Privacy Policy before confirming your reservation.',
      });
      return;
    }
    if (bookCaptchaRequired && !bookCaptchaToken) {
      setBanner({
        type: 'error',
        text: 'Please complete the human verification check before submitting your booking.',
      });
      return;
    }

    setSubmitting(true);
    setBanner(null);
    try {
      const res = await api.createPublicBooking({
        roomTypeId: selectedRoomType.roomTypeId,
        checkInDate,
        checkOutDate,
        adults: adultsRes.value,
        children: childrenRes.value,
        guestName: nameRes.value,
        guestEmail: emailRes.value,
        guestPhone: guestPhone.trim(),
        notes: notes.trim(),
        ...(bookCaptchaToken ? { captchaToken: bookCaptchaToken } : {}),
        ...(consentRequired ? { legalConsentAccepted } : {}),
      });

      setBookCaptchaToken(null);
      setBookCaptchaResetKey((k) => k + 1);
      setLegalConsentAccepted(false);

      if (res.routing === 'HOSTED_CHECKOUT' && res.checkoutUrl) {
        setConfirmation(res.booking);
        setBanner({
          type: 'info',
          text: 'Redirecting to secure online checkout to complete your reservation...',
        });
        window.location.assign(res.checkoutUrl);
        return;
      }

      setConfirmation(res.booking);
      setRoutingNote(res.routingReason ?? null);
      setSelectedRoomType(null);
      setBanner({
        type: 'success',
        text: `Reservation ${res.booking.confirmationCode} is confirmed.`,
      });
    } catch (err) {
      setBookCaptchaToken(null);
      setBookCaptchaResetKey((k) => k + 1);
      setBanner({
        type: 'error',
        text: err instanceof ApiError ? err.message : 'Unable to complete room booking.',
      });
    } finally {
      setSubmitting(false);
    }
  }

  function resetToNewSearch() {
    setConfirmation(null);
    setRoutingNote(null);
    setSelectedRoomType(null);
    setHasSearched(false);
    setRoomTypes([]);
    setBanner(null);
  }

  const parsedAdults = Math.max(0, safeParseIntOrZero(adultsInput));
  const parsedChildren = Math.max(0, safeParseIntOrZero(childrenInput));
  const totalGuests = parsedAdults + parsedChildren;

  if (!brandingLoaded) {
    return <main className="min-h-screen bg-[#FAF9F6]" aria-busy="true" />;
  }

  return (
    <div className="flex min-h-screen flex-col justify-between bg-[#FAF9F6] text-[#1C1917]">
      <header className="border-b border-stone-200 bg-white">
        <div className="mx-auto flex h-14 max-w-5xl items-center justify-between gap-4 px-4 sm:px-6">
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
                <span>Loyalty Members</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => onNavigate('/')}
              className="inline-flex cursor-pointer items-center gap-1.5 rounded-md border border-stone-200 bg-white px-3 py-1.5 text-xs font-medium text-stone-700 hover:bg-stone-50"
            >
              <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Guest Stay Login</span>
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto w-full max-w-5xl flex-1 space-y-8 px-4 py-8 sm:px-6 lg:py-12">
        <div className="border-b border-stone-200 pb-6">
          <div className="text-xs font-medium uppercase tracking-wider text-[#9A6B3E]">
            Direct Reservations
          </div>
          <h1 className="mt-1 font-serif text-3xl font-medium tracking-tight text-[#1C1917] sm:text-4xl">
            Reserve Your Stay
          </h1>
          <p className="mt-2 max-w-2xl text-sm text-stone-600">
            Select your dates and party size to view live room category availability and transparent night-by-night pricing.
          </p>
        </div>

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

        {/* CONFIRMATION / PAYMENT HOLD STATUS VIEW */}
        {confirmation ? (
          <section className="rounded-xl border border-stone-200 bg-white p-6 sm:p-8">
            <div className="flex flex-wrap items-start justify-between gap-4 border-b border-stone-200 pb-5">
              <div>
                <div className="text-xs font-medium uppercase tracking-wider text-[#9A6B3E]">
                  Booking Reference
                </div>
                <div className="mt-1 font-mono text-2xl font-semibold tracking-wide text-[#1C1917] tabular-nums">
                  {confirmation.confirmationCode}
                </div>
              </div>
              <span
                className={`inline-flex items-center gap-1.5 rounded border px-2.5 py-1 font-mono text-xs font-medium ${
                  confirmation.status === ReservationStatus.CONFIRMED
                    ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                    : confirmation.status === ReservationStatus.PENDING_PAYMENT
                      ? 'border-amber-200 bg-amber-50 text-amber-900'
                      : 'border-red-200 bg-red-50 text-red-800'
                }`}
              >
                {confirmation.status === ReservationStatus.CONFIRMED ? (
                  <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                ) : (
                  <Clock className="h-3.5 w-3.5" aria-hidden="true" />
                )}
                <span>{confirmation.status.replace(/_/g, ' ')}</span>
              </span>
            </div>

            <dl className="mt-6 grid grid-cols-1 gap-4 text-sm sm:grid-cols-3">
              <div className="rounded-lg border border-stone-200 bg-[#FAF9F6] p-4">
                <dt className="text-xs font-medium text-stone-500">Room Category</dt>
                <dd className="mt-1 font-serif text-lg font-medium text-[#1C1917]">
                  {confirmation.roomTypeName}
                </dd>
                <dd className="mt-0.5 text-xs text-stone-500 tabular-nums">
                  {confirmation.adults} adult{confirmation.adults === 1 ? '' : 's'}
                  {confirmation.children > 0
                    ? `, ${confirmation.children} child${confirmation.children === 1 ? '' : 'ren'}`
                    : ''}
                </dd>
              </div>

              <div className="rounded-lg border border-stone-200 bg-[#FAF9F6] p-4 tabular-nums">
                <dt className="text-xs font-medium text-stone-500">Stay Dates</dt>
                <dd className="mt-1 font-mono text-sm font-semibold text-[#1C1917]">
                  {confirmation.checkInDate} to {confirmation.checkOutDate}
                </dd>
                <dd className="mt-0.5 text-xs text-stone-500">
                  {confirmation.nightsCount} {confirmation.nightsCount === 1 ? 'night' : 'nights'}
                </dd>
              </div>

              <div className="rounded-lg border border-stone-200 bg-[#FAF9F6] p-4 tabular-nums">
                <dt className="text-xs font-medium text-stone-500">Total &amp; Balance</dt>
                <dd className="mt-1 font-mono text-lg font-semibold text-[#1C1917]">
                  {formatCents(confirmation.totalWithTaxCents, confirmation.currency)}
                </dd>
                <dd className="mt-0.5 text-xs text-stone-500">
                  Balance due at check-in:{' '}
                  {formatCents(confirmation.balanceDueCents, confirmation.currency)}
                </dd>
              </div>
            </dl>

            <div className="mt-6 space-y-3 rounded-lg border border-stone-200 bg-[#FAF9F6] p-4 text-xs leading-relaxed text-stone-700">
              {routingNote && <p>{routingNote}</p>}
              {confirmation.status === ReservationStatus.PENDING_PAYMENT &&
                confirmation.paymentExpiresAt && (
                  <p className="font-medium text-amber-900 tabular-nums">
                    Payment hold expires at{' '}
                    {confirmation.paymentExpiresAt.replace('T', ' ').slice(0, 19)} UTC. Status
                    updates automatically once payment clears.
                  </p>
                )}
              <p>
                Room assignment and your 6-character Guest Stay Check-In Code will be provided by the
                Front Desk upon physical arrival and check-in.
              </p>
            </div>

            <div className="mt-6 flex flex-wrap items-center justify-between gap-3 border-t border-stone-200 pt-5">
              <div className="flex flex-wrap gap-2">
                {confirmation.status === ReservationStatus.PENDING_PAYMENT && (
                  <button
                    type="button"
                    disabled={refreshingStatus}
                    onClick={() => void loadConfirmationStatus(confirmation.confirmationCode, true)}
                    className="inline-flex cursor-pointer items-center gap-1.5 rounded-md border border-stone-300 bg-white px-4 py-2 text-xs font-medium text-[#1C1917] hover:bg-stone-50 disabled:opacity-60"
                  >
                    <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>{refreshingStatus ? 'Checking Status...' : 'Refresh Payment Status'}</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={resetToNewSearch}
                  className="inline-flex cursor-pointer items-center gap-1.5 rounded-md border border-stone-200 bg-white px-4 py-2 text-xs font-medium text-stone-700 hover:bg-stone-50"
                >
                  <span>Book Another Room</span>
                </button>
              </div>

              <button
                type="button"
                onClick={() => onNavigate('/')}
                className="inline-flex cursor-pointer items-center gap-1.5 rounded-md bg-[#1E3A2F] px-5 py-2 text-xs font-medium text-white hover:bg-[#162C23]"
              >
                <span>Go to Guest Stay Login</span>
              </button>
            </div>
          </section>
        ) : (
          <>
            {/* SEARCH FORM */}
            <form
              noValidate
              onSubmit={handleSearchAvailability}
              className="space-y-4 rounded-xl border border-stone-200 bg-white p-6"
            >
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
                <div>
                  <label
                    htmlFor="book-checkin"
                    className="block text-xs font-medium text-stone-700"
                  >
                    Check-In Date
                  </label>
                  <input
                    id="book-checkin"
                    type="date"
                    min={todayIso}
                    value={checkInDate}
                    onChange={(e) => {
                      const nextIn = e.target.value;
                      setCheckInDate(nextIn);
                      clearSearchError('checkInDate');
                      if (nextIn && nextIn >= checkOutDate) {
                        setCheckOutDate(addDaysIso(nextIn, 1));
                        clearSearchError('checkOutDate');
                      }
                    }}
                    onBlur={() =>
                      setSingleSearchError(
                        'checkInDate',
                        checkInDate.trim() ? null : 'Check-in date is required'
                      )
                    }
                    aria-invalid={Boolean(searchErrors.checkInDate)}
                    className={`mt-1 block w-full rounded-md border bg-white px-3 py-2 font-mono text-sm text-[#1C1917] tabular-nums focus:outline-none ${
                      searchErrors.checkInDate
                        ? 'border-red-500 focus:border-red-600'
                        : 'border-stone-300 focus:border-[#1E3A2F]'
                    }`}
                  />
                  <FieldError error={searchErrors.checkInDate} />
                </div>

                <div>
                  <label
                    htmlFor="book-checkout"
                    className="block text-xs font-medium text-stone-700"
                  >
                    Check-Out Date
                  </label>
                  <input
                    id="book-checkout"
                    type="date"
                    min={addDaysIso(checkInDate, 1)}
                    value={checkOutDate}
                    onChange={(e) => {
                      setCheckOutDate(e.target.value);
                      clearSearchError('checkOutDate');
                    }}
                    onBlur={() => {
                      if (!checkOutDate.trim()) {
                        setSingleSearchError('checkOutDate', 'Check-out date is required');
                      } else if (checkInDate.trim() && checkOutDate <= checkInDate) {
                        setSingleSearchError('checkOutDate', 'Check-out date must be after check-in');
                      } else {
                        setSingleSearchError('checkOutDate', null);
                      }
                    }}
                    aria-invalid={Boolean(searchErrors.checkOutDate)}
                    className={`mt-1 block w-full rounded-md border bg-white px-3 py-2 font-mono text-sm text-[#1C1917] tabular-nums focus:outline-none ${
                      searchErrors.checkOutDate
                        ? 'border-red-500 focus:border-red-600'
                        : 'border-stone-300 focus:border-[#1E3A2F]'
                    }`}
                  />
                  <FieldError error={searchErrors.checkOutDate} />
                </div>

                <div>
                  <label
                    htmlFor="book-adults"
                    className="block text-xs font-medium text-stone-700"
                  >
                    Adults
                  </label>
                  <input
                    id="book-adults"
                    type="text"
                    inputMode="numeric"
                    value={adultsInput}
                    onChange={(e) => {
                      setAdultsInput(e.target.value);
                      clearSearchError('adults');
                    }}
                    onBlur={() =>
                      setSingleSearchError(
                        'adults',
                        validateIntegerInput(adultsInput, {
                          label: 'Adults',
                          min: 1,
                          max: 16,
                        }).error
                      )
                    }
                    aria-invalid={Boolean(searchErrors.adults)}
                    placeholder="2"
                    className={`mt-1 block w-full rounded-md border bg-white px-3 py-2 font-mono text-sm text-[#1C1917] tabular-nums focus:outline-none ${
                      searchErrors.adults
                        ? 'border-red-500 focus:border-red-600'
                        : 'border-stone-300 focus:border-[#1E3A2F]'
                    }`}
                  />
                  <FieldError error={searchErrors.adults} />
                </div>

                <div>
                  <label
                    htmlFor="book-children"
                    className="block text-xs font-medium text-stone-700"
                  >
                    Children
                  </label>
                  <input
                    id="book-children"
                    type="text"
                    inputMode="numeric"
                    value={childrenInput}
                    onChange={(e) => {
                      setChildrenInput(e.target.value);
                      clearSearchError('children');
                    }}
                    onBlur={() =>
                      setSingleSearchError(
                        'children',
                        validateIntegerInput(childrenInput, {
                          label: 'Children',
                          min: 0,
                          max: 16,
                        }).error
                      )
                    }
                    aria-invalid={Boolean(searchErrors.children)}
                    placeholder="0"
                    className={`mt-1 block w-full rounded-md border bg-white px-3 py-2 font-mono text-sm text-[#1C1917] tabular-nums focus:outline-none ${
                      searchErrors.children
                        ? 'border-red-500 focus:border-red-600'
                        : 'border-stone-300 focus:border-[#1E3A2F]'
                    }`}
                  />
                  <FieldError error={searchErrors.children} />
                </div>
              </div>

              <div className="flex flex-wrap items-end justify-between gap-4 border-t border-stone-100 pt-4">
                <div className="max-w-sm">
                  <CaptchaWidget
                    action="onlineRoomSearch"
                    resetKey={searchCaptchaResetKey}
                    onTokenChange={setSearchCaptchaToken}
                    onRequiredChange={setSearchCaptchaRequired}
                  />
                </div>
                <button
                  type="submit"
                  disabled={searching || (searchCaptchaRequired && !searchCaptchaToken)}
                  className="inline-flex cursor-pointer items-center gap-2 rounded-md bg-[#1E3A2F] px-5 py-2.5 text-xs font-medium text-white transition-colors hover:bg-[#162C23] disabled:opacity-60"
                >
                  <Search className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>{searching ? 'Checking Availability...' : 'Search Rooms'}</span>
                </button>
              </div>
            </form>

            {/* AVAILABLE ROOM CATEGORIES */}
            {hasSearched && roomTypes.length === 0 && (
              <section className="rounded-xl border border-stone-200 bg-white p-8 text-center">
                <BedDouble className="mx-auto h-6 w-6 text-stone-400" aria-hidden="true" />
                <h2 className="mt-3 font-serif text-xl font-medium text-[#1C1917]">
                  No Rooms Available
                </h2>
                <p className="mt-2 text-xs leading-relaxed text-stone-600">
                  No room categories match {totalGuests} guest
                  {totalGuests === 1 ? '' : 's'} for {checkInDate} to {checkOutDate}. Adjust
                  your dates or party size and search again.
                </p>
              </section>
            )}

            {hasSearched && roomTypes.length > 0 && !selectedRoomType && (
              <section className="space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h2 className="font-serif text-2xl font-medium text-[#1C1917]">
                    Available Room Categories
                  </h2>
                  <span className="font-mono text-xs text-stone-500 tabular-nums">
                    {nightsCount} {nightsCount === 1 ? 'night' : 'nights'} · {checkInDate} to{' '}
                    {checkOutDate}
                  </span>
                </div>

                <div className="grid grid-cols-1 gap-5 md:grid-cols-2">
                  {roomTypes.map((rt) => {
                    const isExpanded = expandedBreakdownId === rt.roomTypeId;
                    const paymentDecision = evaluatePaymentThreshold({
                      provider: branding.paymentProvider,
                      amountCents: rt.totalWithTaxCents,
                      alreadyPaidOnlineCents: 0,
                      onlinePaymentLimitCents: branding.onlinePaymentLimitCents,
                      scope: branding.onlinePaymentLimitScope,
                    });

                    return (
                      <article
                        key={rt.roomTypeId}
                        className="flex flex-col justify-between rounded-xl border border-stone-200 bg-white p-6"
                      >
                        <div>
                          <div className="flex items-start justify-between gap-3">
                            <div>
                              <h3 className="font-serif text-xl font-medium text-[#1C1917]">
                                {rt.name}
                              </h3>
                              <div className="mt-1 flex flex-wrap items-center gap-3 text-xs text-stone-500 tabular-nums">
                                <span className="inline-flex items-center gap-1">
                                  <Users className="h-3.5 w-3.5 text-[#9A6B3E]" aria-hidden="true" />
                                  Up to {rt.maxOccupancy} guest{rt.maxOccupancy === 1 ? '' : 's'}
                                </span>
                                <span aria-hidden="true">·</span>
                                <span className="font-mono font-medium text-[#1E3A2F]">
                                  {rt.availableCount} remaining
                                </span>
                              </div>
                            </div>
                          </div>

                          {rt.description && (
                            <p className="mt-3 text-xs leading-relaxed text-stone-600">
                              {rt.description}
                            </p>
                          )}

                          <dl className="mt-4 space-y-1.5 border-t border-stone-100 pt-4 text-xs tabular-nums">
                            <div className="flex justify-between text-stone-600">
                              <dt>
                                Room Subtotal ({rt.nightsCount}{' '}
                                {rt.nightsCount === 1 ? 'night' : 'nights'})
                              </dt>
                              <dd>{formatCents(rt.roomSubtotalCents, currency)}</dd>
                            </div>
                            <div className="flex justify-between text-stone-600">
                              <dt>
                                Taxes ({(rt.taxRateBasisPoints / 100).toFixed(2).replace(/\.00$/, '')}
                                %)
                              </dt>
                              <dd>{formatCents(rt.taxCents, currency)}</dd>
                            </div>
                            <div className="flex justify-between border-t border-stone-100 pt-2 text-sm font-semibold text-[#1C1917]">
                              <dt>Total Stay Price</dt>
                              <dd className="font-mono">
                                {formatCents(rt.totalWithTaxCents, currency)}
                              </dd>
                            </div>
                          </dl>

                          <button
                            type="button"
                            onClick={() =>
                              setExpandedBreakdownId(isExpanded ? null : rt.roomTypeId)
                            }
                            className="mt-3 inline-flex cursor-pointer items-center gap-1 text-[11px] font-medium text-[#9A6B3E] hover:underline"
                          >
                            {isExpanded ? (
                              <>
                                <ChevronUp className="h-3.5 w-3.5" aria-hidden="true" />
                                <span>Hide night-by-night rate breakdown</span>
                              </>
                            ) : (
                              <>
                                <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
                                <span>View night-by-night rate breakdown</span>
                              </>
                            )}
                          </button>

                          {isExpanded && (
                            <div className="mt-2 overflow-hidden rounded-lg border border-stone-200 bg-[#FAF9F6]">
                              <table className="w-full text-left text-[11px]">
                                <thead className="border-b border-stone-200 text-stone-500">
                                  <tr>
                                    <th className="px-3 py-1.5 font-medium">Night</th>
                                    <th className="px-3 py-1.5 font-medium">Rate Details</th>
                                    <th className="px-3 py-1.5 text-right font-medium">Rate</th>
                                  </tr>
                                </thead>
                                <tbody className="divide-y divide-stone-200/70">
                                  {rt.nights.map((n) => (
                                    <tr key={n.date}>
                                      <td className="px-3 py-1.5 font-mono text-[#1C1917] tabular-nums">
                                        {n.date}
                                      </td>
                                      <td className="px-3 py-1.5 text-stone-600">
                                        {n.appliedModifiers.length > 0
                                          ? n.appliedModifiers.map((m) => m.name).join(', ')
                                          : 'Standard Base Rate'}
                                      </td>
                                      <td className="px-3 py-1.5 text-right font-mono font-medium text-[#1C1917] tabular-nums">
                                        {formatCents(n.finalRateCents, currency)}
                                      </td>
                                    </tr>
                                  ))}
                                </tbody>
                              </table>
                            </div>
                          )}
                        </div>

                        <div className="mt-5 flex items-center justify-between gap-3 border-t border-stone-100 pt-4">
                          <span className="inline-flex items-center gap-1.5 text-[11px] text-stone-500">
                            <CreditCard className="h-3.5 w-3.5 text-[#9A6B3E]" aria-hidden="true" />
                            <span>
                              {paymentDecision.route === 'HOSTED_CHECKOUT'
                                ? 'Online Checkout Eligible'
                                : 'Pay at Counter'}
                            </span>
                          </span>

                          <button
                            type="button"
                            onClick={() => {
                              setSelectedRoomType(rt);
                              setLegalConsentAccepted(false);
                              setBookCaptchaToken(null);
                              setBookCaptchaResetKey((k) => k + 1);
                              setBanner(null);
                            }}
                            className="cursor-pointer rounded-md bg-[#1E3A2F] px-4 py-2 text-xs font-medium text-white hover:bg-[#162C23]"
                          >
                            Select Category
                          </button>
                        </div>
                      </article>
                    );
                  })}
                </div>
              </section>
            )}

            {/* GUEST DETAILS & FINAL BOOKING FORM */}
            {selectedRoomType && (
              <section className="grid grid-cols-1 gap-6 lg:grid-cols-12">
                <form
                  noValidate
                  onSubmit={handleConfirmBooking}
                  className="space-y-5 rounded-xl border border-stone-200 bg-white p-6 lg:col-span-7"
                >
                  <div className="flex items-center justify-between border-b border-stone-200 pb-4">
                    <div>
                      <h2 className="font-serif text-xl font-medium text-[#1C1917]">
                        Guest Details
                      </h2>
                      <p className="mt-0.5 text-xs text-stone-500">
                        Your booking confirmation will be emailed to the address below.
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => setSelectedRoomType(null)}
                      className="cursor-pointer rounded-md border border-stone-200 bg-white px-3 py-1.5 text-xs font-medium text-stone-700 hover:bg-stone-50"
                    >
                      Change Room
                    </button>
                  </div>

                  <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                    <div className="sm:col-span-2">
                      <label
                        htmlFor="bk-guest-name"
                        className="block text-xs font-medium text-stone-700"
                      >
                        Full Name
                      </label>
                      <input
                        id="bk-guest-name"
                        type="text"
                        value={guestName}
                        onChange={(e) => {
                          setGuestName(e.target.value);
                          clearBookingError('guestName');
                        }}
                        onBlur={() =>
                          setSingleBookingError(
                            'guestName',
                            validateRequiredTextInput(guestName, {
                              label: 'Full name',
                              minLength: 2,
                              maxLength: 100,
                            }).error
                          )
                        }
                        aria-invalid={Boolean(bookingErrors.guestName)}
                        placeholder="Primary guest full name"
                        className={`mt-1 block w-full rounded-md border bg-white px-3 py-2 text-sm text-[#1C1917] focus:outline-none ${fieldInputBorderClass(
                          Boolean(bookingErrors.guestName)
                        )}`}
                      />
                      <FieldError error={bookingErrors.guestName} />
                    </div>

                    <div>
                      <label
                        htmlFor="bk-guest-email"
                        className="block text-xs font-medium text-stone-700"
                      >
                        Email Address
                      </label>
                      <input
                        id="bk-guest-email"
                        type="email"
                        value={guestEmail}
                        onChange={(e) => {
                          setGuestEmail(e.target.value);
                          clearBookingError('guestEmail');
                        }}
                        onBlur={() =>
                          setSingleBookingError(
                            'guestEmail',
                            validateEmailInput(guestEmail, {
                              label: 'Email address',
                              required: true,
                            }).error
                          )
                        }
                        aria-invalid={Boolean(bookingErrors.guestEmail)}
                        placeholder="guest@example.com"
                        className={`mt-1 block w-full rounded-md border bg-white px-3 py-2 text-sm text-[#1C1917] focus:outline-none ${fieldInputBorderClass(
                          Boolean(bookingErrors.guestEmail)
                        )}`}
                      />
                      <FieldError error={bookingErrors.guestEmail} />
                    </div>

                    <div>
                      <label
                        htmlFor="bk-guest-phone"
                        className="block text-xs font-medium text-stone-700"
                      >
                        Phone Number (Optional)
                      </label>
                      <input
                        id="bk-guest-phone"
                        type="tel"
                        value={guestPhone}
                        onChange={(e) => setGuestPhone(e.target.value)}
                        className="mt-1 block w-full rounded-md border border-stone-300 bg-white px-3 py-2 font-mono text-sm tabular-nums text-[#1C1917] focus:border-[#1E3A2F] focus:outline-none"
                      />
                    </div>

                    <div className="sm:col-span-2">
                      <label
                        htmlFor="bk-guest-notes"
                        className="block text-xs font-medium text-stone-700"
                      >
                        Special Requests / Arrival Notes (Optional)
                      </label>
                      <textarea
                        id="bk-guest-notes"
                        rows={3}
                        maxLength={500}
                        value={notes}
                        onChange={(e) => setNotes(e.target.value)}
                        className="mt-1 block w-full rounded-md border border-stone-300 bg-white px-3 py-2 text-xs text-[#1C1917] focus:border-[#1E3A2F] focus:outline-none"
                      />
                    </div>
                  </div>

                  <LegalConsentCheckbox
                    id="book-room-legal-consent"
                    legalConfig={legalConfig}
                    checked={legalConsentAccepted}
                    onChange={setLegalConsentAccepted}
                  />

                  <CaptchaWidget
                    action="onlineRoomBooking"
                    resetKey={bookCaptchaResetKey}
                    onTokenChange={setBookCaptchaToken}
                    onRequiredChange={setBookCaptchaRequired}
                  />

                  {(() => {
                    const decision = evaluatePaymentThreshold({
                      provider: branding.paymentProvider,
                      amountCents: selectedRoomType.totalWithTaxCents,
                      alreadyPaidOnlineCents: 0,
                      onlinePaymentLimitCents: branding.onlinePaymentLimitCents,
                      scope: branding.onlinePaymentLimitScope,
                    });
                    const isOnline = decision.route === 'HOSTED_CHECKOUT';
                    return (
                      <div className="space-y-3 border-t border-stone-200 pt-4">
                        <div className="rounded-lg border border-stone-200 bg-[#FAF9F6] p-3.5 text-xs leading-relaxed text-stone-700">
                          {isOnline ? (
                            <span>
                              This stay will place a 20-minute room hold and redirect you to{' '}
                              {branding.paymentProvider === PaymentGatewayProvider.STRIPE
                                ? 'Stripe'
                                : 'Airwallex'}{' '}
                              to settle{' '}
                              <strong className="font-mono tabular-nums">
                                {formatCents(selectedRoomType.totalWithTaxCents, currency)}
                              </strong>{' '}
                              online.
                            </span>
                          ) : (
                            <span>
                              {decision.reason} Your reservation confirms immediately and is settled
                              at the Front Desk counter upon arrival.
                            </span>
                          )}
                        </div>

                        <button
                          type="submit"
                          disabled={
                            submitting ||
                            (consentRequired && !legalConsentAccepted) ||
                            (bookCaptchaRequired && !bookCaptchaToken)
                          }
                          className="inline-flex w-full cursor-pointer items-center justify-center gap-2 rounded-md bg-[#1E3A2F] px-5 py-2.5 text-xs font-medium text-white hover:bg-[#162C23] disabled:opacity-60"
                        >
                          <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>
                            {submitting
                              ? 'Securing Reservation...'
                              : isOnline
                                ? `Continue to Online Checkout (${formatCents(
                                    selectedRoomType.totalWithTaxCents,
                                    currency
                                  )})`
                                : 'Confirm Reservation (Pay at Counter)'}
                          </span>
                        </button>
                      </div>
                    );
                  })()}
                </form>

                {/* SUMMARY SIDEBAR */}
                <aside className="rounded-xl border border-stone-200 bg-white p-6 lg:col-span-5">
                  <div className="text-xs font-medium uppercase tracking-wider text-[#9A6B3E]">
                    Stay Summary
                  </div>
                  <h3 className="mt-1 font-serif text-xl font-medium text-[#1C1917]">
                    {selectedRoomType.name}
                  </h3>

                  <div className="mt-4 space-y-2 border-b border-stone-200 pb-4 text-xs text-stone-600 tabular-nums">
                    <div className="flex items-center gap-2">
                      <Calendar className="h-3.5 w-3.5 text-[#9A6B3E]" aria-hidden="true" />
                      <span>
                        {checkInDate} to {checkOutDate} ({selectedRoomType.nightsCount}{' '}
                        {selectedRoomType.nightsCount === 1 ? 'night' : 'nights'})
                      </span>
                    </div>
                    <div className="flex items-center gap-2">
                      <Users className="h-3.5 w-3.5 text-[#9A6B3E]" aria-hidden="true" />
                      <span>
                        {parsedAdults} adult{parsedAdults === 1 ? '' : 's'}
                        {parsedChildren > 0
                          ? `, ${parsedChildren} child${parsedChildren === 1 ? '' : 'ren'}`
                          : ''}
                      </span>
                    </div>
                  </div>

                  <div className="mt-4 space-y-2 border-b border-stone-200 pb-4 text-xs tabular-nums">
                    {selectedRoomType.nights.map((n) => (
                      <div key={n.date} className="flex justify-between text-stone-600">
                        <span className="font-mono">{n.date}</span>
                        <span className="font-mono font-medium text-[#1C1917]">
                          {formatCents(n.finalRateCents, currency)}
                        </span>
                      </div>
                    ))}
                  </div>

                  <dl className="mt-4 space-y-1.5 text-xs tabular-nums">
                    <div className="flex justify-between text-stone-600">
                      <dt>Room Subtotal</dt>
                      <dd>{formatCents(selectedRoomType.roomSubtotalCents, currency)}</dd>
                    </div>
                    <div className="flex justify-between text-stone-600">
                      <dt>
                        Taxes (
                        {(selectedRoomType.taxRateBasisPoints / 100)
                          .toFixed(2)
                          .replace(/\.00$/, '')}
                        %)
                      </dt>
                      <dd>{formatCents(selectedRoomType.taxCents, currency)}</dd>
                    </div>
                    <div className="flex justify-between border-t border-stone-200 pt-2.5 text-sm font-semibold text-[#1C1917]">
                      <dt>Total</dt>
                      <dd className="font-mono">
                        {formatCents(selectedRoomType.totalWithTaxCents, currency)}
                      </dd>
                    </div>
                  </dl>
                </aside>
              </section>
            )}
          </>
        )}
      </main>

      <SiteFooter legalConfig={legalConfig} onNavigate={onNavigate} />
    </div>
  );
}
