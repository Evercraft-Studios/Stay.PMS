import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Award, KeyRound, Link2, LogOut, ShieldCheck } from 'lucide-react';
import { api, ApiError } from '../lib/api.ts';
import { formatCents } from '../shared/money.ts';
import type {
  AppRoute,
  GuestPortalBranding,
  LoyaltySessionInfo,
  PublicLegalConfig,
} from '../shared/types.ts';
import { CaptchaWidget } from '../components/CaptchaWidget.tsx';
import { FieldError, fieldInputBorderClass } from '../components/FieldError.tsx';
import { LegalConsentCheckbox } from '../components/LegalConsentCheckbox.tsx';
import { SiteFooter } from '../components/SiteFooter.tsx';
import { validateRequiredTextInput } from '../shared/form-validation.ts';

interface LoyaltyPortalPageProps {
  branding: GuestPortalBranding;
  brandingLoaded: boolean;
  legalConfig: PublicLegalConfig | null;
  onNavigate: (route: AppRoute) => void;
}

export function LoyaltyPortalPage({
  branding,
  brandingLoaded,
  legalConfig,
  onNavigate,
}: LoyaltyPortalPageProps) {
  const [session, setSession] = useState<LoyaltySessionInfo | null>(null);
  const [checkingSession, setCheckingSession] = useState(true);
  const [startingLogin, setStartingLogin] = useState(false);
  const [linkLastName, setLinkLastName] = useState('');
  const [linkCode, setLinkCode] = useState('');
  const [linkErrors, setLinkErrors] = useState<Partial<Record<'lastName' | 'accessCode', string>>>(
    {}
  );
  const [linkingStay, setLinkingStay] = useState(false);
  const [preAuthCaptchaToken, setPreAuthCaptchaToken] = useState<string | null>(null);
  const [preAuthCaptchaRequired, setPreAuthCaptchaRequired] = useState(false);
  const [preAuthCaptchaResetKey, setPreAuthCaptchaResetKey] = useState(0);
  const [linkCaptchaToken, setLinkCaptchaToken] = useState<string | null>(null);
  const [linkCaptchaRequired, setLinkCaptchaRequired] = useState(false);
  const [linkCaptchaResetKey, setLinkCaptchaResetKey] = useState(0);
  const [preAuthConsentAccepted, setPreAuthConsentAccepted] = useState(false);
  const [linkConsentAccepted, setLinkConsentAccepted] = useState(false);
  const consentRequired = Boolean(legalConfig?.consentRequired);
  const [banner, setBanner] = useState<{
    type: 'success' | 'info' | 'warning' | 'error';
    text: string;
  } | null>(null);

  const isAvailable = branding.loyaltyEnabled && branding.workosConfigured;

  useEffect(() => {
    if (!brandingLoaded) return;
    if (!isAvailable) {
      setCheckingSession(false);
      return;
    }

    const params = new URLSearchParams(window.location.search);
    const authError = params.get('authError');
    if (authError) {
      setBanner({ type: 'error', text: authError });
      window.history.replaceState({}, '', '/loyalty');
      setCheckingSession(false);
      return;
    }

    let active = true;
    setCheckingSession(true);
    api
      .loyaltyGetMe('')
      .then((res) => {
        if (active) setSession(res);
      })
      .catch(() => {
        // No active loyalty session cookie
      })
      .finally(() => {
        if (active) setCheckingSession(false);
      });

    return () => {
      active = false;
    };
  }, [brandingLoaded, isAvailable]);

  const refreshProfile = useCallback(async () => {
    if (!session) return;
    try {
      const updated = await api.loyaltyGetMe(session.token);
      setSession(updated);
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        setSession(null);
      }
    }
  }, [session]);

  async function handleStartWorkos() {
    if (consentRequired && !preAuthConsentAccepted) {
      setBanner({
        type: 'error',
        text: 'Please accept the Terms of Service and Privacy Policy before signing in.',
      });
      return;
    }
    if (preAuthCaptchaRequired && !preAuthCaptchaToken) {
      setBanner({
        type: 'error',
        text: 'Please complete the human verification check before continuing.',
      });
      return;
    }
    setBanner(null);
    setStartingLogin(true);
    try {
      const res = await api.loyaltyStartWorkos(
        preAuthCaptchaToken ?? undefined,
        consentRequired ? preAuthConsentAccepted : undefined
      );
      setPreAuthCaptchaToken(null);
      setPreAuthCaptchaResetKey((k) => k + 1);
      window.location.assign(res.authorizationUrl);
    } catch (err) {
      setPreAuthCaptchaToken(null);
      setPreAuthCaptchaResetKey((k) => k + 1);
      setBanner({
        type: 'error',
        text: err instanceof ApiError ? err.message : 'Loyalty portal unavailable',
      });
      setStartingLogin(false);
    }
  }

  async function handleLinkStay(e: FormEvent) {
    e.preventDefault();
    if (!session) return;
    const lastNameRes = validateRequiredTextInput(linkLastName, { label: 'Last name' });
    const codeRes = validateRequiredTextInput(linkCode, {
      label: 'Check-In code',
      exactLength: 6,
    });
    if (!lastNameRes.valid || !codeRes.valid) {
      setLinkErrors({
        lastName: lastNameRes.valid ? undefined : lastNameRes.error,
        accessCode: codeRes.valid ? undefined : codeRes.error,
      });
      return;
    }
    setLinkErrors({});
    if (consentRequired && !linkConsentAccepted) {
      setBanner({
        type: 'error',
        text: 'Please accept the Terms of Service and Privacy Policy before linking your stay.',
      });
      return;
    }
    if (linkCaptchaRequired && !linkCaptchaToken) {
      setBanner({
        type: 'error',
        text: 'Please complete the human verification check before linking your stay.',
      });
      return;
    }
    setBanner(null);
    setLinkingStay(true);
    try {
      const updated = await api.loyaltyLinkStay(session.token, {
        lastName: lastNameRes.value,
        accessCode: codeRes.value.toUpperCase(),
        ...(linkCaptchaToken ? { captchaToken: linkCaptchaToken } : {}),
        ...(consentRequired ? { legalConsentAccepted: linkConsentAccepted } : {}),
      });
      setSession(updated);
      setLinkLastName('');
      setLinkCode('');
      setLinkErrors({});
      setLinkConsentAccepted(false);
      setLinkCaptchaToken(null);
      setLinkCaptchaResetKey((k) => k + 1);
      setBanner({ type: 'success', text: 'Active stay linked to your loyalty profile.' });
    } catch (err) {
      setLinkCaptchaToken(null);
      setLinkCaptchaResetKey((k) => k + 1);
      setBanner({
        type: 'error',
        text: err instanceof ApiError ? err.message : 'Unable to match active stay.',
      });
    } finally {
      setLinkingStay(false);
    }
  }

  async function handleSignOut() {
    if (session) {
      try {
        await api.guestLogout(session.token);
      } catch {
        // Ignore sign out error
      }
    }
    setSession(null);
    setBanner(null);
  }

  if (!brandingLoaded && !session) {
    return <main className="min-h-screen bg-[#FAF9F6]" aria-busy="true" />;
  }

  // Unavailable state when Loyalty is disabled or WorkOS AuthKit is not configured in /admin
  if (!isAvailable) {
    return (
      <div className="flex min-h-screen flex-col justify-between bg-[#FAF9F6] text-[#1C1917]">
        <main className="flex flex-1 items-center justify-center px-4">
          <section className="w-full max-w-md rounded-xl border border-stone-200 bg-white p-8 text-center">
            <Award className="mx-auto h-6 w-6 text-stone-400" aria-hidden="true" />
            <h1 className="mt-3 font-serif text-2xl font-medium text-[#1C1917]">
              Loyalty portal unavailable
            </h1>
          </section>
        </main>
        <SiteFooter legalConfig={legalConfig} onNavigate={onNavigate} />
      </div>
    );
  }

  return (
    <div className="flex min-h-screen flex-col justify-between bg-[#FAF9F6] text-[#1C1917]">
      <main className="flex-1">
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
            {session && (
              <button
                type="button"
                onClick={() => void handleSignOut()}
                className="inline-flex cursor-pointer items-center gap-1.5 rounded-md border border-stone-200 bg-white px-3 py-1.5 text-xs font-medium text-[#1C1917] hover:bg-stone-50"
              >
                <LogOut className="h-3.5 w-3.5 text-stone-500" aria-hidden="true" />
                <span>Sign Out</span>
              </button>
            )}
          </div>
        </header>
      )}

      <div className="mx-auto max-w-3xl px-4 py-10 sm:px-6 lg:py-14">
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

        {!session ? (
          <section className="mx-auto max-w-md rounded-xl border border-stone-200 bg-white p-8">
            <div className="flex items-center gap-2 text-xs font-medium text-[#9A6B3E]">
              <Award className="h-4 w-4" aria-hidden="true" />
              <span>Loyalty Members</span>
            </div>
            <h1 className="mt-2 font-serif text-2xl font-medium text-[#1C1917]">
              Member Sign In
            </h1>

            {checkingSession ? (
              <div className="mt-6 rounded-md border border-stone-200 bg-[#FAF9F6] px-4 py-3 text-xs text-stone-600">
                Checking member session...
              </div>
            ) : (
              <div className="mt-6 space-y-4">
                <LegalConsentCheckbox
                  id="loyalty-auth-legal-consent"
                  legalConfig={legalConfig}
                  checked={preAuthConsentAccepted}
                  onChange={setPreAuthConsentAccepted}
                />
                <CaptchaWidget
                  action="loyaltyStayLink"
                  resetKey={preAuthCaptchaResetKey}
                  onTokenChange={setPreAuthCaptchaToken}
                  onRequiredChange={setPreAuthCaptchaRequired}
                />
                <button
                  type="button"
                  disabled={
                    startingLogin ||
                    (consentRequired && !preAuthConsentAccepted) ||
                    (preAuthCaptchaRequired && !preAuthCaptchaToken)
                  }
                  onClick={() => void handleStartWorkos()}
                  className="inline-flex w-full cursor-pointer items-center justify-center gap-2 rounded-md bg-[#1E3A2F] px-4 py-2.5 text-xs font-medium text-white hover:bg-[#162C23] disabled:opacity-60"
                >
                  <ShieldCheck className="h-4 w-4" aria-hidden="true" />
                  <span>
                    {startingLogin ? 'Redirecting...' : 'Continue with WorkOS AuthKit'}
                  </span>
                </button>
              </div>
            )}
          </section>
        ) : (
          <div className="space-y-6">
            <section className="rounded-xl border border-stone-200 bg-white p-6 sm:p-8">
              <div className="flex flex-wrap items-start justify-between gap-4 border-b border-stone-200 pb-5">
                <div>
                  <div className="text-xs font-medium text-[#9A6B3E]">Loyalty Profile</div>
                  <h1 className="mt-1 font-serif text-3xl font-medium text-[#1C1917]">
                    {session.guestName || session.guestEmail}
                  </h1>
                  {session.guestEmail && (
                    <div className="mt-1 text-xs text-stone-500">{session.guestEmail}</div>
                  )}
                </div>

                <div className="text-right">
                  <div className="font-serif text-3xl font-medium text-[#1C1917] tabular-nums">
                    {session.loyaltyPoints.toLocaleString()}{' '}
                    <span className="font-sans text-xs font-normal text-stone-500">pts</span>
                  </div>
                  <div className="mt-1 flex flex-wrap items-center justify-end gap-2">
                    <span
                      className="inline-flex items-center gap-1.5 rounded border px-2.5 py-0.5 text-xs font-medium"
                      style={{
                        borderColor: session.tierColor ? `${session.tierColor}40` : '#8B5E3C40',
                        color: session.tierColor ?? '#8B5E3C',
                        backgroundColor: '#FAF9F6',
                      }}
                    >
                      {session.tierColor && (
                        <span
                          className="inline-block h-2 w-2 rounded-sm"
                          style={{ backgroundColor: session.tierColor }}
                          aria-hidden="true"
                        />
                      )}
                      <span>{session.tierName}</span>
                    </span>
                    {session.tierEarnMultiplierBps !== 100 && (
                      <span className="font-mono text-[11px] text-stone-500 tabular-nums">
                        {(session.tierEarnMultiplierBps / 100).toFixed(2)}x earn
                      </span>
                    )}
                  </div>
                </div>
              </div>

              {session.tierPerks && (
                <p className="mt-4 text-sm leading-relaxed text-stone-700">{session.tierPerks}</p>
              )}

              <div className="mt-5 grid grid-cols-1 gap-4 border-t border-stone-100 pt-4 text-xs text-stone-600 tabular-nums sm:grid-cols-2">
                <div>
                  Earn rate: {session.loyaltyConfig.loyaltyPointsPerDollar} pts per 1{' '}
                  {session.currency} settled
                </div>
                <div>
                  Point value:{' '}
                  {formatCents(
                    session.loyaltyConfig.loyaltyRedemptionCentsPerPoint,
                    session.currency
                  )}{' '}
                  per point
                </div>
              </div>

              {session.loyaltyConfig.tiers.length > 0 && (
                <div className="mt-5 border-t border-stone-100 pt-4">
                  <div className="text-xs font-medium text-stone-500">Program Tiers</div>
                  <div className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-3">
                    {session.loyaltyConfig.tiers.map((t) => (
                      <div
                        key={t.id}
                        className="rounded-md border border-stone-200 bg-[#FAF9F6] px-3 py-2 text-xs"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="inline-flex items-center gap-1.5 font-medium text-[#1C1917]">
                            <span
                              className="inline-block h-2 w-2 rounded-sm"
                              style={{ backgroundColor: t.badgeColor }}
                              aria-hidden="true"
                            />
                            <span>{t.name}</span>
                          </span>
                          <span className="font-mono text-[11px] text-stone-500 tabular-nums">
                            {t.minPoints.toLocaleString()}+ pts
                          </span>
                        </div>
                        {t.benefits && (
                          <p className="mt-1 text-[11px] text-stone-600">{t.benefits}</p>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </section>

            {session.activeStay ? (
              <section className="rounded-xl border border-stone-200 bg-white p-6">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h2 className="font-serif text-xl font-medium text-[#1C1917]">Linked Stay</h2>
                  <button
                    type="button"
                    onClick={() => void refreshProfile()}
                    className="cursor-pointer rounded-md border border-stone-200 px-3 py-1 text-xs font-medium text-stone-700 hover:bg-stone-50"
                  >
                    Refresh
                  </button>
                </div>
                <div className="mt-3 grid grid-cols-1 gap-3 text-xs text-stone-600 tabular-nums sm:grid-cols-3">
                  <div>
                    <div className="text-stone-400">Room</div>
                    <div className="mt-0.5 font-mono text-sm font-semibold text-[#1C1917]">
                      {session.activeStay.reservation.roomNumber ??
                        session.activeStay.reservation.roomId}
                    </div>
                  </div>
                  <div>
                    <div className="text-stone-400">Dates</div>
                    <div className="mt-0.5 font-mono text-sm text-[#1C1917]">
                      {session.activeStay.reservation.checkInDate} to{' '}
                      {session.activeStay.reservation.checkOutDate}
                    </div>
                  </div>
                  <div>
                    <div className="text-stone-400">Folio Balance</div>
                    <div className="mt-0.5 font-mono text-sm font-semibold text-[#1C1917]">
                      {formatCents(session.activeStay.summary.balanceDueCents, session.currency)}
                    </div>
                  </div>
                </div>
              </section>
            ) : (
              <section className="rounded-xl border border-stone-200 bg-white p-6">
                <div className="flex items-center gap-2 text-xs font-medium text-[#9A6B3E]">
                  <KeyRound className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Link Current Stay</span>
                </div>
                <form onSubmit={handleLinkStay} noValidate className="mt-4 space-y-3">
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <div>
                      <input
                        id="loyalty-link-lastname"
                        type="text"
                        aria-invalid={Boolean(linkErrors.lastName)}
                        aria-describedby={
                          linkErrors.lastName ? 'loyalty-link-lastname-error' : undefined
                        }
                        value={linkLastName}
                        onChange={(e) => {
                          setLinkLastName(e.target.value);
                          if (linkErrors.lastName) {
                            setLinkErrors((prev) => ({ ...prev, lastName: undefined }));
                          }
                        }}
                        onBlur={() => {
                          const res = validateRequiredTextInput(linkLastName, {
                            label: 'Last name',
                          });
                          setLinkErrors((prev) => ({
                            ...prev,
                            lastName: res.valid ? undefined : res.error,
                          }));
                        }}
                        placeholder="Last name"
                        aria-label="Guest last name"
                        className={`w-full rounded-md border bg-white px-3 py-2 text-sm text-[#1C1917] ${fieldInputBorderClass(
                          Boolean(linkErrors.lastName)
                        )}`}
                      />
                      <FieldError id="loyalty-link-lastname-error" error={linkErrors.lastName} />
                    </div>
                    <div>
                      <input
                        id="loyalty-link-code"
                        type="text"
                        aria-invalid={Boolean(linkErrors.accessCode)}
                        aria-describedby={
                          linkErrors.accessCode ? 'loyalty-link-code-error' : undefined
                        }
                        value={linkCode}
                        onChange={(e) => {
                          setLinkCode(e.target.value);
                          if (linkErrors.accessCode) {
                            setLinkErrors((prev) => ({ ...prev, accessCode: undefined }));
                          }
                        }}
                        onBlur={() => {
                          const res = validateRequiredTextInput(linkCode, {
                            label: 'Check-In code',
                            exactLength: 6,
                          });
                          setLinkErrors((prev) => ({
                            ...prev,
                            accessCode: res.valid ? undefined : res.error,
                          }));
                        }}
                        placeholder="6-char check-in code"
                        aria-label="6-character check-in code"
                        className={`w-full rounded-md border bg-white px-3 py-2 font-mono text-sm uppercase tracking-widest text-[#1C1917] tabular-nums ${fieldInputBorderClass(
                          Boolean(linkErrors.accessCode)
                        )}`}
                      />
                      <FieldError id="loyalty-link-code-error" error={linkErrors.accessCode} />
                    </div>
                  </div>
                  <LegalConsentCheckbox
                    id="loyalty-link-legal-consent"
                    legalConfig={legalConfig}
                    checked={linkConsentAccepted}
                    onChange={setLinkConsentAccepted}
                  />
                  <CaptchaWidget
                    action="loyaltyStayLink"
                    resetKey={linkCaptchaResetKey}
                    onTokenChange={setLinkCaptchaToken}
                    onRequiredChange={setLinkCaptchaRequired}
                  />
                  <div className="flex justify-end">
                    <button
                      type="submit"
                      disabled={
                        linkingStay ||
                        (consentRequired && !linkConsentAccepted) ||
                        (linkCaptchaRequired && !linkCaptchaToken)
                      }
                      className="inline-flex cursor-pointer items-center justify-center gap-2 rounded-md bg-[#1E3A2F] px-4 py-2 text-xs font-medium text-white hover:bg-[#162C23] disabled:opacity-60"
                    >
                      <Link2 className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>{linkingStay ? 'Linking...' : 'Link Active Stay'}</span>
                    </button>
                  </div>
                </form>
              </section>
            )}
          </div>
        )}
      </div>
      </main>
      <SiteFooter legalConfig={legalConfig} onNavigate={onNavigate} />
    </div>
  );
}
