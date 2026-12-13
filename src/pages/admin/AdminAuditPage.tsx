import { useEffect, useState } from 'react';
import { CheckCircle2, RefreshCw, Search, ShieldCheck, Trash2 } from 'lucide-react';
import { api, ApiError } from '../../lib/api.ts';
import {
  UserRole,
  type AppRoute,
  type AuditLogEntry,
  type AuditRetentionStatus,
  type UserPublic,
} from '../../shared/types.ts';
import { AdminLayout } from '../../components/AdminLayout.tsx';

interface AdminAuditPageProps {
  token: string;
  currentUser: UserPublic;
  currentRoute: AppRoute;
  onNavigate: (route: AppRoute) => void;
}

export function AdminAuditPage({
  token,
  currentUser,
  currentRoute,
  onNavigate,
}: AdminAuditPageProps) {
  const isMasterAdmin = currentUser.role === UserRole.MASTER_ADMIN;

  const [logs, setLogs] = useState<AuditLogEntry[]>([]);
  const [actionFilter, setActionFilter] = useState('');
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // MASTER_ADMIN-only 30-day retention controls
  const [retention, setRetention] = useState<AuditRetentionStatus | null>(null);
  const [retentionBusy, setRetentionBusy] = useState(false);
  const [retentionBanner, setRetentionBanner] = useState<string | null>(null);

  async function loadLogs() {
    setLoading(true);
    setError(null);
    try {
      const [logsRes, retentionRes] = await Promise.all([
        api.listAuditLogs(token, {
          action: actionFilter || undefined,
          search: search || undefined,
        }),
        isMasterAdmin ? api.getAuditRetention(token) : Promise.resolve(null),
      ]);
      setLogs(logsRes.logs);
      if (retentionRes) {
        setRetention(retentionRes);
      }
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to load audit log');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadLogs();
  }, [token]);

  async function handleToggleAutoClear(enabled: boolean) {
    if (!isMasterAdmin) return;
    setRetentionBusy(true);
    setError(null);
    setRetentionBanner(null);
    try {
      const updated = await api.updateAuditRetention(token, enabled);
      setRetention(updated);
      setRetentionBanner(
        enabled
          ? 'Automatic 30-day audit log cleanup enabled. Permanent AUDIT_LOG_PURGE records are preserved.'
          : 'Automatic 30-day audit log cleanup disabled.'
      );
      const refreshedLogs = await api.listAuditLogs(token, {
        action: actionFilter || undefined,
        search: search || undefined,
      });
      setLogs(refreshedLogs.logs);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to update retention setting');
    } finally {
      setRetentionBusy(false);
    }
  }

  async function handleManualPurge() {
    if (!isMasterAdmin) return;
    setRetentionBusy(true);
    setError(null);
    setRetentionBanner(null);
    try {
      const res = await api.purgeAuditLogs(token);
      setRetention(res.retention);
      setRetentionBanner(
        `30-day cleanup completed: ${res.result.deletedCount} record(s) older than ${res.result.cutoffIso.slice(
          0,
          10
        )} cleared; permanent AUDIT_LOG_PURGE entry recorded.`
      );
      const refreshedLogs = await api.listAuditLogs(token, {
        action: actionFilter || undefined,
        search: search || undefined,
      });
      setLogs(refreshedLogs.logs);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to purge older audit logs');
    } finally {
      setRetentionBusy(false);
    }
  }

  return (
    <AdminLayout
      currentUser={currentUser}
      currentRoute={currentRoute}
      onNavigate={onNavigate}
      title="Immutable Audit Log"
      subtitle="Append-only security, RBAC denial, financial settlement, and configuration ledger"
      actions={
        <button
          type="button"
          onClick={() => void loadLogs()}
          className="inline-flex cursor-pointer items-center gap-1.5 rounded-md border border-stone-200 bg-white px-3 py-1.5 text-xs font-medium text-[#1C1917] hover:bg-stone-50"
        >
          <RefreshCw className="h-3.5 w-3.5 text-stone-500" aria-hidden="true" />
          <span>Refresh</span>
        </button>
      }
    >
      {error && (
        <div
          role="alert"
          className="mb-4 rounded-md border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-900"
        >
          {error}
        </div>
      )}

      {retentionBanner && (
        <div
          role="status"
          className="mb-4 flex items-center gap-2 rounded-md border border-emerald-200 bg-emerald-50 px-4 py-3 text-xs font-medium text-emerald-900"
        >
          <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-700" aria-hidden="true" />
          <span>{retentionBanner}</span>
        </div>
      )}

      {isMasterAdmin && retention && (
        <section className="mb-4 rounded-lg border border-stone-200 bg-white p-5">
          <div className="flex flex-wrap items-start justify-between gap-4 border-b border-stone-200 pb-4">
            <div className="space-y-1">
              <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#1C1917]">
                <ShieldCheck className="h-4 w-4 text-[#1E3A2F]" aria-hidden="true" />
                <span>Audit Log Storage Retention (Master Administrator Only)</span>
              </div>
              <p className="text-xs text-stone-600">
                When enabled, audit entries older than 30 days are automatically purged every 6
                hours. Purge execution records (<span className="font-mono">AUDIT_LOG_PURGE</span>)
                are preserved permanently and never deleted.
              </p>
            </div>

            <button
              type="button"
              disabled={retentionBusy}
              onClick={() => void handleManualPurge()}
              className="inline-flex cursor-pointer items-center gap-1.5 rounded-md border border-stone-300 bg-white px-3.5 py-2 text-xs font-medium text-[#1C1917] hover:bg-stone-50 disabled:opacity-60"
            >
              <Trash2 className="h-3.5 w-3.5 text-stone-500" aria-hidden="true" />
              <span>{retentionBusy ? 'Running Cleanup...' : 'Run 30-Day Cleanup Now'}</span>
            </button>
          </div>

          <div className="mt-4 flex flex-wrap items-center justify-between gap-4">
            <label className="inline-flex cursor-pointer items-center gap-2.5 text-xs font-medium text-[#1C1917]">
              <input
                id="audit-auto-clear-toggle"
                type="checkbox"
                disabled={retentionBusy}
                checked={retention.auditAutoClearEnabled}
                onChange={(e) => void handleToggleAutoClear(e.target.checked)}
                className="h-4 w-4 rounded border-stone-300"
              />
              <span>Auto-clear audit logs older than 30 days (to save storage)</span>
            </label>

            <div className="font-mono text-[11px] text-stone-500 tabular-nums">
              Last 30-day cleanup:{' '}
              {retention.lastAuditCleanupAt
                ? `${retention.lastAuditCleanupAt.replace('T', ' ').slice(0, 19)} UTC`
                : 'Never run'}
            </div>
          </div>
        </section>
      )}

      <div className="mb-4 flex flex-wrap items-center gap-3 rounded-lg border border-stone-200 bg-white p-4">
        <div className="relative flex-1 min-w-[200px]">
          <Search
            className="pointer-events-none absolute left-3 top-2.5 h-3.5 w-3.5 text-stone-400"
            aria-hidden="true"
          />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search actor email, target, or event details..."
            className="block w-full rounded-md border border-stone-300 py-1.5 pl-8 pr-3 text-xs"
          />
        </div>
        <select
          value={actionFilter}
          onChange={(e) => setActionFilter(e.target.value)}
          className="rounded-md border border-stone-300 bg-white px-3 py-1.5 text-xs"
        >
          <option value="">All Event Types</option>
          <option value="AUDIT_LOG_PURGE">AUDIT_LOG_PURGE</option>
          <option value="SETTINGS_AUDIT_RETENTION_UPDATED">SETTINGS_AUDIT_RETENTION_UPDATED</option>
          <option value="ONLINE_BOOKING_CONFIRMED">ONLINE_BOOKING_CONFIRMED</option>
          <option value="ONLINE_BOOKING_HOLD_CREATED">ONLINE_BOOKING_HOLD_CREATED</option>
          <option value="RBAC_DENIED">RBAC_DENIED</option>
          <option value="SETTINGS_BRANDING_UPDATED">SETTINGS_BRANDING_UPDATED</option>
          <option value="SETTINGS_PAYMENTS_UPDATED">SETTINGS_PAYMENTS_UPDATED</option>
          <option value="SETTINGS_SMTP_UPDATED">SETTINGS_SMTP_UPDATED</option>
          <option value="ROOMS_BULK_IMPORTED">ROOMS_BULK_IMPORTED</option>
          <option value="RESERVATION_CHECKED_IN">RESERVATION_CHECKED_IN</option>
          <option value="RESERVATION_CHECKED_OUT">RESERVATION_CHECKED_OUT</option>
          <option value="ONLINE_PAYMENT_SETTLED">ONLINE_PAYMENT_SETTLED</option>
          <option value="COUNTER_PAYMENT_RECORDED">COUNTER_PAYMENT_RECORDED</option>
          <option value="FOLIO_VOID_POSTED">FOLIO_VOID_POSTED</option>
        </select>
        <button
          type="button"
          onClick={() => void loadLogs()}
          className="cursor-pointer rounded-md bg-[#1C1917] px-3.5 py-1.5 text-xs font-medium text-white hover:bg-stone-800"
        >
          Apply Filter
        </button>
      </div>

      <div className="overflow-hidden rounded-lg border border-stone-200 bg-white">
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-left text-xs">
            <thead>
              <tr className="border-b border-stone-200 bg-stone-50 font-medium text-stone-500">
                <th className="px-4 py-2.5">Timestamp</th>
                <th className="px-4 py-2.5">Actor</th>
                <th className="px-4 py-2.5">Action</th>
                <th className="px-4 py-2.5">Target</th>
                <th className="px-4 py-2.5">Details</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-stone-200">
              {loading ? (
                <tr>
                  <td colSpan={5} className="px-4 py-6 text-stone-500">
                    Loading audit trail...
                  </td>
                </tr>
              ) : logs.length === 0 ? (
                <tr>
                  <td colSpan={5} className="px-4 py-8 text-center text-stone-500">
                    No matching audit records found.
                  </td>
                </tr>
              ) : (
                logs.map((entry) => (
                  <tr key={entry.id} className="hover:bg-stone-50/70">
                    <td className="px-4 py-2.5 font-mono text-stone-500 whitespace-nowrap tabular-nums">
                      {entry.createdAt.replace('T', ' ').slice(0, 19)}
                    </td>
                    <td className="px-4 py-2.5 font-medium text-[#1C1917] whitespace-nowrap">
                      {entry.actorEmail}
                      <span className="ml-1.5 font-mono text-[10px] text-stone-500">
                        ({entry.actorRole})
                      </span>
                    </td>
                    <td className="px-4 py-2.5 font-mono whitespace-nowrap">
                      <span
                        className={`inline-flex rounded border px-1.5 py-0.5 text-[11px] font-medium ${
                          entry.action.includes('DENIED') || entry.action.includes('FAILED')
                            ? 'border-red-200 bg-red-50 text-red-800'
                            : entry.action === 'AUDIT_LOG_PURGE'
                              ? 'border-amber-200 bg-amber-50 text-amber-900'
                              : 'border-stone-200 bg-stone-50 text-stone-800'
                        }`}
                      >
                        {entry.action}
                      </span>
                    </td>
                    <td className="px-4 py-2.5 font-mono text-stone-700 whitespace-nowrap">
                      {entry.target}
                    </td>
                    <td className="px-4 py-2.5 text-stone-600">{entry.details}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </AdminLayout>
  );
}
