import { useState, type FormEvent } from 'react';
import { ArrowRight, KeyRound, Lock } from 'lucide-react';
import { api, ApiError } from '../lib/api.ts';
import type { AuthResponse, SystemStatus } from '../shared/types.ts';
import { FieldError, fieldInputBorderClass } from '../components/FieldError.tsx';
import { validateEmailInput, validateRequiredTextInput } from '../shared/form-validation.ts';

interface AdminLoginPageProps {
  systemStatus: SystemStatus | null;
  statusLoaded: boolean;
  onAuthenticated: (auth: AuthResponse) => void;
}

export function AdminLoginPage({
  systemStatus,
  statusLoaded,
  onAuthenticated,
}: AdminLoginPageProps) {
  const isFirstRun = Boolean(systemStatus?.firstRunRequired);

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [fullName, setFullName] = useState('');
  const [hotelName, setHotelName] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<
    Partial<Record<'fullName' | 'email' | 'password', string>>
  >({});

  function clearFieldError(field: 'fullName' | 'email' | 'password') {
    setFieldErrors((prev) => (prev[field] ? { ...prev, [field]: undefined } : prev));
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);

    const fullNameRes = isFirstRun
      ? validateRequiredTextInput(fullName, { label: 'Administrator full name', minLength: 2 })
      : null;
    const emailRes = validateEmailInput(email, { label: 'Email address' });
    const passwordRes = validateRequiredTextInput(password, {
      label: 'Password',
      minLength: isFirstRun ? 8 : 1,
      trim: false,
    });

    if ((fullNameRes && !fullNameRes.valid) || !emailRes.valid || !passwordRes.valid) {
      setFieldErrors({
        fullName: fullNameRes && !fullNameRes.valid ? fullNameRes.error : undefined,
        email: emailRes.valid ? undefined : emailRes.error,
        password: passwordRes.valid ? undefined : passwordRes.error,
      });
      return;
    }
    setFieldErrors({});
    setSubmitting(true);

    try {
      if (isFirstRun && fullNameRes?.valid) {
        const auth = await api.bootstrapMasterAdmin({
          email: emailRes.value,
          fullName: fullNameRes.value,
          password: passwordRes.value,
          hotelName: hotelName.trim(),
        });
        onAuthenticated(auth);
      } else {
        const auth = await api.login({ email: emailRes.value, password: passwordRes.value });
        onAuthenticated(auth);
      }
    } catch (err) {
      if (err instanceof ApiError) {
        setError(err.message);
      } else {
        setError('Unable to sign in. Verify server connectivity and try again.');
      }
    } finally {
      setSubmitting(false);
    }
  }

  if (!statusLoaded) {
    return <main className="min-h-screen bg-[#F8FAFC]" aria-busy="true" />;
  }

  return (
    <main className="flex min-h-screen items-center justify-center bg-[#F8FAFC] px-4 py-10 text-[#0F172A]">
      <section className="w-full max-w-md rounded-lg border border-stone-200 bg-white p-7 sm:p-8">
        <div className="flex items-center gap-2 text-xs font-medium text-stone-500">
          {isFirstRun ? (
            <>
              <KeyRound className="h-3.5 w-3.5 text-[#9A6B3E]" aria-hidden="true" />
              <span>Initial Administrator Setup</span>
            </>
          ) : (
            <>
              <Lock className="h-3.5 w-3.5 text-[#1E3A2F]" aria-hidden="true" />
              <span>Administration</span>
            </>
          )}
        </div>

        <h1 className="mt-2 text-xl font-semibold tracking-tight text-[#1C1917]">
          {isFirstRun ? 'Claim Master Administrator' : 'Administrator Sign In'}
        </h1>
        <p className="mt-1.5 text-xs leading-relaxed text-stone-600">
          {isFirstRun
            ? 'Create the immutable Master Administrator account to initialize property administration.'
            : 'Sign in with your administrator credentials to manage property settings, inventory, and staff.'}
        </p>

        {error && (
          <div
            role="alert"
            className="mt-5 rounded-md border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs font-medium text-red-800"
          >
            {error}
          </div>
        )}

        <form onSubmit={handleSubmit} noValidate className="mt-6 space-y-4">
          {isFirstRun && (
            <>
              <div>
                <label
                  htmlFor="bootstrap-full-name"
                  className="block text-xs font-medium text-stone-700"
                >
                  Administrator Full Name
                </label>
                <input
                  id="bootstrap-full-name"
                  type="text"
                  aria-invalid={Boolean(fieldErrors.fullName)}
                  aria-describedby={
                    fieldErrors.fullName ? 'bootstrap-full-name-error' : undefined
                  }
                  value={fullName}
                  onChange={(e) => {
                    setFullName(e.target.value);
                    clearFieldError('fullName');
                  }}
                  onBlur={() => {
                    const res = validateRequiredTextInput(fullName, {
                      label: 'Administrator full name',
                      minLength: 2,
                    });
                    setFieldErrors((prev) => ({
                      ...prev,
                      fullName: res.valid ? undefined : res.error,
                    }));
                  }}
                  placeholder="Full name"
                  className={`mt-1.5 block w-full rounded-md border bg-white px-3 py-2 text-sm text-[#1C1917] placeholder:text-stone-400 focus:border-[#1C1917] focus:outline-none ${fieldInputBorderClass(
                    Boolean(fieldErrors.fullName)
                  )}`}
                />
                <FieldError id="bootstrap-full-name-error" error={fieldErrors.fullName} />
              </div>
              <div>
                <label
                  htmlFor="bootstrap-property-name"
                  className="block text-xs font-medium text-stone-700"
                >
                  Property Name (Optional)
                </label>
                <input
                  id="bootstrap-property-name"
                  type="text"
                  value={hotelName}
                  onChange={(e) => setHotelName(e.target.value)}
                  placeholder="Configure now or in Settings"
                  className="mt-1.5 block w-full rounded-md border border-stone-300 bg-white px-3 py-2 text-sm text-[#1C1917] placeholder:text-stone-400 focus:border-[#1C1917] focus:outline-none"
                />
              </div>
            </>
          )}

          <div>
            <label htmlFor="admin-email" className="block text-xs font-medium text-stone-700">
              Email Address
            </label>
            <input
              id="admin-email"
              type="email"
              autoComplete="email"
              aria-invalid={Boolean(fieldErrors.email)}
              aria-describedby={fieldErrors.email ? 'admin-email-error' : undefined}
              value={email}
              onChange={(e) => {
                setEmail(e.target.value);
                clearFieldError('email');
              }}
              onBlur={() => {
                const res = validateEmailInput(email, { label: 'Email address' });
                setFieldErrors((prev) => ({
                  ...prev,
                  email: res.valid ? undefined : res.error,
                }));
              }}
              placeholder="admin@example.com"
              className={`mt-1.5 block w-full rounded-md border bg-white px-3 py-2 text-sm text-[#1C1917] placeholder:text-stone-400 focus:border-[#1C1917] focus:outline-none ${fieldInputBorderClass(
                Boolean(fieldErrors.email)
              )}`}
            />
            <FieldError id="admin-email-error" error={fieldErrors.email} />
          </div>

          <div>
            <label htmlFor="admin-password" className="block text-xs font-medium text-stone-700">
              Password
            </label>
            <input
              id="admin-password"
              type="password"
              autoComplete={isFirstRun ? 'new-password' : 'current-password'}
              aria-invalid={Boolean(fieldErrors.password)}
              aria-describedby={fieldErrors.password ? 'admin-password-error' : undefined}
              value={password}
              onChange={(e) => {
                setPassword(e.target.value);
                clearFieldError('password');
              }}
              onBlur={() => {
                const res = validateRequiredTextInput(password, {
                  label: 'Password',
                  minLength: isFirstRun ? 8 : 1,
                  trim: false,
                });
                setFieldErrors((prev) => ({
                  ...prev,
                  password: res.valid ? undefined : res.error,
                }));
              }}
              placeholder={isFirstRun ? 'Minimum 8 characters' : 'Enter password'}
              className={`mt-1.5 block w-full rounded-md border bg-white px-3 py-2 text-sm text-[#1C1917] placeholder:text-stone-400 focus:border-[#1C1917] focus:outline-none ${fieldInputBorderClass(
                Boolean(fieldErrors.password)
              )}`}
            />
            <FieldError id="admin-password-error" error={fieldErrors.password} />
          </div>

          <button
            type="submit"
            disabled={submitting}
            className="mt-2 inline-flex w-full cursor-pointer items-center justify-center gap-2 rounded-md bg-[#1C1917] px-4 py-2.5 text-sm font-medium text-white transition-colors hover:bg-stone-800 disabled:cursor-not-allowed disabled:opacity-60"
          >
            <span>
              {submitting
                ? 'Verifying...'
                : isFirstRun
                  ? 'Initialize Master Admin'
                  : 'Sign In'}
            </span>
            <ArrowRight className="h-4 w-4" aria-hidden="true" />
          </button>
        </form>
      </section>
    </main>
  );
}
