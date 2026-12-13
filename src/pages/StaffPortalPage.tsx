import { useEffect, useState, type FormEvent } from 'react';
import { CalendarRange, ClipboardCheck, KeyRound, Lock, LogOut, ShieldCheck } from 'lucide-react';
import { api, ApiError } from '../lib/api.ts';
import { canModifyFolioBilling, getRoleLabel } from '../shared/rbac.ts';
import type { AppRoute, AuthResponse, SystemStatus, UserPublic } from '../shared/types.ts';
import { FieldError, fieldInputBorderClass } from '../components/FieldError.tsx';
import { validateEmailInput, validateRequiredTextInput } from '../shared/form-validation.ts';

interface StaffLoginGateProps {
  systemStatus: SystemStatus | null;
  statusLoaded: boolean;
  onAuthenticated: (auth: AuthResponse) => void;
}

export function StaffLoginGate({
  systemStatus,
  statusLoaded,
  onAuthenticated,
}: StaffLoginGateProps) {
  const [startingSso, setStartingSso] = useState(false);
  const [exchanging, setExchanging] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Local Testing Mode login state
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [loginErrors, setLoginErrors] = useState<Partial<Record<'email' | 'password', string>>>({});
  const [localSigningIn, setLocalSigningIn] = useState(false);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const oidcError = params.get('error');
    const oidcDesc = params.get('error_description');
    const code = params.get('code');
    const state = params.get('state') ?? '';

    if (oidcError) {
      setError(oidcDesc ? `${oidcError}: ${oidcDesc}` : `SSO sign-in failed (${oidcError}).`);
      window.history.replaceState({}, '', '/staff');
      return;
    }

    if (!code) return;

    setExchanging(true);
    api
      .staffExchangeOidcCode(code, state)
      .then((auth) => {
        onAuthenticated(auth);
      })
      .catch((err) => {
        setError(
          err instanceof ApiError ? err.message : 'Unable to complete OIDC SSO sign-in.'
        );
      })
      .finally(() => {
        setExchanging(false);
        window.history.replaceState({}, '', '/staff');
      });
  }, [onAuthenticated]);

  async function handleStartOidc() {
    setError(null);
    setStartingSso(true);
    try {
      const res = await api.staffStartOidc();
      window.location.assign(res.authorizationUrl);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'SSO not configured by Administrator');
      setStartingSso(false);
    }
  }

  async function handleLocalLogin(e: FormEvent) {
    e.preventDefault();
    setError(null);
    const emailRes = validateEmailInput(email, { label: 'Staff email' });
    const passwordRes = validateRequiredTextInput(password, {
      label: 'Password',
      minLength: 1,
      trim: false,
    });
    if (!emailRes.valid || !passwordRes.valid) {
      setLoginErrors({
        email: emailRes.valid ? undefined : emailRes.error,
        password: passwordRes.valid ? undefined : passwordRes.error,
      });
      return;
    }
    setLoginErrors({});
    setLocalSigningIn(true);
    try {
      const auth = await api.staffLocalLogin({
        email: emailRes.value,
        password: passwordRes.value,
      });
      onAuthenticated(auth);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Invalid staff email or password.');
    } finally {
      setLocalSigningIn(false);
    }
  }

  if (!statusLoaded) {
    return <main className="min-h-screen bg-[#F8FAFC]" aria-busy="true" />;
  }

  const ssoConfigured = Boolean(systemStatus?.oidcEnabled && systemStatus.oidcIssuerUrl);
  const localEnabled = Boolean(systemStatus?.allowLocalStaffLogin);

  return (
    <main className="flex min-h-screen items-center justify-center bg-[#F8FAFC] px-4 text-[#0F172A]">
      <section className="w-full max-w-md rounded-lg border border-stone-200 bg-white p-7">
        <div className="flex items-center gap-2 text-xs font-medium text-stone-500">
          <Lock className="h-3.5 w-3.5 text-[#1E3A2F]" aria-hidden="true" />
          <span>Staff Operations</span>
        </div>

        {exchanging ? (
          <div className="mt-4 rounded-md border border-stone-200 bg-stone-50 px-4 py-3 text-xs text-stone-700">
            Verifying Single Sign-On session...
          </div>
        ) : !ssoConfigured && !localEnabled ? (
          <>
            <h1 className="mt-2 text-xl font-semibold tracking-tight text-[#1C1917]">
              SSO not configured by Administrator
            </h1>
            <p className="mt-2 text-xs leading-relaxed text-stone-600">
              Staff sign-in requires OIDC Single Sign-On or Local Testing Mode to be enabled by your
              property administrator.
            </p>
            {error && (
              <div
                role="alert"
                className="mt-4 rounded-md border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs font-medium text-red-800"
              >
                {error}
              </div>
            )}
          </>
        ) : (
          <div className="mt-2 space-y-5">
            <div>
              <h1 className="text-xl font-semibold tracking-tight text-[#1C1917]">
                Staff Sign In
              </h1>
              <p className="mt-1 text-xs text-stone-600">
                Access Front Desk and Housekeeping operations.
              </p>
            </div>

            {error && (
              <div
                role="alert"
                className="rounded-md border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs font-medium text-red-800"
              >
                {error}
              </div>
            )}

            {ssoConfigured && (
              <div className="space-y-2.5">
                <button
                  type="button"
                  disabled={startingSso}
                  onClick={() => void handleStartOidc()}
                  className="inline-flex w-full cursor-pointer items-center justify-center gap-2 rounded-md bg-[#1C1917] px-4 py-2.5 text-xs font-medium text-white hover:bg-stone-800 disabled:opacity-60"
                >
                  <ShieldCheck className="h-4 w-4" aria-hidden="true" />
                  <span>{startingSso ? 'Redirecting to SSO...' : 'Sign In with Single Sign-On'}</span>
                </button>
                <div className="truncate font-mono text-[11px] text-stone-500">
                  Issuer: {systemStatus?.oidcIssuerUrl}
                </div>
              </div>
            )}

            {localEnabled && (
              <form
                onSubmit={handleLocalLogin}
                noValidate
                className={`space-y-3.5 ${ssoConfigured ? 'border-t border-stone-200 pt-5' : ''}`}
              >
                <div className="flex items-center justify-between text-xs">
                  <span className="font-semibold text-[#1C1917]">Staff Password Sign-In</span>
                  <span className="font-mono text-[11px] text-[#8B5E3C]">
                    Local Testing Mode Enabled
                  </span>
                </div>
                <div>
                  <label htmlFor="stf-login-email" className="block text-xs font-medium text-stone-700">
                    Staff Email
                  </label>
                  <input
                    id="stf-login-email"
                    type="email"
                    aria-invalid={Boolean(loginErrors.email)}
                    aria-describedby={loginErrors.email ? 'stf-login-email-error' : undefined}
                    value={email}
                    onChange={(e) => {
                      setEmail(e.target.value);
                      if (loginErrors.email) {
                        setLoginErrors((prev) => ({ ...prev, email: undefined }));
                      }
                    }}
                    onBlur={() => {
                      const res = validateEmailInput(email, { label: 'Staff email' });
                      setLoginErrors((prev) => ({
                        ...prev,
                        email: res.valid ? undefined : res.error,
                      }));
                    }}
                    placeholder="staff@example.com"
                    className={`mt-1 block w-full rounded-md border px-3 py-2 text-sm ${fieldInputBorderClass(
                      Boolean(loginErrors.email)
                    )}`}
                  />
                  <FieldError id="stf-login-email-error" error={loginErrors.email} />
                </div>
                <div>
                  <label htmlFor="stf-login-pass" className="block text-xs font-medium text-stone-700">
                    Password
                  </label>
                  <input
                    id="stf-login-pass"
                    type="password"
                    aria-invalid={Boolean(loginErrors.password)}
                    aria-describedby={loginErrors.password ? 'stf-login-pass-error' : undefined}
                    value={password}
                    onChange={(e) => {
                      setPassword(e.target.value);
                      if (loginErrors.password) {
                        setLoginErrors((prev) => ({ ...prev, password: undefined }));
                      }
                    }}
                    onBlur={() => {
                      const res = validateRequiredTextInput(password, {
                        label: 'Password',
                        minLength: 1,
                        trim: false,
                      });
                      setLoginErrors((prev) => ({
                        ...prev,
                        password: res.valid ? undefined : res.error,
                      }));
                    }}
                    className={`mt-1 block w-full rounded-md border px-3 py-2 text-sm ${fieldInputBorderClass(
                      Boolean(loginErrors.password)
                    )}`}
                  />
                  <FieldError id="stf-login-pass-error" error={loginErrors.password} />
                </div>
                <button
                  type="submit"
                  disabled={localSigningIn}
                  className="inline-flex w-full cursor-pointer items-center justify-center gap-2 rounded-md bg-[#1E3A2F] px-4 py-2.5 text-xs font-medium text-white hover:bg-[#162C23] disabled:opacity-60"
                >
                  <KeyRound className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>{localSigningIn ? 'Signing In...' : 'Sign In with Staff Password'}</span>
                </button>
              </form>
            )}
          </div>
        )}
      </section>
    </main>
  );
}

interface StaffChangePasswordGateProps {
  token: string;
  user: UserPublic;
  onUpdated: (user: UserPublic) => void;
  onLogout: () => void;
}

export function StaffChangePasswordGate({
  token,
  user,
  onUpdated,
  onLogout,
}: StaffChangePasswordGateProps) {
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<
    Partial<Record<'currentPassword' | 'newPassword' | 'confirmPassword', string>>
  >({});

  function clearFieldError(field: 'currentPassword' | 'newPassword' | 'confirmPassword') {
    setFieldErrors((prev) => (prev[field] ? { ...prev, [field]: undefined } : prev));
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    const currRes = validateRequiredTextInput(currentPassword, {
      label: 'Current temporary password',
      minLength: 1,
      trim: false,
    });
    const newRes = validateRequiredTextInput(newPassword, {
      label: 'New password',
      minLength: 8,
      trim: false,
    });
    const confRes = validateRequiredTextInput(confirmPassword, {
      label: 'Confirm new password',
      minLength: 1,
      trim: false,
    });
    const mismatchErr =
      newRes.valid && confRes.valid && newPassword !== confirmPassword
        ? 'New password and confirmation do not match'
        : undefined;

    if (!currRes.valid || !newRes.valid || !confRes.valid || mismatchErr) {
      setFieldErrors({
        currentPassword: currRes.valid ? undefined : currRes.error,
        newPassword: newRes.valid ? undefined : newRes.error,
        confirmPassword: confRes.valid ? mismatchErr : confRes.error,
      });
      return;
    }
    setFieldErrors({});
    setSaving(true);
    try {
      const res = await api.staffChangePassword(token, {
        currentPassword: currRes.value,
        newPassword: newRes.value,
      });
      onUpdated(res.user);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to update password.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <main className="flex min-h-screen items-center justify-center bg-[#F8FAFC] px-4 text-[#0F172A]">
      <section className="w-full max-w-md rounded-lg border border-stone-200 bg-white p-7">
        <div className="flex items-center justify-between text-xs text-stone-500">
          <span className="inline-flex items-center gap-1.5 font-medium text-[#8B5E3C]">
            <KeyRound className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Password Update Required</span>
          </span>
          <button
            type="button"
            onClick={onLogout}
            className="cursor-pointer text-xs text-stone-500 underline hover:text-[#1C1917]"
          >
            Sign Out
          </button>
        </div>

        <h1 className="mt-2 text-xl font-semibold tracking-tight text-[#1C1917]">
          Set Your Permanent Password
        </h1>
        <p className="mt-1 text-xs text-stone-600">
          Signed in as <span className="font-medium text-[#1C1917]">{user.email}</span> with a temporary password. Choose a new password to continue.
        </p>

        {error && (
          <div
            role="alert"
            className="mt-4 rounded-md border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs font-medium text-red-800"
          >
            {error}
          </div>
        )}

        <form onSubmit={handleSubmit} noValidate className="mt-5 space-y-4">
          <div>
            <label htmlFor="ch-curr" className="block text-xs font-medium text-stone-700">
              Current Temporary Password
            </label>
            <input
              id="ch-curr"
              type="password"
              aria-invalid={Boolean(fieldErrors.currentPassword)}
              aria-describedby={fieldErrors.currentPassword ? 'ch-curr-error' : undefined}
              value={currentPassword}
              onChange={(e) => {
                setCurrentPassword(e.target.value);
                clearFieldError('currentPassword');
              }}
              onBlur={() => {
                const res = validateRequiredTextInput(currentPassword, {
                  label: 'Current temporary password',
                  minLength: 1,
                  trim: false,
                });
                setFieldErrors((prev) => ({
                  ...prev,
                  currentPassword: res.valid ? undefined : res.error,
                }));
              }}
              className={`mt-1 block w-full rounded-md border px-3 py-2 text-sm ${fieldInputBorderClass(
                Boolean(fieldErrors.currentPassword)
              )}`}
            />
            <FieldError id="ch-curr-error" error={fieldErrors.currentPassword} />
          </div>
          <div>
            <label htmlFor="ch-new" className="block text-xs font-medium text-stone-700">
              New Password (min 8 characters)
            </label>
            <input
              id="ch-new"
              type="password"
              aria-invalid={Boolean(fieldErrors.newPassword)}
              aria-describedby={fieldErrors.newPassword ? 'ch-new-error' : undefined}
              value={newPassword}
              onChange={(e) => {
                setNewPassword(e.target.value);
                clearFieldError('newPassword');
              }}
              onBlur={() => {
                const res = validateRequiredTextInput(newPassword, {
                  label: 'New password',
                  minLength: 8,
                  trim: false,
                });
                setFieldErrors((prev) => ({
                  ...prev,
                  newPassword: res.valid ? undefined : res.error,
                }));
              }}
              className={`mt-1 block w-full rounded-md border px-3 py-2 text-sm ${fieldInputBorderClass(
                Boolean(fieldErrors.newPassword)
              )}`}
            />
            <FieldError id="ch-new-error" error={fieldErrors.newPassword} />
          </div>
          <div>
            <label htmlFor="ch-conf" className="block text-xs font-medium text-stone-700">
              Confirm New Password
            </label>
            <input
              id="ch-conf"
              type="password"
              aria-invalid={Boolean(fieldErrors.confirmPassword)}
              aria-describedby={fieldErrors.confirmPassword ? 'ch-conf-error' : undefined}
              value={confirmPassword}
              onChange={(e) => {
                setConfirmPassword(e.target.value);
                clearFieldError('confirmPassword');
              }}
              onBlur={() => {
                const res = validateRequiredTextInput(confirmPassword, {
                  label: 'Confirm new password',
                  minLength: 1,
                  trim: false,
                });
                const mismatchErr =
                  res.valid && newPassword !== confirmPassword
                    ? 'New password and confirmation do not match'
                    : undefined;
                setFieldErrors((prev) => ({
                  ...prev,
                  confirmPassword: res.valid ? mismatchErr : res.error,
                }));
              }}
              className={`mt-1 block w-full rounded-md border px-3 py-2 text-sm ${fieldInputBorderClass(
                Boolean(fieldErrors.confirmPassword)
              )}`}
            />
            <FieldError id="ch-conf-error" error={fieldErrors.confirmPassword} />
          </div>
          <button
            type="submit"
            disabled={saving}
            className="w-full cursor-pointer rounded-md bg-[#1C1917] px-4 py-2.5 text-xs font-medium text-white hover:bg-stone-800 disabled:opacity-60"
          >
            {saving ? 'Updating Password...' : 'Save New Password & Continue'}
          </button>
        </form>
      </section>
    </main>
  );
}

interface StaffHeaderProps {
  hotelName: string;
  currentRoute: AppRoute;
  user: UserPublic;
  onNavigate: (route: AppRoute) => void;
  onLogout: () => void;
}

export function StaffHeader({
  hotelName,
  currentRoute,
  user,
  onNavigate,
  onLogout,
}: StaffHeaderProps) {
  const showFrontDesk = canModifyFolioBilling(user.role);

  return (
    <header className="border-b border-stone-200 bg-white">
      <div className="mx-auto flex h-14 max-w-7xl items-center justify-between gap-4 px-4 sm:px-6">
        <div className="flex items-center gap-4">
          <span className="font-semibold text-sm text-[#1C1917]">
            {hotelName || 'Staff Operations'}
          </span>

          <nav aria-label="Staff Operations" className="flex items-center gap-1">
            {showFrontDesk && (
              <button
                type="button"
                onClick={() => onNavigate('/staff')}
                className={`inline-flex cursor-pointer items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors ${
                  currentRoute === '/staff'
                    ? 'bg-[#1C1917] text-white'
                    : 'text-stone-600 hover:bg-stone-100 hover:text-[#1C1917]'
                }`}
              >
                <CalendarRange className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Front Desk</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => onNavigate('/staff/housekeeping')}
              className={`inline-flex cursor-pointer items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors ${
                currentRoute === '/staff/housekeeping'
                  ? 'bg-[#1C1917] text-white'
                  : 'text-stone-600 hover:bg-stone-100 hover:text-[#1C1917]'
              }`}
            >
              <ClipboardCheck className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Housekeeping</span>
            </button>
          </nav>
        </div>

        <div className="flex items-center gap-3">
          <div className="hidden text-right sm:block">
            <div className="text-xs font-medium text-[#1C1917]">{user.fullName}</div>
            <div className="font-mono text-[10px] text-stone-500">{getRoleLabel(user.role)}</div>
          </div>
          <button
            type="button"
            onClick={onLogout}
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-md border border-stone-200 bg-white px-3 py-1.5 text-xs font-medium text-[#1C1917] hover:bg-stone-50"
          >
            <LogOut className="h-3.5 w-3.5 text-stone-500" aria-hidden="true" />
            <span>Sign Out</span>
          </button>
        </div>
      </div>
    </header>
  );
}
