import { useEffect, useState, type ChangeEvent, type FormEvent } from 'react';
import {
  Archive,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  Pencil,
  Plus,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { api, ApiError, downloadAuthenticatedFile } from '../../lib/api.ts';
import { centsToMajorInput, formatCents, majorInputToCents } from '../../shared/money.ts';
import { canHardDeleteOperational } from '../../shared/rbac.ts';
import {
  HousekeepingStatus,
  type AppRoute,
  type BulkImportPreviewResult,
  type RoomRecord,
  type RoomTypeRecord,
  type UserPublic,
} from '../../shared/types.ts';
import { AdminLayout } from '../../components/AdminLayout.tsx';
import { FieldError, fieldInputBorderClass } from '../../components/FieldError.tsx';
import {
  validateIntegerInput,
  validateMoneyInput,
  validateRequiredTextInput,
} from '../../shared/form-validation.ts';

interface AdminRoomsPageProps {
  token: string;
  currentUser: UserPublic;
  currentRoute: AppRoute;
  currency: string;
  onNavigate: (route: AppRoute) => void;
}

type RoomsTab = 'rooms' | 'types' | 'import';

export function AdminRoomsPage({
  token,
  currentUser,
  currentRoute,
  currency,
  onNavigate,
}: AdminRoomsPageProps) {
  const canHardDelete = canHardDeleteOperational(currentUser.role);
  const [tab, setTab] = useState<RoomsTab>('rooms');
  const [roomTypes, setRoomTypes] = useState<RoomTypeRecord[]>([]);
  const [rooms, setRooms] = useState<RoomRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [banner, setBanner] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  // Room Type form
  const [rtName, setRtName] = useState('');
  const [rtCode, setRtCode] = useState('');
  const [rtDesc, setRtDesc] = useState('');
  const [rtRateInput, setRtRateInput] = useState(() => centsToMajorInput(25000));
  const [rtMaxOccInput, setRtMaxOccInput] = useState('2');
  const [rtErrors, setRtErrors] = useState<Record<string, string>>({});

  // Room form
  const [rmNumber, setRmNumber] = useState('');
  const [rmFloor, setRmFloor] = useState('1');
  const [rmTypeId, setRmTypeId] = useState('');
  const [rmStatus, setRmStatus] = useState<HousekeepingStatus>(HousekeepingStatus.CLEAN);
  const [rmNotes, setRmNotes] = useState('');
  const [rmErrors, setRmErrors] = useState<Record<string, string>>({});

  // Room Edit modal state
  const [editingRoom, setEditingRoom] = useState<RoomRecord | null>(null);
  const [editRmNumber, setEditRmNumber] = useState('');
  const [editRmFloor, setEditRmFloor] = useState('1');
  const [editRmTypeId, setEditRmTypeId] = useState('');
  const [editRmStatus, setEditRmStatus] = useState<HousekeepingStatus>(HousekeepingStatus.CLEAN);
  const [editRmNotes, setEditRmNotes] = useState('');
  const [editRmErrors, setEditRmErrors] = useState<Record<string, string>>({});

  function clearErr(
    setter: React.Dispatch<React.SetStateAction<Record<string, string>>>,
    key: string
  ) {
    setter((prev) => {
      if (!(key in prev)) return prev;
      const copy = { ...prev };
      delete copy[key];
      return copy;
    });
  }

  function setErr(
    setter: React.Dispatch<React.SetStateAction<Record<string, string>>>,
    key: string,
    msg: string | null
  ) {
    setter((prev) => {
      if (!msg) {
        if (!(key in prev)) return prev;
        const copy = { ...prev };
        delete copy[key];
        return copy;
      }
      return { ...prev, [key]: msg };
    });
  }

  // Bulk import state
  const [preview, setPreview] = useState<BulkImportPreviewResult | null>(null);
  const [uploadedName, setUploadedName] = useState<string>('');

  async function loadData() {
    setLoading(true);
    try {
      const [rtRes, rmRes] = await Promise.all([
        api.listRoomTypes(token, false),
        api.listRooms(token, false),
      ]);
      setRoomTypes(rtRes.roomTypes);
      setRooms(rmRes.rooms);
      if (rtRes.roomTypes.length > 0 && !rmTypeId) {
        setRmTypeId(rtRes.roomTypes[0].id);
      }
    } catch (err) {
      setBanner({
        type: 'error',
        text: err instanceof ApiError ? err.message : 'Unable to load room inventory',
      });
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadData();
  }, [token]);

  async function handleCreateRoomType(e: FormEvent) {
    e.preventDefault();
    setBanner(null);

    const nextErrs: Record<string, string> = {};
    const nameRes = validateRequiredTextInput(rtName, {
      label: 'Category name',
      minLength: 2,
      maxLength: 100,
    });
    if (!nameRes.valid) nextErrs.name = nameRes.error;

    const codeRes = validateRequiredTextInput(rtCode, {
      label: 'Short code',
      minLength: 2,
      maxLength: 12,
      pattern: /^[A-Za-z0-9_-]+$/,
      patternMessage: 'Use letters, numbers, or dashes only',
    });
    if (!codeRes.valid) nextErrs.code = codeRes.error;

    const rateRes = validateMoneyInput(rtRateInput, {
      label: 'Nightly rate',
      minCents: 100,
      maxCents: 100_000_000,
    });
    if (!rateRes.valid) nextErrs.rate = rateRes.error;

    const occRes = validateIntegerInput(rtMaxOccInput, {
      label: 'Max occupancy',
      min: 1,
      max: 16,
    });
    if (!occRes.valid) nextErrs.maxOcc = occRes.error;

    setRtErrors(nextErrs);
    if (Object.keys(nextErrs).length > 0 || !nameRes.valid || !codeRes.valid || !rateRes.valid || !occRes.valid) {
      return;
    }

    setSaving(true);
    try {
      await api.createRoomType(token, {
        name: nameRes.value,
        code: codeRes.value.toUpperCase(),
        description: rtDesc.trim(),
        baseRateCents: rateRes.value,
        maxOccupancy: occRes.value,
      });
      setRtName('');
      setRtCode('');
      setRtDesc('');
      setRtErrors({});
      await loadData();
      setBanner({ type: 'success', text: 'Room Type created.' });
    } catch (err) {
      setBanner({
        type: 'error',
        text: err instanceof ApiError ? err.message : 'Failed to create room type',
      });
    } finally {
      setSaving(false);
    }
  }

  async function handleArchiveRoomType(id: string) {
    setBanner(null);
    try {
      await api.archiveRoomType(token, id);
      await loadData();
      setBanner({ type: 'success', text: 'Room type archived.' });
    } catch (err) {
      setBanner({
        type: 'error',
        text: err instanceof ApiError ? err.message : 'Archive failed',
      });
    }
  }

  async function handleHardDeleteRoomType(id: string) {
    setBanner(null);
    try {
      await api.hardDeleteRoomType(token, id);
      await loadData();
      setBanner({ type: 'success', text: 'Room type permanently deleted.' });
    } catch (err) {
      setBanner({
        type: 'error',
        text: err instanceof ApiError ? err.message : 'Delete failed',
      });
    }
  }

  async function handleCreateRoom(e: FormEvent) {
    e.preventDefault();
    setBanner(null);

    const nextErrs: Record<string, string> = {};
    const numRes = validateRequiredTextInput(rmNumber, {
      label: 'Room number',
      minLength: 1,
      maxLength: 20,
    });
    if (!numRes.valid) nextErrs.number = numRes.error;

    const flrRes = validateRequiredTextInput(rmFloor, {
      label: 'Floor',
      minLength: 1,
      maxLength: 20,
    });
    if (!flrRes.valid) nextErrs.floor = flrRes.error;

    setRmErrors(nextErrs);
    if (Object.keys(nextErrs).length > 0 || !numRes.valid || !flrRes.valid) {
      return;
    }

    setSaving(true);
    try {
      await api.createRoom(token, {
        roomNumber: numRes.value,
        floor: flrRes.value,
        roomTypeId: rmTypeId,
        housekeepingStatus: rmStatus,
        notes: rmNotes.trim(),
      });
      setRmNumber('');
      setRmNotes('');
      setRmErrors({});
      await loadData();
      setBanner({ type: 'success', text: 'Room added to inventory.' });
    } catch (err) {
      setBanner({
        type: 'error',
        text: err instanceof ApiError ? err.message : 'Failed to create room',
      });
    } finally {
      setSaving(false);
    }
  }

  function openEditRoom(rm: RoomRecord) {
    setEditingRoom(rm);
    setEditRmNumber(rm.roomNumber);
    setEditRmFloor(rm.floor);
    setEditRmTypeId(rm.roomTypeId);
    setEditRmStatus(rm.housekeepingStatus);
    setEditRmNotes(rm.notes);
    setEditRmErrors({});
    setBanner(null);
  }

  async function handleUpdateRoom(e: FormEvent) {
    e.preventDefault();
    if (!editingRoom) return;
    setBanner(null);

    const nextErrs: Record<string, string> = {};
    const numRes = validateRequiredTextInput(editRmNumber, {
      label: 'Room number',
      minLength: 1,
      maxLength: 20,
    });
    if (!numRes.valid) nextErrs.number = numRes.error;

    const flrRes = validateRequiredTextInput(editRmFloor, {
      label: 'Floor',
      minLength: 1,
      maxLength: 20,
    });
    if (!flrRes.valid) nextErrs.floor = flrRes.error;

    setEditRmErrors(nextErrs);
    if (Object.keys(nextErrs).length > 0 || !numRes.valid || !flrRes.valid) {
      return;
    }

    setSaving(true);
    try {
      await api.updateRoom(token, editingRoom.id, {
        roomNumber: numRes.value,
        floor: flrRes.value,
        roomTypeId: editRmTypeId,
        housekeepingStatus: editRmStatus,
        notes: editRmNotes.trim(),
      });
      setEditingRoom(null);
      setEditRmErrors({});
      await loadData();
      setBanner({ type: 'success', text: `Room ${numRes.value} updated.` });
    } catch (err) {
      setBanner({
        type: 'error',
        text: err instanceof ApiError ? err.message : 'Failed to update room',
      });
    } finally {
      setSaving(false);
    }
  }

  async function handleArchiveRoom(id: string) {
    setBanner(null);
    try {
      await api.archiveRoom(token, id);
      await loadData();
      setBanner({ type: 'success', text: 'Room archived from active inventory.' });
    } catch (err) {
      setBanner({
        type: 'error',
        text: err instanceof ApiError ? err.message : 'Failed to archive room',
      });
    }
  }

  async function handleHardDeleteRoom(id: string) {
    setBanner(null);
    try {
      await api.hardDeleteRoom(token, id);
      await loadData();
      setBanner({ type: 'success', text: 'Room permanently deleted.' });
    } catch (err) {
      setBanner({
        type: 'error',
        text: err instanceof ApiError ? err.message : 'Delete blocked',
      });
    }
  }

  async function handlePreviewFile(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setSaving(true);
    setBanner(null);
    setUploadedName(file.name);
    try {
      const res = await api.previewBulkRooms(token, file);
      setPreview(res);
    } catch (err) {
      setPreview(null);
      setBanner({
        type: 'error',
        text: err instanceof ApiError ? err.message : 'Unable to preview spreadsheet',
      });
    } finally {
      setSaving(false);
      e.target.value = '';
    }
  }

  async function handleCommitValidRows() {
    if (!preview) return;
    const validRows = preview.rows.filter((r) => r.valid);
    if (validRows.length === 0) {
      setBanner({ type: 'error', text: 'No valid rows available to import.' });
      return;
    }
    setSaving(true);
    setBanner(null);
    try {
      const res = await api.commitBulkRooms(token, validRows);
      setPreview(null);
      setUploadedName('');
      await loadData();
      setTab('rooms');
      setBanner({
        type: 'success',
        text: `Imported ${res.createdCount} rooms in a single database transaction.`,
      });
    } catch (err) {
      setBanner({
        type: 'error',
        text: err instanceof ApiError ? err.message : 'Bulk import failed',
      });
    } finally {
      setSaving(false);
    }
  }

  return (
    <AdminLayout
      currentUser={currentUser}
      currentRoute={currentRoute}
      onNavigate={onNavigate}
      title="Room Inventory & Bulk Importer"
      subtitle="Configure Room Types, manage physical suites, or import .csv/.xlsx batches"
      actions={
        <div className="flex flex-wrap gap-1 rounded-lg border border-stone-200 bg-white p-1">
          {(
            [
              { id: 'rooms', label: `Rooms (${rooms.length})` },
              { id: 'types', label: `Room Types (${roomTypes.length})` },
              { id: 'import', label: 'CSV / XLSX Bulk Import' },
            ] as const
          ).map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => {
                setTab(t.id);
                setBanner(null);
              }}
              className={`cursor-pointer rounded-md px-3 py-1.5 text-xs font-medium whitespace-nowrap transition-colors ${
                tab === t.id ? 'bg-[#1C1917] text-white' : 'text-stone-600 hover:bg-stone-100'
              }`}
            >
              {t.label}
            </button>
          ))}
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

      {/* ROOM TYPES SECTION */}
      {tab === 'types' && (
        <div className="space-y-6">
          <form
            noValidate
            onSubmit={handleCreateRoomType}
            className="rounded-lg border border-stone-200 bg-white p-6"
          >
            <h2 className="text-sm font-semibold text-[#1C1917]">Create Room Type</h2>
            <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <div>
                <label htmlFor="rt-name" className="block text-xs font-medium text-stone-700">
                  Category Name
                </label>
                <input
                  id="rt-name"
                  type="text"
                  value={rtName}
                  aria-invalid={Boolean(rtErrors.name)}
                  aria-describedby={rtErrors.name ? 'rt-name-error' : undefined}
                  onChange={(e) => {
                    setRtName(e.target.value);
                    clearErr(setRtErrors, 'name');
                  }}
                  onBlur={() => {
                    const res = validateRequiredTextInput(rtName, {
                      label: 'Category name',
                      minLength: 2,
                      maxLength: 100,
                    });
                    setErr(setRtErrors, 'name', res.valid ? null : res.error);
                  }}
                  placeholder="Standard King"
                  className={`mt-1 block w-full rounded-md border ${fieldInputBorderClass(Boolean(rtErrors.name))} px-3 py-2 text-sm`}
                />
                <FieldError id="rt-name-error" error={rtErrors.name} />
              </div>
              <div>
                <label htmlFor="rt-code" className="block text-xs font-medium text-stone-700">
                  Short Code (for CSV/XLSX)
                </label>
                <input
                  id="rt-code"
                  type="text"
                  maxLength={12}
                  value={rtCode}
                  aria-invalid={Boolean(rtErrors.code)}
                  aria-describedby={rtErrors.code ? 'rt-code-error' : undefined}
                  onChange={(e) => {
                    setRtCode(e.target.value);
                    clearErr(setRtErrors, 'code');
                  }}
                  onBlur={() => {
                    const res = validateRequiredTextInput(rtCode, {
                      label: 'Short code',
                      minLength: 2,
                      maxLength: 12,
                      pattern: /^[A-Za-z0-9_-]+$/,
                      patternMessage: 'Use letters, numbers, or dashes only',
                    });
                    setErr(setRtErrors, 'code', res.valid ? null : res.error);
                  }}
                  placeholder="CTK"
                  className={`mt-1 block w-full rounded-md border ${fieldInputBorderClass(Boolean(rtErrors.code))} px-3 py-2 font-mono text-sm uppercase`}
                />
                <FieldError id="rt-code-error" error={rtErrors.code} />
              </div>
              <div>
                <label htmlFor="rt-rate" className="block text-xs font-medium text-stone-700">
                  Nightly Rate ({currency})
                </label>
                <input
                  id="rt-rate"
                  type="text"
                  inputMode="decimal"
                  value={rtRateInput}
                  aria-invalid={Boolean(rtErrors.rate)}
                  aria-describedby={rtErrors.rate ? 'rt-rate-error' : undefined}
                  onChange={(e) => {
                    setRtRateInput(e.target.value);
                    clearErr(setRtErrors, 'rate');
                  }}
                  onBlur={() => {
                    const res = validateMoneyInput(rtRateInput, {
                      label: 'Nightly rate',
                      minCents: 100,
                      maxCents: 100_000_000,
                    });
                    setErr(setRtErrors, 'rate', res.valid ? null : res.error);
                  }}
                  placeholder="250.00"
                  className={`mt-1 block w-full rounded-md border ${fieldInputBorderClass(Boolean(rtErrors.rate))} px-3 py-2 font-mono text-sm tabular-nums`}
                />
                <FieldError id="rt-rate-error" error={rtErrors.rate} />
                <div className="mt-1 font-mono text-[11px] text-stone-500 tabular-nums">
                  {formatCents(majorInputToCents(rtRateInput), currency)} / night
                </div>
              </div>
              <div>
                <label htmlFor="rt-occ" className="block text-xs font-medium text-stone-700">
                  Max Occupancy
                </label>
                <input
                  id="rt-occ"
                  type="text"
                  inputMode="numeric"
                  value={rtMaxOccInput}
                  aria-invalid={Boolean(rtErrors.maxOcc)}
                  aria-describedby={rtErrors.maxOcc ? 'rt-occ-error' : undefined}
                  onChange={(e) => {
                    setRtMaxOccInput(e.target.value);
                    clearErr(setRtErrors, 'maxOcc');
                  }}
                  onBlur={() => {
                    const res = validateIntegerInput(rtMaxOccInput, {
                      label: 'Max occupancy',
                      min: 1,
                      max: 16,
                    });
                    setErr(setRtErrors, 'maxOcc', res.valid ? null : res.error);
                  }}
                  className={`mt-1 block w-full rounded-md border ${fieldInputBorderClass(Boolean(rtErrors.maxOcc))} px-3 py-2 font-mono text-sm tabular-nums`}
                />
                <FieldError id="rt-occ-error" error={rtErrors.maxOcc} />
              </div>
              <div className="sm:col-span-2 lg:col-span-4">
                <label htmlFor="rt-desc" className="block text-xs font-medium text-stone-700">
                  Description
                </label>
                <input
                  id="rt-desc"
                  type="text"
                  value={rtDesc}
                  onChange={(e) => setRtDesc(e.target.value)}
                  placeholder="Private travertine terrace with king bedding"
                  className="mt-1 block w-full rounded-md border border-stone-300 px-3 py-2 text-sm"
                />
              </div>
            </div>
            <div className="mt-4 flex justify-end">
              <button
                type="submit"
                disabled={saving}
                className="inline-flex cursor-pointer items-center gap-1.5 rounded-md bg-[#1C1917] px-4 py-2 text-xs font-medium text-white hover:bg-stone-800 disabled:opacity-60"
              >
                <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Add Room Type</span>
              </button>
            </div>
          </form>

          <div className="overflow-hidden rounded-lg border border-stone-200 bg-white">
            <table className="w-full border-collapse text-left text-sm">
              <thead>
                <tr className="border-b border-stone-200 bg-stone-50 text-xs font-medium text-stone-500">
                  <th className="px-5 py-3">Code</th>
                  <th className="px-5 py-3">Category</th>
                  <th className="px-5 py-3">Base Rate</th>
                  <th className="px-5 py-3">Max Guests</th>
                  <th className="px-5 py-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-stone-200">
                {roomTypes.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="px-5 py-8 text-center text-xs text-stone-500">
                      No room types configured yet. Create your first room category above before adding rooms.
                    </td>
                  </tr>
                ) : (
                  roomTypes.map((rt) => (
                    <tr key={rt.id} className="hover:bg-stone-50/70">
                      <td className="px-5 py-3 font-mono text-xs font-semibold text-[#1C1917]">
                        {rt.code}
                      </td>
                      <td className="px-5 py-3">
                        <div className="font-medium text-[#1C1917]">{rt.name}</div>
                        {rt.description && (
                          <div className="text-xs text-stone-500">{rt.description}</div>
                        )}
                      </td>
                      <td className="px-5 py-3 font-mono text-xs font-medium text-[#1C1917] tabular-nums">
                        {formatCents(rt.baseRateCents, currency)}
                      </td>
                      <td className="px-5 py-3 font-mono text-xs text-stone-700 tabular-nums">
                        {rt.maxOccupancy}
                      </td>
                      <td className="px-5 py-3 text-right">
                        <div className="inline-flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => void handleArchiveRoomType(rt.id)}
                            className="inline-flex cursor-pointer items-center gap-1 rounded border border-stone-200 bg-white px-2.5 py-1 text-xs font-medium text-stone-700 hover:bg-stone-50"
                          >
                            <Archive className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>Archive</span>
                          </button>
                          {canHardDelete && (
                            <button
                              type="button"
                              onClick={() => void handleHardDeleteRoomType(rt.id)}
                              className="inline-flex cursor-pointer items-center gap-1 rounded border border-red-200 bg-white px-2.5 py-1 text-xs font-medium text-red-700 hover:bg-red-50"
                            >
                              <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                              <span>Delete</span>
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* INDIVIDUAL ROOMS SECTION */}
      {tab === 'rooms' && (
        <div className="space-y-6">
          {roomTypes.length === 0 ? (
            <div className="rounded-lg border border-stone-200 bg-white p-8 text-center">
              <h2 className="text-base font-semibold text-[#1C1917]">
                Create a Room Type first
              </h2>
              <p className="mx-auto mt-1 max-w-md text-xs leading-relaxed text-stone-600">
                Every physical room belongs to a Room Type defining its nightly base rate and occupancy limit.
              </p>
              <button
                type="button"
                onClick={() => setTab('types')}
                className="mt-4 inline-flex cursor-pointer items-center gap-1.5 rounded-md bg-[#1C1917] px-4 py-2 text-xs font-medium text-white hover:bg-stone-800"
              >
                <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Add Room Type</span>
              </button>
            </div>
          ) : (
            <form
              noValidate
              onSubmit={handleCreateRoom}
              className="rounded-lg border border-stone-200 bg-white p-6"
            >
              <h2 className="text-sm font-semibold text-[#1C1917]">Add Room Manually</h2>
              <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-5">
                <div>
                  <label htmlFor="rm-num" className="block text-xs font-medium text-stone-700">
                    Room Number
                  </label>
                  <input
                    id="rm-num"
                    type="text"
                    value={rmNumber}
                    aria-invalid={Boolean(rmErrors.number)}
                    aria-describedby={rmErrors.number ? 'rm-num-error' : undefined}
                    onChange={(e) => {
                      setRmNumber(e.target.value);
                      clearErr(setRmErrors, 'number');
                    }}
                    onBlur={() => {
                      const res = validateRequiredTextInput(rmNumber, {
                        label: 'Room number',
                        minLength: 1,
                        maxLength: 20,
                      });
                      setErr(setRmErrors, 'number', res.valid ? null : res.error);
                    }}
                    placeholder="101"
                    className={`mt-1 block w-full rounded-md border ${fieldInputBorderClass(Boolean(rmErrors.number))} px-3 py-2 font-mono text-sm tabular-nums`}
                  />
                  <FieldError id="rm-num-error" error={rmErrors.number} />
                </div>
                <div>
                  <label htmlFor="rm-flr" className="block text-xs font-medium text-stone-700">
                    Floor
                  </label>
                  <input
                    id="rm-flr"
                    type="text"
                    value={rmFloor}
                    aria-invalid={Boolean(rmErrors.floor)}
                    aria-describedby={rmErrors.floor ? 'rm-flr-error' : undefined}
                    onChange={(e) => {
                      setRmFloor(e.target.value);
                      clearErr(setRmErrors, 'floor');
                    }}
                    onBlur={() => {
                      const res = validateRequiredTextInput(rmFloor, {
                        label: 'Floor',
                        minLength: 1,
                        maxLength: 20,
                      });
                      setErr(setRmErrors, 'floor', res.valid ? null : res.error);
                    }}
                    className={`mt-1 block w-full rounded-md border ${fieldInputBorderClass(Boolean(rmErrors.floor))} px-3 py-2 font-mono text-sm tabular-nums`}
                  />
                  <FieldError id="rm-flr-error" error={rmErrors.floor} />
                </div>
                <div>
                  <label htmlFor="rm-rt" className="block text-xs font-medium text-stone-700">
                    Room Type
                  </label>
                  <select
                    id="rm-rt"
                    value={rmTypeId}
                    onChange={(e) => setRmTypeId(e.target.value)}
                    className="mt-1 block w-full rounded-md border border-stone-300 bg-white px-3 py-2 text-sm"
                  >
                    {roomTypes.map((rt) => (
                      <option key={rt.id} value={rt.id}>
                        {rt.code} — {rt.name} ({formatCents(rt.baseRateCents, currency)})
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label htmlFor="rm-hk" className="block text-xs font-medium text-stone-700">
                    Initial Status
                  </label>
                  <select
                    id="rm-hk"
                    value={rmStatus}
                    onChange={(e) => setRmStatus(e.target.value as HousekeepingStatus)}
                    className="mt-1 block w-full rounded-md border border-stone-300 bg-white px-3 py-2 text-sm"
                  >
                    <option value={HousekeepingStatus.CLEAN}>CLEAN</option>
                    <option value={HousekeepingStatus.INSPECTED}>INSPECTED</option>
                    <option value={HousekeepingStatus.DIRTY}>DIRTY</option>
                    <option value={HousekeepingStatus.OUT_OF_ORDER}>OUT OF ORDER</option>
                  </select>
                </div>
                <div>
                  <label htmlFor="rm-notes" className="block text-xs font-medium text-stone-700">
                    Notes
                  </label>
                  <input
                    id="rm-notes"
                    type="text"
                    value={rmNotes}
                    onChange={(e) => setRmNotes(e.target.value)}
                    placeholder="Garden view"
                    className="mt-1 block w-full rounded-md border border-stone-300 px-3 py-2 text-sm"
                  />
                </div>
              </div>
              <div className="mt-4 flex justify-end">
                <button
                  type="submit"
                  disabled={saving}
                  className="inline-flex cursor-pointer items-center gap-1.5 rounded-md bg-[#1C1917] px-4 py-2 text-xs font-medium text-white hover:bg-stone-800 disabled:opacity-60"
                >
                  <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Add Room</span>
                </button>
              </div>
            </form>
          )}

          <div className="overflow-hidden rounded-lg border border-stone-200 bg-white">
            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-left text-sm">
                <thead>
                  <tr className="border-b border-stone-200 bg-stone-50 text-xs font-medium text-stone-500">
                    <th className="px-5 py-3">Room</th>
                    <th className="px-5 py-3">Floor</th>
                    <th className="px-5 py-3">Room Type</th>
                    <th className="px-5 py-3">Rate / Night</th>
                    <th className="px-5 py-3">Housekeeping</th>
                    <th className="px-5 py-3 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-stone-200">
                  {loading ? (
                    <tr>
                      <td colSpan={6} className="px-5 py-6 text-xs text-stone-500">
                        Loading room inventory...
                      </td>
                    </tr>
                  ) : rooms.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="px-5 py-8 text-center text-xs text-stone-500">
                        No rooms added yet. Create rooms individually above or import a CSV/XLSX batch.
                      </td>
                    </tr>
                  ) : (
                    rooms.map((rm) => (
                      <tr key={rm.id} className="hover:bg-stone-50/70">
                        <td className="px-5 py-3 font-mono text-sm font-semibold text-[#1C1917] tabular-nums">
                          {rm.roomNumber}
                        </td>
                        <td className="px-5 py-3 font-mono text-xs text-stone-600 tabular-nums">
                          {rm.floor}
                        </td>
                        <td className="px-5 py-3">
                          <span className="font-mono text-xs font-semibold text-stone-700">
                            {rm.roomTypeCode}
                          </span>{' '}
                          <span className="text-xs text-stone-500">{rm.roomTypeName}</span>
                        </td>
                        <td className="px-5 py-3 font-mono text-xs text-[#1C1917] tabular-nums">
                          {formatCents(rm.baseRateCents ?? 0, currency)}
                        </td>
                        <td className="px-5 py-3">
                          <span className="inline-flex rounded border border-stone-200 bg-stone-50 px-2 py-0.5 font-mono text-[11px] font-medium text-stone-700">
                            {rm.housekeepingStatus}
                          </span>
                        </td>
                        <td className="px-5 py-3 text-right">
                          <div className="inline-flex items-center gap-2">
                            <button
                              type="button"
                              onClick={() => openEditRoom(rm)}
                              className="inline-flex cursor-pointer items-center gap-1 rounded border border-stone-200 bg-white px-2.5 py-1 text-xs font-medium text-stone-700 hover:bg-stone-50"
                            >
                              <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                              <span>Edit</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => void handleArchiveRoom(rm.id)}
                              className="inline-flex cursor-pointer items-center gap-1 rounded border border-stone-200 bg-white px-2.5 py-1 text-xs font-medium text-stone-700 hover:bg-stone-50"
                            >
                              <Archive className="h-3.5 w-3.5" aria-hidden="true" />
                              <span>Archive</span>
                            </button>
                            {canHardDelete && (
                              <button
                                type="button"
                                onClick={() => void handleHardDeleteRoom(rm.id)}
                                className="inline-flex cursor-pointer items-center gap-1 rounded border border-red-200 bg-white px-2.5 py-1 text-xs font-medium text-red-700 hover:bg-red-50"
                              >
                                <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                                <span>Delete</span>
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>

          {editingRoom && (
            <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
              <div className="w-full max-w-lg rounded-xl border border-stone-200 bg-white p-6">
                <div className="flex items-center justify-between border-b border-stone-200 pb-3">
                  <h3 className="text-base font-semibold text-[#1C1917]">
                    Edit Room {editingRoom.roomNumber}
                  </h3>
                  <button
                    type="button"
                    aria-label="Close edit room modal"
                    onClick={() => setEditingRoom(null)}
                    className="cursor-pointer rounded p-1 text-stone-500 hover:bg-stone-100"
                  >
                    <X className="h-4 w-4" aria-hidden="true" />
                  </button>
                </div>

                <form noValidate onSubmit={handleUpdateRoom} className="mt-4 space-y-4">
                  <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                    <div>
                      <label htmlFor="ed-rm-num" className="block text-xs font-medium text-stone-700">
                        Room Number
                      </label>
                      <input
                        id="ed-rm-num"
                        type="text"
                        value={editRmNumber}
                        aria-invalid={Boolean(editRmErrors.number)}
                        aria-describedby={editRmErrors.number ? 'ed-rm-num-error' : undefined}
                        onChange={(e) => {
                          setEditRmNumber(e.target.value);
                          clearErr(setEditRmErrors, 'number');
                        }}
                        onBlur={() => {
                          const res = validateRequiredTextInput(editRmNumber, {
                            label: 'Room number',
                            minLength: 1,
                            maxLength: 20,
                          });
                          setErr(setEditRmErrors, 'number', res.valid ? null : res.error);
                        }}
                        className={`mt-1 block w-full rounded-md border ${fieldInputBorderClass(Boolean(editRmErrors.number))} px-3 py-2 font-mono text-sm tabular-nums`}
                      />
                      <FieldError id="ed-rm-num-error" error={editRmErrors.number} />
                    </div>
                    <div>
                      <label htmlFor="ed-rm-flr" className="block text-xs font-medium text-stone-700">
                        Floor / Level
                      </label>
                      <input
                        id="ed-rm-flr"
                        type="text"
                        value={editRmFloor}
                        aria-invalid={Boolean(editRmErrors.floor)}
                        aria-describedby={editRmErrors.floor ? 'ed-rm-flr-error' : undefined}
                        onChange={(e) => {
                          setEditRmFloor(e.target.value);
                          clearErr(setEditRmErrors, 'floor');
                        }}
                        onBlur={() => {
                          const res = validateRequiredTextInput(editRmFloor, {
                            label: 'Floor',
                            minLength: 1,
                            maxLength: 20,
                          });
                          setErr(setEditRmErrors, 'floor', res.valid ? null : res.error);
                        }}
                        className={`mt-1 block w-full rounded-md border ${fieldInputBorderClass(Boolean(editRmErrors.floor))} px-3 py-2 font-mono text-sm tabular-nums`}
                      />
                      <FieldError id="ed-rm-flr-error" error={editRmErrors.floor} />
                    </div>
                    <div>
                      <label htmlFor="ed-rm-rt" className="block text-xs font-medium text-stone-700">
                        Room Type
                      </label>
                      <select
                        id="ed-rm-rt"
                        value={editRmTypeId}
                        onChange={(e) => setEditRmTypeId(e.target.value)}
                        className="mt-1 block w-full rounded-md border border-stone-300 bg-white px-3 py-2 text-sm"
                      >
                        {roomTypes.map((rt) => (
                          <option key={rt.id} value={rt.id}>
                            {rt.code} — {rt.name}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label htmlFor="ed-rm-hk" className="block text-xs font-medium text-stone-700">
                        Housekeeping Status
                      </label>
                      <select
                        id="ed-rm-hk"
                        value={editRmStatus}
                        onChange={(e) => setEditRmStatus(e.target.value as HousekeepingStatus)}
                        className="mt-1 block w-full rounded-md border border-stone-300 bg-white px-3 py-2 text-sm"
                      >
                        <option value={HousekeepingStatus.CLEAN}>CLEAN</option>
                        <option value={HousekeepingStatus.INSPECTED}>INSPECTED</option>
                        <option value={HousekeepingStatus.DIRTY}>DIRTY</option>
                        <option value={HousekeepingStatus.OUT_OF_ORDER}>OUT OF ORDER</option>
                      </select>
                    </div>
                    <div className="sm:col-span-2">
                      <label htmlFor="ed-rm-notes" className="block text-xs font-medium text-stone-700">
                        Notes
                      </label>
                      <input
                        id="ed-rm-notes"
                        type="text"
                        value={editRmNotes}
                        onChange={(e) => setEditRmNotes(e.target.value)}
                        className="mt-1 block w-full rounded-md border border-stone-300 px-3 py-2 text-sm"
                      />
                    </div>
                  </div>
                  <div className="flex justify-end gap-2 border-t border-stone-200 pt-4">
                    <button
                      type="button"
                      onClick={() => setEditingRoom(null)}
                      className="cursor-pointer rounded-md border border-stone-200 px-3.5 py-2 text-xs font-medium text-stone-700 hover:bg-stone-50"
                    >
                      Cancel
                    </button>
                    <button
                      type="submit"
                      disabled={saving}
                      className="cursor-pointer rounded-md bg-[#1C1917] px-4 py-2 text-xs font-medium text-white hover:bg-stone-800 disabled:opacity-60"
                    >
                      {saving ? 'Saving...' : 'Save Room Changes'}
                    </button>
                  </div>
                </form>
              </div>
            </div>
          )}
        </div>
      )}

      {/* BULK CSV / XLSX IMPORTER */}
      {tab === 'import' && (
        <div className="space-y-6">
          <div className="rounded-lg border border-stone-200 bg-white p-6">
            <div className="flex flex-wrap items-start justify-between gap-4 border-b border-stone-200 pb-4">
              <div>
                <h2 className="text-base font-semibold text-[#1C1917]">
                  Bulk Room Importer (.csv &amp; .xlsx)
                </h2>
                <p className="mt-1 text-xs text-stone-500">
                  Upload a spreadsheet with columns: <span className="font-mono">roomNumber, floor, roomTypeCode, housekeepingStatus, notes</span>.
                  Duplicates and unknown room type codes are flagged in red before committing.
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() =>
                    void downloadAuthenticatedFile(
                      '/api/admin/rooms/import/sample?format=csv',
                      token,
                      'rooms-sample.csv'
                    )
                  }
                  className="inline-flex cursor-pointer items-center gap-1.5 rounded-md border border-stone-200 bg-white px-3 py-1.5 text-xs font-medium text-[#1C1917] hover:bg-stone-50"
                >
                  <Download className="h-3.5 w-3.5 text-stone-500" aria-hidden="true" />
                  <span>Download Sample CSV</span>
                </button>
                <button
                  type="button"
                  onClick={() =>
                    void downloadAuthenticatedFile(
                      '/api/admin/rooms/import/sample?format=xlsx',
                      token,
                      'rooms-sample.xlsx'
                    )
                  }
                  className="inline-flex cursor-pointer items-center gap-1.5 rounded-md border border-stone-200 bg-white px-3 py-1.5 text-xs font-medium text-[#1C1917] hover:bg-stone-50"
                >
                  <FileSpreadsheet className="h-3.5 w-3.5 text-stone-500" aria-hidden="true" />
                  <span>Download Sample XLSX</span>
                </button>
              </div>
            </div>

            <div className="mt-5 flex flex-wrap items-center justify-between gap-4">
              <label className="inline-flex cursor-pointer items-center gap-2 rounded-md bg-[#1C1917] px-4 py-2.5 text-xs font-medium text-white hover:bg-stone-800">
                <Upload className="h-4 w-4" aria-hidden="true" />
                <span>{saving ? 'Validating...' : 'Upload CSV / XLSX for Validation Preview'}</span>
                <input
                  type="file"
                  accept=".csv,.xlsx,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
                  className="sr-only"
                  onChange={(e) => void handlePreviewFile(e)}
                />
              </label>

              {uploadedName && (
                <div className="text-xs text-stone-600">
                  Previewing <span className="font-mono font-medium">{uploadedName}</span>
                </div>
              )}
            </div>
          </div>

          {preview && (
            <div className="overflow-hidden rounded-lg border border-stone-200 bg-white">
              <div className="flex flex-wrap items-center justify-between gap-4 border-b border-stone-200 bg-stone-50 px-5 py-3">
                <div className="flex items-center gap-4 text-xs tabular-nums">
                  <span className="font-semibold text-[#1C1917]">
                    Preview &amp; Validation ({preview.rows.length} rows)
                  </span>
                  <span className="text-emerald-800 font-medium">
                    Valid: {preview.validCount}
                  </span>
                  <span className={preview.errorCount > 0 ? 'text-red-700 font-semibold' : 'text-stone-500'}>
                    Errors: {preview.errorCount}
                  </span>
                </div>

                <button
                  type="button"
                  disabled={saving || preview.validCount === 0}
                  onClick={() => void handleCommitValidRows()}
                  className="cursor-pointer rounded-md bg-[#1E3A2F] px-4 py-2 text-xs font-medium text-white hover:bg-[#162C23] disabled:opacity-50"
                >
                  Commit {preview.validCount} Valid Row(s)
                </button>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full border-collapse text-left text-xs">
                  <thead>
                    <tr className="border-b border-stone-200 bg-white text-stone-500">
                      <th className="px-4 py-2.5">Row</th>
                      <th className="px-4 py-2.5">Room #</th>
                      <th className="px-4 py-2.5">Floor</th>
                      <th className="px-4 py-2.5">Type Code</th>
                      <th className="px-4 py-2.5">Status</th>
                      <th className="px-4 py-2.5">Validation Result</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-stone-200">
                    {preview.rows.map((r) => (
                      <tr
                        key={`${r.rowNumber}-${r.roomNumber}`}
                        className={r.valid ? 'bg-white' : 'bg-red-50 text-red-900'}
                      >
                        <td className="px-4 py-2.5 font-mono tabular-nums">{r.rowNumber}</td>
                        <td className="px-4 py-2.5 font-mono font-semibold tabular-nums">
                          {r.roomNumber || '—'}
                        </td>
                        <td className="px-4 py-2.5 font-mono tabular-nums">{r.floor}</td>
                        <td className="px-4 py-2.5 font-mono">{r.roomTypeCode || '—'}</td>
                        <td className="px-4 py-2.5 font-mono">{r.housekeepingStatus}</td>
                        <td className="px-4 py-2.5">
                          {r.valid ? (
                            <span className="font-medium text-emerald-800">Ready to import</span>
                          ) : (
                            <span className="font-medium text-red-800">{r.errors.join(' · ')}</span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      )}
    </AdminLayout>
  );
}
