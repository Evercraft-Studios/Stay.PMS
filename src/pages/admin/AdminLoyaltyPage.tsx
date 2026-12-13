import { useEffect, useState, type FormEvent } from 'react';
import { ArrowDown, ArrowUp, Award, CheckCircle2, Plus, Sparkles, Trash2 } from 'lucide-react';
import { api, ApiError } from '../../lib/api.ts';
import { centsToMajorInput, formatCents, majorInputToCents } from '../../shared/money.ts';
import type { AppRoute, LoyaltyTierRecord, UserPublic } from '../../shared/types.ts';
import { AdminLayout } from '../../components/AdminLayout.tsx';

import { FieldError, fieldInputBorderClass } from '../../components/FieldError.tsx';
import {
  safeParseIntOrZero,
  validateDecimalInput,
  validateIntegerInput,
  validateMoneyInput,
  validateRequiredTextInput,
} from '../../shared/form-validation.ts';

interface AdminLoyaltyPageProps {
  token: string;
  currentUser: UserPublic;
  currentRoute: AppRoute;
  onNavigate: (route: AppRoute) => void;
  onSettingsChanged: () => void;
}

interface LoyaltyTierDraft {
  id: string;
  name: string;
  minPointsInput: string;
  badgeColor: string;
  earnMultiplierInput: string;
  benefits: string;
  sortOrder: number;
}

function tierRecordToDraft(t: LoyaltyTierRecord): LoyaltyTierDraft {
  return {
    id: t.id,
    name: t.name,
    minPointsInput: String(t.minPoints),
    badgeColor: t.badgeColor,
    earnMultiplierInput: (t.earnMultiplierBps / 100).toFixed(2),
    benefits: t.benefits,
    sortOrder: t.sortOrder,
  };
}

const SUGGESTED_STARTER_TIERS: LoyaltyTierRecord[] = [
  {
    id: 'tier-bronze',
    name: 'Bronze',
    minPoints: 0,
    badgeColor: '#8B5E3C',
    earnMultiplierBps: 100,
    benefits: 'Member rate access and digital stay summary.',
    sortOrder: 0,
  },
  {
    id: 'tier-silver',
    name: 'Silver',
    minPoints: 1000,
    badgeColor: '#64748B',
    earnMultiplierBps: 125,
    benefits: 'Priority check-in and 1.25x point accrual.',
    sortOrder: 1,
  },
  {
    id: 'tier-gold',
    name: 'Gold',
    minPoints: 5000,
    badgeColor: '#1E3A2F',
    earnMultiplierBps: 150,
    benefits: 'Complimentary late check-out when available and 1.50x point accrual.',
    sortOrder: 2,
  },
];

export function AdminLoyaltyPage({
  token,
  currentUser,
  currentRoute,
  onNavigate,
  onSettingsChanged,
}: AdminLoyaltyPageProps) {
  const [currency, setCurrency] = useState('USD');
  const [loyaltyEnabled, setLoyaltyEnabled] = useState(true);
  const [earnRateInput, setEarnRateInput] = useState('10');
  const [redeemValueInput, setRedeemValueInput] = useState(() => centsToMajorInput(1));
  const [tiers, setTiers] = useState<LoyaltyTierDraft[]>([]);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [banner, setBanner] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  function setFieldError(key: string, err: string | null) {
    setFieldErrors((prev) => {
      if (!err) {
        if (!(key in prev)) return prev;
        const copy = { ...prev };
        delete copy[key];
        return copy;
      }
      return { ...prev, [key]: err };
    });
  }

  function clearAllTierErrors() {
    setFieldErrors((prev) => {
      const next: Record<string, string> = {};
      if (prev.earnRate) next.earnRate = prev.earnRate;
      if (prev.redeemValue) next.redeemValue = prev.redeemValue;
      return next;
    });
  }

  useEffect(() => {
    let active = true;
    setLoading(true);
    api
      .getLoyaltySettings(token)
      .then((res) => {
        if (!active) return;
        setCurrency(res.currency);
        setLoyaltyEnabled(res.loyalty.loyaltyEnabled);
        setEarnRateInput(String(res.loyalty.loyaltyPointsPerDollar));
        setRedeemValueInput(centsToMajorInput(res.loyalty.loyaltyRedemptionCentsPerPoint));
        setTiers((res.loyalty.tiers ?? []).map(tierRecordToDraft));
        setFieldErrors({});
      })
      .catch((err: unknown) => {
        if (active) {
          setBanner({
            type: 'error',
            text: err instanceof ApiError ? err.message : 'Failed to load loyalty configuration',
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

  function addTier() {
    const nextSort = tiers.length;
    const prevMax = tiers.reduce((acc, t) => Math.max(acc, safeParseIntOrZero(t.minPointsInput)), 0);
    setTiers((prev) => [
      ...prev,
      {
        id: `tier-${Date.now().toString(36)}`,
        name: `Tier ${prev.length + 1}`,
        minPointsInput: String(prev.length === 0 ? 0 : prevMax + 1000),
        badgeColor: '#1E3A2F',
        earnMultiplierInput: '1.00',
        benefits: '',
        sortOrder: nextSort,
      },
    ]);
  }

  function updateTier(index: number, patch: Partial<LoyaltyTierDraft>) {
    setTiers((prev) => prev.map((t, i) => (i === index ? { ...t, ...patch } : t)));
  }

  function moveTier(index: number, direction: -1 | 1) {
    const target = index + direction;
    if (target < 0 || target >= tiers.length) return;
    clearAllTierErrors();
    setTiers((prev) => {
      const copy = [...prev];
      const [item] = copy.splice(index, 1);
      copy.splice(target, 0, item);
      return copy.map((t, idx) => ({ ...t, sortOrder: idx }));
    });
  }

  function removeTier(index: number) {
    clearAllTierErrors();
    setTiers((prev) =>
      prev.filter((_, i) => i !== index).map((t, idx) => ({ ...t, sortOrder: idx }))
    );
  }

  async function handleSave(e: FormEvent) {
    e.preventDefault();
    setBanner(null);

    const nextErrors: Record<string, string> = {};
    const earnRes = validateIntegerInput(earnRateInput, {
      label: 'Base earn rate',
      min: 0,
      max: 1000,
    });
    if (!earnRes.valid) nextErrors.earnRate = earnRes.error;

    const redeemRes = validateMoneyInput(redeemValueInput, {
      label: 'Redemption value',
      minCents: 1,
      maxCents: 1000,
    });
    if (!redeemRes.valid) nextErrors.redeemValue = redeemRes.error;

    const parsedTiers: LoyaltyTierRecord[] = [];
    tiers.forEach((t, idx) => {
      const nameRes = validateRequiredTextInput(t.name, {
        label: 'Tier name',
        minLength: 1,
        maxLength: 60,
      });
      if (!nameRes.valid) nextErrors[`tier-name-${idx}`] = nameRes.error;

      const minRes = validateIntegerInput(t.minPointsInput, {
        label: 'Minimum points',
        min: 0,
        max: 10000000,
      });
      if (!minRes.valid) nextErrors[`tier-min-${idx}`] = minRes.error;

      const multRes = validateDecimalInput(t.earnMultiplierInput, {
        label: 'Earn multiplier',
        min: 0.5,
        max: 10,
      });
      if (!multRes.valid) nextErrors[`tier-mult-${idx}`] = multRes.error;

      const colorRes = validateRequiredTextInput(t.badgeColor, {
        label: 'Badge color',
        pattern: /^#[0-9A-Fa-f]{6}$/,
        patternMessage: 'Use a 6-digit hex color (e.g. #1E3A2F)',
      });
      if (!colorRes.valid) nextErrors[`tier-color-${idx}`] = colorRes.error;

      if (nameRes.valid && minRes.valid && multRes.valid && colorRes.valid) {
        parsedTiers.push({
          id: t.id,
          name: nameRes.value,
          minPoints: minRes.value,
          badgeColor: colorRes.value,
          earnMultiplierBps: Math.round(multRes.value * 100),
          benefits: t.benefits.trim(),
          sortOrder: idx,
        });
      }
    });

    setFieldErrors(nextErrors);
    if (Object.keys(nextErrors).length > 0) {
      setBanner({
        type: 'error',
        text: 'Please correct the highlighted fields below before saving.',
      });
      return;
    }

    if (!earnRes.valid || !redeemRes.valid) return;

    setSaving(true);
    try {
      const res = await api.updateLoyaltySettings(token, {
        loyaltyEnabled,
        loyaltyPointsPerDollar: earnRes.value,
        loyaltyRedemptionCentsPerPoint: redeemRes.value,
        tiers: parsedTiers,
      });
      setEarnRateInput(String(res.loyalty.loyaltyPointsPerDollar));
      setRedeemValueInput(centsToMajorInput(res.loyalty.loyaltyRedemptionCentsPerPoint));
      setTiers(res.loyalty.tiers.map(tierRecordToDraft));
      setFieldErrors({});
      onSettingsChanged();
      setBanner({
        type: 'success',
        text: `Loyalty earning rate, redemption value, and ${res.loyalty.tiers.length} custom tier(s) saved.`,
      });
    } catch (err) {
      setBanner({
        type: 'error',
        text: err instanceof ApiError ? err.message : 'Unable to save loyalty settings',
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
      title="Guest Loyalty & Tier Rules"
      subtitle="Configure check-out point accruals, folio redemption value, and dynamic membership tiers"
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

      {loading ? (
        <div className="rounded-lg border border-stone-200 bg-white p-8 text-sm text-stone-500">
          Loading loyalty configuration...
        </div>
      ) : (
        <form
          noValidate
          onSubmit={handleSave}
          className="space-y-6 rounded-lg border border-stone-200 bg-white p-6"
        >
          <div className="flex flex-wrap items-center justify-between gap-4 border-b border-stone-200 pb-4">
            <div className="flex items-center gap-2.5">
              <Award className="h-5 w-5 text-[#8B5E3C]" aria-hidden="true" />
              <div>
                <h2 className="text-base font-semibold text-[#1C1917]">Loyalty Program Rules</h2>
                <p className="text-xs text-stone-500">
                  Points award automatically upon full check-out settlement ($0.00 balance due), scaled by tier multiplier.
                </p>
              </div>
            </div>
            <label className="inline-flex cursor-pointer items-center gap-2 text-xs font-medium">
              <input
                type="checkbox"
                checked={loyaltyEnabled}
                onChange={(e) => setLoyaltyEnabled(e.target.checked)}
                className="h-4 w-4 rounded border-stone-300"
              />
              <span>Enable Loyalty Program</span>
            </label>
          </div>

          <div className="grid grid-cols-1 gap-5 sm:grid-cols-2">
            <div>
              <label htmlFor="loy-earn" className="block text-xs font-medium text-stone-700">
                Base Points Earned per 1 {currency}
              </label>
              <input
                id="loy-earn"
                type="text"
                inputMode="numeric"
                value={earnRateInput}
                aria-invalid={Boolean(fieldErrors.earnRate)}
                aria-describedby={fieldErrors.earnRate ? 'loy-earn-error' : undefined}
                onChange={(e) => {
                  setEarnRateInput(e.target.value);
                  setFieldError('earnRate', null);
                }}
                onBlur={() => {
                  const res = validateIntegerInput(earnRateInput, {
                    label: 'Base earn rate',
                    min: 0,
                    max: 1000,
                  });
                  setFieldError('earnRate', res.valid ? null : res.error);
                }}
                className={`mt-1 block w-full rounded-md border ${fieldInputBorderClass(Boolean(fieldErrors.earnRate))} px-3 py-2 font-mono text-sm tabular-nums`}
              />
              <FieldError id="loy-earn-error" error={fieldErrors.earnRate} />
            </div>
            <div>
              <label htmlFor="loy-redeem" className="block text-xs font-medium text-stone-700">
                Redemption Value per Point ({currency})
              </label>
              <input
                id="loy-redeem"
                type="text"
                inputMode="decimal"
                value={redeemValueInput}
                aria-invalid={Boolean(fieldErrors.redeemValue)}
                aria-describedby={fieldErrors.redeemValue ? 'loy-redeem-error' : undefined}
                onChange={(e) => {
                  setRedeemValueInput(e.target.value);
                  setFieldError('redeemValue', null);
                }}
                onBlur={() => {
                  const res = validateMoneyInput(redeemValueInput, {
                    label: 'Redemption value',
                    minCents: 1,
                    maxCents: 1000,
                  });
                  setFieldError('redeemValue', res.valid ? null : res.error);
                }}
                placeholder="0.01"
                className={`mt-1 block w-full rounded-md border ${fieldInputBorderClass(Boolean(fieldErrors.redeemValue))} px-3 py-2 font-mono text-sm tabular-nums`}
              />
              <FieldError id="loy-redeem-error" error={fieldErrors.redeemValue} />
              <div className="mt-1 font-mono text-[11px] text-stone-500 tabular-nums">
                1,000 pts = {formatCents(1000 * majorInputToCents(redeemValueInput), currency)} folio credit
              </div>
            </div>
          </div>

          {/* Dynamic Custom Tiers Editor */}
          <div className="space-y-4 border-t border-stone-200 pt-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="text-sm font-semibold text-[#1C1917]">
                  Custom Membership Tiers ({tiers.length})
                </h3>
                <p className="text-xs text-stone-500">
                  Define any tier names, point thresholds, earn multipliers, badge colors, and perks.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {tiers.length === 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      clearAllTierErrors();
                      setTiers(SUGGESTED_STARTER_TIERS.map(tierRecordToDraft));
                    }}
                    className="inline-flex cursor-pointer items-center gap-1.5 rounded-md border border-stone-300 bg-stone-50 px-3 py-1.5 text-xs font-medium text-[#1C1917] hover:bg-stone-100"
                  >
                    <Sparkles className="h-3.5 w-3.5 text-[#8B5E3C]" aria-hidden="true" />
                    <span>Load Suggested Tiers (Bronze / Silver / Gold)</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={addTier}
                  className="inline-flex cursor-pointer items-center gap-1.5 rounded-md border border-stone-200 bg-white px-3 py-1.5 text-xs font-medium text-[#1C1917] hover:bg-stone-50"
                >
                  <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Add Tier</span>
                </button>
              </div>
            </div>

            {tiers.length === 0 ? (
              <div className="rounded-lg border border-dashed border-stone-300 bg-stone-50/60 p-8 text-center">
                <p className="text-xs font-medium text-stone-700">No loyalty tiers configured yet</p>
                <p className="mt-1 text-xs text-stone-500">
                  Members still earn and redeem points cleanly, or click Add Tier above to create your tier structure.
                </p>
              </div>
            ) : (
              <div className="space-y-3">
                {tiers.map((tier, idx) => {
                  const previewMinPts = validateIntegerInput(tier.minPointsInput, { min: 0 });
                  const previewMult = validateDecimalInput(tier.earnMultiplierInput, {
                    min: 0.5,
                    max: 10,
                  });
                  const nameErr = fieldErrors[`tier-name-${idx}`];
                  const minErr = fieldErrors[`tier-min-${idx}`];
                  const multErr = fieldErrors[`tier-mult-${idx}`];
                  const colorErr = fieldErrors[`tier-color-${idx}`];

                  return (
                    <div
                      key={tier.id || idx}
                      className="rounded-lg border border-stone-200 bg-stone-50/40 p-4 space-y-3"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2.5">
                          <span
                            className="inline-block h-3 w-3 rounded-sm border border-black/15"
                            style={{
                              backgroundColor: /^#[0-9A-Fa-f]{6}$/.test(tier.badgeColor.trim())
                                ? tier.badgeColor.trim()
                                : '#1E3A2F',
                            }}
                            aria-hidden="true"
                          />
                          <span className="text-xs font-semibold text-[#1C1917]">
                            {tier.name.trim() || `Tier ${idx + 1}`}
                          </span>
                          <span className="font-mono text-[11px] text-stone-500 tabular-nums">
                            {previewMinPts.valid ? previewMinPts.value.toLocaleString() : '—'}+ pts ·{' '}
                            {previewMult.valid ? `${previewMult.value.toFixed(2)}x` : '—'} earn
                          </span>
                        </div>
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            aria-label={`Move ${tier.name || `Tier ${idx + 1}`} up`}
                            disabled={idx === 0}
                            onClick={() => moveTier(idx, -1)}
                            className="cursor-pointer rounded border border-stone-200 bg-white p-1 text-stone-600 hover:bg-stone-100 disabled:opacity-40"
                          >
                            <ArrowUp className="h-3.5 w-3.5" aria-hidden="true" />
                          </button>
                          <button
                            type="button"
                            aria-label={`Move ${tier.name || `Tier ${idx + 1}`} down`}
                            disabled={idx === tiers.length - 1}
                            onClick={() => moveTier(idx, 1)}
                            className="cursor-pointer rounded border border-stone-200 bg-white p-1 text-stone-600 hover:bg-stone-100 disabled:opacity-40"
                          >
                            <ArrowDown className="h-3.5 w-3.5" aria-hidden="true" />
                          </button>
                          <button
                            type="button"
                            aria-label={`Delete ${tier.name || `Tier ${idx + 1}`}`}
                            onClick={() => removeTier(idx)}
                            className="cursor-pointer rounded border border-red-200 bg-white p-1 text-red-700 hover:bg-red-50"
                          >
                            <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                          </button>
                        </div>
                      </div>

                      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
                        <div>
                          <label
                            htmlFor={`tier-name-${idx}`}
                            className="block text-xs font-medium text-stone-700"
                          >
                            Tier Name
                          </label>
                          <input
                            id={`tier-name-${idx}`}
                            type="text"
                            maxLength={60}
                            value={tier.name}
                            aria-invalid={Boolean(nameErr)}
                            aria-describedby={nameErr ? `tier-name-${idx}-error` : undefined}
                            onChange={(e) => {
                              updateTier(idx, { name: e.target.value });
                              setFieldError(`tier-name-${idx}`, null);
                            }}
                            onBlur={() => {
                              const res = validateRequiredTextInput(tier.name, {
                                label: 'Tier name',
                                minLength: 1,
                                maxLength: 60,
                              });
                              setFieldError(`tier-name-${idx}`, res.valid ? null : res.error);
                            }}
                            className={`mt-1 block w-full rounded-md border ${fieldInputBorderClass(Boolean(nameErr))} bg-white px-3 py-1.5 text-xs`}
                          />
                          <FieldError id={`tier-name-${idx}-error`} error={nameErr} />
                        </div>

                        <div>
                          <label
                            htmlFor={`tier-min-${idx}`}
                            className="block text-xs font-medium text-stone-700"
                          >
                            Minimum Points
                          </label>
                          <input
                            id={`tier-min-${idx}`}
                            type="text"
                            inputMode="numeric"
                            value={tier.minPointsInput}
                            aria-invalid={Boolean(minErr)}
                            aria-describedby={minErr ? `tier-min-${idx}-error` : undefined}
                            onChange={(e) => {
                              updateTier(idx, { minPointsInput: e.target.value });
                              setFieldError(`tier-min-${idx}`, null);
                            }}
                            onBlur={() => {
                              const res = validateIntegerInput(tier.minPointsInput, {
                                label: 'Minimum points',
                                min: 0,
                                max: 10000000,
                              });
                              setFieldError(`tier-min-${idx}`, res.valid ? null : res.error);
                            }}
                            className={`mt-1 block w-full rounded-md border ${fieldInputBorderClass(Boolean(minErr))} bg-white px-3 py-1.5 font-mono text-xs tabular-nums`}
                          />
                          <FieldError id={`tier-min-${idx}-error`} error={minErr} />
                        </div>

                        <div>
                          <label
                            htmlFor={`tier-mult-${idx}`}
                            className="block text-xs font-medium text-stone-700"
                          >
                            Earn Multiplier (e.g. 1.25)
                          </label>
                          <input
                            id={`tier-mult-${idx}`}
                            type="text"
                            inputMode="decimal"
                            value={tier.earnMultiplierInput}
                            aria-invalid={Boolean(multErr)}
                            aria-describedby={multErr ? `tier-mult-${idx}-error` : undefined}
                            onChange={(e) => {
                              updateTier(idx, { earnMultiplierInput: e.target.value });
                              setFieldError(`tier-mult-${idx}`, null);
                            }}
                            onBlur={() => {
                              const res = validateDecimalInput(tier.earnMultiplierInput, {
                                label: 'Earn multiplier',
                                min: 0.5,
                                max: 10,
                              });
                              setFieldError(`tier-mult-${idx}`, res.valid ? null : res.error);
                            }}
                            className={`mt-1 block w-full rounded-md border ${fieldInputBorderClass(Boolean(multErr))} bg-white px-3 py-1.5 font-mono text-xs tabular-nums`}
                          />
                          <FieldError id={`tier-mult-${idx}-error`} error={multErr} />
                        </div>

                        <div>
                          <label
                            htmlFor={`tier-color-${idx}`}
                            className="block text-xs font-medium text-stone-700"
                          >
                            Badge Color
                          </label>
                          <div className="mt-1 flex items-center gap-2">
                            <input
                              id={`tier-color-${idx}`}
                              type="color"
                              value={
                                /^#[0-9A-Fa-f]{6}$/.test(tier.badgeColor.trim())
                                  ? tier.badgeColor.trim()
                                  : '#1E3A2F'
                              }
                              onChange={(e) => {
                                updateTier(idx, { badgeColor: e.target.value });
                                setFieldError(`tier-color-${idx}`, null);
                              }}
                              className="h-8 w-10 cursor-pointer rounded border border-stone-300 bg-white p-0.5"
                            />
                            <input
                              type="text"
                              aria-label={`Hex color for ${tier.name || `Tier ${idx + 1}`}`}
                              value={tier.badgeColor}
                              aria-invalid={Boolean(colorErr)}
                              aria-describedby={colorErr ? `tier-color-${idx}-error` : undefined}
                              onChange={(e) => {
                                updateTier(idx, { badgeColor: e.target.value });
                                setFieldError(`tier-color-${idx}`, null);
                              }}
                              onBlur={() => {
                                const res = validateRequiredTextInput(tier.badgeColor, {
                                  label: 'Badge color',
                                  pattern: /^#[0-9A-Fa-f]{6}$/,
                                  patternMessage: 'Use a 6-digit hex color (e.g. #1E3A2F)',
                                });
                                setFieldError(`tier-color-${idx}`, res.valid ? null : res.error);
                              }}
                              className={`block w-full rounded-md border ${fieldInputBorderClass(Boolean(colorErr))} bg-white px-2.5 py-1.5 font-mono text-xs uppercase`}
                            />
                          </div>
                          <FieldError id={`tier-color-${idx}-error`} error={colorErr} />
                        </div>

                        <div className="sm:col-span-2 lg:col-span-4">
                          <label
                            htmlFor={`tier-perk-${idx}`}
                            className="block text-xs font-medium text-stone-700"
                          >
                            Member Benefits &amp; Perks
                          </label>
                          <input
                            id={`tier-perk-${idx}`}
                            type="text"
                            maxLength={300}
                            value={tier.benefits}
                            onChange={(e) => updateTier(idx, { benefits: e.target.value })}
                            placeholder="Optional perks description shown in Loyalty Portal"
                            className="mt-1 block w-full rounded-md border border-stone-300 bg-white px-3 py-1.5 text-xs"
                          />
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          <div className="flex justify-end border-t border-stone-200 pt-4">
            <button
              type="submit"
              disabled={saving}
              className="cursor-pointer rounded-md bg-[#1C1917] px-4 py-2 text-xs font-medium text-white hover:bg-stone-800 disabled:opacity-60"
            >
              {saving ? 'Saving...' : 'Save Loyalty Configuration'}
            </button>
          </div>
        </form>
      )}
    </AdminLayout>
  );
}
