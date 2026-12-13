import { useEffect, useState, type ChangeEvent, type FormEvent } from 'react';
import {
  Archive,
  Check,
  CheckCircle2,
  Compass,
  Pencil,
  Plus,
  Tag,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { api, ApiError } from '../../lib/api.ts';
import { centsToMajorInput, formatCents, majorInputToCents } from '../../shared/money.ts';
import { canHardDeleteOperational } from '../../shared/rbac.ts';
import type {
  ActivityCategoryRecord,
  ActivityRecord,
  AppRoute,
  UserPublic,
} from '../../shared/types.ts';
import { AdminLayout } from '../../components/AdminLayout.tsx';
import { FieldError, fieldInputBorderClass } from '../../components/FieldError.tsx';
import {
  validateIntegerInput,
  validateMoneyInput,
  validateRequiredTextInput,
} from '../../shared/form-validation.ts';

interface AdminActivitiesPageProps {
  token: string;
  currentUser: UserPublic;
  currentRoute: AppRoute;
  currency: string;
  onNavigate: (route: AppRoute) => void;
}

const SUGGESTED_CATEGORY_NAMES = [
  'Spa & Wellness',
  'Airport Transfers',
  'Guided Tours',
  'Private Dining',
];

export function AdminActivitiesPage({
  token,
  currentUser,
  currentRoute,
  currency,
  onNavigate,
}: AdminActivitiesPageProps) {
  const canHardDelete = canHardDeleteOperational(currentUser.role);
  const [categories, setCategories] = useState<ActivityCategoryRecord[]>([]);
  const [activities, setActivities] = useState<ActivityRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [catBusy, setCatBusy] = useState(false);
  const [banner, setBanner] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  // Category CRUD state
  const [newCategoryName, setNewCategoryName] = useState('');
  const [catError, setCatError] = useState<string | null>(null);
  const [editingCatId, setEditingCatId] = useState<string | null>(null);
  const [editingCatName, setEditingCatName] = useState('');

  // Activity create state
  const [name, setName] = useState('');
  const [category, setCategory] = useState('');
  const [description, setDescription] = useState('');
  const [priceInput, setPriceInput] = useState(() => centsToMajorInput(12000));
  const [durationMinutesInput, setDurationMinutesInput] = useState('60');
  const [maxCapacityInput, setMaxCapacityInput] = useState('4');
  const [imageUrl, setImageUrl] = useState<string | null>(null);
  const [isActive, setIsActive] = useState(true);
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

  async function loadData() {
    setLoading(true);
    try {
      const [catRes, actRes] = await Promise.all([
        api.listActivityCategories(token),
        api.listActivities(token, false),
      ]);
      setCategories(catRes.categories);
      setActivities(actRes.activities);
      setCategory((prev) => {
        if (prev && catRes.categories.some((c) => c.name === prev)) return prev;
        return catRes.categories[0]?.name ?? '';
      });
    } catch (err) {
      setBanner({
        type: 'error',
        text: err instanceof ApiError ? err.message : 'Unable to load activities catalog',
      });
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadData();
  }, [token]);

  async function handleAddCategory(e: FormEvent) {
    e.preventDefault();
    const res = validateRequiredTextInput(newCategoryName, {
      label: 'Category name',
      minLength: 1,
      maxLength: 60,
    });
    if (!res.valid) {
      setCatError(res.error);
      return;
    }
    setCatError(null);
    setCatBusy(true);
    setBanner(null);
    try {
      const created = await api.createActivityCategory(token, res.value);
      setNewCategoryName('');
      await loadData();
      setCategory(created.category.name);
      setBanner({ type: 'success', text: `Category "${created.category.name}" added.` });
    } catch (err) {
      setBanner({
        type: 'error',
        text: err instanceof ApiError ? err.message : 'Unable to add category',
      });
    } finally {
      setCatBusy(false);
    }
  }

  async function handleLoadSuggestedCategories() {
    setCatBusy(true);
    setBanner(null);
    try {
      for (const suggested of SUGGESTED_CATEGORY_NAMES) {
        await api.createActivityCategory(token, suggested);
      }
      await loadData();
      setBanner({ type: 'success', text: 'Suggested activity categories added.' });
    } catch (err) {
      setBanner({
        type: 'error',
        text: err instanceof ApiError ? err.message : 'Unable to add suggested categories',
      });
    } finally {
      setCatBusy(false);
    }
  }

  async function handleSaveRenameCategory(id: string) {
    const trimmed = editingCatName.trim();
    if (!trimmed) return;
    setCatBusy(true);
    setBanner(null);
    try {
      const res = await api.renameActivityCategory(token, id, trimmed);
      setEditingCatId(null);
      setEditingCatName('');
      await loadData();
      setCategory(res.category.name);
      setBanner({ type: 'success', text: `Category renamed to "${res.category.name}".` });
    } catch (err) {
      setBanner({
        type: 'error',
        text: err instanceof ApiError ? err.message : 'Unable to rename category',
      });
    } finally {
      setCatBusy(false);
    }
  }

  async function handleDeleteCategory(cat: ActivityCategoryRecord) {
    setCatBusy(true);
    setBanner(null);
    try {
      await api.deleteActivityCategory(token, cat.id);
      await loadData();
      setBanner({ type: 'success', text: `Category "${cat.name}" deleted.` });
    } catch (err) {
      setBanner({
        type: 'error',
        text: err instanceof ApiError ? err.message : 'Unable to delete category',
      });
    } finally {
      setCatBusy(false);
    }
  }

  async function handleImageUpload(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setSaving(true);
    setBanner(null);
    try {
      const res = await api.uploadActivityImage(token, file);
      setImageUrl(res.imageUrl);
      setBanner({ type: 'success', text: 'Activity image uploaded.' });
    } catch (err) {
      setBanner({
        type: 'error',
        text: err instanceof ApiError ? err.message : 'Image upload failed',
      });
    } finally {
      setSaving(false);
      e.target.value = '';
    }
  }

  async function handleCreate(e: FormEvent) {
    e.preventDefault();
    setBanner(null);

    const nextErrs: Record<string, string> = {};
    const nameRes = validateRequiredTextInput(name, {
      label: 'Activity title',
      minLength: 2,
      maxLength: 120,
    });
    if (!nameRes.valid) nextErrs.name = nameRes.error;

    if (!category) {
      nextErrs.category = 'Create or select an activity category first';
    }

    const priceRes = validateMoneyInput(priceInput, {
      label: 'Price',
      minCents: 0,
      maxCents: 50_000_000,
    });
    if (!priceRes.valid) nextErrs.price = priceRes.error;

    const durRes = validateIntegerInput(durationMinutesInput, {
      label: 'Duration',
      min: 15,
      max: 1440,
    });
    if (!durRes.valid) nextErrs.duration = durRes.error;

    const capRes = validateIntegerInput(maxCapacityInput, {
      label: 'Max capacity',
      min: 1,
      max: 200,
    });
    if (!capRes.valid) nextErrs.capacity = capRes.error;

    setFieldErrors(nextErrs);
    if (
      Object.keys(nextErrs).length > 0 ||
      !nameRes.valid ||
      !category ||
      !priceRes.valid ||
      !durRes.valid ||
      !capRes.valid
    ) {
      return;
    }

    setSaving(true);
    try {
      await api.createActivity(token, {
        name: nameRes.value,
        category,
        description: description.trim(),
        priceCents: priceRes.value,
        durationMinutes: durRes.value,
        maxCapacityPerSlot: capRes.value,
        isActive,
        imageUrl,
      });
      setName('');
      setDescription('');
      setImageUrl(null);
      setFieldErrors({});
      await loadData();
      setBanner({ type: 'success', text: 'Activity added to property catalog.' });
    } catch (err) {
      setBanner({
        type: 'error',
        text: err instanceof ApiError ? err.message : 'Unable to create activity',
      });
    } finally {
      setSaving(false);
    }
  }

  async function handleArchive(id: string) {
    setBanner(null);
    try {
      await api.archiveActivity(token, id);
      await loadData();
      setBanner({ type: 'success', text: 'Activity archived.' });
    } catch (err) {
      setBanner({
        type: 'error',
        text: err instanceof ApiError ? err.message : 'Archive failed',
      });
    }
  }

  async function handleHardDelete(id: string) {
    setBanner(null);
    try {
      await api.hardDeleteActivity(token, id);
      await loadData();
      setBanner({ type: 'success', text: 'Activity deleted permanently.' });
    } catch (err) {
      setBanner({
        type: 'error',
        text: err instanceof ApiError ? err.message : 'Delete blocked',
      });
    }
  }

  const parsedPriceCents = majorInputToCents(priceInput);

  return (
    <AdminLayout
      currentUser={currentUser}
      currentRoute={currentRoute}
      onNavigate={onNavigate}
      title="Activities Catalog"
      subtitle="Manage custom activity categories and guest-bookable services with real-time slot capacity"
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

      <div className="space-y-6">
        {/* Custom Categories Panel (Starts Empty) */}
        <section className="space-y-4 rounded-lg border border-stone-200 bg-white p-6">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-stone-200 pb-3">
            <div className="flex items-center gap-2">
              <Tag className="h-4 w-4 text-stone-500" aria-hidden="true" />
              <div>
                <h2 className="text-sm font-semibold text-[#1C1917]">
                  Activity Categories ({categories.length})
                </h2>
                <p className="text-xs text-stone-500">
                  Define your own categories for guest activities and services.
                </p>
              </div>
            </div>

            {!loading && categories.length === 0 && (
              <button
                type="button"
                disabled={catBusy}
                onClick={() => void handleLoadSuggestedCategories()}
                className="cursor-pointer rounded-md border border-stone-300 bg-stone-50 px-3 py-1.5 text-xs font-medium text-[#1C1917] hover:bg-stone-100 disabled:opacity-50"
              >
                Load Suggested Categories
              </button>
            )}
          </div>

          <form noValidate onSubmit={handleAddCategory} className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <input
                type="text"
                value={newCategoryName}
                aria-invalid={Boolean(catError)}
                aria-describedby={catError ? 'act-cat-new-error' : undefined}
                onChange={(e) => {
                  setNewCategoryName(e.target.value);
                  setCatError(null);
                }}
                placeholder="New category name"
                aria-label="New activity category name"
                maxLength={60}
                className={`min-w-[220px] flex-1 rounded-md border ${fieldInputBorderClass(Boolean(catError))} px-3 py-1.5 text-sm`}
              />
              <button
                type="submit"
                disabled={catBusy}
                className="inline-flex cursor-pointer items-center gap-1.5 rounded-md bg-[#1C1917] px-3.5 py-1.5 text-xs font-medium text-white hover:bg-stone-800 disabled:opacity-50"
              >
                <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Add Category</span>
              </button>
            </div>
            <FieldError id="act-cat-new-error" error={catError} />
          </form>

          {categories.length === 0 ? (
            <div className="rounded-md border border-stone-200 bg-stone-50/70 px-4 py-3 text-xs text-stone-500">
              No categories configured yet. Add a custom category above to start adding activities.
            </div>
          ) : (
            <div className="divide-y divide-stone-200 rounded-md border border-stone-200">
              {categories.map((cat) => {
                const isEditing = editingCatId === cat.id;
                return (
                  <div
                    key={cat.id}
                    className="flex flex-wrap items-center justify-between gap-3 px-4 py-2.5 text-xs"
                  >
                    {isEditing ? (
                      <div className="flex flex-1 flex-wrap items-center gap-2">
                        <input
                          type="text"
                          value={editingCatName}
                          onChange={(e) => setEditingCatName(e.target.value)}
                          aria-label={`Rename category ${cat.name}`}
                          maxLength={60}
                          className="min-w-[180px] flex-1 rounded border border-stone-300 px-2.5 py-1 text-xs"
                        />
                        <button
                          type="button"
                          disabled={catBusy || !editingCatName.trim()}
                          onClick={() => void handleSaveRenameCategory(cat.id)}
                          className="inline-flex cursor-pointer items-center gap-1 rounded bg-[#1E3A2F] px-2.5 py-1 text-xs font-medium text-white hover:bg-[#162C23] disabled:opacity-50"
                        >
                          <Check className="h-3 w-3" aria-hidden="true" />
                          <span>Save</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setEditingCatId(null);
                            setEditingCatName('');
                          }}
                          className="inline-flex cursor-pointer items-center gap-1 rounded border border-stone-200 px-2.5 py-1 text-xs text-stone-600 hover:bg-stone-50"
                        >
                          <X className="h-3 w-3" aria-hidden="true" />
                          <span>Cancel</span>
                        </button>
                      </div>
                    ) : (
                      <>
                        <span className="font-medium text-[#1C1917]">{cat.name}</span>
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            disabled={catBusy}
                            onClick={() => {
                              setEditingCatId(cat.id);
                              setEditingCatName(cat.name);
                            }}
                            className="inline-flex cursor-pointer items-center gap-1 rounded border border-stone-200 bg-white px-2.5 py-1 text-xs font-medium text-stone-700 hover:bg-stone-50"
                          >
                            <Pencil className="h-3 w-3" aria-hidden="true" />
                            <span>Rename</span>
                          </button>
                          <button
                            type="button"
                            disabled={catBusy}
                            onClick={() => void handleDeleteCategory(cat)}
                            className="inline-flex cursor-pointer items-center gap-1 rounded border border-red-200 bg-white px-2.5 py-1 text-xs font-medium text-red-700 hover:bg-red-50"
                          >
                            <Trash2 className="h-3 w-3" aria-hidden="true" />
                            <span>Delete</span>
                          </button>
                        </div>
                      </>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </section>

        {/* Add Activity Form */}
        <form
          noValidate
          onSubmit={handleCreate}
          className="space-y-4 rounded-lg border border-stone-200 bg-white p-6"
        >
          <h2 className="text-sm font-semibold text-[#1C1917]">Add Activity or Service</h2>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
            <div>
              <label htmlFor="act-name" className="block text-xs font-medium text-stone-700">
                Title
              </label>
              <input
                id="act-name"
                type="text"
                value={name}
                aria-invalid={Boolean(fieldErrors.name)}
                aria-describedby={fieldErrors.name ? 'act-name-error' : undefined}
                onChange={(e) => {
                  setName(e.target.value);
                  setFieldError('name', null);
                }}
                onBlur={() => {
                  const res = validateRequiredTextInput(name, {
                    label: 'Activity title',
                    minLength: 2,
                    maxLength: 120,
                  });
                  setFieldError('name', res.valid ? null : res.error);
                }}
                placeholder="Service or activity name"
                className={`mt-1 block w-full rounded-md border ${fieldInputBorderClass(Boolean(fieldErrors.name))} px-3 py-2 text-sm`}
              />
              <FieldError id="act-name-error" error={fieldErrors.name} />
            </div>

            <div>
              <label htmlFor="act-cat" className="block text-xs font-medium text-stone-700">
                Category
              </label>
              <select
                id="act-cat"
                value={category}
                disabled={categories.length === 0}
                onChange={(e) => {
                  setCategory(e.target.value);
                  setFieldError('category', null);
                }}
                className="mt-1 block w-full rounded-md border border-stone-300 bg-white px-3 py-2 text-sm disabled:bg-stone-50 disabled:text-stone-400"
              >
                {categories.length === 0 ? (
                  <option value="">Create a category above first</option>
                ) : (
                  categories.map((c) => (
                    <option key={c.id} value={c.name}>
                      {c.name}
                    </option>
                  ))
                )}
              </select>
              <FieldError id="act-cat-error" error={fieldErrors.category} />
            </div>

            <div>
              <label htmlFor="act-price" className="block text-xs font-medium text-stone-700">
                Price ({currency})
              </label>
              <input
                id="act-price"
                type="text"
                inputMode="decimal"
                value={priceInput}
                aria-invalid={Boolean(fieldErrors.price)}
                aria-describedby={fieldErrors.price ? 'act-price-error' : undefined}
                onChange={(e) => {
                  setPriceInput(e.target.value);
                  setFieldError('price', null);
                }}
                onBlur={() => {
                  const res = validateMoneyInput(priceInput, {
                    label: 'Price',
                    minCents: 0,
                    maxCents: 50_000_000,
                  });
                  setFieldError('price', res.valid ? null : res.error);
                }}
                placeholder="120.00"
                className={`mt-1 block w-full rounded-md border ${fieldInputBorderClass(Boolean(fieldErrors.price))} px-3 py-2 font-mono text-sm tabular-nums`}
              />
              <FieldError id="act-price-error" error={fieldErrors.price} />
              <div className="mt-1 font-mono text-[11px] text-stone-500 tabular-nums">
                {formatCents(parsedPriceCents, currency)} per guest
              </div>
            </div>

            <div>
              <label htmlFor="act-dur" className="block text-xs font-medium text-stone-700">
                Duration (Minutes)
              </label>
              <input
                id="act-dur"
                type="text"
                inputMode="numeric"
                value={durationMinutesInput}
                aria-invalid={Boolean(fieldErrors.duration)}
                aria-describedby={fieldErrors.duration ? 'act-dur-error' : undefined}
                onChange={(e) => {
                  setDurationMinutesInput(e.target.value);
                  setFieldError('duration', null);
                }}
                onBlur={() => {
                  const res = validateIntegerInput(durationMinutesInput, {
                    label: 'Duration',
                    min: 15,
                    max: 1440,
                  });
                  setFieldError('duration', res.valid ? null : res.error);
                }}
                className={`mt-1 block w-full rounded-md border ${fieldInputBorderClass(Boolean(fieldErrors.duration))} px-3 py-2 font-mono text-sm tabular-nums`}
              />
              <FieldError id="act-dur-error" error={fieldErrors.duration} />
            </div>

            <div>
              <label htmlFor="act-cap" className="block text-xs font-medium text-stone-700">
                Max Capacity / Time Slot
              </label>
              <input
                id="act-cap"
                type="text"
                inputMode="numeric"
                value={maxCapacityInput}
                aria-invalid={Boolean(fieldErrors.capacity)}
                aria-describedby={fieldErrors.capacity ? 'act-cap-error' : undefined}
                onChange={(e) => {
                  setMaxCapacityInput(e.target.value);
                  setFieldError('capacity', null);
                }}
                onBlur={() => {
                  const res = validateIntegerInput(maxCapacityInput, {
                    label: 'Max capacity',
                    min: 1,
                    max: 200,
                  });
                  setFieldError('capacity', res.valid ? null : res.error);
                }}
                className={`mt-1 block w-full rounded-md border ${fieldInputBorderClass(Boolean(fieldErrors.capacity))} px-3 py-2 font-mono text-sm tabular-nums`}
              />
              <FieldError id="act-cap-error" error={fieldErrors.capacity} />
            </div>

            <div>
              <span className="block text-xs font-medium text-stone-700">Image</span>
              <div className="mt-1 flex items-center gap-3">
                <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-md border border-stone-300 bg-white px-3 py-2 text-xs font-medium text-[#1C1917] hover:bg-stone-50">
                  <Upload className="h-3.5 w-3.5 text-stone-500" aria-hidden="true" />
                  <span>{imageUrl ? 'Replace Image' : 'Upload Image'}</span>
                  <input
                    type="file"
                    accept="image/png,image/jpeg,image/webp"
                    className="sr-only"
                    onChange={(e) => void handleImageUpload(e)}
                  />
                </label>
                {imageUrl && (
                  <img
                    src={imageUrl}
                    alt="Activity preview"
                    className="h-9 w-12 rounded border border-stone-200 object-cover"
                  />
                )}
              </div>
            </div>

            <div className="sm:col-span-2 lg:col-span-3">
              <label htmlFor="act-desc" className="block text-xs font-medium text-stone-700">
                Description
              </label>
              <input
                id="act-desc"
                type="text"
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="Optional service description"
                className="mt-1 block w-full rounded-md border border-stone-300 px-3 py-2 text-sm"
              />
            </div>
          </div>

          <div className="flex items-center justify-between border-t border-stone-200 pt-4">
            <label className="inline-flex cursor-pointer items-center gap-2 text-xs font-medium">
              <input
                type="checkbox"
                checked={isActive}
                onChange={(e) => setIsActive(e.target.checked)}
                className="h-4 w-4 rounded border-stone-300"
              />
              <span>Publish in Guest Portal Catalog</span>
            </label>
            <button
              type="submit"
              disabled={saving || categories.length === 0}
              className="inline-flex cursor-pointer items-center gap-1.5 rounded-md bg-[#1C1917] px-4 py-2 text-xs font-medium text-white hover:bg-stone-800 disabled:opacity-50"
            >
              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Save Activity</span>
            </button>
          </div>
        </form>

        {/* Activities Table */}
        <div className="overflow-hidden rounded-lg border border-stone-200 bg-white">
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-left text-sm">
              <thead>
                <tr className="border-b border-stone-200 bg-stone-50 text-xs font-medium text-stone-500">
                  <th className="px-5 py-3">Activity</th>
                  <th className="px-5 py-3">Category</th>
                  <th className="px-5 py-3">Price</th>
                  <th className="px-5 py-3">Duration</th>
                  <th className="px-5 py-3">Slot Cap</th>
                  <th className="px-5 py-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-stone-200">
                {loading ? (
                  <tr>
                    <td colSpan={6} className="px-5 py-6 text-xs text-stone-500">
                      Loading activities catalog...
                    </td>
                  </tr>
                ) : activities.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="px-5 py-10 text-center">
                      <Compass className="mx-auto h-6 w-6 text-stone-400" aria-hidden="true" />
                      <div className="mt-2 text-xs font-medium text-stone-600">
                        No activities published yet. Create a category above and add your first activity.
                      </div>
                    </td>
                  </tr>
                ) : (
                  activities.map((act) => (
                    <tr key={act.id} className="hover:bg-stone-50/70">
                      <td className="px-5 py-3">
                        <div className="flex items-center gap-3">
                          {act.imageUrl && (
                            <img
                              src={act.imageUrl}
                              alt={act.name}
                              className="h-9 w-12 rounded border border-stone-200 object-cover"
                            />
                          )}
                          <div>
                            <div className="font-medium text-[#1C1917]">{act.name}</div>
                            {act.description && (
                              <div className="max-w-xs truncate text-xs text-stone-500">
                                {act.description}
                              </div>
                            )}
                          </div>
                        </div>
                      </td>
                      <td className="px-5 py-3 font-mono text-xs text-stone-700">{act.category}</td>
                      <td className="px-5 py-3 font-mono text-xs font-medium text-[#1C1917] tabular-nums">
                        {formatCents(act.priceCents, currency)}
                      </td>
                      <td className="px-5 py-3 font-mono text-xs text-stone-700 tabular-nums">
                        {act.durationMinutes} min
                      </td>
                      <td className="px-5 py-3 font-mono text-xs text-stone-700 tabular-nums">
                        {act.maxCapacityPerSlot}
                      </td>
                      <td className="px-5 py-3 text-right">
                        <div className="inline-flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => void handleArchive(act.id)}
                            className="inline-flex cursor-pointer items-center gap-1 rounded border border-stone-200 bg-white px-2.5 py-1 text-xs font-medium text-stone-700 hover:bg-stone-50"
                          >
                            <Archive className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>Archive</span>
                          </button>
                          {canHardDelete && (
                            <button
                              type="button"
                              onClick={() => void handleHardDelete(act.id)}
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
      </div>
    </AdminLayout>
  );
}
