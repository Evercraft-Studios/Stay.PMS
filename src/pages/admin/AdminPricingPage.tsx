import { useEffect, useMemo, useState, type FormEvent } from 'react';
import {
  Calculator,
  CheckCircle2,
  Eye,
  Pencil,
  Plus,
  Power,
  Trash2,
  TrendingUp,
  X,
} from 'lucide-react';
import { api, ApiError } from '../../lib/api.ts';
import { addDaysIso, formatCents } from '../../shared/money.ts';
import { canMutatePricingModifiers } from '../../shared/rbac.ts';
import {
  AvailabilityEvaluationScope,
  AvailabilityThresholdOperator,
  ModifierConditionType,
  ModifierStackMode,
  ModifierTargetScope,
  type AppRoute,
  type PriceModifierRecord,
  type RoomRecord,
  type RoomTypeRecord,
  type StayPricingQuote,
  type UserPublic,
} from '../../shared/types.ts';
import { AdminLayout } from '../../components/AdminLayout.tsx';
import { FieldError, fieldInputBorderClass } from '../../components/FieldError.tsx';
import {
  validateDecimalInput,
  validateIntegerInput,
  validateRequiredTextInput,
} from '../../shared/form-validation.ts';

interface AdminPricingPageProps {
  token: string;
  currentUser: UserPublic;
  currentRoute: AppRoute;
  currency: string;
  onNavigate: (route: AppRoute) => void;
}

const WEEKDAYS = [
  { value: 0, label: 'Sun' },
  { value: 1, label: 'Mon' },
  { value: 2, label: 'Tue' },
  { value: 3, label: 'Wed' },
  { value: 4, label: 'Thu' },
  { value: 5, label: 'Fri' },
  { value: 6, label: 'Sat' },
];

const OPERATOR_LABELS: Record<AvailabilityThresholdOperator, string> = {
  [AvailabilityThresholdOperator.AVAILABLE_PCT_LTE]: 'Available % <=',
  [AvailabilityThresholdOperator.AVAILABLE_PCT_GTE]: 'Available % >=',
  [AvailabilityThresholdOperator.OCCUPIED_PCT_GTE]: 'Occupied % >=',
  [AvailabilityThresholdOperator.AVAILABLE_COUNT_LTE]: 'Available Rooms <=',
};

const EVAL_SCOPE_LABELS: Record<AvailabilityEvaluationScope, string> = {
  [AvailabilityEvaluationScope.ENTIRE_HOTEL]: 'Entire Hotel',
  [AvailabilityEvaluationScope.TARGET_ROOM_TYPE]: 'Target Room Type',
  [AvailabilityEvaluationScope.TARGET_FLOOR]: 'Target Floor',
};

function formatBpsPercent(bps: number): string {
  const pct = bps / 100;
  const sign = pct > 0 ? '+' : '';
  return `${sign}${pct.toFixed(2)}%`;
}

export function AdminPricingPage({
  token,
  currentUser,
  currentRoute,
  currency,
  onNavigate,
}: AdminPricingPageProps) {
  const canMutate = canMutatePricingModifiers(currentUser.role);

  const [modifiers, setModifiers] = useState<PriceModifierRecord[]>([]);
  const [rooms, setRooms] = useState<RoomRecord[]>([]);
  const [roomTypes, setRoomTypes] = useState<RoomTypeRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [banner, setBanner] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  // Create / Edit Modal
  const [modalOpen, setModalOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [isActive, setIsActive] = useState(true);
  const [priorityInput, setPriorityInput] = useState('10');
  const [stackMode, setStackMode] = useState<ModifierStackMode>(ModifierStackMode.STACKABLE);
  const [percentageInput, setPercentageInput] = useState('15');
  const [targetScope, setTargetScope] = useState<ModifierTargetScope>(ModifierTargetScope.ENTIRE_HOTEL);
  const [targetRoomTypeId, setTargetRoomTypeId] = useState('');
  const [targetFloor, setTargetFloor] = useState('');
  const [targetRoomId, setTargetRoomId] = useState('');
  const [conditionType, setConditionType] = useState<ModifierConditionType>(
    ModifierConditionType.SEASONAL
  );
  const [startDate, setStartDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [endDate, setEndDate] = useState(() => addDaysIso(new Date().toISOString().slice(0, 10), 14));
  const [daysOfWeek, setDaysOfWeek] = useState<number[]>([]);
  const [evaluationScope, setEvaluationScope] = useState<AvailabilityEvaluationScope>(
    AvailabilityEvaluationScope.ENTIRE_HOTEL
  );
  const [thresholdOperator, setThresholdOperator] = useState<AvailabilityThresholdOperator>(
    AvailabilityThresholdOperator.OCCUPIED_PCT_GTE
  );
  const [thresholdValueInput, setThresholdValueInput] = useState('80');
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});

  // Rate Simulator Widget
  const [simTargetMode, setSimTargetMode] = useState<'room' | 'roomType'>('room');
  const [simRoomId, setSimRoomId] = useState('');
  const [simRoomTypeId, setSimRoomTypeId] = useState('');
  const [simCheckIn, setSimCheckIn] = useState(() => new Date().toISOString().slice(0, 10));
  const [simCheckOut, setSimCheckOut] = useState(() =>
    addDaysIso(new Date().toISOString().slice(0, 10), 3)
  );
  const [simulating, setSimulating] = useState(false);
  const [simQuote, setSimQuote] = useState<StayPricingQuote | null>(null);
  const [simError, setSimError] = useState<string | null>(null);
  const [simErrors, setSimErrors] = useState<Record<string, string>>({});

  const uniqueFloors = useMemo(() => {
    const set = new Set<string>();
    for (const r of rooms) {
      if (r.floor.trim()) set.add(r.floor.trim());
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
  }, [rooms]);

  async function loadData() {
    setLoading(true);
    try {
      const [modRes, rmRes, rtRes] = await Promise.all([
        api.listPriceModifiers(token),
        api.listRooms(token, false),
        api.listRoomTypes(token, false),
      ]);
      setModifiers(modRes.modifiers);
      setRooms(rmRes.rooms);
      setRoomTypes(rtRes.roomTypes);
      if (rmRes.rooms.length > 0 && !simRoomId) {
        setSimRoomId(rmRes.rooms[0].id);
      }
      if (rtRes.roomTypes.length > 0 && !simRoomTypeId) {
        setSimRoomTypeId(rtRes.roomTypes[0].id);
      }
    } catch (err) {
      setBanner({
        type: 'error',
        text: err instanceof ApiError ? err.message : 'Unable to load pricing rules',
      });
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadData();
  }, [token]);

  function openCreateModal() {
    const today = new Date().toISOString().slice(0, 10);
    setEditingId(null);
    setName('');
    setIsActive(true);
    setPriorityInput('10');
    setStackMode(ModifierStackMode.STACKABLE);
    setPercentageInput('15');
    setTargetScope(ModifierTargetScope.ENTIRE_HOTEL);
    setTargetRoomTypeId(roomTypes[0]?.id ?? '');
    setTargetFloor(uniqueFloors[0] ?? '1');
    setTargetRoomId(rooms[0]?.id ?? '');
    setConditionType(ModifierConditionType.SEASONAL);
    setStartDate(today);
    setEndDate(addDaysIso(today, 7));
    setDaysOfWeek([]);
    setEvaluationScope(AvailabilityEvaluationScope.ENTIRE_HOTEL);
    setThresholdOperator(AvailabilityThresholdOperator.OCCUPIED_PCT_GTE);
    setThresholdValueInput('80');
    setFieldErrors({});
    setModalOpen(true);
    setBanner(null);
  }

  function openEditModal(mod: PriceModifierRecord) {
    const today = new Date().toISOString().slice(0, 10);
    setEditingId(mod.id);
    setName(mod.name);
    setIsActive(mod.isActive);
    setPriorityInput(String(mod.priority));
    setStackMode(mod.stackMode);
    setPercentageInput(String(mod.percentageBps / 100));
    setTargetScope(mod.targetScope);
    setTargetRoomTypeId(mod.targetRoomTypeId ?? roomTypes[0]?.id ?? '');
    setTargetFloor(mod.targetFloor ?? uniqueFloors[0] ?? '1');
    setTargetRoomId(mod.targetRoomId ?? rooms[0]?.id ?? '');
    setConditionType(mod.conditionType);
    setStartDate(mod.startDate ?? today);
    setEndDate(mod.endDate ?? addDaysIso(today, 7));
    setDaysOfWeek(mod.daysOfWeek ?? []);
    setEvaluationScope(mod.evaluationScope ?? AvailabilityEvaluationScope.ENTIRE_HOTEL);
    setThresholdOperator(mod.thresholdOperator ?? AvailabilityThresholdOperator.OCCUPIED_PCT_GTE);
    setThresholdValueInput(String(mod.thresholdValue ?? 80));
    setFieldErrors({});
    setModalOpen(true);
    setBanner(null);
  }

  function toggleWeekday(dow: number) {
    setDaysOfWeek((prev) =>
      prev.includes(dow) ? prev.filter((d) => d !== dow) : [...prev, dow].sort((a, b) => a - b)
    );
  }

  function clearFieldError(field: string) {
    setFieldErrors((prev) => {
      if (!(field in prev)) return prev;
      const next = { ...prev };
      delete next[field];
      return next;
    });
  }

  function validateModifierField(field: string): string | null {
    switch (field) {
      case 'name': {
        const res = validateRequiredTextInput(name, {
          label: 'Rule name',
          minLength: 2,
          maxLength: 100,
        });
        return res.error;
      }
      case 'percentage': {
        const res = validateDecimalInput(percentageInput, {
          label: 'Adjustment %',
          min: -95,
          max: 500,
          disallowZero: true,
        });
        return res.error;
      }
      case 'priority': {
        const res = validateIntegerInput(priorityInput, {
          label: 'Priority',
          min: -1000,
          max: 10000,
        });
        return res.error;
      }
      case 'targetFloor': {
        if (targetScope !== ModifierTargetScope.FLOOR) return null;
        return validateRequiredTextInput(targetFloor, {
          label: 'Target floor',
          maxLength: 32,
        }).error;
      }
      case 'startDate': {
        if (conditionType !== ModifierConditionType.SEASONAL) return null;
        return startDate.trim() ? null : 'Start date is required';
      }
      case 'endDate': {
        if (conditionType !== ModifierConditionType.SEASONAL) return null;
        if (!endDate.trim()) return 'End date is required';
        if (startDate.trim() && endDate < startDate) {
          return 'End date must be on or after start date';
        }
        return null;
      }
      case 'thresholdValue': {
        if (conditionType !== ModifierConditionType.AVAILABILITY) return null;
        const max =
          thresholdOperator === AvailabilityThresholdOperator.AVAILABLE_COUNT_LTE ? 10000 : 100;
        return validateIntegerInput(thresholdValueInput, {
          label: 'Threshold value',
          min: 0,
          max,
        }).error;
      }
      default:
        return null;
    }
  }

  function handleBlurModifierField(field: string) {
    const err = validateModifierField(field);
    setFieldErrors((prev) => {
      const next = { ...prev };
      if (err) {
        next[field] = err;
      } else {
        delete next[field];
      }
      return next;
    });
  }

  async function handleSaveModifier(e: FormEvent) {
    e.preventDefault();
    if (!canMutate) return;

    const errors: Record<string, string> = {};
    const nameRes = validateRequiredTextInput(name, {
      label: 'Rule name',
      minLength: 2,
      maxLength: 100,
    });
    if (!nameRes.valid) errors.name = nameRes.error;

    const pctRes = validateDecimalInput(percentageInput, {
      label: 'Adjustment %',
      min: -95,
      max: 500,
      disallowZero: true,
    });
    if (!pctRes.valid) errors.percentage = pctRes.error;

    const prioRes = validateIntegerInput(priorityInput, {
      label: 'Priority',
      min: -1000,
      max: 10000,
    });
    if (!prioRes.valid) errors.priority = prioRes.error;

    if (targetScope === ModifierTargetScope.FLOOR) {
      const flrRes = validateRequiredTextInput(targetFloor, {
        label: 'Target floor',
        maxLength: 32,
      });
      if (!flrRes.valid) errors.targetFloor = flrRes.error;
    }

    let parsedThreshold: number | null = null;
    if (conditionType === ModifierConditionType.SEASONAL) {
      if (!startDate.trim()) errors.startDate = 'Start date is required';
      if (!endDate.trim()) {
        errors.endDate = 'End date is required';
      } else if (startDate.trim() && endDate < startDate) {
        errors.endDate = 'End date must be on or after start date';
      }
    } else {
      const max =
        thresholdOperator === AvailabilityThresholdOperator.AVAILABLE_COUNT_LTE ? 10000 : 100;
      const thRes = validateIntegerInput(thresholdValueInput, {
        label: 'Threshold value',
        min: 0,
        max,
      });
      if (!thRes.valid) {
        errors.thresholdValue = thRes.error;
      } else {
        parsedThreshold = thRes.value;
      }
    }

    setFieldErrors(errors);
    if (Object.keys(errors).length > 0 || !nameRes.valid || !pctRes.valid || !prioRes.valid) {
      return;
    }

    const percentageBps = Math.round(pctRes.value * 100);

    setSaving(true);
    setBanner(null);
    try {
      const payload = {
        name: nameRes.value,
        isActive,
        priority: prioRes.value,
        stackMode,
        percentageBps,
        targetScope,
        targetRoomTypeId: targetScope === ModifierTargetScope.ROOM_TYPE ? targetRoomTypeId || null : null,
        targetFloor: targetScope === ModifierTargetScope.FLOOR ? targetFloor.trim() || null : null,
        targetRoomId: targetScope === ModifierTargetScope.SPECIFIC_ROOM ? targetRoomId || null : null,
        conditionType,
        startDate: conditionType === ModifierConditionType.SEASONAL ? startDate : null,
        endDate: conditionType === ModifierConditionType.SEASONAL ? endDate : null,
        daysOfWeek: conditionType === ModifierConditionType.SEASONAL ? daysOfWeek : [],
        evaluationScope: conditionType === ModifierConditionType.AVAILABILITY ? evaluationScope : null,
        thresholdOperator: conditionType === ModifierConditionType.AVAILABILITY ? thresholdOperator : null,
        thresholdValue:
          conditionType === ModifierConditionType.AVAILABILITY ? parsedThreshold : null,
      };

      if (editingId) {
        await api.updatePriceModifier(token, editingId, payload);
        setBanner({ type: 'success', text: `Updated pricing rule "${payload.name}".` });
      } else {
        await api.createPriceModifier(token, payload);
        setBanner({ type: 'success', text: `Created pricing rule "${payload.name}".` });
      }
      setModalOpen(false);
      await loadData();
    } catch (err) {
      setBanner({
        type: 'error',
        text: err instanceof ApiError ? err.message : 'Unable to save pricing modifier',
      });
    } finally {
      setSaving(false);
    }
  }

  async function handleToggleActive(mod: PriceModifierRecord) {
    if (!canMutate) return;
    setBanner(null);
    try {
      await api.updatePriceModifier(token, mod.id, {
        name: mod.name,
        isActive: !mod.isActive,
        priority: mod.priority,
        stackMode: mod.stackMode,
        percentageBps: mod.percentageBps,
        targetScope: mod.targetScope,
        targetRoomTypeId: mod.targetRoomTypeId,
        targetFloor: mod.targetFloor,
        targetRoomId: mod.targetRoomId,
        conditionType: mod.conditionType,
        startDate: mod.startDate,
        endDate: mod.endDate,
        daysOfWeek: mod.daysOfWeek,
        evaluationScope: mod.evaluationScope,
        thresholdOperator: mod.thresholdOperator,
        thresholdValue: mod.thresholdValue,
      });
      await loadData();
    } catch (err) {
      setBanner({
        type: 'error',
        text: err instanceof ApiError ? err.message : 'Unable to toggle rule',
      });
    }
  }

  async function handleDelete(mod: PriceModifierRecord) {
    if (!canMutate) return;
    setBanner(null);
    try {
      await api.deletePriceModifier(token, mod.id);
      await loadData();
      setBanner({ type: 'success', text: `Deleted pricing rule "${mod.name}".` });
    } catch (err) {
      setBanner({
        type: 'error',
        text: err instanceof ApiError ? err.message : 'Unable to delete pricing rule',
      });
    }
  }

  async function handleRunSimulation(e: FormEvent) {
    e.preventDefault();
    const errs: Record<string, string> = {};
    if (!simCheckIn.trim()) errs.simCheckIn = 'Check-in date is required';
    if (!simCheckOut.trim()) {
      errs.simCheckOut = 'Check-out date is required';
    } else if (simCheckIn.trim() && simCheckOut <= simCheckIn) {
      errs.simCheckOut = 'Check-out must be after check-in';
    }
    setSimErrors(errs);
    if (Object.keys(errs).length > 0) return;

    setSimulating(true);
    setSimError(null);
    try {
      const res = await api.simulatePricing(token, {
        roomId: simTargetMode === 'room' ? simRoomId || undefined : undefined,
        roomTypeId: simTargetMode === 'roomType' ? simRoomTypeId || undefined : undefined,
        checkInDate: simCheckIn,
        checkOutDate: simCheckOut,
      });
      setSimQuote(res.quote);
    } catch (err) {
      setSimQuote(null);
      setSimError(err instanceof ApiError ? err.message : 'Simulation failed');
    } finally {
      setSimulating(false);
    }
  }

  function describeTargetScope(mod: PriceModifierRecord): string {
    switch (mod.targetScope) {
      case ModifierTargetScope.ENTIRE_HOTEL:
        return 'Entire Hotel';
      case ModifierTargetScope.ROOM_TYPE: {
        const rt = roomTypes.find((t) => t.id === mod.targetRoomTypeId);
        return rt ? `Room Type · ${rt.code}` : 'Room Type';
      }
      case ModifierTargetScope.FLOOR:
        return `Floor ${mod.targetFloor ?? '—'}`;
      case ModifierTargetScope.SPECIFIC_ROOM: {
        const rm = rooms.find((r) => r.id === mod.targetRoomId);
        return rm ? `Room ${rm.roomNumber}` : 'Specific Room';
      }
    }
  }

  function describeCondition(mod: PriceModifierRecord): string {
    if (mod.conditionType === ModifierConditionType.SEASONAL) {
      const dayLabels =
        mod.daysOfWeek.length > 0
          ? ` (${mod.daysOfWeek.map((d) => WEEKDAYS[d]?.label ?? d).join(', ')})`
          : ' (All days)';
      return `${mod.startDate ?? ''} to ${mod.endDate ?? ''}${dayLabels}`;
    }
    const scope = mod.evaluationScope ? EVAL_SCOPE_LABELS[mod.evaluationScope] : 'Scope';
    const op = mod.thresholdOperator ? OPERATOR_LABELS[mod.thresholdOperator] : '';
    const suffix =
      mod.thresholdOperator === AvailabilityThresholdOperator.AVAILABLE_COUNT_LTE ? ' rooms' : '%';
    return `${scope}: ${op} ${mod.thresholdValue ?? 0}${suffix}`;
  }

  return (
    <AdminLayout
      currentUser={currentUser}
      currentRoute={currentRoute}
      onNavigate={onNavigate}
      title="Dynamic Price Modifiers (Yield Management)"
      subtitle="Automate seasonal and real-time occupancy pricing rules evaluated per stay night at booking"
      actions={
        canMutate ? (
          <button
            type="button"
            onClick={openCreateModal}
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-md bg-[#1C1917] px-4 py-2 text-xs font-medium text-white hover:bg-stone-800 whitespace-nowrap shrink-0"
          >
            <Plus className="h-3.5 w-3.5" aria-hidden="true" />
            <span>New Pricing Rule</span>
          </button>
        ) : undefined
      }
    >
      {!canMutate && (
        <div className="mb-5 flex items-center gap-2 rounded-md border border-stone-200 bg-white px-4 py-3 text-xs text-stone-700">
          <Eye className="h-4 w-4 shrink-0 text-stone-500" aria-hidden="true" />
          <span>
            Read-only Manager view. Creating, editing, toggling, or deleting pricing rules requires Administrator privileges.
          </span>
        </div>
      )}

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

      <div className="space-y-6">
        {/* Rules Table */}
        <section className="overflow-hidden rounded-lg border border-stone-200 bg-white">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-stone-200 bg-stone-50 px-5 py-3">
            <div className="flex items-center gap-2 text-xs font-semibold text-[#1C1917]">
              <TrendingUp className="h-4 w-4 text-[#8B5E3C]" aria-hidden="true" />
              <span>Configured Yield Rules ({modifiers.length})</span>
            </div>
            <span className="text-[11px] text-stone-500">
              Evaluated in ascending Priority order · Exclusive rules override prior stackable adjustments on that night
            </span>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-stone-200 bg-white text-stone-500">
                  <th className="px-4 py-3 font-medium">Priority</th>
                  <th className="px-4 py-3 font-medium">Rule Name</th>
                  <th className="px-4 py-3 font-medium">Adjustment</th>
                  <th className="px-4 py-3 font-medium">Mode</th>
                  <th className="px-4 py-3 font-medium">Target</th>
                  <th className="px-4 py-3 font-medium">Trigger Condition</th>
                  <th className="px-4 py-3 font-medium">Status</th>
                  {canMutate && <th className="px-4 py-3 text-right font-medium">Actions</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-stone-200">
                {loading ? (
                  <tr>
                    <td colSpan={canMutate ? 8 : 7} className="px-5 py-8 text-stone-500">
                      Loading pricing modifiers...
                    </td>
                  </tr>
                ) : modifiers.length === 0 ? (
                  <tr>
                    <td colSpan={canMutate ? 8 : 7} className="px-5 py-10 text-center">
                      <p className="font-medium text-stone-700">No dynamic pricing rules configured</p>
                      <p className="mt-1 text-stone-500">
                        Room reservations currently use each Room Type&apos;s base nightly rate without markups or discounts.
                      </p>
                      {canMutate && (
                        <button
                          type="button"
                          onClick={openCreateModal}
                          className="mt-3 inline-flex cursor-pointer items-center gap-1.5 rounded-md border border-stone-300 bg-white px-3.5 py-1.5 text-xs font-medium text-[#1C1917] hover:bg-stone-50"
                        >
                          <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>Create First Rule</span>
                        </button>
                      )}
                    </td>
                  </tr>
                ) : (
                  modifiers.map((mod) => (
                    <tr key={mod.id} className="hover:bg-stone-50/70">
                      <td className="px-4 py-3 font-mono font-semibold text-stone-700 tabular-nums">
                        {mod.priority}
                      </td>
                      <td className="px-4 py-3 font-medium text-[#1C1917]">{mod.name}</td>
                      <td
                        className={`px-4 py-3 font-mono font-semibold tabular-nums ${
                          mod.percentageBps > 0 ? 'text-[#8B5E3C]' : 'text-[#1E3A2F]'
                        }`}
                      >
                        {formatBpsPercent(mod.percentageBps)}
                      </td>
                      <td className="px-4 py-3 font-mono text-[11px] text-stone-700">
                        {mod.stackMode}
                      </td>
                      <td className="px-4 py-3 text-stone-700">{describeTargetScope(mod)}</td>
                      <td className="px-4 py-3 text-stone-600 tabular-nums">
                        {describeCondition(mod)}
                      </td>
                      <td className="px-4 py-3">
                        <span
                          className={`inline-flex rounded border px-2 py-0.5 text-[11px] font-medium ${
                            mod.isActive
                              ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                              : 'border-stone-200 bg-stone-100 text-stone-600'
                          }`}
                        >
                          {mod.isActive ? 'Active' : 'Paused'}
                        </span>
                      </td>
                      {canMutate && (
                        <td className="px-4 py-3 text-right">
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              aria-label={`${mod.isActive ? 'Pause' : 'Activate'} ${mod.name}`}
                              onClick={() => void handleToggleActive(mod)}
                              className="cursor-pointer rounded border border-stone-200 bg-white p-1 text-stone-700 hover:bg-stone-50"
                            >
                              <Power className="h-3.5 w-3.5" aria-hidden="true" />
                            </button>
                            <button
                              type="button"
                              aria-label={`Edit ${mod.name}`}
                              onClick={() => openEditModal(mod)}
                              className="cursor-pointer rounded border border-stone-200 bg-white p-1 text-stone-700 hover:bg-stone-50"
                            >
                              <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                            </button>
                            <button
                              type="button"
                              aria-label={`Delete ${mod.name}`}
                              onClick={() => void handleDelete(mod)}
                              className="cursor-pointer rounded border border-red-200 bg-white p-1 text-red-700 hover:bg-red-50"
                            >
                              <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                            </button>
                          </div>
                        </td>
                      )}
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </section>

        {/* Rate Simulator Widget */}
        <section className="rounded-lg border border-stone-200 bg-white p-6 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-stone-200 pb-4">
            <div className="flex items-center gap-2">
              <Calculator className="h-4 w-4 text-[#1E3A2F]" aria-hidden="true" />
              <div>
                <h2 className="text-sm font-semibold text-[#1C1917]">Rate Simulator</h2>
                <p className="text-xs text-stone-500">
                  Preview live yield adjustments against current room availability and seasonal rules before guests book.
                </p>
              </div>
            </div>
          </div>

          <form noValidate onSubmit={handleRunSimulation} className="grid grid-cols-1 gap-4 sm:grid-cols-5">
            <div>
              <label htmlFor="sim-mode" className="block text-xs font-medium text-stone-700">
                Simulate By
              </label>
              <select
                id="sim-mode"
                value={simTargetMode}
                onChange={(e) => setSimTargetMode(e.target.value as 'room' | 'roomType')}
                className="mt-1 block w-full rounded-md border border-stone-300 bg-white px-3 py-2 text-xs"
              >
                <option value="room">Specific Room</option>
                <option value="roomType">Room Type</option>
              </select>
            </div>

            <div>
              <label htmlFor="sim-target" className="block text-xs font-medium text-stone-700">
                {simTargetMode === 'room' ? 'Room' : 'Room Type'}
              </label>
              {simTargetMode === 'room' ? (
                <select
                  id="sim-target"
                  value={simRoomId}
                  onChange={(e) => setSimRoomId(e.target.value)}
                  className="mt-1 block w-full rounded-md border border-stone-300 bg-white px-3 py-2 text-xs"
                >
                  {rooms.length === 0 && <option value="">No rooms configured</option>}
                  {rooms.map((r) => (
                    <option key={r.id} value={r.id}>
                      Room {r.roomNumber} · Fl {r.floor} ({r.roomTypeCode})
                    </option>
                  ))}
                </select>
              ) : (
                <select
                  id="sim-target"
                  value={simRoomTypeId}
                  onChange={(e) => setSimRoomTypeId(e.target.value)}
                  className="mt-1 block w-full rounded-md border border-stone-300 bg-white px-3 py-2 text-xs"
                >
                  {roomTypes.length === 0 && <option value="">No room types configured</option>}
                  {roomTypes.map((rt) => (
                    <option key={rt.id} value={rt.id}>
                      {rt.code} — {rt.name} ({formatCents(rt.baseRateCents, currency)})
                    </option>
                  ))}
                </select>
              )}
            </div>

            <div>
              <label htmlFor="sim-in" className="block text-xs font-medium text-stone-700">
                Check-In
              </label>
              <input
                id="sim-in"
                type="date"
                value={simCheckIn}
                onChange={(e) => {
                  setSimCheckIn(e.target.value);
                  setSimErrors((prev) => {
                    const next = { ...prev };
                    delete next.simCheckIn;
                    return next;
                  });
                }}
                aria-invalid={Boolean(simErrors.simCheckIn)}
                className={`mt-1 block w-full rounded-md border px-2.5 py-1.5 font-mono text-xs tabular-nums ${fieldInputBorderClass(
                  Boolean(simErrors.simCheckIn)
                )}`}
              />
              <FieldError error={simErrors.simCheckIn} />
            </div>

            <div>
              <label htmlFor="sim-out" className="block text-xs font-medium text-stone-700">
                Check-Out
              </label>
              <input
                id="sim-out"
                type="date"
                value={simCheckOut}
                onChange={(e) => {
                  setSimCheckOut(e.target.value);
                  setSimErrors((prev) => {
                    const next = { ...prev };
                    delete next.simCheckOut;
                    return next;
                  });
                }}
                aria-invalid={Boolean(simErrors.simCheckOut)}
                className={`mt-1 block w-full rounded-md border px-2.5 py-1.5 font-mono text-xs tabular-nums ${fieldInputBorderClass(
                  Boolean(simErrors.simCheckOut)
                )}`}
              />
              <FieldError error={simErrors.simCheckOut} />
            </div>

            <div className="flex items-end">
              <button
                type="submit"
                disabled={simulating || (rooms.length === 0 && roomTypes.length === 0)}
                className="w-full cursor-pointer rounded-md bg-[#1E3A2F] px-4 py-2 text-xs font-medium text-white hover:bg-[#162C23] disabled:opacity-50"
              >
                {simulating ? 'Simulating...' : 'Simulate Stay Rate'}
              </button>
            </div>
          </form>

          {simError && (
            <div
              role="alert"
              className="rounded-md border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs font-medium text-red-900"
            >
              {simError}
            </div>
          )}

          {simQuote && (
            <div className="space-y-4 border-t border-stone-200 pt-4">
              <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
                <div className="rounded-md border border-stone-200 bg-stone-50/50 p-3">
                  <div className="text-[11px] text-stone-500">Base Subtotal ({simQuote.nightsCount} nts)</div>
                  <div className="mt-1 font-mono text-sm font-semibold text-[#1C1917] tabular-nums">
                    {formatCents(simQuote.baseSubtotalCents, currency)}
                  </div>
                </div>
                <div className="rounded-md border border-stone-200 bg-stone-50/50 p-3">
                  <div className="text-[11px] text-stone-500">Adjusted Room Subtotal</div>
                  <div className="mt-1 font-mono text-sm font-semibold text-[#1E3A2F] tabular-nums">
                    {formatCents(simQuote.roomSubtotalCents, currency)}
                  </div>
                </div>
                <div className="rounded-md border border-stone-200 bg-stone-50/50 p-3">
                  <div className="text-[11px] text-stone-500">
                    Tax ({(simQuote.taxRateBasisPoints / 100).toFixed(2)}%)
                  </div>
                  <div className="mt-1 font-mono text-sm font-semibold text-[#1C1917] tabular-nums">
                    {formatCents(simQuote.taxCents, currency)}
                  </div>
                </div>
                <div className="rounded-md border border-stone-200 bg-stone-50/50 p-3">
                  <div className="text-[11px] text-stone-500">Estimated Total</div>
                  <div className="mt-1 font-mono text-sm font-bold text-[#1C1917] tabular-nums">
                    {formatCents(simQuote.totalWithTaxCents, currency)}
                  </div>
                </div>
              </div>

              <div className="overflow-hidden rounded-md border border-stone-200">
                <table className="w-full border-collapse text-left text-xs">
                  <thead>
                    <tr className="border-b border-stone-200 bg-stone-50 text-stone-500">
                      <th className="px-4 py-2 font-medium">Night Date</th>
                      <th className="px-4 py-2 font-medium">Base Rate</th>
                      <th className="px-4 py-2 font-medium">Matched Modifiers</th>
                      <th className="px-4 py-2 text-right font-medium">Final Nightly Price</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-stone-200">
                    {simQuote.nights.map((n) => (
                      <tr key={n.date}>
                        <td className="px-4 py-2 font-mono text-[#1C1917] tabular-nums">{n.date}</td>
                        <td className="px-4 py-2 font-mono text-stone-600 tabular-nums">
                          {formatCents(n.baseRateCents, currency)}
                        </td>
                        <td className="px-4 py-2 text-stone-700">
                          {n.appliedModifiers.length === 0 ? (
                            <span className="text-stone-400">Base rate (no rules matched)</span>
                          ) : (
                            <span className="tabular-nums">
                              {n.appliedModifiers
                                .map(
                                  (m) =>
                                    `${m.name} (${formatBpsPercent(m.percentageBps)}${
                                      m.stackMode === ModifierStackMode.EXCLUSIVE ? ' Exclusive' : ''
                                    })`
                                )
                                .join(' · ')}
                            </span>
                          )}
                        </td>
                        <td className="px-4 py-2 text-right font-mono font-semibold text-[#1C1917] tabular-nums">
                          {formatCents(n.finalRateCents, currency)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </section>
      </div>

      {/* Create / Edit Rule Modal */}
      {modalOpen && canMutate && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
          <div className="max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded-xl border border-stone-200 bg-white p-6">
            <div className="flex items-center justify-between border-b border-stone-200 pb-3">
              <h2 className="text-base font-semibold text-[#1C1917]">
                {editingId ? 'Edit Pricing Modifier' : 'Create Pricing Modifier'}
              </h2>
              <button
                type="button"
                aria-label="Close pricing modifier modal"
                onClick={() => setModalOpen(false)}
                className="cursor-pointer rounded p-1 text-stone-500 hover:bg-stone-100"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>

            <form noValidate onSubmit={handleSaveModifier} className="mt-4 space-y-5">
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                <div className="sm:col-span-2">
                  <label htmlFor="pm-name" className="block text-xs font-medium text-stone-700">
                    Rule Name
                  </label>
                  <input
                    id="pm-name"
                    type="text"
                    value={name}
                    onChange={(e) => {
                      setName(e.target.value);
                      clearFieldError('name');
                    }}
                    onBlur={() => handleBlurModifierField('name')}
                    aria-invalid={Boolean(fieldErrors.name)}
                    placeholder="High Occupancy Surge or Weekend Premium"
                    className={`mt-1 block w-full rounded-md border px-3 py-2 text-sm ${fieldInputBorderClass(
                      Boolean(fieldErrors.name)
                    )}`}
                  />
                  <FieldError error={fieldErrors.name} />
                </div>
                <div>
                  <label htmlFor="pm-pct" className="block text-xs font-medium text-stone-700">
                    Adjustment % (e.g. +15 or -10)
                  </label>
                  <input
                    id="pm-pct"
                    type="text"
                    inputMode="decimal"
                    value={percentageInput}
                    onChange={(e) => {
                      setPercentageInput(e.target.value);
                      clearFieldError('percentage');
                    }}
                    onBlur={() => handleBlurModifierField('percentage')}
                    aria-invalid={Boolean(fieldErrors.percentage)}
                    placeholder="+15 or -10"
                    className={`mt-1 block w-full rounded-md border px-3 py-2 font-mono text-sm tabular-nums ${fieldInputBorderClass(
                      Boolean(fieldErrors.percentage)
                    )}`}
                  />
                  <FieldError error={fieldErrors.percentage} />
                </div>
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                <div>
                  <label htmlFor="pm-prio" className="block text-xs font-medium text-stone-700">
                    Priority (Lower Runs First)
                  </label>
                  <input
                    id="pm-prio"
                    type="text"
                    inputMode="numeric"
                    value={priorityInput}
                    onChange={(e) => {
                      setPriorityInput(e.target.value);
                      clearFieldError('priority');
                    }}
                    onBlur={() => handleBlurModifierField('priority')}
                    aria-invalid={Boolean(fieldErrors.priority)}
                    placeholder="10"
                    className={`mt-1 block w-full rounded-md border px-3 py-2 font-mono text-sm tabular-nums ${fieldInputBorderClass(
                      Boolean(fieldErrors.priority)
                    )}`}
                  />
                  <FieldError error={fieldErrors.priority} />
                </div>
                <div>
                  <label htmlFor="pm-stack" className="block text-xs font-medium text-stone-700">
                    Stacking Mode
                  </label>
                  <select
                    id="pm-stack"
                    value={stackMode}
                    onChange={(e) => setStackMode(e.target.value as ModifierStackMode)}
                    className="mt-1 block w-full rounded-md border border-stone-300 bg-white px-3 py-2 text-sm"
                  >
                    <option value={ModifierStackMode.STACKABLE}>STACKABLE (Combines)</option>
                    <option value={ModifierStackMode.EXCLUSIVE}>EXCLUSIVE (Runs Alone)</option>
                  </select>
                </div>
                <div className="flex items-end pb-2">
                  <label className="inline-flex cursor-pointer items-center gap-2 text-xs font-medium text-[#1C1917]">
                    <input
                      type="checkbox"
                      checked={isActive}
                      onChange={(e) => setIsActive(e.target.checked)}
                      className="h-4 w-4 rounded border-stone-300"
                    />
                    <span>Rule Active</span>
                  </label>
                </div>
              </div>

              <div className="rounded-md border border-stone-200 bg-stone-50/70 px-3.5 py-2 text-[11px] text-stone-600">
                {stackMode === ModifierStackMode.EXCLUSIVE
                  ? 'Exclusive mode replaces earlier modifiers on a matching night and stops evaluating lower-priority rules for that night.'
                  : 'Stackable mode adds this rule’s percentage delta on top of other matching stackable rules against the room base rate.'}
              </div>

              {/* Target Scope */}
              <div className="grid grid-cols-1 gap-4 border-t border-stone-200 pt-4 sm:grid-cols-2">
                <div>
                  <label htmlFor="pm-scope" className="block text-xs font-medium text-stone-700">
                    Target Scope
                  </label>
                  <select
                    id="pm-scope"
                    value={targetScope}
                    onChange={(e) => setTargetScope(e.target.value as ModifierTargetScope)}
                    className="mt-1 block w-full rounded-md border border-stone-300 bg-white px-3 py-2 text-sm"
                  >
                    <option value={ModifierTargetScope.ENTIRE_HOTEL}>Entire Hotel</option>
                    <option value={ModifierTargetScope.ROOM_TYPE}>Specific Room Type</option>
                    <option value={ModifierTargetScope.FLOOR}>Specific Floor</option>
                    <option value={ModifierTargetScope.SPECIFIC_ROOM}>Specific Room</option>
                  </select>
                </div>

                {targetScope === ModifierTargetScope.ROOM_TYPE && (
                  <div>
                    <label htmlFor="pm-rt" className="block text-xs font-medium text-stone-700">
                      Target Room Type
                    </label>
                    <select
                      id="pm-rt"
                      required
                      value={targetRoomTypeId}
                      onChange={(e) => setTargetRoomTypeId(e.target.value)}
                      className="mt-1 block w-full rounded-md border border-stone-300 bg-white px-3 py-2 text-sm"
                    >
                      {roomTypes.map((rt) => (
                        <option key={rt.id} value={rt.id}>
                          {rt.code} — {rt.name}
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                {targetScope === ModifierTargetScope.FLOOR && (
                  <div>
                    <label htmlFor="pm-flr" className="block text-xs font-medium text-stone-700">
                      Target Floor / Level
                    </label>
                    <input
                      id="pm-flr"
                      type="text"
                      list="known-floors-list"
                      value={targetFloor}
                      onChange={(e) => {
                        setTargetFloor(e.target.value);
                        clearFieldError('targetFloor');
                      }}
                      onBlur={() => handleBlurModifierField('targetFloor')}
                      aria-invalid={Boolean(fieldErrors.targetFloor)}
                      placeholder="e.g. 2 or Mezzanine"
                      className={`mt-1 block w-full rounded-md border px-3 py-2 font-mono text-sm ${fieldInputBorderClass(
                        Boolean(fieldErrors.targetFloor)
                      )}`}
                    />
                    <FieldError error={fieldErrors.targetFloor} />
                    <datalist id="known-floors-list">
                      {uniqueFloors.map((f) => (
                        <option key={f} value={f} />
                      ))}
                    </datalist>
                  </div>
                )}

                {targetScope === ModifierTargetScope.SPECIFIC_ROOM && (
                  <div>
                    <label htmlFor="pm-rm" className="block text-xs font-medium text-stone-700">
                      Target Room
                    </label>
                    <select
                      id="pm-rm"
                      required
                      value={targetRoomId}
                      onChange={(e) => setTargetRoomId(e.target.value)}
                      className="mt-1 block w-full rounded-md border border-stone-300 bg-white px-3 py-2 text-sm"
                    >
                      {rooms.map((rm) => (
                        <option key={rm.id} value={rm.id}>
                          Room {rm.roomNumber} (Floor {rm.floor} · {rm.roomTypeCode})
                        </option>
                      ))}
                    </select>
                  </div>
                )}
              </div>

              {/* Trigger Condition */}
              <div className="space-y-4 border-t border-stone-200 pt-4">
                <div>
                  <label htmlFor="pm-cond" className="block text-xs font-medium text-stone-700">
                    Trigger Condition Type
                  </label>
                  <select
                    id="pm-cond"
                    value={conditionType}
                    onChange={(e) => setConditionType(e.target.value as ModifierConditionType)}
                    className="mt-1 block w-full rounded-md border border-stone-300 bg-white px-3 py-2 text-sm"
                  >
                    <option value={ModifierConditionType.SEASONAL}>
                      Seasonal Date Range &amp; Days of Week
                    </option>
                    <option value={ModifierConditionType.AVAILABILITY}>
                      Real-Time Availability / Occupancy Threshold
                    </option>
                  </select>
                </div>

                {conditionType === ModifierConditionType.SEASONAL ? (
                  <div className="space-y-3">
                    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                      <div>
                        <label htmlFor="pm-sd" className="block text-xs font-medium text-stone-700">
                          Start Date
                        </label>
                        <input
                          id="pm-sd"
                          type="date"
                          value={startDate}
                          onChange={(e) => {
                            setStartDate(e.target.value);
                            clearFieldError('startDate');
                          }}
                          onBlur={() => handleBlurModifierField('startDate')}
                          aria-invalid={Boolean(fieldErrors.startDate)}
                          className={`mt-1 block w-full rounded-md border px-3 py-2 font-mono text-xs tabular-nums ${fieldInputBorderClass(
                            Boolean(fieldErrors.startDate)
                          )}`}
                        />
                        <FieldError error={fieldErrors.startDate} />
                      </div>
                      <div>
                        <label htmlFor="pm-ed" className="block text-xs font-medium text-stone-700">
                          End Date
                        </label>
                        <input
                          id="pm-ed"
                          type="date"
                          value={endDate}
                          onChange={(e) => {
                            setEndDate(e.target.value);
                            clearFieldError('endDate');
                          }}
                          onBlur={() => handleBlurModifierField('endDate')}
                          aria-invalid={Boolean(fieldErrors.endDate)}
                          className={`mt-1 block w-full rounded-md border px-3 py-2 font-mono text-xs tabular-nums ${fieldInputBorderClass(
                            Boolean(fieldErrors.endDate)
                          )}`}
                        />
                        <FieldError error={fieldErrors.endDate} />
                      </div>
                    </div>

                    <div>
                      <div className="text-xs font-medium text-stone-700">
                        Days of Week (leave unchecked for every day in date range)
                      </div>
                      <div className="mt-2 flex flex-wrap gap-2">
                        {WEEKDAYS.map((wd) => {
                          const checked = daysOfWeek.includes(wd.value);
                          return (
                            <label
                              key={wd.value}
                              className={`inline-flex cursor-pointer items-center gap-1.5 rounded-md border px-2.5 py-1.5 text-xs font-medium ${
                                checked
                                  ? 'border-[#1C1917] bg-[#1C1917] text-white'
                                  : 'border-stone-200 bg-white text-stone-700 hover:bg-stone-50'
                              }`}
                            >
                              <input
                                type="checkbox"
                                checked={checked}
                                onChange={() => toggleWeekday(wd.value)}
                                className="sr-only"
                              />
                              <span>{wd.label}</span>
                            </label>
                          );
                        })}
                      </div>
                    </div>
                  </div>
                ) : (
                  <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                    <div>
                      <label htmlFor="pm-eval" className="block text-xs font-medium text-stone-700">
                        Evaluation Scope
                      </label>
                      <select
                        id="pm-eval"
                        value={evaluationScope}
                        onChange={(e) =>
                          setEvaluationScope(e.target.value as AvailabilityEvaluationScope)
                        }
                        className="mt-1 block w-full rounded-md border border-stone-300 bg-white px-3 py-2 text-xs"
                      >
                        <option value={AvailabilityEvaluationScope.ENTIRE_HOTEL}>
                          Entire Hotel
                        </option>
                        <option value={AvailabilityEvaluationScope.TARGET_ROOM_TYPE}>
                          Target Room Type
                        </option>
                        <option value={AvailabilityEvaluationScope.TARGET_FLOOR}>
                          Target Floor
                        </option>
                      </select>
                    </div>
                    <div>
                      <label htmlFor="pm-op" className="block text-xs font-medium text-stone-700">
                        Threshold Condition
                      </label>
                      <select
                        id="pm-op"
                        value={thresholdOperator}
                        onChange={(e) =>
                          setThresholdOperator(e.target.value as AvailabilityThresholdOperator)
                        }
                        className="mt-1 block w-full rounded-md border border-stone-300 bg-white px-3 py-2 text-xs"
                      >
                        <option value={AvailabilityThresholdOperator.OCCUPIED_PCT_GTE}>
                          Occupied % &gt;=
                        </option>
                        <option value={AvailabilityThresholdOperator.AVAILABLE_PCT_LTE}>
                          Available % &lt;=
                        </option>
                        <option value={AvailabilityThresholdOperator.AVAILABLE_PCT_GTE}>
                          Available % &gt;=
                        </option>
                        <option value={AvailabilityThresholdOperator.AVAILABLE_COUNT_LTE}>
                          Available Rooms &lt;=
                        </option>
                      </select>
                    </div>
                    <div>
                      <label htmlFor="pm-val" className="block text-xs font-medium text-stone-700">
                        Threshold Value (
                        {thresholdOperator === AvailabilityThresholdOperator.AVAILABLE_COUNT_LTE
                          ? 'Rooms'
                          : '%'}
                        )
                      </label>
                      <input
                        id="pm-val"
                        type="text"
                        inputMode="numeric"
                        value={thresholdValueInput}
                        onChange={(e) => {
                          setThresholdValueInput(e.target.value);
                          clearFieldError('thresholdValue');
                        }}
                        onBlur={() => handleBlurModifierField('thresholdValue')}
                        aria-invalid={Boolean(fieldErrors.thresholdValue)}
                        placeholder="80"
                        className={`mt-1 block w-full rounded-md border px-3 py-2 font-mono text-sm tabular-nums ${fieldInputBorderClass(
                          Boolean(fieldErrors.thresholdValue)
                        )}`}
                      />
                      <FieldError error={fieldErrors.thresholdValue} />
                    </div>
                  </div>
                )}
              </div>

              <div className="flex justify-end gap-2 border-t border-stone-200 pt-4">
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  className="cursor-pointer rounded-md border border-stone-200 px-3.5 py-2 text-xs font-medium text-stone-700 hover:bg-stone-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="cursor-pointer rounded-md bg-[#1C1917] px-4 py-2 text-xs font-medium text-white hover:bg-stone-800 disabled:opacity-60"
                >
                  {saving ? 'Saving...' : editingId ? 'Update Pricing Rule' : 'Save Pricing Rule'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </AdminLayout>
  );
}
