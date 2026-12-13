import { useEffect, useState, type ChangeEvent, type FormEvent } from 'react';
import {
  AlertCircle,
  Building2,
  Check,
  CheckCircle2,
  Copy,
  CreditCard,
  KeyRound,
  Lock,
  Mail,
  Plus,
  RefreshCw,
  Send,
  ShieldCheck,
  Trash2,
  Upload,
  Scale,
} from 'lucide-react';
import { api, ApiError } from '../../lib/api.ts';
import { centsToMajorInput, formatCents, majorInputToCents } from '../../shared/money.ts';
import { getRoleLabel } from '../../shared/rbac.ts';
import {
  AirwallexEnvironment,
  CaptchaProvider,
  GuestAuthMode,
  LegalPolicyMode,
  OnlinePaymentLimitScope,
  PaymentGatewayProvider,
  UserRole,
  type AppRoute,
  type CaptchaActionsConfig,
  type HotelSettingsPublic,
  type OidcAccessPolicy,
  type OidcWhitelistEntry,
  type SecretStatus,
  type UserPublic,
} from '../../shared/types.ts';
import { AdminLayout } from '../../components/AdminLayout.tsx';
import { CaptchaWidget } from '../../components/CaptchaWidget.tsx';
import { FieldError, fieldInputBorderClass } from '../../components/FieldError.tsx';
import {
  validateDecimalInput,
  validateEmailInput,
  validateExternalUrlInput,
  validateIntegerInput,
  validateMoneyInput,
  validateRequiredTextInput,
} from '../../shared/form-validation.ts';

interface AdminSettingsPageProps {
  token: string;
  currentUser: UserPublic;
  currentRoute: AppRoute;
  onNavigate: (route: AppRoute) => void;
  onSettingsChanged: () => void;
}

type SettingsTab = 'branding' | 'auth' | 'smtp' | 'payments' | 'security' | 'legal';

function SecretBadge({ status }: { status: SecretStatus }) {
  if (status.configured) {
    return (
      <span className="inline-flex items-center gap-1.5 rounded border border-emerald-200 bg-emerald-50 px-2 py-0.5 font-mono text-[11px] text-emerald-800 tabular-nums">
        <Lock className="h-3 w-3" aria-hidden="true" />
        <span>Encrypted ({status.maskedTail ?? '••••'})</span>
      </span>
    );
  }
  return (
    <span className="inline-flex items-center rounded border border-stone-200 bg-stone-50 px-2 py-0.5 text-[11px] text-stone-500">
      Not configured
    </span>
  );
}

function extractBaseUrlOverride(redirectUri: string, expectedPath: string): string {
  const trimmed = redirectUri.trim();
  if (!trimmed) return '';
  if (trimmed.endsWith(expectedPath)) {
    return trimmed.slice(0, -expectedPath.length).replace(/\/+$/, '');
  }
  try {
    return new URL(trimmed).origin;
  } catch {
    return '';
  }
}

export function AdminSettingsPage({
  token,
  currentUser,
  currentRoute,
  onNavigate,
  onSettingsChanged,
}: AdminSettingsPageProps) {
  const [tab, setTab] = useState<SettingsTab>(
    currentRoute === '/admin/settings/payments' ? 'payments' : 'branding'
  );
  const [settings, setSettings] = useState<HotelSettingsPublic | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [banner, setBanner] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  // Branding state
  const [hotelName, setHotelName] = useState('');
  const [hotelTagline, setHotelTagline] = useState('');
  const [address, setAddress] = useState('');
  const [city, setCity] = useState('');
  const [country, setCountry] = useState('');
  const [phone, setPhone] = useState('');
  const [contactEmail, setContactEmail] = useState('');
  const [taxId, setTaxId] = useState('');
  const [timezone, setTimezone] = useState('UTC');
  const [currency, setCurrency] = useState('USD');
  const [checkInTime, setCheckInTime] = useState('15:00');
  const [checkOutTime, setCheckOutTime] = useState('11:00');
  const [taxRateBpsInput, setTaxRateBpsInput] = useState('1200');
  const [loyaltyEnabled, setLoyaltyEnabled] = useState(true);
  const [loyaltyPointsPerDollar, setLoyaltyPointsPerDollar] = useState(10);
  const [publicBookingEnabled, setPublicBookingEnabled] = useState(true);

  // OIDC & WorkOS AuthKit state
  const [oidcEnabled, setOidcEnabled] = useState(false);
  const [oidcIssuerUrl, setOidcIssuerUrl] = useState('');
  const [oidcClientId, setOidcClientId] = useState('');
  const [oidcClientSecret, setOidcClientSecret] = useState('');
  const [oidcBaseUrlOverride, setOidcBaseUrlOverride] = useState('');
  const [copiedRedirect, setCopiedRedirect] = useState(false);
  const [oidcAccessPolicy, setOidcAccessPolicy] = useState<OidcAccessPolicy>('ALLOWED_DOMAINS');
  const [oidcAllowedDomains, setOidcAllowedDomains] = useState('');
  const [oidcDefaultRole, setOidcDefaultRole] = useState<
    UserRole.FRONT_DESK | UserRole.HOUSEKEEPING
  >(UserRole.FRONT_DESK);
  const [allowLocalStaffLogin, setAllowLocalStaffLogin] = useState(false);
  const [whitelist, setWhitelist] = useState<OidcWhitelistEntry[]>([]);
  const [wlEmail, setWlEmail] = useState('');
  const [wlRole, setWlRole] = useState<
    UserRole.ADMIN | UserRole.MANAGER | UserRole.FRONT_DESK | UserRole.HOUSEKEEPING
  >(UserRole.FRONT_DESK);
  const [wlBusy, setWlBusy] = useState(false);

  const [guestAuthMode, setGuestAuthMode] = useState<GuestAuthMode>(GuestAuthMode.BOTH);
  const [workosClientId, setWorkosClientId] = useState('');
  const [workosApiKey, setWorkosApiKey] = useState('');
  const [workosBaseUrlOverride, setWorkosBaseUrlOverride] = useState('');
  const [copiedWorkosRedirect, setCopiedWorkosRedirect] = useState(false);
  const [testingWorkos, setTestingWorkos] = useState(false);

  // SMTP & Email toggles
  const [smtpHost, setSmtpHost] = useState('');
  const [smtpPortInput, setSmtpPortInput] = useState('587');
  const [smtpUser, setSmtpUser] = useState('');
  const [smtpFromEmail, setSmtpFromEmail] = useState('');
  const [smtpPassword, setSmtpPassword] = useState('');
  const [emailNotificationsEnabled, setEmailNotificationsEnabled] = useState(false);
  const [emailStaffVerification, setEmailStaffVerification] = useState(true);
  const [emailBookingConfirmations, setEmailBookingConfirmations] = useState(true);
  const [emailActivityNotifications, setEmailActivityNotifications] = useState(true);
  const [emailCheckoutInvoices, setEmailCheckoutInvoices] = useState(true);
  const [testRecipient, setTestRecipient] = useState(currentUser.email);
  const [testingSmtp, setTestingSmtp] = useState(false);

  // Payment Gateways & Threshold state
  const [paymentProvider, setPaymentProvider] = useState<PaymentGatewayProvider>(
    PaymentGatewayProvider.NONE
  );
  const [onlinePaymentLimitInput, setOnlinePaymentLimitInput] = useState(() =>
    centsToMajorInput(50000)
  );
  const [onlinePaymentLimitScope, setOnlinePaymentLimitScope] = useState<OnlinePaymentLimitScope>(
    OnlinePaymentLimitScope.PER_TRANSACTION
  );
  const [stripePublishableKey, setStripePublishableKey] = useState('');
  const [stripeSecretKey, setStripeSecretKey] = useState('');
  const [stripeWebhookSecret, setStripeWebhookSecret] = useState('');
  const [airwallexEnvironment, setAirwallexEnvironment] = useState<AirwallexEnvironment>(
    AirwallexEnvironment.SANDBOX
  );
  const [airwallexClientId, setAirwallexClientId] = useState('');
  const [airwallexApiKey, setAirwallexApiKey] = useState('');
  const [airwallexWebhookSecret, setAirwallexWebhookSecret] = useState('');

  // Security / Bot Protection (CAPTCHA) state
  const [captchaProvider, setCaptchaProvider] = useState<CaptchaProvider>(CaptchaProvider.NONE);
  const [captchaSiteKey, setCaptchaSiteKey] = useState('');
  const [captchaSecretKey, setCaptchaSecretKey] = useState('');
  const [clearCaptchaSecretKey, setClearCaptchaSecretKey] = useState(false);
  const [captchaCapEndpoint, setCaptchaCapEndpoint] = useState('');
  const [captchaRecaptchaMinScoreInput, setCaptchaRecaptchaMinScoreInput] = useState('0.5');
  const [captchaActions, setCaptchaActions] = useState<CaptchaActionsConfig>({
    guestStayLogin: false,
    loyaltyStayLink: false,
    activityBooking: false,
    guestPayment: false,
    onlineRoomBooking: false,
    onlineRoomSearch: false,
  });
  const [testCaptchaToken, setTestCaptchaToken] = useState<string | null>(null);
  const [testCaptchaResetKey, setTestCaptchaResetKey] = useState(0);
  const [testingCaptcha, setTestingCaptcha] = useState(false);
  const [testCaptchaResult, setTestCaptchaResult] = useState<{
    type: 'success' | 'error';
    text: string;
  } | null>(null);

  // Legal & Compliance state
  const [termsMode, setTermsMode] = useState<LegalPolicyMode>(LegalPolicyMode.DISABLED);
  const [termsExternalUrl, setTermsExternalUrl] = useState('');
  const [termsContent, setTermsContent] = useState('');
  const [privacyMode, setPrivacyMode] = useState<LegalPolicyMode>(LegalPolicyMode.DISABLED);
  const [privacyExternalUrl, setPrivacyExternalUrl] = useState('');
  const [privacyContent, setPrivacyContent] = useState('');
  const [cookiePolicyMode, setCookiePolicyMode] = useState<LegalPolicyMode>(
    LegalPolicyMode.DISABLED
  );
  const [cookiePolicyExternalUrl, setCookiePolicyExternalUrl] = useState('');
  const [cookiePolicyContent, setCookiePolicyContent] = useState('');
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});

  useEffect(() => {
    setTab(currentRoute === '/admin/settings/payments' ? 'payments' : (prev) => (prev === 'payments' ? 'branding' : prev));
  }, [currentRoute]);

  function hydrate(s: HotelSettingsPublic) {
    setSettings(s);
    setHotelName(s.hotelName);
    setHotelTagline(s.hotelTagline);
    setAddress(s.address);
    setCity(s.city);
    setCountry(s.country);
    setPhone(s.phone);
    setContactEmail(s.contactEmail);
    setTaxId(s.taxId);
    setTimezone(s.timezone);
    setCurrency(s.currency);
    setCheckInTime(s.checkInTime);
    setCheckOutTime(s.checkOutTime);
    setTaxRateBpsInput(String(s.taxRateBasisPoints));
    setLoyaltyEnabled(s.loyaltyEnabled);
    setLoyaltyPointsPerDollar(s.loyaltyPointsPerDollar);
    setPublicBookingEnabled(s.publicBookingEnabled ?? true);

    setOidcEnabled(s.oidcEnabled);
    setOidcIssuerUrl(s.oidcIssuerUrl);
    setOidcClientId(s.oidcClientId);
    setOidcBaseUrlOverride(
      extractBaseUrlOverride(s.oidcRedirectUri ?? '', '/api/auth/staff/oidc/callback')
    );
    setOidcAccessPolicy(s.oidcAccessPolicy ?? 'ALLOWED_DOMAINS');
    setOidcAllowedDomains(s.oidcAllowedDomains ?? '');
    setOidcDefaultRole(
      s.oidcDefaultRole === UserRole.HOUSEKEEPING ? UserRole.HOUSEKEEPING : UserRole.FRONT_DESK
    );
    setAllowLocalStaffLogin(Boolean(s.allowLocalStaffLogin));
    setGuestAuthMode(s.guestAuthMode);
    setWorkosClientId(s.workosClientId);
    setWorkosBaseUrlOverride(
      extractBaseUrlOverride(s.workosRedirectUri ?? '', '/api/auth/loyalty/workos/callback')
    );

    setSmtpHost(s.smtpHost);
    setSmtpPortInput(String(s.smtpPort));
    setSmtpUser(s.smtpUser);
    setSmtpFromEmail(s.smtpFromEmail);
    setEmailNotificationsEnabled(s.emailNotificationsEnabled);
    setEmailStaffVerification(s.emailStaffVerification);
    setEmailBookingConfirmations(s.emailBookingConfirmations);
    setEmailActivityNotifications(s.emailActivityNotifications);
    setEmailCheckoutInvoices(s.emailCheckoutInvoices);

    setPaymentProvider(s.paymentProvider);
    setOnlinePaymentLimitInput(centsToMajorInput(s.onlinePaymentLimitCents));
    setOnlinePaymentLimitScope(s.onlinePaymentLimitScope);
    setStripePublishableKey(s.stripePublishableKey);
    setAirwallexEnvironment(s.airwallexEnvironment);
    setAirwallexClientId(s.airwallexClientId);

    setCaptchaProvider(s.captchaProvider ?? CaptchaProvider.NONE);
    setCaptchaSiteKey(s.captchaSiteKey ?? '');
    setCaptchaCapEndpoint(s.captchaCapEndpoint ?? '');
    setCaptchaRecaptchaMinScoreInput(String(s.captchaRecaptchaMinScore ?? 0.5));
    setCaptchaActions({
      guestStayLogin: Boolean(s.captchaActions?.guestStayLogin),
      loyaltyStayLink: Boolean(s.captchaActions?.loyaltyStayLink),
      activityBooking: Boolean(s.captchaActions?.activityBooking),
      guestPayment: Boolean(s.captchaActions?.guestPayment),
      onlineRoomBooking: Boolean(s.captchaActions?.onlineRoomBooking),
      onlineRoomSearch: Boolean(s.captchaActions?.onlineRoomSearch),
    });
    setClearCaptchaSecretKey(false);
    setTestCaptchaToken(null);

    setTermsMode(s.termsMode ?? LegalPolicyMode.DISABLED);
    setTermsExternalUrl(s.termsExternalUrl ?? '');
    setTermsContent(s.termsContent ?? '');
    setPrivacyMode(s.privacyMode ?? LegalPolicyMode.DISABLED);
    setPrivacyExternalUrl(s.privacyExternalUrl ?? '');
    setPrivacyContent(s.privacyContent ?? '');
    setCookiePolicyMode(s.cookiePolicyMode ?? LegalPolicyMode.DISABLED);
    setCookiePolicyExternalUrl(s.cookiePolicyExternalUrl ?? '');
    setCookiePolicyContent(s.cookiePolicyContent ?? '');
    setFieldErrors({});
  }

  useEffect(() => {
    let active = true;
    setLoading(true);
    Promise.all([api.getAdminSettings(token), api.listOidcWhitelist(token)])
      .then(([res, wlRes]) => {
        if (active) {
          hydrate(res);
          setWhitelist(wlRes.entries);
        }
      })
      .catch((err: unknown) => {
        if (active) {
          setBanner({
            type: 'error',
            text: err instanceof ApiError ? err.message : 'Unable to load settings',
          });
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [token]);

  function clearFieldError(field: string) {
    setFieldErrors((prev) => {
      if (!(field in prev)) return prev;
      const next = { ...prev };
      delete next[field];
      return next;
    });
  }

  function setSingleFieldError(field: string, error: string | null) {
    setFieldErrors((prev) => {
      const next = { ...prev };
      if (error) {
        next[field] = error;
      } else {
        delete next[field];
      }
      return next;
    });
  }

  async function handleSaveBranding(e: FormEvent) {
    e.preventDefault();
    const errs: Record<string, string> = {};

    const hotelRes = validateRequiredTextInput(hotelName, {
      label: 'Hotel name',
      minLength: 2,
      maxLength: 100,
    });
    if (!hotelRes.valid) errs.brName = hotelRes.error;

    const emailRes = validateEmailInput(contactEmail, {
      label: 'Concierge email',
      required: false,
    });
    if (!emailRes.valid) errs.brEmail = emailRes.error;

    const tzRes = validateRequiredTextInput(timezone, {
      label: 'Timezone',
      minLength: 2,
      maxLength: 64,
    });
    if (!tzRes.valid) errs.brTz = tzRes.error;

    const currRes = validateRequiredTextInput(currency, {
      label: 'ISO currency',
      exactLength: 3,
      pattern: /^[A-Za-z]{3}$/,
      patternMessage: 'Enter a 3-letter ISO currency code (e.g. USD)',
    });
    if (!currRes.valid) errs.brCurr = currRes.error;

    const inRes = validateRequiredTextInput(checkInTime, {
      label: 'Check-in time',
      pattern: /^([01]\d|2[0-3]):[0-5]\d$/,
      patternMessage: 'Use 24-hour HH:MM format (e.g. 15:00)',
    });
    if (!inRes.valid) errs.brIn = inRes.error;

    const outRes = validateRequiredTextInput(checkOutTime, {
      label: 'Check-out time',
      pattern: /^([01]\d|2[0-3]):[0-5]\d$/,
      patternMessage: 'Use 24-hour HH:MM format (e.g. 11:00)',
    });
    if (!outRes.valid) errs.brOut = outRes.error;

    const bpsRes = validateIntegerInput(taxRateBpsInput, {
      label: 'Tax rate basis points',
      min: 0,
      max: 5000,
    });
    if (!bpsRes.valid) errs.brTaxBps = bpsRes.error;

    setFieldErrors(errs);
    if (
      Object.keys(errs).length > 0 ||
      !hotelRes.valid ||
      !tzRes.valid ||
      !currRes.valid ||
      !inRes.valid ||
      !outRes.valid ||
      !bpsRes.valid
    ) {
      return;
    }

    setSaving(true);
    setBanner(null);
    try {
      const updated = await api.updateBrandingSettings(token, {
        hotelName: hotelRes.value,
        hotelTagline,
        address,
        city,
        country,
        phone,
        contactEmail: emailRes.valid ? emailRes.value : contactEmail.trim(),
        taxId,
        timezone: tzRes.value,
        currency: currRes.value.toUpperCase(),
        checkInTime: inRes.value,
        checkOutTime: outRes.value,
        taxRateBasisPoints: bpsRes.value,
        loyaltyEnabled,
        loyaltyPointsPerDollar: Number(loyaltyPointsPerDollar),
        publicBookingEnabled,
      });
      hydrate(updated);
      onSettingsChanged();
      setBanner({ type: 'success', text: 'Property branding, Tax ID, and currency saved.' });
    } catch (err) {
      setBanner({
        type: 'error',
        text: err instanceof ApiError ? err.message : 'Failed to save branding',
      });
    } finally {
      setSaving(false);
    }
  }

  async function handleLogoUpload(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setSaving(true);
    setBanner(null);
    try {
      const updated = await api.uploadLogo(token, file);
      hydrate(updated);
      onSettingsChanged();
      setBanner({ type: 'success', text: 'Property logo uploaded and stored safely.' });
    } catch (err) {
      setBanner({
        type: 'error',
        text: err instanceof ApiError ? err.message : 'Logo upload failed',
      });
    } finally {
      setSaving(false);
      e.target.value = '';
    }
  }

  const computedOidcCallbackUrl = `${
    oidcBaseUrlOverride.trim().replace(/\/+$/, '') || window.location.origin
  }/api/auth/staff/oidc/callback`;
  const computedWorkosCallbackUrl = `${
    workosBaseUrlOverride.trim().replace(/\/+$/, '') || window.location.origin
  }/api/auth/loyalty/workos/callback`;

  async function handleSaveOidc(e: FormEvent) {
    e.preventDefault();
    const errs: Record<string, string> = {};

    const issRes = validateExternalUrlInput(oidcIssuerUrl, {
      label: 'OIDC Issuer URL',
      required: oidcEnabled,
    });
    if (!issRes.valid) errs.oidcIss = issRes.error;

    if (oidcEnabled) {
      const cidRes = validateRequiredTextInput(oidcClientId, { label: 'OIDC Client ID' });
      if (!cidRes.valid) errs.oidcCid = cidRes.error;
      if (oidcAccessPolicy === 'ALLOWED_DOMAINS') {
        const domRes = validateRequiredTextInput(oidcAllowedDomains, {
          label: 'Allowed email domain(s)',
        });
        if (!domRes.valid) errs.oidcDomains = domRes.error;
      }
    }

    const baseRes = validateExternalUrlInput(oidcBaseUrlOverride, {
      label: 'Public origin URL',
      required: false,
    });
    if (!baseRes.valid) errs.oidcBase = baseRes.error;

    setFieldErrors(errs);
    if (Object.keys(errs).length > 0) return;

    setSaving(true);
    setBanner(null);
    try {
      const updated = await api.updateOidcSettings(token, {
        oidcEnabled,
        oidcIssuerUrl: oidcIssuerUrl.trim(),
        oidcClientId: oidcClientId.trim(),
        oidcClientSecret: oidcClientSecret || undefined,
        oidcRedirectUri: oidcBaseUrlOverride.trim() ? computedOidcCallbackUrl : '',
        oidcAccessPolicy,
        oidcAllowedDomains,
        oidcDefaultRole,
        allowLocalStaffLogin,
      });
      hydrate(updated);
      setOidcClientSecret('');
      onSettingsChanged();
      setBanner({
        type: 'success',
        text: 'Staff OIDC SSO, access policy, and local testing settings updated.',
      });
    } catch (err) {
      setBanner({
        type: 'error',
        text: err instanceof ApiError ? err.message : 'Failed to save OIDC settings',
      });
    } finally {
      setSaving(false);
    }
  }

  async function handleAddWhitelistEntry() {
    const emailRes = validateEmailInput(wlEmail, { label: 'Email address', required: true });
    if (!emailRes.valid) {
      setSingleFieldError('wlEmail', emailRes.error);
      return;
    }
    clearFieldError('wlEmail');
    setWlBusy(true);
    setBanner(null);
    try {
      await api.upsertOidcWhitelistEntry(token, {
        email: emailRes.value.toLowerCase(),
        role: wlRole,
      });
      const res = await api.listOidcWhitelist(token);
      setWhitelist(res.entries);
      setWlEmail('');
      setBanner({ type: 'success', text: 'Email added to Staff OIDC whitelist.' });
    } catch (err) {
      setBanner({
        type: 'error',
        text: err instanceof ApiError ? err.message : 'Unable to save whitelist entry',
      });
    } finally {
      setWlBusy(false);
    }
  }

  async function handleDeleteWhitelistEntry(id: string) {
    setWlBusy(true);
    setBanner(null);
    try {
      await api.deleteOidcWhitelistEntry(token, id);
      setWhitelist((prev) => prev.filter((item) => item.id !== id));
    } catch (err) {
      setBanner({
        type: 'error',
        text: err instanceof ApiError ? err.message : 'Unable to delete whitelist entry',
      });
    } finally {
      setWlBusy(false);
    }
  }

  async function handleCopyRedirect() {
    try {
      await navigator.clipboard.writeText(computedOidcCallbackUrl);
      setCopiedRedirect(true);
      setTimeout(() => setCopiedRedirect(false), 2000);
    } catch {
      // Clipboard unsupported
    }
  }

  async function handleCopyWorkosRedirect() {
    try {
      await navigator.clipboard.writeText(computedWorkosCallbackUrl);
      setCopiedWorkosRedirect(true);
      setTimeout(() => setCopiedWorkosRedirect(false), 2000);
    } catch {
      // Clipboard unsupported
    }
  }

  async function handleSaveGuestAuth(e: FormEvent) {
    e.preventDefault();
    const baseRes = validateExternalUrlInput(workosBaseUrlOverride, {
      label: 'Public origin URL',
      required: false,
    });
    if (!baseRes.valid) {
      setSingleFieldError('workosBase', baseRes.error);
      return;
    }
    clearFieldError('workosBase');

    setSaving(true);
    setBanner(null);
    try {
      const updated = await api.updateGuestAuthSettings(token, {
        guestAuthMode,
        workosClientId: workosClientId.trim(),
        workosApiKey: workosApiKey || undefined,
        workosRedirectUri: workosBaseUrlOverride.trim() ? computedWorkosCallbackUrl : '',
      });
      hydrate(updated);
      setWorkosApiKey('');
      onSettingsChanged();
      setBanner({ type: 'success', text: 'WorkOS Loyalty AuthKit settings encrypted and saved.' });
    } catch (err) {
      setBanner({
        type: 'error',
        text: err instanceof ApiError ? err.message : 'Failed to save guest auth settings',
      });
    } finally {
      setSaving(false);
    }
  }

  async function handleTestWorkos() {
    setTestingWorkos(true);
    setBanner(null);
    try {
      const res = await api.testWorkosConnection(token);
      setBanner({ type: 'success', text: res.message });
    } catch (err) {
      setBanner({
        type: 'error',
        text: err instanceof ApiError ? err.message : 'WorkOS connection test failed',
      });
    } finally {
      setTestingWorkos(false);
    }
  }

  async function handleSaveSmtp(e: FormEvent) {
    e.preventDefault();
    const errs: Record<string, string> = {};

    const portRes = validateIntegerInput(smtpPortInput, {
      label: 'SMTP port',
      min: 1,
      max: 65535,
    });
    if (!portRes.valid) errs.smPort = portRes.error;

    const fromRes = validateEmailInput(smtpFromEmail, {
      label: 'Sender email',
      required: emailNotificationsEnabled,
    });
    if (!fromRes.valid) errs.smFrom = fromRes.error;

    if (emailNotificationsEnabled) {
      const hostRes = validateRequiredTextInput(smtpHost, { label: 'SMTP host' });
      if (!hostRes.valid) errs.smHost = hostRes.error;
    }

    setFieldErrors(errs);
    if (Object.keys(errs).length > 0 || !portRes.valid) return;

    setSaving(true);
    setBanner(null);
    try {
      const updated = await api.updateSmtpSettings(token, {
        smtpHost: smtpHost.trim(),
        smtpPort: portRes.value,
        smtpUser: smtpUser.trim(),
        smtpFromEmail: fromRes.valid ? fromRes.value : smtpFromEmail.trim(),
        smtpPassword: smtpPassword || undefined,
        emailNotificationsEnabled,
        emailStaffVerification,
        emailBookingConfirmations,
        emailActivityNotifications,
        emailCheckoutInvoices,
      });
      hydrate(updated);
      setSmtpPassword('');
      setBanner({ type: 'success', text: 'SMTP mailer and notification toggles saved.' });
    } catch (err) {
      setBanner({
        type: 'error',
        text: err instanceof ApiError ? err.message : 'Failed to save SMTP settings',
      });
    } finally {
      setSaving(false);
    }
  }

  async function handleSendTestEmail() {
    const recRes = validateEmailInput(testRecipient, {
      label: 'Test recipient email',
      required: true,
    });
    if (!recRes.valid) {
      setSingleFieldError('smTestRec', recRes.error);
      return;
    }
    clearFieldError('smTestRec');
    setTestingSmtp(true);
    setBanner(null);
    try {
      const res = await api.sendSmtpTestEmail(token, recRes.value);
      setBanner({ type: 'success', text: res.message });
    } catch (err) {
      setBanner({
        type: 'error',
        text: err instanceof ApiError ? err.message : 'SMTP test email failed',
      });
    } finally {
      setTestingSmtp(false);
    }
  }

  async function handleSavePayments(e: FormEvent) {
    e.preventDefault();
    const limitRes = validateMoneyInput(onlinePaymentLimitInput, {
      label: 'Online payment limit',
      minCents: 0,
      maxCents: 100_000_000,
    });
    if (!limitRes.valid) {
      setSingleFieldError('payLimit', limitRes.error);
      return;
    }
    clearFieldError('payLimit');

    setSaving(true);
    setBanner(null);
    try {
      const updated = await api.updatePaymentSettings(token, {
        paymentProvider,
        onlinePaymentLimitCents: limitRes.value,
        onlinePaymentLimitScope,
        stripePublishableKey: stripePublishableKey.trim(),
        stripeSecretKey: stripeSecretKey || undefined,
        stripeWebhookSecret: stripeWebhookSecret || undefined,
        airwallexEnvironment,
        airwallexClientId: airwallexClientId.trim(),
        airwallexApiKey: airwallexApiKey || undefined,
        airwallexWebhookSecret: airwallexWebhookSecret || undefined,
      });
      hydrate(updated);
      setStripeSecretKey('');
      setStripeWebhookSecret('');
      setAirwallexApiKey('');
      setAirwallexWebhookSecret('');
      onSettingsChanged();
      setBanner({
        type: 'success',
        text: 'Payment gateway vault and server-side threshold routing saved.',
      });
    } catch (err) {
      setBanner({
        type: 'error',
        text: err instanceof ApiError ? err.message : 'Failed to save payment configuration',
      });
    } finally {
      setSaving(false);
    }
  }

  async function handleSaveCaptcha(e: FormEvent) {
    e.preventDefault();
    const errs: Record<string, string> = {};

    let minScore = 0.5;
    if (captchaProvider === CaptchaProvider.GOOGLE_RECAPTCHA_V3) {
      const scoreRes = validateDecimalInput(captchaRecaptchaMinScoreInput, {
        label: 'Minimum score threshold',
        min: 0,
        max: 1,
      });
      if (!scoreRes.valid) {
        errs.capScore = scoreRes.error;
      } else {
        minScore = scoreRes.value;
      }
    }

    if (captchaProvider === CaptchaProvider.CAP_STANDALONE) {
      const epRes = validateExternalUrlInput(captchaCapEndpoint, {
        label: 'Cap instance endpoint',
        required: true,
      });
      if (!epRes.valid) errs.capEndpoint = epRes.error;
    }

    if (
      captchaProvider !== CaptchaProvider.NONE &&
      captchaProvider !== CaptchaProvider.ALTCHA &&
      captchaProvider !== CaptchaProvider.CAP_EMBEDDED
    ) {
      const skRes = validateRequiredTextInput(captchaSiteKey, { label: 'Public site key' });
      if (!skRes.valid) errs.capSiteKey = skRes.error;
    }

    setFieldErrors(errs);
    if (Object.keys(errs).length > 0) return;

    setSaving(true);
    setBanner(null);
    setTestCaptchaResult(null);
    try {
      const updated = await api.updateCaptchaSettings(token, {
        captchaProvider,
        captchaSiteKey: captchaSiteKey.trim(),
        captchaSecretKey: captchaSecretKey.trim() || undefined,
        clearCaptchaSecretKey,
        captchaCapEndpoint: captchaCapEndpoint.trim(),
        captchaRecaptchaMinScore: minScore,
        captchaActions,
      });
      hydrate(updated);
      setCaptchaSecretKey('');
      setTestCaptchaResetKey((k) => k + 1);
      onSettingsChanged();
      setBanner({
        type: 'success',
        text: 'Bot protection provider and guest action policies saved.',
      });
    } catch (err) {
      setBanner({
        type: 'error',
        text: err instanceof ApiError ? err.message : 'Failed to save bot protection settings',
      });
    } finally {
      setSaving(false);
    }
  }

  async function handleTestCaptcha() {
    if (!testCaptchaToken) return;
    setTestingCaptcha(true);
    setTestCaptchaResult(null);
    try {
      const res = await api.testCaptchaVerification(token, testCaptchaToken);
      setTestCaptchaResult({ type: 'success', text: res.message });
    } catch (err) {
      setTestCaptchaResult({
        type: 'error',
        text: err instanceof ApiError ? err.message : 'CAPTCHA verification test failed.',
      });
    } finally {
      setTestingCaptcha(false);
      setTestCaptchaToken(null);
      setTestCaptchaResetKey((k) => k + 1);
    }
  }

  async function handleSaveLegal(e: FormEvent) {
    e.preventDefault();
    const errs: Record<string, string> = {};

    const checks = [
      {
        idPrefix: 'legal-terms',
        title: 'Terms of Service',
        mode: termsMode,
        externalUrl: termsExternalUrl,
        content: termsContent,
      },
      {
        idPrefix: 'legal-privacy',
        title: 'Privacy Policy',
        mode: privacyMode,
        externalUrl: privacyExternalUrl,
        content: privacyContent,
      },
      {
        idPrefix: 'legal-cookies',
        title: 'Cookie Policy',
        mode: cookiePolicyMode,
        externalUrl: cookiePolicyExternalUrl,
        content: cookiePolicyContent,
      },
    ];

    for (const p of checks) {
      if (p.mode === LegalPolicyMode.EXTERNAL_URL) {
        const res = validateExternalUrlInput(p.externalUrl, {
          label: `${p.title} URL`,
          required: true,
        });
        if (!res.valid) errs[`${p.idPrefix}-url`] = res.error;
      } else if (p.mode === LegalPolicyMode.HOSTED_TEXT) {
        const res = validateRequiredTextInput(p.content, {
          label: `${p.title} policy text`,
          minLength: 1,
        });
        if (!res.valid) errs[`${p.idPrefix}-text`] = res.error;
      }
    }

    setFieldErrors(errs);
    if (Object.keys(errs).length > 0) return;

    setSaving(true);
    setBanner(null);
    try {
      const updated = await api.updateLegalSettings(token, {
        termsMode,
        termsExternalUrl: termsExternalUrl.trim(),
        termsContent,
        privacyMode,
        privacyExternalUrl: privacyExternalUrl.trim(),
        privacyContent,
        cookiePolicyMode,
        cookiePolicyExternalUrl: cookiePolicyExternalUrl.trim(),
        cookiePolicyContent,
      });
      hydrate(updated);
      onSettingsChanged();
      setBanner({
        type: 'success',
        text: 'Legal & Compliance policies saved and published to guest portals.',
      });
    } catch (err) {
      setBanner({
        type: 'error',
        text: err instanceof ApiError ? err.message : 'Failed to save legal policies',
      });
    } finally {
      setSaving(false);
    }
  }

  const tabs: Array<{ id: SettingsTab; label: string; icon: typeof ShieldCheck }> = [
    { id: 'branding', label: 'Branding & Tax', icon: Building2 },
    { id: 'auth', label: 'OIDC & WorkOS AuthKit', icon: KeyRound },
    { id: 'smtp', label: 'SMTP & Email Toggles', icon: Mail },
    { id: 'payments', label: 'Payment Gateways', icon: CreditCard },
    { id: 'security', label: 'Security & Bot Protection', icon: ShieldCheck },
    { id: 'legal', label: 'Legal & Compliance', icon: Scale },
  ];

  return (
    <AdminLayout
      currentUser={currentUser}
      currentRoute={currentRoute}
      onNavigate={onNavigate}
      title={tab === 'payments' ? 'Payment Gateways & Threshold Routing' : 'System Settings & Vault'}
      subtitle="Encrypted Property Configuration"
      actions={
        <div className="flex flex-wrap gap-1 rounded-lg border border-stone-200 bg-white p-1">
          {tabs.map((item) => {
            const Icon = item.icon;
            const active = tab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  setTab(item.id);
                  setBanner(null);
                  if (item.id === 'payments' && currentRoute !== '/admin/settings/payments') {
                    onNavigate('/admin/settings/payments');
                  } else if (item.id !== 'payments' && currentRoute === '/admin/settings/payments') {
                    onNavigate('/admin/settings');
                  }
                }}
                className={`inline-flex cursor-pointer items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium whitespace-nowrap shrink-0 transition-colors ${
                  active ? 'bg-[#1C1917] text-white' : 'text-stone-600 hover:bg-stone-100'
                }`}
              >
                <Icon className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{item.label}</span>
              </button>
            );
          })}
        </div>
      }
    >
      {banner && (
        <div
          role={banner.type === 'error' ? 'alert' : 'status'}
          className={`mb-5 flex items-center gap-2 rounded-md border px-4 py-3 text-xs font-medium ${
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

      {loading || !settings ? (
        <div className="rounded-lg border border-stone-200 bg-white p-8 text-sm text-stone-500">
          Loading encrypted property configuration...
        </div>
      ) : (
        <div className="space-y-6">
          {/* TAB 1: BRANDING, LOGO & TAX */}
          {tab === 'branding' && (
            <div className="space-y-6">
              <div className="flex flex-wrap items-center justify-between gap-4 rounded-lg border border-stone-200 bg-white p-5">
                <div className="flex items-center gap-4">
                  <div className="flex h-14 w-14 items-center justify-center overflow-hidden rounded-md border border-stone-200 bg-stone-50">
                    {settings.logoUrl ? (
                      <img
                        src={settings.logoUrl}
                        alt="Property logo"
                        className="h-full w-full object-cover"
                      />
                    ) : (
                      <span className="font-serif text-lg text-stone-400">
                        {hotelName.trim().slice(0, 2).toUpperCase() || '—'}
                      </span>
                    )}
                  </div>
                  <div>
                    <div className="text-sm font-semibold text-[#1C1917]">
                      Property Logo (Receipts, Invoices &amp; Guest Portal)
                    </div>
                    <div className="mt-0.5 text-xs text-stone-500">
                      PNG or JPEG recommended for embedded PDFKit Tax Invoices. Stored securely on volume.
                    </div>
                  </div>
                </div>
                <label className="inline-flex cursor-pointer items-center gap-2 rounded-md border border-stone-200 bg-white px-3.5 py-2 text-xs font-medium text-[#1C1917] hover:bg-stone-50">
                  <Upload className="h-3.5 w-3.5 text-stone-500" aria-hidden="true" />
                  <span>Upload Logo</span>
                  <input
                    type="file"
                    accept="image/png,image/jpeg,image/webp"
                    className="sr-only"
                    onChange={(e) => void handleLogoUpload(e)}
                  />
                </label>
              </div>

              <form
                noValidate
                onSubmit={handleSaveBranding}
                className="space-y-5 rounded-lg border border-stone-200 bg-white p-6"
              >
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <div>
                    <label htmlFor="br-name" className="block text-xs font-medium text-stone-700">
                      Hotel Name
                    </label>
                    <input
                      id="br-name"
                      type="text"
                      value={hotelName}
                      onChange={(e) => {
                        setHotelName(e.target.value);
                        clearFieldError('brName');
                      }}
                      onBlur={() =>
                        setSingleFieldError(
                          'brName',
                          validateRequiredTextInput(hotelName, {
                            label: 'Hotel name',
                            minLength: 2,
                            maxLength: 100,
                          }).error
                        )
                      }
                      aria-invalid={Boolean(fieldErrors.brName)}
                      className={`mt-1 block w-full rounded-md border px-3 py-2 text-sm ${fieldInputBorderClass(
                        Boolean(fieldErrors.brName)
                      )}`}
                    />
                    <FieldError error={fieldErrors.brName} />
                  </div>
                  <div>
                    <label htmlFor="br-tag" className="block text-xs font-medium text-stone-700">
                      Guest Portal Tagline
                    </label>
                    <input
                      id="br-tag"
                      type="text"
                      value={hotelTagline}
                      onChange={(e) => setHotelTagline(e.target.value)}
                      className="mt-1 block w-full rounded-md border border-stone-300 px-3 py-2 text-sm"
                    />
                  </div>
                  <div>
                    <label htmlFor="br-addr" className="block text-xs font-medium text-stone-700">
                      Street Address
                    </label>
                    <input
                      id="br-addr"
                      type="text"
                      value={address}
                      onChange={(e) => setAddress(e.target.value)}
                      className="mt-1 block w-full rounded-md border border-stone-300 px-3 py-2 text-sm"
                    />
                  </div>
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label htmlFor="br-city" className="block text-xs font-medium text-stone-700">
                        City
                      </label>
                      <input
                        id="br-city"
                        type="text"
                        value={city}
                        onChange={(e) => setCity(e.target.value)}
                        className="mt-1 block w-full rounded-md border border-stone-300 px-3 py-2 text-sm"
                      />
                    </div>
                    <div>
                      <label htmlFor="br-country" className="block text-xs font-medium text-stone-700">
                        Country
                      </label>
                      <input
                        id="br-country"
                        type="text"
                        value={country}
                        onChange={(e) => setCountry(e.target.value)}
                        className="mt-1 block w-full rounded-md border border-stone-300 px-3 py-2 text-sm"
                      />
                    </div>
                  </div>
                  <div>
                    <label htmlFor="br-phone" className="block text-xs font-medium text-stone-700">
                      Phone
                    </label>
                    <input
                      id="br-phone"
                      type="text"
                      value={phone}
                      onChange={(e) => setPhone(e.target.value)}
                      className="mt-1 block w-full rounded-md border border-stone-300 px-3 py-2 font-mono text-sm tabular-nums"
                    />
                  </div>
                  <div>
                    <label htmlFor="br-email" className="block text-xs font-medium text-stone-700">
                      Concierge Email
                    </label>
                    <input
                      id="br-email"
                      type="email"
                      value={contactEmail}
                      onChange={(e) => {
                        setContactEmail(e.target.value);
                        clearFieldError('brEmail');
                      }}
                      onBlur={() =>
                        setSingleFieldError(
                          'brEmail',
                          validateEmailInput(contactEmail, {
                            label: 'Concierge email',
                            required: false,
                          }).error
                        )
                      }
                      aria-invalid={Boolean(fieldErrors.brEmail)}
                      className={`mt-1 block w-full rounded-md border px-3 py-2 text-sm ${fieldInputBorderClass(
                        Boolean(fieldErrors.brEmail)
                      )}`}
                    />
                    <FieldError error={fieldErrors.brEmail} />
                  </div>
                  <div>
                    <label htmlFor="br-taxid" className="block text-xs font-medium text-stone-700">
                      Property Tax ID / VAT Registration
                    </label>
                    <input
                      id="br-taxid"
                      type="text"
                      value={taxId}
                      onChange={(e) => setTaxId(e.target.value)}
                      placeholder="US-EIN-94-0000000"
                      className="mt-1 block w-full rounded-md border border-stone-300 px-3 py-2 font-mono text-sm"
                    />
                  </div>
                  <div>
                    <label htmlFor="br-tz" className="block text-xs font-medium text-stone-700">
                      Timezone
                    </label>
                    <input
                      id="br-tz"
                      type="text"
                      value={timezone}
                      onChange={(e) => {
                        setTimezone(e.target.value);
                        clearFieldError('brTz');
                      }}
                      onBlur={() =>
                        setSingleFieldError(
                          'brTz',
                          validateRequiredTextInput(timezone, {
                            label: 'Timezone',
                            minLength: 2,
                            maxLength: 64,
                          }).error
                        )
                      }
                      aria-invalid={Boolean(fieldErrors.brTz)}
                      className={`mt-1 block w-full rounded-md border px-3 py-2 text-sm ${fieldInputBorderClass(
                        Boolean(fieldErrors.brTz)
                      )}`}
                    />
                    <FieldError error={fieldErrors.brTz} />
                  </div>
                  <div className="grid grid-cols-3 gap-3 sm:col-span-2">
                    <div>
                      <label htmlFor="br-curr" className="block text-xs font-medium text-stone-700">
                        ISO Currency
                      </label>
                      <input
                        id="br-curr"
                        type="text"
                        maxLength={3}
                        value={currency}
                        onChange={(e) => {
                          setCurrency(e.target.value);
                          clearFieldError('brCurr');
                        }}
                        onBlur={() =>
                          setSingleFieldError(
                            'brCurr',
                            validateRequiredTextInput(currency, {
                              label: 'ISO currency',
                              exactLength: 3,
                              pattern: /^[A-Za-z]{3}$/,
                              patternMessage: 'Enter a 3-letter ISO currency code (e.g. USD)',
                            }).error
                          )
                        }
                        aria-invalid={Boolean(fieldErrors.brCurr)}
                        className={`mt-1 block w-full rounded-md border px-3 py-2 font-mono text-sm uppercase ${fieldInputBorderClass(
                          Boolean(fieldErrors.brCurr)
                        )}`}
                      />
                      <FieldError error={fieldErrors.brCurr} />
                    </div>
                    <div>
                      <label htmlFor="br-in" className="block text-xs font-medium text-stone-700">
                        Check-In (HH:MM)
                      </label>
                      <input
                        id="br-in"
                        type="text"
                        value={checkInTime}
                        onChange={(e) => {
                          setCheckInTime(e.target.value);
                          clearFieldError('brIn');
                        }}
                        onBlur={() =>
                          setSingleFieldError(
                            'brIn',
                            validateRequiredTextInput(checkInTime, {
                              label: 'Check-in time',
                              pattern: /^([01]\d|2[0-3]):[0-5]\d$/,
                              patternMessage: 'Use 24-hour HH:MM format (e.g. 15:00)',
                            }).error
                          )
                        }
                        aria-invalid={Boolean(fieldErrors.brIn)}
                        className={`mt-1 block w-full rounded-md border px-3 py-2 font-mono text-sm tabular-nums ${fieldInputBorderClass(
                          Boolean(fieldErrors.brIn)
                        )}`}
                      />
                      <FieldError error={fieldErrors.brIn} />
                    </div>
                    <div>
                      <label htmlFor="br-out" className="block text-xs font-medium text-stone-700">
                        Check-Out (HH:MM)
                      </label>
                      <input
                        id="br-out"
                        type="text"
                        value={checkOutTime}
                        onChange={(e) => {
                          setCheckOutTime(e.target.value);
                          clearFieldError('brOut');
                        }}
                        onBlur={() =>
                          setSingleFieldError(
                            'brOut',
                            validateRequiredTextInput(checkOutTime, {
                              label: 'Check-out time',
                              pattern: /^([01]\d|2[0-3]):[0-5]\d$/,
                              patternMessage: 'Use 24-hour HH:MM format (e.g. 11:00)',
                            }).error
                          )
                        }
                        aria-invalid={Boolean(fieldErrors.brOut)}
                        className={`mt-1 block w-full rounded-md border px-3 py-2 font-mono text-sm tabular-nums ${fieldInputBorderClass(
                          Boolean(fieldErrors.brOut)
                        )}`}
                      />
                      <FieldError error={fieldErrors.brOut} />
                    </div>
                  </div>
                  <div>
                    <label htmlFor="br-taxbps" className="block text-xs font-medium text-stone-700">
                      Tax Rate (Basis Points: 1200 = 12.00%)
                    </label>
                    <input
                      id="br-taxbps"
                      type="text"
                      inputMode="numeric"
                      value={taxRateBpsInput}
                      onChange={(e) => {
                        setTaxRateBpsInput(e.target.value);
                        clearFieldError('brTaxBps');
                      }}
                      onBlur={() =>
                        setSingleFieldError(
                          'brTaxBps',
                          validateIntegerInput(taxRateBpsInput, {
                            label: 'Tax rate basis points',
                            min: 0,
                            max: 5000,
                          }).error
                        )
                      }
                      aria-invalid={Boolean(fieldErrors.brTaxBps)}
                      placeholder="1200"
                      className={`mt-1 block w-full rounded-md border px-3 py-2 font-mono text-sm tabular-nums ${fieldInputBorderClass(
                        Boolean(fieldErrors.brTaxBps)
                      )}`}
                    />
                    <FieldError error={fieldErrors.brTaxBps} />
                  </div>
                  <div className="flex items-end">
                    <label className="flex w-full cursor-pointer items-start gap-2.5 rounded-md border border-stone-200 bg-stone-50/70 p-3 text-xs">
                      <input
                        id="br-public-booking"
                        type="checkbox"
                        checked={publicBookingEnabled}
                        onChange={(e) => setPublicBookingEnabled(e.target.checked)}
                        className="mt-0.5 h-4 w-4 rounded border-stone-300"
                      />
                      <div>
                        <div className="font-medium text-[#1C1917]">
                          Enable Public Online Room Booking (/book)
                        </div>
                        <div className="mt-0.5 text-[11px] text-stone-500">
                          Shows &ldquo;Book a Room&rdquo; on Guest Stay Login and enables direct online reservations.
                        </div>
                      </div>
                    </label>
                  </div>
                </div>
                <div className="flex justify-end border-t border-stone-200 pt-4">
                  <button
                    type="submit"
                    disabled={saving}
                    className="cursor-pointer rounded-md bg-[#1C1917] px-4 py-2 text-xs font-medium text-white hover:bg-stone-800 disabled:opacity-60"
                  >
                    {saving ? 'Saving...' : 'Save Branding & Tax Settings'}
                  </button>
                </div>
              </form>
            </div>
          )}

          {/* TAB 2: OIDC SSO & WORKOS AUTHKIT */}
          {tab === 'auth' && (
            <div className="space-y-6">
              {/* Guest Portal WorkOS AuthKit */}
              <form
                noValidate
                onSubmit={handleSaveGuestAuth}
                className="space-y-5 rounded-lg border border-stone-200 bg-white p-6"
              >
                <div className="flex flex-wrap items-start justify-between gap-4 border-b border-stone-200 pb-4">
                  <div>
                    <h2 className="text-base font-semibold text-[#1C1917]">
                      Loyalty Portal Authentication (WorkOS AuthKit for /loyalty)
                    </h2>
                    <p className="mt-1 text-xs text-stone-500">
                      Used exclusively on /loyalty for Loyalty Members. Guest Stay access (/) uses Room Number + Check-In Code locally.
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={testingWorkos}
                    onClick={() => void handleTestWorkos()}
                    className="cursor-pointer rounded-md border border-stone-200 bg-white px-3 py-1.5 text-xs font-medium text-[#1C1917] hover:bg-stone-50 disabled:opacity-60"
                  >
                    {testingWorkos ? 'Testing WorkOS...' : 'Test WorkOS Connection'}
                  </button>
                </div>

                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <div>
                    <label htmlFor="ga-cid" className="block text-xs font-medium text-stone-700">
                      WorkOS Client ID
                    </label>
                    <input
                      id="ga-cid"
                      type="text"
                      value={workosClientId}
                      onChange={(e) => setWorkosClientId(e.target.value)}
                      placeholder="client_01..."
                      className="mt-1 block w-full rounded-md border border-stone-300 px-3 py-2 font-mono text-sm"
                    />
                  </div>

                  <div>
                    <div className="flex items-center justify-between">
                      <label htmlFor="ga-key" className="block text-xs font-medium text-stone-700">
                        WorkOS API Key
                      </label>
                      <SecretBadge status={settings.secrets.workosApiKey} />
                    </div>
                    <input
                      id="ga-key"
                      type="password"
                      value={workosApiKey}
                      onChange={(e) => setWorkosApiKey(e.target.value)}
                      placeholder="sk_live_... or sk_test_..."
                      className="mt-1 block w-full rounded-md border border-stone-300 px-3 py-2 font-mono text-sm"
                    />
                  </div>

                  <div className="sm:col-span-2 space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <label htmlFor="ga-redir" className="block text-xs font-medium text-stone-700">
                        WorkOS Redirect URI (Callback URL)
                      </label>
                      <button
                        type="button"
                        onClick={() => void handleCopyWorkosRedirect()}
                        className="inline-flex cursor-pointer items-center gap-1 rounded border border-stone-200 bg-white px-2.5 py-1 text-[11px] font-medium text-[#1C1917] hover:bg-stone-50"
                      >
                        {copiedWorkosRedirect ? (
                          <>
                            <Check className="h-3 w-3 text-emerald-700" aria-hidden="true" />
                            <span>Copied</span>
                          </>
                        ) : (
                          <>
                            <Copy className="h-3 w-3" aria-hidden="true" />
                            <span>Copy</span>
                          </>
                        )}
                      </button>
                    </div>
                    <input
                      id="ga-redir"
                      type="text"
                      readOnly
                      value={computedWorkosCallbackUrl}
                      className="block w-full rounded-md border border-stone-300 bg-stone-50 px-3 py-2 font-mono text-sm text-[#1C1917]"
                    />
                    <p className="text-[11px] text-stone-500">
                      Copy this Redirect URI and register it in your WorkOS Dashboard &rarr; Redirects.
                    </p>
                    <details className="rounded-md border border-stone-200 bg-stone-50/60 px-3 py-2">
                      <summary className="cursor-pointer text-xs font-medium text-stone-700">
                        Override Public Base URL (optional reverse proxy)
                      </summary>
                      <div className="mt-2.5 space-y-1">
                        <label
                          htmlFor="ga-base-override"
                          className="block text-[11px] font-medium text-stone-600"
                        >
                          Public Origin (leave blank to detect automatically)
                        </label>
                        <input
                          id="ga-base-override"
                          type="url"
                          value={workosBaseUrlOverride}
                          onChange={(e) => {
                            setWorkosBaseUrlOverride(e.target.value);
                            clearFieldError('workosBase');
                          }}
                          onBlur={() =>
                            setSingleFieldError(
                              'workosBase',
                              validateExternalUrlInput(workosBaseUrlOverride, {
                                label: 'Public origin URL',
                                required: false,
                              }).error
                            )
                          }
                          aria-invalid={Boolean(fieldErrors.workosBase)}
                          placeholder="https://yourhotel.com"
                          className={`block w-full rounded-md border bg-white px-3 py-1.5 font-mono text-xs ${fieldInputBorderClass(
                            Boolean(fieldErrors.workosBase)
                          )}`}
                        />
                        <FieldError error={fieldErrors.workosBase} />
                      </div>
                    </details>
                  </div>
                </div>

                <div className="flex justify-end border-t border-stone-200 pt-4">
                  <button
                    type="submit"
                    disabled={saving}
                    className="cursor-pointer rounded-md bg-[#1C1917] px-4 py-2 text-xs font-medium text-white hover:bg-stone-800 disabled:opacity-60"
                  >
                    Save WorkOS Loyalty Auth Settings
                  </button>
                </div>
              </form>

              {/* Staff Dynamic OIDC SSO & Access Policy */}
              <div className="space-y-6 rounded-lg border border-stone-200 bg-white p-6">
                <form noValidate onSubmit={handleSaveOidc} className="space-y-5">
                  <div className="flex flex-wrap items-center justify-between gap-4 border-b border-stone-200 pb-4">
                    <div>
                      <h2 className="text-base font-semibold text-[#1C1917]">
                        Staff Operations OIDC SSO (/staff)
                      </h2>
                      <p className="mt-1 text-xs text-stone-500">
                        Configure identity provider, redirect callback, auto-provisioning policy, or local testing sign-on.
                      </p>
                    </div>
                    <label className="inline-flex cursor-pointer items-center gap-2 text-xs font-medium">
                      <input
                        type="checkbox"
                        checked={oidcEnabled}
                        onChange={(e) => setOidcEnabled(e.target.checked)}
                        className="h-4 w-4 rounded border-stone-300"
                      />
                      <span>Enable Staff OIDC SSO</span>
                    </label>
                  </div>

                  <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                    <div>
                      <label htmlFor="oidc-iss" className="block text-xs font-medium text-stone-700">
                        OIDC Issuer URL
                      </label>
                      <input
                        id="oidc-iss"
                        type="url"
                        value={oidcIssuerUrl}
                        onChange={(e) => {
                          setOidcIssuerUrl(e.target.value);
                          clearFieldError('oidcIss');
                        }}
                        onBlur={() =>
                          setSingleFieldError(
                            'oidcIss',
                            validateExternalUrlInput(oidcIssuerUrl, {
                              label: 'OIDC Issuer URL',
                              required: oidcEnabled,
                            }).error
                          )
                        }
                        aria-invalid={Boolean(fieldErrors.oidcIss)}
                        placeholder="https://idp.yourhotel.com"
                        className={`mt-1 block w-full rounded-md border px-3 py-2 text-sm ${fieldInputBorderClass(
                          Boolean(fieldErrors.oidcIss)
                        )}`}
                      />
                      <FieldError error={fieldErrors.oidcIss} />
                    </div>
                    <div>
                      <label htmlFor="oidc-cid" className="block text-xs font-medium text-stone-700">
                        OIDC Client ID
                      </label>
                      <input
                        id="oidc-cid"
                        type="text"
                        value={oidcClientId}
                        onChange={(e) => {
                          setOidcClientId(e.target.value);
                          clearFieldError('oidcCid');
                        }}
                        onBlur={() =>
                          setSingleFieldError(
                            'oidcCid',
                            oidcEnabled
                              ? validateRequiredTextInput(oidcClientId, {
                                  label: 'OIDC Client ID',
                                }).error
                              : null
                          )
                        }
                        aria-invalid={Boolean(fieldErrors.oidcCid)}
                        className={`mt-1 block w-full rounded-md border px-3 py-2 font-mono text-sm ${fieldInputBorderClass(
                          Boolean(fieldErrors.oidcCid)
                        )}`}
                      />
                      <FieldError error={fieldErrors.oidcCid} />
                    </div>
                    <div className="sm:col-span-2">
                      <div className="flex items-center justify-between">
                        <label htmlFor="oidc-sec" className="block text-xs font-medium text-stone-700">
                          OIDC Client Secret
                        </label>
                        <SecretBadge status={settings.secrets.oidcClientSecret} />
                      </div>
                      <input
                        id="oidc-sec"
                        type="password"
                        value={oidcClientSecret}
                        onChange={(e) => setOidcClientSecret(e.target.value)}
                        placeholder="Enter secret to set or rotate"
                        className="mt-1 block w-full rounded-md border border-stone-300 px-3 py-2 font-mono text-sm"
                      />
                    </div>

                    <div className="sm:col-span-2 space-y-2">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <label htmlFor="oidc-redir" className="block text-xs font-medium text-stone-700">
                          OIDC Redirect URI (Callback URL)
                        </label>
                        <button
                          type="button"
                          onClick={() => void handleCopyRedirect()}
                          className="inline-flex cursor-pointer items-center gap-1 rounded border border-stone-200 bg-white px-2.5 py-1 text-[11px] font-medium text-[#1C1917] hover:bg-stone-50"
                        >
                          {copiedRedirect ? (
                            <>
                              <Check className="h-3 w-3 text-emerald-700" aria-hidden="true" />
                              <span>Copied</span>
                            </>
                          ) : (
                            <>
                              <Copy className="h-3 w-3" aria-hidden="true" />
                              <span>Copy</span>
                            </>
                          )}
                        </button>
                      </div>
                      <input
                        id="oidc-redir"
                        type="text"
                        readOnly
                        value={computedOidcCallbackUrl}
                        className="block w-full rounded-md border border-stone-300 bg-stone-50 px-3 py-2 font-mono text-sm text-[#1C1917]"
                      />
                      <p className="text-[11px] text-stone-500">
                        Copy this Redirect URI and register it in your Identity Provider&apos;s Allowed Callback / Redirect URLs.
                      </p>
                      <details className="rounded-md border border-stone-200 bg-stone-50/60 px-3 py-2">
                        <summary className="cursor-pointer text-xs font-medium text-stone-700">
                          Override Public Base URL (optional reverse proxy)
                        </summary>
                        <div className="mt-2.5 space-y-1">
                          <label
                            htmlFor="oidc-base-override"
                            className="block text-[11px] font-medium text-stone-600"
                          >
                            Public Origin (leave blank to detect automatically)
                          </label>
                          <input
                            id="oidc-base-override"
                            type="url"
                            value={oidcBaseUrlOverride}
                            onChange={(e) => {
                              setOidcBaseUrlOverride(e.target.value);
                              clearFieldError('oidcBase');
                            }}
                            onBlur={() =>
                              setSingleFieldError(
                                'oidcBase',
                                validateExternalUrlInput(oidcBaseUrlOverride, {
                                  label: 'Public origin URL',
                                  required: false,
                                }).error
                              )
                            }
                            aria-invalid={Boolean(fieldErrors.oidcBase)}
                            placeholder="https://yourhotel.com"
                            className={`block w-full rounded-md border bg-white px-3 py-1.5 font-mono text-xs ${fieldInputBorderClass(
                              Boolean(fieldErrors.oidcBase)
                            )}`}
                          />
                          <FieldError error={fieldErrors.oidcBase} />
                        </div>
                      </details>
                    </div>
                  </div>

                  {/* SSO Access Policy */}
                  <div className="space-y-4 border-t border-stone-200 pt-5">
                    <div>
                      <div className="text-xs font-semibold text-[#1C1917]">
                        SSO Access Policy &amp; Auto-Provisioning
                      </div>
                      <p className="mt-0.5 text-xs text-stone-500">
                        Verified OIDC staff matching this policy are provisioned automatically without pre-creating directory accounts.
                      </p>
                    </div>

                    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                      <div>
                        <label htmlFor="oidc-policy" className="block text-xs font-medium text-stone-700">
                          Policy Mode
                        </label>
                        <select
                          id="oidc-policy"
                          value={oidcAccessPolicy}
                          onChange={(e) => setOidcAccessPolicy(e.target.value as OidcAccessPolicy)}
                          className="mt-1 block w-full rounded-md border border-stone-300 bg-white px-3 py-2 text-sm"
                        >
                          <option value="ALLOWED_DOMAINS">Allowed Email Domain(s)</option>
                          <option value="EMAIL_WHITELIST">Explicit Email Whitelist</option>
                        </select>
                      </div>

                      {oidcAccessPolicy === 'ALLOWED_DOMAINS' && (
                        <div>
                          <label htmlFor="oidc-def-role" className="block text-xs font-medium text-stone-700">
                            Default Role for New Domain Users
                          </label>
                          <select
                            id="oidc-def-role"
                            value={oidcDefaultRole}
                            onChange={(e) =>
                              setOidcDefaultRole(
                                e.target.value as UserRole.FRONT_DESK | UserRole.HOUSEKEEPING
                              )
                            }
                            className="mt-1 block w-full rounded-md border border-stone-300 bg-white px-3 py-2 text-sm"
                          >
                            <option value={UserRole.FRONT_DESK}>Front Desk</option>
                            <option value={UserRole.HOUSEKEEPING}>Housekeeping</option>
                          </select>
                        </div>
                      )}
                    </div>

                    {oidcAccessPolicy === 'ALLOWED_DOMAINS' && (
                      <div>
                        <label htmlFor="oidc-domains" className="block text-xs font-medium text-stone-700">
                          Allowed Email Domain(s) (comma-separated)
                        </label>
                        <input
                          id="oidc-domains"
                          type="text"
                          value={oidcAllowedDomains}
                          onChange={(e) => {
                            setOidcAllowedDomains(e.target.value);
                            clearFieldError('oidcDomains');
                          }}
                          onBlur={() =>
                            setSingleFieldError(
                              'oidcDomains',
                              oidcEnabled
                                ? validateRequiredTextInput(oidcAllowedDomains, {
                                    label: 'Allowed email domain(s)',
                                  }).error
                                : null
                            )
                          }
                          aria-invalid={Boolean(fieldErrors.oidcDomains)}
                          placeholder="example.com, operations.example.com"
                          className={`mt-1 block w-full rounded-md border px-3 py-2 font-mono text-sm ${fieldInputBorderClass(
                            Boolean(fieldErrors.oidcDomains)
                          )}`}
                        />
                        <FieldError error={fieldErrors.oidcDomains} />
                      </div>
                    )}
                  </div>

                  {/* Local Testing Login Mode */}
                  <div className="flex flex-wrap items-center justify-between gap-4 rounded-md border border-stone-200 bg-stone-50/70 p-4">
                    <div>
                      <div className="text-xs font-semibold text-[#1C1917]">
                        Allow Local Staff Sign-On (Testing / No-SSO)
                      </div>
                      <p className="mt-0.5 text-xs text-stone-500">
                        Enables email + password sign-in on /staff for testing when an external IdP is unavailable.
                      </p>
                    </div>
                    <label className="inline-flex cursor-pointer items-center gap-2 text-xs font-medium">
                      <input
                        type="checkbox"
                        checked={allowLocalStaffLogin}
                        onChange={(e) => setAllowLocalStaffLogin(e.target.checked)}
                        className="h-4 w-4 rounded border-stone-300"
                      />
                      <span>Enabled</span>
                    </label>
                  </div>

                  <div className="flex justify-end border-t border-stone-200 pt-4">
                    <button
                      type="submit"
                      disabled={saving}
                      className="cursor-pointer rounded-md bg-[#1C1917] px-4 py-2 text-xs font-medium text-white hover:bg-stone-800 disabled:opacity-60"
                    >
                      Save OIDC SSO Settings
                    </button>
                  </div>
                </form>

                {/* Email Whitelist Panel */}
                <div className="border-t border-stone-200 pt-5 space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h3 className="text-sm font-semibold text-[#1C1917]">
                        SSO Email Whitelist ({whitelist.length})
                      </h3>
                      <p className="text-xs text-stone-500">
                        {oidcAccessPolicy === 'EMAIL_WHITELIST'
                          ? 'Active policy: only emails listed below are authorized for OIDC login.'
                          : 'Switch Policy Mode to Explicit Email Whitelist above to enforce this list.'}
                      </p>
                    </div>
                  </div>

                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <input
                        type="email"
                        value={wlEmail}
                        onChange={(e) => {
                          setWlEmail(e.target.value);
                          clearFieldError('wlEmail');
                        }}
                        placeholder="staff@example.com"
                        aria-label="Whitelist email address"
                        aria-invalid={Boolean(fieldErrors.wlEmail)}
                        className={`flex-1 min-w-[200px] rounded-md border px-3 py-1.5 text-sm ${fieldInputBorderClass(
                          Boolean(fieldErrors.wlEmail)
                        )}`}
                      />
                      <select
                        aria-label="Whitelist assigned role"
                        value={wlRole}
                        onChange={(e) =>
                          setWlRole(
                            e.target.value as
                              | UserRole.ADMIN
                              | UserRole.MANAGER
                              | UserRole.FRONT_DESK
                              | UserRole.HOUSEKEEPING
                          )
                        }
                        className="rounded-md border border-stone-300 bg-white px-3 py-1.5 text-sm"
                      >
                        <option value={UserRole.FRONT_DESK}>Front Desk</option>
                        <option value={UserRole.HOUSEKEEPING}>Housekeeping</option>
                        <option value={UserRole.MANAGER}>Manager</option>
                        <option value={UserRole.ADMIN}>Administrator</option>
                      </select>
                      <button
                        type="button"
                        disabled={wlBusy}
                        onClick={() => void handleAddWhitelistEntry()}
                        className="inline-flex cursor-pointer items-center gap-1.5 rounded-md bg-[#1C1917] px-3.5 py-1.5 text-xs font-medium text-white hover:bg-stone-800 disabled:opacity-50"
                      >
                        <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Add to Whitelist</span>
                      </button>
                    </div>
                    <FieldError error={fieldErrors.wlEmail} />
                  </div>

                  {whitelist.length === 0 ? (
                    <div className="rounded-md border border-stone-200 bg-stone-50/50 px-4 py-3 text-xs text-stone-500">
                      No whitelisted emails added yet.
                    </div>
                  ) : (
                    <div className="overflow-hidden rounded-md border border-stone-200">
                      <table className="w-full border-collapse text-left text-xs">
                        <thead>
                          <tr className="border-b border-stone-200 bg-stone-50 text-stone-500">
                            <th className="px-4 py-2">Email</th>
                            <th className="px-4 py-2">Assigned Role</th>
                            <th className="px-4 py-2 text-right">Action</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-stone-200">
                          {whitelist.map((entry) => (
                            <tr key={entry.id}>
                              <td className="px-4 py-2 font-mono text-[#1C1917]">{entry.email}</td>
                              <td className="px-4 py-2 text-stone-700">
                                {getRoleLabel(entry.role)}
                              </td>
                              <td className="px-4 py-2 text-right">
                                <button
                                  type="button"
                                  disabled={wlBusy}
                                  onClick={() => void handleDeleteWhitelistEntry(entry.id)}
                                  className="inline-flex cursor-pointer items-center gap-1 rounded border border-red-200 px-2 py-1 text-[11px] font-medium text-red-700 hover:bg-red-50"
                                >
                                  <Trash2 className="h-3 w-3" aria-hidden="true" />
                                  <span>Remove</span>
                                </button>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              </div>
            </div>
          )}

          {/* TAB 3: SMTP & EMAIL TOGGLES */}
          {tab === 'smtp' && (
            <div className="space-y-6">
              <form
                noValidate
                onSubmit={handleSaveSmtp}
                className="space-y-5 rounded-lg border border-stone-200 bg-white p-6"
              >
                <div className="flex flex-wrap items-center justify-between gap-4 border-b border-stone-200 pb-4">
                  <div>
                    <h2 className="text-base font-semibold text-[#1C1917]">
                      Dynamic Nodemailer SMTP &amp; Automated Event Toggles
                    </h2>
                    <p className="mt-1 text-xs text-stone-500">
                      Passwords are encrypted at rest; PDF Check-Out Tax Invoices attach automatically when enabled.
                    </p>
                  </div>
                  <label className="inline-flex cursor-pointer items-center gap-2 text-xs font-medium">
                    <input
                      type="checkbox"
                      checked={emailNotificationsEnabled}
                      onChange={(e) => setEmailNotificationsEnabled(e.target.checked)}
                      className="h-4 w-4 rounded border-stone-300"
                    />
                    <span>Master Email Delivery Enabled</span>
                  </label>
                </div>

                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <div>
                    <label htmlFor="sm-host" className="block text-xs font-medium text-stone-700">
                      SMTP Host
                    </label>
                    <input
                      id="sm-host"
                      type="text"
                      value={smtpHost}
                      onChange={(e) => {
                        setSmtpHost(e.target.value);
                        clearFieldError('smHost');
                      }}
                      onBlur={() =>
                        setSingleFieldError(
                          'smHost',
                          emailNotificationsEnabled
                            ? validateRequiredTextInput(smtpHost, { label: 'SMTP host' }).error
                            : null
                        )
                      }
                      aria-invalid={Boolean(fieldErrors.smHost)}
                      placeholder="smtp.postmarkapp.com"
                      className={`mt-1 block w-full rounded-md border px-3 py-2 text-sm ${fieldInputBorderClass(
                        Boolean(fieldErrors.smHost)
                      )}`}
                    />
                    <FieldError error={fieldErrors.smHost} />
                  </div>
                  <div>
                    <label htmlFor="sm-port" className="block text-xs font-medium text-stone-700">
                      SMTP Port
                    </label>
                    <input
                      id="sm-port"
                      type="text"
                      inputMode="numeric"
                      value={smtpPortInput}
                      onChange={(e) => {
                        setSmtpPortInput(e.target.value);
                        clearFieldError('smPort');
                      }}
                      onBlur={() =>
                        setSingleFieldError(
                          'smPort',
                          validateIntegerInput(smtpPortInput, {
                            label: 'SMTP port',
                            min: 1,
                            max: 65535,
                          }).error
                        )
                      }
                      aria-invalid={Boolean(fieldErrors.smPort)}
                      placeholder="587"
                      className={`mt-1 block w-full rounded-md border px-3 py-2 font-mono text-sm tabular-nums ${fieldInputBorderClass(
                        Boolean(fieldErrors.smPort)
                      )}`}
                    />
                    <FieldError error={fieldErrors.smPort} />
                  </div>
                  <div>
                    <label htmlFor="sm-user" className="block text-xs font-medium text-stone-700">
                      SMTP Username
                    </label>
                    <input
                      id="sm-user"
                      type="text"
                      value={smtpUser}
                      onChange={(e) => setSmtpUser(e.target.value)}
                      className="mt-1 block w-full rounded-md border border-stone-300 px-3 py-2 text-sm"
                    />
                  </div>
                  <div>
                    <label htmlFor="sm-from" className="block text-xs font-medium text-stone-700">
                      Sender Email
                    </label>
                    <input
                      id="sm-from"
                      type="email"
                      value={smtpFromEmail}
                      onChange={(e) => {
                        setSmtpFromEmail(e.target.value);
                        clearFieldError('smFrom');
                      }}
                      onBlur={() =>
                        setSingleFieldError(
                          'smFrom',
                          validateEmailInput(smtpFromEmail, {
                            label: 'Sender email',
                            required: emailNotificationsEnabled,
                          }).error
                        )
                      }
                      aria-invalid={Boolean(fieldErrors.smFrom)}
                      placeholder="reservations@example.com"
                      className={`mt-1 block w-full rounded-md border px-3 py-2 text-sm ${fieldInputBorderClass(
                        Boolean(fieldErrors.smFrom)
                      )}`}
                    />
                    <FieldError error={fieldErrors.smFrom} />
                  </div>
                  <div className="sm:col-span-2">
                    <div className="flex items-center justify-between">
                      <label htmlFor="sm-pass" className="block text-xs font-medium text-stone-700">
                        SMTP Password / Token
                      </label>
                      <SecretBadge status={settings.secrets.smtpPassword} />
                    </div>
                    <input
                      id="sm-pass"
                      type="password"
                      value={smtpPassword}
                      onChange={(e) => setSmtpPassword(e.target.value)}
                      placeholder="Enter SMTP password to save or rotate"
                      className="mt-1 block w-full rounded-md border border-stone-300 px-3 py-2 font-mono text-sm"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 gap-3 border-t border-stone-200 pt-4 sm:grid-cols-2">
                  <label className="flex cursor-pointer items-center gap-2.5 text-xs text-[#1C1917]">
                    <input
                      type="checkbox"
                      checked={emailStaffVerification}
                      onChange={(e) => setEmailStaffVerification(e.target.checked)}
                      className="h-4 w-4 rounded border-stone-300"
                    />
                    <span>Staff Verification &amp; Onboarding Emails</span>
                  </label>
                  <label className="flex cursor-pointer items-center gap-2.5 text-xs text-[#1C1917]">
                    <input
                      type="checkbox"
                      checked={emailBookingConfirmations}
                      onChange={(e) => setEmailBookingConfirmations(e.target.checked)}
                      className="h-4 w-4 rounded border-stone-300"
                    />
                    <span>Reservation Booking Confirmations</span>
                  </label>
                  <label className="flex cursor-pointer items-center gap-2.5 text-xs text-[#1C1917]">
                    <input
                      type="checkbox"
                      checked={emailActivityNotifications}
                      onChange={(e) => setEmailActivityNotifications(e.target.checked)}
                      className="h-4 w-4 rounded border-stone-300"
                    />
                    <span>Guest Activity Slot Confirmations</span>
                  </label>
                  <label className="flex cursor-pointer items-center gap-2.5 text-xs text-[#1C1917]">
                    <input
                      type="checkbox"
                      checked={emailCheckoutInvoices}
                      onChange={(e) => setEmailCheckoutInvoices(e.target.checked)}
                      className="h-4 w-4 rounded border-stone-300"
                    />
                    <span>Final Check-Out Tax Invoice (PDF Attachment)</span>
                  </label>
                </div>

                <div className="flex flex-wrap items-start justify-between gap-3 border-t border-stone-200 pt-4">
                  <div>
                    <div className="flex items-center gap-2">
                      <input
                        type="email"
                        aria-label="SMTP test recipient email"
                        value={testRecipient}
                        onChange={(e) => {
                          setTestRecipient(e.target.value);
                          clearFieldError('smTestRec');
                        }}
                        onBlur={() =>
                          setSingleFieldError(
                            'smTestRec',
                            validateEmailInput(testRecipient, {
                              label: 'Test recipient email',
                              required: true,
                            }).error
                          )
                        }
                        aria-invalid={Boolean(fieldErrors.smTestRec)}
                        placeholder="test@example.com"
                        className={`rounded-md border px-3 py-1.5 text-xs ${fieldInputBorderClass(
                          Boolean(fieldErrors.smTestRec)
                        )}`}
                      />
                      <button
                        type="button"
                        disabled={testingSmtp}
                        onClick={() => void handleSendTestEmail()}
                        className="inline-flex cursor-pointer items-center gap-1.5 rounded-md border border-stone-200 bg-white px-3 py-1.5 text-xs font-medium text-[#1C1917] hover:bg-stone-50 disabled:opacity-60"
                      >
                        <Send className="h-3.5 w-3.5 text-stone-500" aria-hidden="true" />
                        <span>{testingSmtp ? 'Sending...' : 'Test Email'}</span>
                      </button>
                    </div>
                    <FieldError error={fieldErrors.smTestRec} />
                  </div>
                  <button
                    type="submit"
                    disabled={saving}
                    className="cursor-pointer rounded-md bg-[#1C1917] px-4 py-2 text-xs font-medium text-white hover:bg-stone-800 disabled:opacity-60"
                  >
                    Save SMTP Settings
                  </button>
                </div>
              </form>
            </div>
          )}

          {/* TAB 4: PAYMENT GATEWAYS & THRESHOLD ROUTING */}
          {tab === 'payments' && (
            <form
              noValidate
              onSubmit={handleSavePayments}
              className="space-y-6 rounded-lg border border-stone-200 bg-white p-6"
            >
              <div className="border-b border-stone-200 pb-4">
                <h2 className="text-base font-semibold text-[#1C1917]">
                  Hosted Payment Gateway &amp; Server-Side Threshold Routing
                </h2>
                <p className="mt-1 text-xs text-stone-500">
                  Transactions above the configured limit are automatically blocked from online
                  checkout and routed to <span className="font-mono">PAY_AT_COUNTER</span> on the Folio.
                </p>
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                <div>
                  <label htmlFor="pay-prov" className="block text-xs font-medium text-stone-700">
                    Active Gateway
                  </label>
                  <select
                    id="pay-prov"
                    value={paymentProvider}
                    onChange={(e) => setPaymentProvider(e.target.value as PaymentGatewayProvider)}
                    className="mt-1 block w-full rounded-md border border-stone-300 bg-white px-3 py-2 text-sm"
                  >
                    <option value={PaymentGatewayProvider.NONE}>None (Pay at Counter Only)</option>
                    <option value={PaymentGatewayProvider.STRIPE}>Stripe Checkout</option>
                    <option value={PaymentGatewayProvider.AIRWALLEX}>Airwallex Hosted Payment</option>
                  </select>
                </div>

                <div>
                  <label htmlFor="pay-limit" className="block text-xs font-medium text-stone-700">
                    Online Payment Limit ({currency})
                  </label>
                  <input
                    id="pay-limit"
                    type="text"
                    inputMode="decimal"
                    value={onlinePaymentLimitInput}
                    onChange={(e) => {
                      setOnlinePaymentLimitInput(e.target.value);
                      clearFieldError('payLimit');
                    }}
                    onBlur={() =>
                      setSingleFieldError(
                        'payLimit',
                        validateMoneyInput(onlinePaymentLimitInput, {
                          label: 'Online payment limit',
                          minCents: 0,
                          maxCents: 100_000_000,
                        }).error
                      )
                    }
                    aria-invalid={Boolean(fieldErrors.payLimit)}
                    placeholder="500.00"
                    className={`mt-1 block w-full rounded-md border px-3 py-2 font-mono text-sm tabular-nums ${fieldInputBorderClass(
                      Boolean(fieldErrors.payLimit)
                    )}`}
                  />
                  <FieldError error={fieldErrors.payLimit} />
                  <div className="mt-1 font-mono text-[11px] text-stone-500 tabular-nums">
                    Active cap:{' '}
                    {validateMoneyInput(onlinePaymentLimitInput, { minCents: 0 }).valid
                      ? formatCents(majorInputToCents(onlinePaymentLimitInput), currency)
                      : '—'}
                  </div>
                </div>

                <div>
                  <label htmlFor="pay-scope" className="block text-xs font-medium text-stone-700">
                    Threshold Scope
                  </label>
                  <select
                    id="pay-scope"
                    value={onlinePaymentLimitScope}
                    onChange={(e) =>
                      setOnlinePaymentLimitScope(e.target.value as OnlinePaymentLimitScope)
                    }
                    className="mt-1 block w-full rounded-md border border-stone-300 bg-white px-3 py-2 text-sm"
                  >
                    <option value={OnlinePaymentLimitScope.PER_TRANSACTION}>Per Transaction</option>
                    <option value={OnlinePaymentLimitScope.PER_STAY_TOTAL}>Per Stay Cumulative Total</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 gap-6 border-t border-stone-200 pt-5 lg:grid-cols-2">
                {/* Stripe Vault */}
                <div className="space-y-3 rounded-md border border-stone-200 bg-stone-50/50 p-4">
                  <div className="text-xs font-semibold uppercase tracking-wide text-stone-700">
                    Stripe Checkout Configuration
                  </div>
                  <div>
                    <label htmlFor="st-pk" className="block text-xs font-medium text-stone-700">
                      Publishable Key
                    </label>
                    <input
                      id="st-pk"
                      type="text"
                      value={stripePublishableKey}
                      onChange={(e) => setStripePublishableKey(e.target.value)}
                      placeholder="pk_live_..."
                      className="mt-1 block w-full rounded-md border border-stone-300 bg-white px-3 py-2 font-mono text-xs"
                    />
                  </div>
                  <div>
                    <div className="flex items-center justify-between">
                      <label htmlFor="st-sk" className="block text-xs font-medium text-stone-700">
                        Secret Key
                      </label>
                      <SecretBadge status={settings.secrets.stripeSecretKey} />
                    </div>
                    <input
                      id="st-sk"
                      type="password"
                      value={stripeSecretKey}
                      onChange={(e) => setStripeSecretKey(e.target.value)}
                      placeholder="sk_live_..."
                      className="mt-1 block w-full rounded-md border border-stone-300 bg-white px-3 py-2 font-mono text-xs"
                    />
                  </div>
                  <div>
                    <div className="flex items-center justify-between">
                      <label htmlFor="st-wh" className="block text-xs font-medium text-stone-700">
                        Webhook Signing Secret
                      </label>
                      <SecretBadge status={settings.secrets.stripeWebhookSecret} />
                    </div>
                    <input
                      id="st-wh"
                      type="password"
                      value={stripeWebhookSecret}
                      onChange={(e) => setStripeWebhookSecret(e.target.value)}
                      placeholder="whsec_..."
                      className="mt-1 block w-full rounded-md border border-stone-300 bg-white px-3 py-2 font-mono text-xs"
                    />
                    <div className="mt-1 font-mono text-[11px] text-stone-500">
                      Endpoint: /api/webhooks/stripe
                    </div>
                  </div>
                </div>

                {/* Airwallex Vault */}
                <div className="space-y-3 rounded-md border border-stone-200 bg-stone-50/50 p-4">
                  <div className="text-xs font-semibold uppercase tracking-wide text-stone-700">
                    Airwallex Configuration
                  </div>
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label htmlFor="aw-env" className="block text-xs font-medium text-stone-700">
                        Environment
                      </label>
                      <select
                        id="aw-env"
                        value={airwallexEnvironment}
                        onChange={(e) =>
                          setAirwallexEnvironment(e.target.value as AirwallexEnvironment)
                        }
                        className="mt-1 block w-full rounded-md border border-stone-300 bg-white px-3 py-2 text-xs"
                      >
                        <option value={AirwallexEnvironment.SANDBOX}>Sandbox</option>
                        <option value={AirwallexEnvironment.PRODUCTION}>Production</option>
                      </select>
                    </div>
                    <div>
                      <label htmlFor="aw-cid" className="block text-xs font-medium text-stone-700">
                        Client ID
                      </label>
                      <input
                        id="aw-cid"
                        type="text"
                        value={airwallexClientId}
                        onChange={(e) => setAirwallexClientId(e.target.value)}
                        className="mt-1 block w-full rounded-md border border-stone-300 bg-white px-3 py-2 font-mono text-xs"
                      />
                    </div>
                  </div>
                  <div>
                    <div className="flex items-center justify-between">
                      <label htmlFor="aw-key" className="block text-xs font-medium text-stone-700">
                        API Key
                      </label>
                      <SecretBadge status={settings.secrets.airwallexApiKey} />
                    </div>
                    <input
                      id="aw-key"
                      type="password"
                      value={airwallexApiKey}
                      onChange={(e) => setAirwallexApiKey(e.target.value)}
                      placeholder="Enter Airwallex API key"
                      className="mt-1 block w-full rounded-md border border-stone-300 bg-white px-3 py-2 font-mono text-xs"
                    />
                  </div>
                  <div>
                    <div className="flex items-center justify-between">
                      <label htmlFor="aw-wh" className="block text-xs font-medium text-stone-700">
                        Webhook Secret
                      </label>
                      <SecretBadge status={settings.secrets.airwallexWebhookSecret} />
                    </div>
                    <input
                      id="aw-wh"
                      type="password"
                      value={airwallexWebhookSecret}
                      onChange={(e) => setAirwallexWebhookSecret(e.target.value)}
                      placeholder="Enter Airwallex webhook secret"
                      className="mt-1 block w-full rounded-md border border-stone-300 bg-white px-3 py-2 font-mono text-xs"
                    />
                    <div className="mt-1 font-mono text-[11px] text-stone-500">
                      Endpoint: /api/webhooks/airwallex
                    </div>
                  </div>
                </div>
              </div>

              <div className="flex justify-end border-t border-stone-200 pt-4">
                <button
                  type="submit"
                  disabled={saving}
                  className="cursor-pointer rounded-md bg-[#1C1917] px-4 py-2 text-xs font-medium text-white hover:bg-stone-800 disabled:opacity-60"
                >
                  {saving ? 'Encrypting & Saving...' : 'Save Payment Gateway Vault'}
                </button>
              </div>
            </form>
          )}

          {/* TAB 5: SECURITY & BOT PROTECTION (CAPTCHA) */}
          {tab === 'security' && (
            <div className="space-y-6">
              <form
                noValidate
                onSubmit={handleSaveCaptcha}
                className="space-y-6 rounded-lg border border-stone-200 bg-white p-6"
              >
                <div className="border-b border-stone-200 pb-4">
                  <h2 className="text-base font-semibold text-[#1C1917]">
                    Guest &amp; Public Bot Protection (CAPTCHA Engine)
                  </h2>
                  <p className="mt-1 text-xs text-stone-500">
                    Enforces human verification exclusively on enabled Guest and Loyalty routes. Staff OIDC SSO (/staff) and Admin Console logins remain completely exempt.
                  </p>
                </div>

                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <div>
                    <label
                      htmlFor="cap-prov"
                      className="block text-xs font-medium text-stone-700"
                    >
                      CAPTCHA Provider
                    </label>
                    <select
                      id="cap-prov"
                      value={captchaProvider}
                      onChange={(e) => {
                        setCaptchaProvider(e.target.value as CaptchaProvider);
                        setTestCaptchaResult(null);
                        clearFieldError('capScore');
                        clearFieldError('capEndpoint');
                        clearFieldError('capSiteKey');
                      }}
                      className="mt-1 block w-full rounded-md border border-stone-300 bg-white px-3 py-2 text-sm"
                    >
                      <option value={CaptchaProvider.NONE}>None (Disabled)</option>
                      <option value={CaptchaProvider.CAP_EMBEDDED}>
                        Cap (cap.js) — Zero-Config Self-Hosted
                      </option>
                      <option value={CaptchaProvider.CAP_STANDALONE}>
                        Cap (cap.js) — External capd Server
                      </option>
                      <option value={CaptchaProvider.ALTCHA}>
                        ALTCHA (100% Self-Hosted Proof-of-Work)
                      </option>
                      <option value={CaptchaProvider.CLOUDFLARE_TURNSTILE}>
                        Cloudflare Turnstile
                      </option>
                      <option value={CaptchaProvider.GOOGLE_RECAPTCHA_V2}>
                        Google reCAPTCHA v2 (Checkbox)
                      </option>
                      <option value={CaptchaProvider.GOOGLE_RECAPTCHA_V3}>
                        Google reCAPTCHA v3 (Score Threshold)
                      </option>
                      <option value={CaptchaProvider.HCAPTCHA}>hCaptcha</option>
                    </select>
                  </div>

                  {captchaProvider === CaptchaProvider.GOOGLE_RECAPTCHA_V3 && (
                    <div>
                      <label
                        htmlFor="cap-score"
                        className="block text-xs font-medium text-stone-700"
                      >
                        Minimum Score Threshold (0.0 – 1.0)
                      </label>
                      <input
                        id="cap-score"
                        type="text"
                        inputMode="decimal"
                        value={captchaRecaptchaMinScoreInput}
                        onChange={(e) => {
                          setCaptchaRecaptchaMinScoreInput(e.target.value);
                          clearFieldError('capScore');
                        }}
                        onBlur={() =>
                          setSingleFieldError(
                            'capScore',
                            validateDecimalInput(captchaRecaptchaMinScoreInput, {
                              label: 'Minimum score threshold',
                              min: 0,
                              max: 1,
                            }).error
                          )
                        }
                        aria-invalid={Boolean(fieldErrors.capScore)}
                        placeholder="0.5"
                        className={`mt-1 block w-full rounded-md border px-3 py-2 font-mono text-sm tabular-nums ${fieldInputBorderClass(
                          Boolean(fieldErrors.capScore)
                        )}`}
                      />
                      <FieldError error={fieldErrors.capScore} />
                    </div>
                  )}
                </div>

                {captchaProvider === CaptchaProvider.CAP_EMBEDDED && (
                  <div className="rounded-md border border-stone-200 bg-[#FAF9F6] p-4 text-xs leading-relaxed text-stone-700">
                    <div className="font-semibold text-[#1C1917]">
                      Self-Hosted Cap (capjs-core) Active (Zero External API Keys)
                    </div>
                    <p className="mt-1 text-stone-600">
                      Runs Cap proof-of-work and browser instrumentation directly inside this application using an AES-256-GCM encrypted server secret, atomic nonce consumption, and single-use redeem tokens.
                    </p>
                  </div>
                )}

                {captchaProvider === CaptchaProvider.ALTCHA && (
                  <div className="rounded-md border border-stone-200 bg-[#FAF9F6] p-4 text-xs leading-relaxed text-stone-700">
                    <div className="font-semibold text-[#1C1917]">
                      Self-Hosted Proof-of-Work Active (Zero External API Keys)
                    </div>
                    <p className="mt-1 text-stone-600">
                      ALTCHA generates cryptographic SHA-256 challenges signed by an AES-256-GCM encrypted server HMAC key, with a short expiration window and single-use replay protection.
                    </p>
                  </div>
                )}

                {captchaProvider !== CaptchaProvider.NONE &&
                  captchaProvider !== CaptchaProvider.ALTCHA &&
                  captchaProvider !== CaptchaProvider.CAP_EMBEDDED && (
                    <div className="grid grid-cols-1 gap-4 rounded-md border border-stone-200 bg-stone-50/50 p-4 sm:grid-cols-2">
                      {captchaProvider === CaptchaProvider.CAP_STANDALONE && (
                        <div className="sm:col-span-2">
                          <label
                            htmlFor="cap-endpoint"
                            className="block text-xs font-medium text-stone-700"
                          >
                            Cap Instance Endpoint
                          </label>
                          <input
                            id="cap-endpoint"
                            type="url"
                            value={captchaCapEndpoint}
                            onChange={(e) => {
                              setCaptchaCapEndpoint(e.target.value);
                              clearFieldError('capEndpoint');
                            }}
                            onBlur={() =>
                              setSingleFieldError(
                                'capEndpoint',
                                validateExternalUrlInput(captchaCapEndpoint, {
                                  label: 'Cap instance endpoint',
                                  required: true,
                                }).error
                              )
                            }
                            aria-invalid={Boolean(fieldErrors.capEndpoint)}
                            placeholder="https://cap.yourhotel.com/<siteKey>/"
                            className={`mt-1 block w-full rounded-md border bg-white px-3 py-2 font-mono text-xs ${fieldInputBorderClass(
                              Boolean(fieldErrors.capEndpoint)
                            )}`}
                          />
                          <FieldError error={fieldErrors.capEndpoint} />
                          <p className="mt-1 text-[11px] text-stone-500">
                            Full Cap site endpoint URL from your standalone capd server (e.g. https://cap.yourhotel.com/your_site_key/).
                          </p>
                        </div>
                      )}

                      <div>
                        <label
                          htmlFor="cap-sitekey"
                          className="block text-xs font-medium text-stone-700"
                        >
                          Public Site Key
                        </label>
                        <input
                          id="cap-sitekey"
                          type="text"
                          value={captchaSiteKey}
                          onChange={(e) => {
                            setCaptchaSiteKey(e.target.value);
                            clearFieldError('capSiteKey');
                          }}
                          onBlur={() =>
                            setSingleFieldError(
                              'capSiteKey',
                              validateRequiredTextInput(captchaSiteKey, {
                                label: 'Public site key',
                              }).error
                            )
                          }
                          aria-invalid={Boolean(fieldErrors.capSiteKey)}
                          placeholder="Public site key"
                          className={`mt-1 block w-full rounded-md border bg-white px-3 py-2 font-mono text-xs ${fieldInputBorderClass(
                            Boolean(fieldErrors.capSiteKey)
                          )}`}
                        />
                        <FieldError error={fieldErrors.capSiteKey} />
                      </div>

                      <div>
                        <div className="flex items-center justify-between">
                          <label
                            htmlFor="cap-secret"
                            className="block text-xs font-medium text-stone-700"
                          >
                            Secret Key
                          </label>
                          <SecretBadge status={settings.secrets.captchaSecretKey} />
                        </div>
                        <input
                          id="cap-secret"
                          type="password"
                          value={captchaSecretKey}
                          onChange={(e) => {
                            setCaptchaSecretKey(e.target.value);
                            if (e.target.value) setClearCaptchaSecretKey(false);
                          }}
                          placeholder="Enter secret key to save or rotate"
                          className="mt-1 block w-full rounded-md border border-stone-300 bg-white px-3 py-2 font-mono text-xs"
                        />
                        {settings.secrets.captchaSecretKey.configured && (
                          <label className="mt-2 inline-flex cursor-pointer items-center gap-2 text-[11px] text-stone-600">
                            <input
                              type="checkbox"
                              checked={clearCaptchaSecretKey}
                              onChange={(e) => setClearCaptchaSecretKey(e.target.checked)}
                              className="h-3.5 w-3.5 rounded border-stone-300"
                            />
                            <span>Clear stored secret key</span>
                          </label>
                        )}
                      </div>
                    </div>
                  )}

                {/* Granular Per-Page / Per-Action Toggles */}
                <div className="space-y-3 border-t border-stone-200 pt-5">
                  <div>
                    <h3 className="text-xs font-semibold uppercase tracking-wide text-stone-700">
                      Protected Guest &amp; Loyalty Actions
                    </h3>
                    <p className="mt-0.5 text-xs text-stone-500">
                      Choose which public or guest actions require a valid verification token when the provider is active.
                    </p>
                  </div>

                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <label className="flex cursor-pointer items-start gap-2.5 rounded-md border border-stone-200 bg-[#FAF9F6] p-3 text-xs">
                      <input
                        type="checkbox"
                        checked={captchaActions.guestStayLogin}
                        onChange={(e) =>
                          setCaptchaActions((prev) => ({
                            ...prev,
                            guestStayLogin: e.target.checked,
                          }))
                        }
                        className="mt-0.5 h-4 w-4 rounded border-stone-300"
                      />
                      <div>
                        <div className="font-medium text-[#1C1917]">
                          Guest Stay Portal Login (/)
                        </div>
                        <div className="mt-0.5 text-[11px] text-stone-500">
                          Room Number + 6-character Check-In Code sign-in form
                        </div>
                      </div>
                    </label>

                    <label className="flex cursor-pointer items-start gap-2.5 rounded-md border border-stone-200 bg-[#FAF9F6] p-3 text-xs">
                      <input
                        type="checkbox"
                        checked={captchaActions.loyaltyStayLink}
                        onChange={(e) =>
                          setCaptchaActions((prev) => ({
                            ...prev,
                            loyaltyStayLink: e.target.checked,
                          }))
                        }
                        className="mt-0.5 h-4 w-4 rounded border-stone-300"
                      />
                      <div>
                        <div className="font-medium text-[#1C1917]">
                          Loyalty Portal (/loyalty)
                        </div>
                        <div className="mt-0.5 text-[11px] text-stone-500">
                          Member AuthKit start and &ldquo;Link Active Stay&rdquo; lookup
                        </div>
                      </div>
                    </label>

                    <label className="flex cursor-pointer items-start gap-2.5 rounded-md border border-stone-200 bg-[#FAF9F6] p-3 text-xs">
                      <input
                        type="checkbox"
                        checked={captchaActions.activityBooking}
                        onChange={(e) =>
                          setCaptchaActions((prev) => ({
                            ...prev,
                            activityBooking: e.target.checked,
                          }))
                        }
                        className="mt-0.5 h-4 w-4 rounded border-stone-300"
                      />
                      <div>
                        <div className="font-medium text-[#1C1917]">
                          Guest Activity &amp; Service Booking
                        </div>
                        <div className="mt-0.5 text-[11px] text-stone-500">
                          Submitting slot reservations from the Guest Stay Portal
                        </div>
                      </div>
                    </label>

                    <label className="flex cursor-pointer items-start gap-2.5 rounded-md border border-stone-200 bg-[#FAF9F6] p-3 text-xs">
                      <input
                        type="checkbox"
                        checked={captchaActions.guestPayment}
                        onChange={(e) =>
                          setCaptchaActions((prev) => ({
                            ...prev,
                            guestPayment: e.target.checked,
                          }))
                        }
                        className="mt-0.5 h-4 w-4 rounded border-stone-300"
                      />
                      <div>
                        <div className="font-medium text-[#1C1917]">
                          Guest Online Payment Checkout
                        </div>
                        <div className="mt-0.5 text-[11px] text-stone-500">
                          Initiating Stripe or Airwallex folio balance settlement
                        </div>
                      </div>
                    </label>

                    <label className="flex cursor-pointer items-start gap-2.5 rounded-md border border-stone-200 bg-[#FAF9F6] p-3 text-xs">
                      <input
                        type="checkbox"
                        checked={captchaActions.onlineRoomSearch}
                        onChange={(e) =>
                          setCaptchaActions((prev) => ({
                            ...prev,
                            onlineRoomSearch: e.target.checked,
                          }))
                        }
                        className="mt-0.5 h-4 w-4 rounded border-stone-300"
                      />
                      <div>
                        <div className="font-medium text-[#1C1917]">
                          Online Room Availability Search (/book)
                        </div>
                        <div className="mt-0.5 text-[11px] text-stone-500">
                          Requires human verification before querying live room availability
                        </div>
                      </div>
                    </label>

                    <label className="flex cursor-pointer items-start gap-2.5 rounded-md border border-stone-200 bg-[#FAF9F6] p-3 text-xs">
                      <input
                        type="checkbox"
                        checked={captchaActions.onlineRoomBooking}
                        onChange={(e) =>
                          setCaptchaActions((prev) => ({
                            ...prev,
                            onlineRoomBooking: e.target.checked,
                          }))
                        }
                        className="mt-0.5 h-4 w-4 rounded border-stone-300"
                      />
                      <div>
                        <div className="font-medium text-[#1C1917]">
                          Online Room Booking Submission (/book)
                        </div>
                        <div className="mt-0.5 text-[11px] text-stone-500">
                          Requires human verification before placing room holds or reservations
                        </div>
                      </div>
                    </label>
                  </div>
                </div>

                <div className="flex justify-end border-t border-stone-200 pt-4">
                  <button
                    type="submit"
                    disabled={saving}
                    className="cursor-pointer rounded-md bg-[#1C1917] px-4 py-2 text-xs font-medium text-white hover:bg-stone-800 disabled:opacity-60"
                  >
                    {saving ? 'Saving...' : 'Save Security & Bot Protection'}
                  </button>
                </div>
              </form>

              {/* Live Test Widget */}
              <section className="space-y-4 rounded-lg border border-stone-200 bg-white p-6">
                <div className="flex flex-wrap items-start justify-between gap-4 border-b border-stone-200 pb-4">
                  <div>
                    <h3 className="text-sm font-semibold text-[#1C1917]">
                      Live Provider Test Widget
                    </h3>
                    <p className="mt-0.5 text-xs text-stone-500">
                      Save your provider and keys above, solve the challenge below, and verify server-side token validation before enabling live toggles.
                    </p>
                  </div>
                  {settings.captchaProvider !== CaptchaProvider.NONE && (
                    <button
                      type="button"
                      onClick={() => {
                        setTestCaptchaToken(null);
                        setTestCaptchaResult(null);
                        setTestCaptchaResetKey((k) => k + 1);
                      }}
                      className="inline-flex cursor-pointer items-center gap-1.5 rounded-md border border-stone-200 bg-white px-3 py-1.5 text-xs font-medium text-stone-700 hover:bg-stone-50 whitespace-nowrap shrink-0"
                    >
                      <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Reset Widget</span>
                    </button>
                  )}
                </div>

                {settings.captchaProvider === CaptchaProvider.NONE ? (
                  <div className="rounded-md border border-stone-200 bg-[#FAF9F6] px-4 py-3 text-xs text-stone-600">
                    Select a CAPTCHA provider above and save to run a live server verification test.
                  </div>
                ) : (
                  <div className="space-y-4">
                    {(settings.captchaProvider !== captchaProvider ||
                      settings.captchaSiteKey !== captchaSiteKey.trim() ||
                      (settings.captchaCapEndpoint ?? '') !== captchaCapEndpoint.trim()) && (
                      <div className="flex items-start gap-2 rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
                        <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                        <span>
                          You have unsaved provider or site key changes. Save above first so the live test runs against your updated settings.
                        </span>
                      </div>
                    )}

                    <div className="max-w-md">
                      <CaptchaWidget
                        action="guestStayLogin"
                        overrideConfig={{
                          provider: settings.captchaProvider,
                          siteKey: settings.captchaSiteKey,
                          challengeUrl: '/api/public/captcha/altcha-challenge',
                          capEndpoint: settings.captchaCapEndpoint,
                        }}
                        resetKey={testCaptchaResetKey}
                        onTokenChange={setTestCaptchaToken}
                      />
                    </div>

                    <div className="flex flex-wrap items-center gap-3">
                      <button
                        type="button"
                        disabled={testingCaptcha || !testCaptchaToken}
                        onClick={() => void handleTestCaptcha()}
                        className="inline-flex cursor-pointer items-center gap-1.5 rounded-md bg-[#1E3A2F] px-4 py-2 text-xs font-medium text-white hover:bg-[#162C23] disabled:opacity-50 whitespace-nowrap shrink-0"
                      >
                        <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>{testingCaptcha ? 'Verifying...' : 'Verify Live Test'}</span>
                      </button>
                      <span className="text-xs text-stone-500">
                        Active saved provider:{' '}
                        <span className="font-mono text-[#1C1917]">
                          {settings.captchaProvider}
                        </span>
                      </span>
                    </div>

                    {testCaptchaResult && (
                      <div
                        role={testCaptchaResult.type === 'error' ? 'alert' : 'status'}
                        className={`flex items-start gap-2 rounded-md border px-3.5 py-2.5 text-xs ${
                          testCaptchaResult.type === 'success'
                            ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
                            : 'border-red-200 bg-red-50 text-red-900'
                        }`}
                      >
                        {testCaptchaResult.type === 'success' ? (
                          <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-700" aria-hidden="true" />
                        ) : (
                          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-700" aria-hidden="true" />
                        )}
                        <span>{testCaptchaResult.text}</span>
                      </div>
                    )}
                  </div>
                )}
              </section>
            </div>
          )}

          {/* TAB 6: LEGAL & COMPLIANCE */}
          {tab === 'legal' && (
            <form
              noValidate
              onSubmit={handleSaveLegal}
              className="space-y-6 rounded-lg border border-stone-200 bg-white p-6"
            >
              <div className="border-b border-stone-200 pb-4">
                <h2 className="text-base font-semibold text-[#1C1917]">
                  Legal &amp; Compliance Policies
                </h2>
                <p className="mt-1 text-xs text-stone-500">
                  All policies default to Disabled. When Terms of Service or Privacy Policy are enabled, guests must accept them before signing in, booking activities, or paying online.
                </p>
              </div>

              {(
                [
                  {
                    idPrefix: 'legal-terms',
                    title: 'Terms of Service',
                    hostedPath: '/legal/terms',
                    mode: termsMode,
                    setMode: setTermsMode,
                    externalUrl: termsExternalUrl,
                    setExternalUrl: setTermsExternalUrl,
                    content: termsContent,
                    setContent: setTermsContent,
                    placeholderUrl: 'https://yourhotel.com/terms',
                    description:
                      'Shown in guest footer links and required via checkbox during stay sign-in, loyalty authentication, activity booking, and payment checkout.',
                  },
                  {
                    idPrefix: 'legal-privacy',
                    title: 'Privacy Policy',
                    hostedPath: '/legal/privacy',
                    mode: privacyMode,
                    setMode: setPrivacyMode,
                    externalUrl: privacyExternalUrl,
                    setExternalUrl: setPrivacyExternalUrl,
                    content: privacyContent,
                    setContent: setPrivacyContent,
                    placeholderUrl: 'https://yourhotel.com/privacy',
                    description:
                      'Shown in guest footer links and combined with Terms of Service in required guest consent checkboxes.',
                  },
                  {
                    idPrefix: 'legal-cookies',
                    title: 'Cookie Policy (Optional)',
                    hostedPath: '/legal/cookies',
                    mode: cookiePolicyMode,
                    setMode: setCookiePolicyMode,
                    externalUrl: cookiePolicyExternalUrl,
                    setExternalUrl: setCookiePolicyExternalUrl,
                    content: cookiePolicyContent,
                    setContent: setCookiePolicyContent,
                    placeholderUrl: 'https://yourhotel.com/cookies',
                    description:
                      'When enabled, displays a Cookie Policy link in the guest footer and a dismissible cookie notice banner.',
                  },
                ] as const
              ).map((policy) => {
                const urlKey = `${policy.idPrefix}-url`;
                const textKey = `${policy.idPrefix}-text`;
                return (
                  <section
                    key={policy.idPrefix}
                    className="space-y-4 rounded-md border border-stone-200 bg-stone-50/50 p-4"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-4">
                      <div>
                        <h3 className="text-sm font-semibold text-[#1C1917]">{policy.title}</h3>
                        <p className="mt-0.5 text-xs text-stone-500">{policy.description}</p>
                      </div>
                      <div className="min-w-[240px]">
                        <label htmlFor={`${policy.idPrefix}-mode`} className="sr-only">
                          {policy.title} Mode
                        </label>
                        <select
                          id={`${policy.idPrefix}-mode`}
                          value={policy.mode}
                          onChange={(e) => {
                            policy.setMode(e.target.value as LegalPolicyMode);
                            clearFieldError(urlKey);
                            clearFieldError(textKey);
                          }}
                          className="block w-full rounded-md border border-stone-300 bg-white px-3 py-2 text-xs font-medium text-[#1C1917]"
                        >
                          <option value={LegalPolicyMode.DISABLED}>Disabled (Not Configured)</option>
                          <option value={LegalPolicyMode.EXTERNAL_URL}>External URL</option>
                          <option value={LegalPolicyMode.HOSTED_TEXT}>
                            I don&apos;t have an external page — use built-in plain-text page
                          </option>
                        </select>
                      </div>
                    </div>

                    {policy.mode === LegalPolicyMode.EXTERNAL_URL && (
                      <div className="space-y-1.5">
                        <label
                          htmlFor={urlKey}
                          className="block text-xs font-medium text-stone-700"
                        >
                          {policy.title} External URL (http:// or https://)
                        </label>
                        <input
                          id={urlKey}
                          type="url"
                          value={policy.externalUrl}
                          onChange={(e) => {
                            policy.setExternalUrl(e.target.value);
                            clearFieldError(urlKey);
                          }}
                          onBlur={() =>
                            setSingleFieldError(
                              urlKey,
                              validateExternalUrlInput(policy.externalUrl, {
                                label: `${policy.title} URL`,
                                required: true,
                              }).error
                            )
                          }
                          aria-invalid={Boolean(fieldErrors[urlKey])}
                          placeholder={policy.placeholderUrl}
                          className={`block w-full rounded-md border bg-white px-3 py-2 font-mono text-xs ${fieldInputBorderClass(
                            Boolean(fieldErrors[urlKey])
                          )}`}
                        />
                        <FieldError error={fieldErrors[urlKey]} />
                        <p className="text-[11px] text-stone-500">
                          Recommended: link an external page for full formatting control.
                        </p>
                      </div>
                    )}

                    {policy.mode === LegalPolicyMode.HOSTED_TEXT && (
                      <div className="space-y-2">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <label
                            htmlFor={textKey}
                            className="block text-xs font-medium text-stone-700"
                          >
                            Plain-Text Policy Content
                          </label>
                          <span className="font-mono text-[11px] text-stone-500">
                            Served at {policy.hostedPath}
                          </span>
                        </div>
                        <textarea
                          id={textKey}
                          rows={7}
                          value={policy.content}
                          onChange={(e) => {
                            policy.setContent(e.target.value);
                            clearFieldError(textKey);
                          }}
                          onBlur={() =>
                            setSingleFieldError(
                              textKey,
                              validateRequiredTextInput(policy.content, {
                                label: `${policy.title} policy text`,
                                minLength: 1,
                              }).error
                            )
                          }
                          aria-invalid={Boolean(fieldErrors[textKey])}
                          placeholder={`Paste or write your ${policy.title} plain text here...`}
                          className={`block w-full rounded-md border bg-white px-3 py-2 text-xs leading-relaxed text-[#1C1917] ${fieldInputBorderClass(
                            Boolean(fieldErrors[textKey])
                          )}`}
                        />
                        <FieldError error={fieldErrors[textKey]} />
                        <p className="text-[11px] text-stone-500">
                          Rendered as escaped plain text without HTML execution.
                        </p>
                      </div>
                    )}
                  </section>
                );
              })}

              <div className="flex flex-wrap items-center justify-between gap-3 border-t border-stone-200 pt-4">
                <span className="text-xs text-stone-500 tabular-nums">
                  {settings.legalUpdatedAt
                    ? `Last legal update: ${settings.legalUpdatedAt.slice(0, 10)}`
                    : 'No legal policies published yet.'}
                </span>
                <button
                  type="submit"
                  disabled={saving}
                  className="cursor-pointer rounded-md bg-[#1C1917] px-4 py-2 text-xs font-medium text-white hover:bg-stone-800 disabled:opacity-60"
                >
                  {saving ? 'Saving...' : 'Save Legal & Compliance Settings'}
                </button>
              </div>
            </form>
          )}
        </div>
      )}
    </AdminLayout>
  );
}
