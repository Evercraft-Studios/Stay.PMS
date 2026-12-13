import { useEffect, useState, type FormEvent } from 'react';
import { Check, Copy, KeyRound, Lock, Plus, RefreshCw, Trash2, UserCheck, UserX } from 'lucide-react';
import { api, ApiError } from '../../lib/api.ts';
import {
  canManageTargetUser,
  getCreatableRoles,
  getRoleLabel,
} from '../../shared/rbac.ts';
import { UserRole, type AppRoute, type UserPublic } from '../../shared/types.ts';
import { AdminLayout } from '../../components/AdminLayout.tsx';
import { FieldError, fieldInputBorderClass } from '../../components/FieldError.tsx';
import {
  validateEmailInput,
  validateRequiredTextInput,
} from '../../shared/form-validation.ts';

interface AdminStaffPageProps {
  token: string;
  currentUser: UserPublic;
  currentRoute: AppRoute;
  onNavigate: (route: AppRoute) => void;
}

function generateTempPassword(): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789';
  const bytes = new Uint8Array(12);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => chars[b % chars.length]).join('');
}

export function AdminStaffPage({
  token,
  currentUser,
  currentRoute,
  onNavigate,
}: AdminStaffPageProps) {
  const creatableRoles = getCreatableRoles(currentUser.role);
  const [users, setUsers] = useState<UserPublic[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [banner, setBanner] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [createdTempCreds, setCreatedTempCreds] = useState<{
    email: string;
    password: string;
  } | null>(null);
  const [copiedTemp, setCopiedTemp] = useState(false);

  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [mustChangePassword, setMustChangePassword] = useState(true);
  const [role, setRole] = useState<UserRole>(
    creatableRoles[creatableRoles.length - 1] ?? UserRole.FRONT_DESK
  );
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});

  function setFieldError(key: string, msg: string | null) {
    setFieldErrors((prev) => {
      if (!msg) {
        if (!(key in prev)) return prev;
        const copy = { ...prev };
        delete copy[key];
        return copy;
      }
      return { ...prev, [key]: msg };
    });
  }

  async function loadUsers() {
    setLoading(true);
    try {
      const res = await api.listUsers(token);
      setUsers(res.users);
    } catch (err) {
      setBanner({
        type: 'error',
        text: err instanceof ApiError ? err.message : 'Unable to load staff accounts',
      });
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadUsers();
  }, [token]);

  async function handleCreate(e: FormEvent) {
    e.preventDefault();
    setBanner(null);
    setCreatedTempCreds(null);
    setCopiedTemp(false);

    const nextErrs: Record<string, string> = {};
    const nameRes = validateRequiredTextInput(fullName, {
      label: 'Full name',
      minLength: 2,
      maxLength: 120,
    });
    if (!nameRes.valid) nextErrs.fullName = nameRes.error;

    const emailRes = validateEmailInput(email, { label: 'Staff email', required: true });
    if (!emailRes.valid) nextErrs.email = emailRes.error;

    const passRes = validateRequiredTextInput(password, {
      label: 'Password',
      minLength: 8,
      maxLength: 200,
      trim: false,
    });
    if (!passRes.valid) nextErrs.password = passRes.error;

    setFieldErrors(nextErrs);
    if (Object.keys(nextErrs).length > 0 || !nameRes.valid || !emailRes.valid || !passRes.valid) {
      return;
    }

    setSaving(true);
    try {
      const submittedEmail = emailRes.value;
      const submittedPassword = passRes.value;
      await api.createUser(token, {
        email: submittedEmail,
        fullName: nameRes.value,
        password: submittedPassword,
        role: role as
          | UserRole.ADMIN
          | UserRole.MANAGER
          | UserRole.FRONT_DESK
          | UserRole.HOUSEKEEPING,
        mustChangePassword,
      });
      if (mustChangePassword) {
        setCreatedTempCreds({ email: submittedEmail, password: submittedPassword });
      }
      setFullName('');
      setEmail('');
      setPassword('');
      setFieldErrors({});
      await loadUsers();
      setBanner({ type: 'success', text: 'Staff account created.' });
    } catch (err) {
      setBanner({
        type: 'error',
        text: err instanceof ApiError ? err.message : 'Failed to create account',
      });
    } finally {
      setSaving(false);
    }
  }

  async function handleRoleChange(
    u: UserPublic,
    nextRole: UserRole.ADMIN | UserRole.MANAGER | UserRole.FRONT_DESK | UserRole.HOUSEKEEPING
  ) {
    if (u.role === nextRole) return;
    setBanner(null);
    try {
      await api.updateUserRole(token, u.id, nextRole);
      await loadUsers();
      setBanner({
        type: 'success',
        text: `Updated ${u.email} role to ${getRoleLabel(nextRole)}.`,
      });
    } catch (err) {
      setBanner({
        type: 'error',
        text: err instanceof ApiError ? err.message : 'Failed to update staff role',
      });
    }
  }

  async function handleToggle(u: UserPublic) {
    setBanner(null);
    try {
      await api.updateUserStatus(token, u.id, !u.isActive);
      await loadUsers();
    } catch (err) {
      setBanner({
        type: 'error',
        text: err instanceof ApiError ? err.message : 'Status update failed',
      });
    }
  }

  async function handleDelete(u: UserPublic) {
    setBanner(null);
    try {
      await api.deleteUser(token, u.id);
      await loadUsers();
      setBanner({ type: 'success', text: `Removed ${u.email}.` });
    } catch (err) {
      setBanner({
        type: 'error',
        text: err instanceof ApiError ? err.message : 'Failed to remove account',
      });
    }
  }

  async function handleCopyTempCreds() {
    if (!createdTempCreds) return;
    try {
      await navigator.clipboard.writeText(
        `Email: ${createdTempCreds.email}\nTemporary Password: ${createdTempCreds.password}`
      );
      setCopiedTemp(true);
    } catch {
      // Clipboard fallback unavailable
    }
  }

  return (
    <AdminLayout
      currentUser={currentUser}
      currentRoute={currentRoute}
      onNavigate={onNavigate}
      title="Staff Directory & Role Hierarchy"
      subtitle={
        currentUser.role === UserRole.MANAGER
          ? 'Manager Scope · You may provision Front Desk and Housekeeping staff only'
          : 'Full 5-Role Hierarchical Staff Provisioning'
      }
    >
      {banner && (
        <div
          role={banner.type === 'error' ? 'alert' : 'status'}
          className={`mb-5 rounded-md border px-4 py-3 text-xs font-medium ${
            banner.type === 'success'
              ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
              : 'border-red-200 bg-red-50 text-red-900'
          }`}
        >
          {banner.text}
        </div>
      )}

      {createdTempCreds && (
        <div className="mb-5 flex flex-wrap items-center justify-between gap-4 rounded-lg border border-amber-300 bg-amber-50 px-4 py-3.5 text-xs text-amber-950">
          <div className="space-y-1">
            <div className="flex items-center gap-1.5 font-semibold">
              <KeyRound className="h-3.5 w-3.5" aria-hidden="true" />
              <span>One-Time Temporary Credentials (Copy Now)</span>
            </div>
            <div className="font-mono text-xs tabular-nums">
              {createdTempCreds.email} · Password: <strong>{createdTempCreds.password}</strong>
            </div>
            <div className="text-[11px] text-amber-900">
              Staff member will be prompted to set a new password upon first local testing sign-in.
            </div>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => void handleCopyTempCreds()}
              className="inline-flex cursor-pointer items-center gap-1.5 rounded-md border border-amber-400 bg-white px-3 py-1.5 text-xs font-medium text-amber-950 hover:bg-amber-100"
            >
              {copiedTemp ? (
                <>
                  <Check className="h-3.5 w-3.5 text-emerald-700" aria-hidden="true" />
                  <span>Copied</span>
                </>
              ) : (
                <>
                  <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Copy Credentials</span>
                </>
              )}
            </button>
            <button
              type="button"
              onClick={() => setCreatedTempCreds(null)}
              className="cursor-pointer rounded-md px-2.5 py-1.5 text-xs text-amber-900 hover:bg-amber-100"
            >
              Dismiss
            </button>
          </div>
        </div>
      )}

      <div className="space-y-6">
        <form
          noValidate
          onSubmit={handleCreate}
          className="rounded-lg border border-stone-200 bg-white p-6"
        >
          <h2 className="text-sm font-semibold text-[#1C1917]">Provision Staff Member</h2>
          <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <div>
              <label htmlFor="stf-name" className="block text-xs font-medium text-stone-700">
                Full Name
              </label>
              <input
                id="stf-name"
                type="text"
                value={fullName}
                aria-invalid={Boolean(fieldErrors.fullName)}
                aria-describedby={fieldErrors.fullName ? 'stf-name-error' : undefined}
                onChange={(e) => {
                  setFullName(e.target.value);
                  setFieldError('fullName', null);
                }}
                onBlur={() => {
                  const res = validateRequiredTextInput(fullName, {
                    label: 'Full name',
                    minLength: 2,
                    maxLength: 120,
                  });
                  setFieldError('fullName', res.valid ? null : res.error);
                }}
                placeholder="Staff full name"
                className={`mt-1 block w-full rounded-md border ${fieldInputBorderClass(Boolean(fieldErrors.fullName))} px-3 py-2 text-sm`}
              />
              <FieldError id="stf-name-error" error={fieldErrors.fullName} />
            </div>
            <div>
              <label htmlFor="stf-email" className="block text-xs font-medium text-stone-700">
                Staff Email
              </label>
              <input
                id="stf-email"
                type="email"
                value={email}
                aria-invalid={Boolean(fieldErrors.email)}
                aria-describedby={fieldErrors.email ? 'stf-email-error' : undefined}
                onChange={(e) => {
                  setEmail(e.target.value);
                  setFieldError('email', null);
                }}
                onBlur={() => {
                  const res = validateEmailInput(email, { label: 'Staff email', required: true });
                  setFieldError('email', res.valid ? null : res.error);
                }}
                placeholder="staff@example.com"
                className={`mt-1 block w-full rounded-md border ${fieldInputBorderClass(Boolean(fieldErrors.email))} px-3 py-2 text-sm`}
              />
              <FieldError id="stf-email-error" error={fieldErrors.email} />
            </div>
            <div>
              <div className="flex items-center justify-between">
                <label htmlFor="stf-pass" className="block text-xs font-medium text-stone-700">
                  Temporary Password
                </label>
                <button
                  type="button"
                  onClick={() => {
                    setPassword(generateTempPassword());
                    setMustChangePassword(true);
                    setFieldError('password', null);
                  }}
                  className="inline-flex cursor-pointer items-center gap-1 text-[11px] font-medium text-[#1E3A2F] hover:underline"
                >
                  <RefreshCw className="h-3 w-3" aria-hidden="true" />
                  <span>Generate</span>
                </button>
              </div>
              <input
                id="stf-pass"
                type="text"
                value={password}
                aria-invalid={Boolean(fieldErrors.password)}
                aria-describedby={fieldErrors.password ? 'stf-pass-error' : undefined}
                onChange={(e) => {
                  setPassword(e.target.value);
                  setFieldError('password', null);
                }}
                onBlur={() => {
                  const res = validateRequiredTextInput(password, {
                    label: 'Password',
                    minLength: 8,
                    maxLength: 200,
                    trim: false,
                  });
                  setFieldError('password', res.valid ? null : res.error);
                }}
                placeholder="Min 8 chars"
                className={`mt-1 block w-full rounded-md border ${fieldInputBorderClass(Boolean(fieldErrors.password))} px-3 py-2 font-mono text-sm`}
              />
              <FieldError id="stf-pass-error" error={fieldErrors.password} />
            </div>
            <div>
              <label htmlFor="stf-role" className="block text-xs font-medium text-stone-700">
                Access Role
              </label>
              <select
                id="stf-role"
                value={role}
                onChange={(e) => setRole(e.target.value as UserRole)}
                className="mt-1 block w-full rounded-md border border-stone-300 bg-white px-3 py-2 text-sm"
              >
                {creatableRoles.map((r) => (
                  <option key={r} value={r}>
                    {getRoleLabel(r)}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="mt-4 flex flex-wrap items-center justify-between gap-4 border-t border-stone-100 pt-4">
            <label className="inline-flex cursor-pointer items-center gap-2 text-xs text-stone-700">
              <input
                type="checkbox"
                checked={mustChangePassword}
                onChange={(e) => setMustChangePassword(e.target.checked)}
                className="h-4 w-4 rounded border-stone-300"
              />
              <span>Require password change on first local sign-in</span>
            </label>

            <button
              type="submit"
              disabled={saving}
              className="inline-flex cursor-pointer items-center gap-1.5 rounded-md bg-[#1C1917] px-4 py-2 text-xs font-medium text-white hover:bg-stone-800 disabled:opacity-60"
            >
              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{saving ? 'Creating...' : 'Create Staff Account'}</span>
            </button>
          </div>
        </form>

        <div className="overflow-hidden rounded-lg border border-stone-200 bg-white">
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-left text-sm">
              <thead>
                <tr className="border-b border-stone-200 bg-stone-50 text-xs font-medium text-stone-500">
                  <th className="px-5 py-3">Team Member</th>
                  <th className="px-5 py-3">Role</th>
                  <th className="px-5 py-3">Status</th>
                  <th className="px-5 py-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-stone-200">
                {loading ? (
                  <tr>
                    <td colSpan={4} className="px-5 py-6 text-xs text-stone-500">
                      Loading staff directory...
                    </td>
                  </tr>
                ) : (
                  users.map((u) => {
                    const manageable = canManageTargetUser(currentUser, u);
                    return (
                      <tr key={u.id} className="hover:bg-stone-50/70">
                        <td className="px-5 py-3">
                          <div className="font-medium text-[#1C1917]">{u.fullName}</div>
                          <div className="text-xs text-stone-500">{u.email}</div>
                        </td>
                        <td className="px-5 py-3">
                          {manageable ? (
                            <select
                              aria-label={`Change role for ${u.email}`}
                              value={u.role}
                              onChange={(e) =>
                                void handleRoleChange(
                                  u,
                                  e.target.value as
                                    | UserRole.ADMIN
                                    | UserRole.MANAGER
                                    | UserRole.FRONT_DESK
                                    | UserRole.HOUSEKEEPING
                                )
                              }
                              className="rounded-md border border-stone-300 bg-white px-2.5 py-1 text-xs font-medium text-[#1C1917]"
                            >
                              {creatableRoles.map((r) => (
                                <option key={r} value={r}>
                                  {getRoleLabel(r)}
                                </option>
                              ))}
                            </select>
                          ) : (
                            <span className="inline-flex items-center gap-1 rounded border border-stone-200 bg-stone-50 px-2 py-0.5 font-mono text-[11px] font-medium text-stone-800">
                              {u.isImmutable && <Lock className="h-3 w-3" aria-hidden="true" />}
                              <span>{getRoleLabel(u.role)}</span>
                            </span>
                          )}
                        </td>
                        <td className="px-5 py-3">
                          <div className="flex flex-wrap items-center gap-2 text-[11px]">
                            <span
                              className={`inline-flex rounded border px-2 py-0.5 font-medium ${
                                u.isActive
                                  ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                                  : 'border-stone-200 bg-stone-100 text-stone-600'
                              }`}
                            >
                              {u.isActive ? 'Active' : 'Suspended'}
                            </span>
                            {u.mustChangePassword && (
                              <span className="text-amber-800 font-medium">
                                · Temp Password Pending
                              </span>
                            )}
                          </div>
                        </td>
                        <td className="px-5 py-3 text-right">
                          {manageable ? (
                            <div className="inline-flex items-center gap-2">
                              <button
                                type="button"
                                onClick={() => void handleToggle(u)}
                                className="inline-flex cursor-pointer items-center gap-1 rounded border border-stone-200 bg-white px-2.5 py-1 text-xs font-medium text-stone-700 hover:bg-stone-50"
                              >
                                {u.isActive ? (
                                  <>
                                    <UserX className="h-3.5 w-3.5" aria-hidden="true" />
                                    <span>Suspend</span>
                                  </>
                                ) : (
                                  <>
                                    <UserCheck className="h-3.5 w-3.5" aria-hidden="true" />
                                    <span>Activate</span>
                                  </>
                                )}
                              </button>
                              <button
                                type="button"
                                onClick={() => void handleDelete(u)}
                                className="inline-flex cursor-pointer items-center gap-1 rounded border border-red-200 bg-white px-2.5 py-1 text-xs font-medium text-red-700 hover:bg-red-50"
                              >
                                <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                                <span>Remove</span>
                              </button>
                            </div>
                          ) : (
                            <span className="text-xs text-stone-400">
                              {u.isImmutable ? 'Immutable' : 'Protected'}
                            </span>
                          )}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </AdminLayout>
  );
}
