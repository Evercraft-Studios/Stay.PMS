import { useEffect, useState, type FormEvent } from 'react';
import { BedDouble, CheckCircle2, Wrench } from 'lucide-react';
import { api, ApiError } from '../lib/api.ts';
import {
  HousekeepingStatus,
  MaintenanceSeverity,
  MaintenanceStatus,
  type MaintenanceIssueRecord,
  type RoomRecord,
  type UserPublic,
} from '../shared/types.ts';
import { FieldError, fieldInputBorderClass } from '../components/FieldError.tsx';
import { validateRequiredTextInput } from '../shared/form-validation.ts';

interface HousekeepingPageProps {
  token: string;
  user: UserPublic;
}

export function HousekeepingPage({ token, user }: HousekeepingPageProps) {
  const [rooms, setRooms] = useState<RoomRecord[]>([]);
  const [issues, setIssues] = useState<MaintenanceIssueRecord[]>([]);
  const [statusFilter, setStatusFilter] = useState<string>('ALL');
  const [loading, setLoading] = useState(true);
  const [banner, setBanner] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  // Report Maintenance Issue form
  const [issueRoomId, setIssueRoomId] = useState('');
  const [issueSeverity, setIssueSeverity] = useState<MaintenanceSeverity>(
    MaintenanceSeverity.MEDIUM
  );
  const [issueTitle, setIssueTitle] = useState('');
  const [issueTitleError, setIssueTitleError] = useState<string | null>(null);
  const [issueDesc, setIssueDesc] = useState('');
  const [submittingIssue, setSubmittingIssue] = useState(false);

  async function loadData() {
    setLoading(true);
    try {
      const [rmRes, issRes] = await Promise.all([
        api.listRooms(token, false),
        api.listMaintenanceIssues(token),
      ]);
      setRooms(rmRes.rooms);
      setIssues(issRes.issues);
      if (rmRes.rooms.length > 0 && !issueRoomId) {
        setIssueRoomId(rmRes.rooms[0].id);
      }
    } catch (err) {
      setBanner({
        type: 'error',
        text: err instanceof ApiError ? err.message : 'Unable to load housekeeping queue',
      });
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadData();
  }, [token]);

  async function handleStatusChange(roomId: string, nextStatus: HousekeepingStatus) {
    setBanner(null);
    try {
      const res = await api.updateRoomHousekeeping(token, roomId, nextStatus);
      setRooms((prev) => prev.map((r) => (r.id === roomId ? res.room : r)));
      setBanner({
        type: 'success',
        text: `Room ${res.room.roomNumber} updated to ${res.room.housekeepingStatus}.`,
      });
    } catch (err) {
      setBanner({
        type: 'error',
        text: err instanceof ApiError ? err.message : 'Status update failed',
      });
    }
  }

  async function handleReportIssue(e: FormEvent) {
    e.preventDefault();
    if (!issueRoomId) return;
    const titleRes = validateRequiredTextInput(issueTitle, {
      label: 'Issue summary',
      minLength: 2,
    });
    if (!titleRes.valid) {
      setIssueTitleError(titleRes.error);
      return;
    }
    setIssueTitleError(null);
    setSubmittingIssue(true);
    setBanner(null);
    try {
      await api.createMaintenanceIssue(token, {
        roomId: issueRoomId,
        title: titleRes.value,
        description: issueDesc.trim(),
        severity: issueSeverity,
      });
      setIssueTitle('');
      setIssueDesc('');
      setIssueTitleError(null);
      const issRes = await api.listMaintenanceIssues(token);
      setIssues(issRes.issues);
      setBanner({ type: 'success', text: 'Maintenance issue logged.' });
    } catch (err) {
      setBanner({
        type: 'error',
        text: err instanceof ApiError ? err.message : 'Unable to report issue',
      });
    } finally {
      setSubmittingIssue(false);
    }
  }

  async function handleIssueStatus(id: string, nextStatus: MaintenanceStatus) {
    setBanner(null);
    try {
      await api.updateMaintenanceStatus(token, id, nextStatus);
      const issRes = await api.listMaintenanceIssues(token);
      setIssues(issRes.issues);
    } catch (err) {
      setBanner({
        type: 'error',
        text: err instanceof ApiError ? err.message : 'Unable to update maintenance issue',
      });
    }
  }

  const visibleRooms =
    statusFilter === 'ALL' ? rooms : rooms.filter((r) => r.housekeepingStatus === statusFilter);

  return (
    <main className="min-h-[calc(100vh-57px)] bg-[#F8FAFC] px-4 py-6 text-[#0F172A] sm:px-6">
      <div className="mx-auto max-w-6xl space-y-6">
        <div className="flex flex-wrap items-end justify-between gap-4 border-b border-stone-200 pb-4">
          <div>
            <div className="text-xs text-stone-500">
              Housekeeping &amp; Maintenance · {user.fullName}
            </div>
            <h1 className="mt-1 text-2xl font-semibold tracking-tight text-[#1C1917]">
              Room Turnover Board
            </h1>
          </div>

          <div className="flex flex-wrap gap-1 rounded-lg border border-stone-200 bg-white p-1">
            {(['ALL', 'DIRTY', 'CLEAN', 'INSPECTED', 'OUT_OF_ORDER'] as const).map((f) => (
              <button
                key={f}
                type="button"
                onClick={() => setStatusFilter(f)}
                className={`cursor-pointer rounded-md px-2.5 py-1.5 text-xs font-medium whitespace-nowrap ${
                  statusFilter === f ? 'bg-[#1C1917] text-white' : 'text-stone-600 hover:bg-stone-100'
                }`}
              >
                {f === 'OUT_OF_ORDER' ? 'Out of Order' : f === 'ALL' ? 'All Rooms' : f}
              </button>
            ))}
          </div>
        </div>

        {banner && (
          <div
            role={banner.type === 'error' ? 'alert' : 'status'}
            className={`flex items-center gap-2 rounded-md border px-4 py-3 text-xs font-medium ${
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

        {/* Mobile-friendly Room Status Cards */}
        {loading ? (
          <div className="rounded-lg border border-stone-200 bg-white p-6 text-xs text-stone-500">
            Loading room statuses...
          </div>
        ) : visibleRooms.length === 0 ? (
          <div className="rounded-lg border border-stone-200 bg-white p-8 text-center">
            <BedDouble className="mx-auto h-6 w-6 text-stone-400" aria-hidden="true" />
            <div className="mt-2 text-xs font-medium text-stone-600">
              No rooms match this status filter.
            </div>
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {visibleRooms.map((room) => (
              <div
                key={room.id}
                className="flex flex-col justify-between rounded-lg border border-stone-200 bg-white p-4"
              >
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="font-mono text-lg font-bold text-[#1C1917] tabular-nums">
                      Room {room.roomNumber}
                    </div>
                    <div className="text-xs text-stone-500">
                      Floor {room.floor} · {room.roomTypeName}
                    </div>
                  </div>
                  <span
                    className={`rounded border px-2 py-0.5 font-mono text-[11px] font-semibold ${
                      room.housekeepingStatus === HousekeepingStatus.INSPECTED
                        ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                        : room.housekeepingStatus === HousekeepingStatus.DIRTY
                          ? 'border-amber-200 bg-amber-50 text-amber-800'
                          : room.housekeepingStatus === HousekeepingStatus.OUT_OF_ORDER
                            ? 'border-red-200 bg-red-50 text-red-800'
                            : 'border-stone-200 bg-stone-50 text-stone-700'
                    }`}
                  >
                    {room.housekeepingStatus}
                  </span>
                </div>

                <div className="mt-4 grid grid-cols-2 gap-1.5">
                  {(
                    [
                      { status: HousekeepingStatus.DIRTY, label: 'Dirty' },
                      { status: HousekeepingStatus.CLEAN, label: 'Clean' },
                      { status: HousekeepingStatus.INSPECTED, label: 'Inspected' },
                      { status: HousekeepingStatus.OUT_OF_ORDER, label: 'Out of Order' },
                    ] as const
                  ).map((opt) => (
                    <button
                      key={opt.status}
                      type="button"
                      onClick={() => void handleStatusChange(room.id, opt.status)}
                      className={`cursor-pointer rounded border px-2 py-1.5 text-xs font-medium transition-colors ${
                        room.housekeepingStatus === opt.status
                          ? 'border-[#1C1917] bg-[#1C1917] text-white'
                          : 'border-stone-200 bg-white text-stone-700 hover:bg-stone-50'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>
            ))}
          </div>
        )}

        {/* Maintenance Issues Panel */}
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          <form
            onSubmit={handleReportIssue}
            noValidate
            className="space-y-4 rounded-lg border border-stone-200 bg-white p-5 lg:col-span-5"
          >
            <div className="flex items-center gap-2 border-b border-stone-200 pb-3">
              <Wrench className="h-4 w-4 text-stone-500" aria-hidden="true" />
              <h2 className="text-sm font-semibold text-[#1C1917]">Report Maintenance Issue</h2>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label htmlFor="iss-room" className="block text-xs font-medium text-stone-700">
                  Room
                </label>
                <select
                  id="iss-room"
                  value={issueRoomId}
                  onChange={(e) => setIssueRoomId(e.target.value)}
                  className="mt-1 block w-full rounded-md border border-stone-300 bg-white px-2.5 py-2 text-xs"
                >
                  {rooms.map((r) => (
                    <option key={r.id} value={r.id}>
                      Room {r.roomNumber}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label htmlFor="iss-sev" className="block text-xs font-medium text-stone-700">
                  Severity
                </label>
                <select
                  id="iss-sev"
                  value={issueSeverity}
                  onChange={(e) => setIssueSeverity(e.target.value as MaintenanceSeverity)}
                  className="mt-1 block w-full rounded-md border border-stone-300 bg-white px-2.5 py-2 text-xs"
                >
                  <option value={MaintenanceSeverity.LOW}>Low</option>
                  <option value={MaintenanceSeverity.MEDIUM}>Medium</option>
                  <option value={MaintenanceSeverity.HIGH}>High</option>
                  <option value={MaintenanceSeverity.URGENT}>Urgent</option>
                </select>
              </div>
            </div>

            <div>
              <label htmlFor="iss-title" className="block text-xs font-medium text-stone-700">
                Issue Summary
              </label>
              <input
                id="iss-title"
                type="text"
                aria-invalid={Boolean(issueTitleError)}
                aria-describedby={issueTitleError ? 'iss-title-error' : undefined}
                value={issueTitle}
                onChange={(e) => {
                  setIssueTitle(e.target.value);
                  if (issueTitleError) setIssueTitleError(null);
                }}
                onBlur={() => {
                  const res = validateRequiredTextInput(issueTitle, {
                    label: 'Issue summary',
                    minLength: 2,
                  });
                  setIssueTitleError(res.valid ? null : res.error);
                }}
                placeholder="Thermostat display unresponsive"
                className={`mt-1 block w-full rounded-md border px-3 py-2 text-sm ${fieldInputBorderClass(
                  Boolean(issueTitleError)
                )}`}
              />
              <FieldError id="iss-title-error" error={issueTitleError} />
            </div>

            <div>
              <label htmlFor="iss-desc" className="block text-xs font-medium text-stone-700">
                Notes
              </label>
              <input
                id="iss-desc"
                type="text"
                value={issueDesc}
                onChange={(e) => setIssueDesc(e.target.value)}
                placeholder="Observed during morning turnover"
                className="mt-1 block w-full rounded-md border border-stone-300 px-3 py-2 text-sm"
              />
            </div>

            <button
              type="submit"
              disabled={submittingIssue || rooms.length === 0}
              className="w-full cursor-pointer rounded-md bg-[#1C1917] px-4 py-2 text-xs font-medium text-white hover:bg-stone-800 disabled:opacity-50"
            >
              {submittingIssue ? 'Logging...' : 'Log Maintenance Ticket'}
            </button>
          </form>

          <div className="rounded-lg border border-stone-200 bg-white p-5 lg:col-span-7">
            <h2 className="border-b border-stone-200 pb-3 text-sm font-semibold text-[#1C1917]">
              Active &amp; Recent Maintenance Tickets
            </h2>
            {issues.length === 0 ? (
              <div className="py-8 text-center text-xs text-stone-500">
                No maintenance tickets logged. All suites operating normally.
              </div>
            ) : (
              <div className="mt-3 divide-y divide-stone-200">
                {issues.map((iss) => (
                  <div key={iss.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="font-mono text-xs font-bold text-[#1C1917] tabular-nums">
                          Room {iss.roomNumber}
                        </span>
                        <span className="rounded border border-stone-200 bg-stone-50 px-1.5 py-0.5 font-mono text-[10px] font-medium text-stone-700">
                          {iss.severity}
                        </span>
                        <span
                          className={`rounded border px-1.5 py-0.5 font-mono text-[10px] font-medium ${
                            iss.status === MaintenanceStatus.RESOLVED
                              ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                              : 'border-amber-200 bg-amber-50 text-amber-800'
                          }`}
                        >
                          {iss.status}
                        </span>
                      </div>
                      <div className="mt-1 text-xs font-medium text-[#1C1917]">{iss.title}</div>
                      {iss.description && (
                        <div className="text-[11px] text-stone-500">{iss.description}</div>
                      )}
                    </div>
                    {iss.status !== MaintenanceStatus.RESOLVED && (
                      <div className="flex gap-1.5">
                        {iss.status === MaintenanceStatus.OPEN && (
                          <button
                            type="button"
                            onClick={() =>
                              void handleIssueStatus(iss.id, MaintenanceStatus.IN_PROGRESS)
                            }
                            className="cursor-pointer rounded border border-stone-200 px-2.5 py-1 text-xs font-medium text-stone-700 hover:bg-stone-50"
                          >
                            Start Fix
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => void handleIssueStatus(iss.id, MaintenanceStatus.RESOLVED)}
                          className="cursor-pointer rounded bg-[#1E3A2F] px-2.5 py-1 text-xs font-medium text-white hover:bg-[#162C23]"
                        >
                          Mark Resolved
                        </button>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </main>
  );
}
