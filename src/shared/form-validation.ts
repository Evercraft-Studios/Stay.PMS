import { majorInputToCents } from './money.ts';

export type ValidationResult<T> =
  | { valid: true; value: T; error: null }
  | { valid: false; value: null; error: string };

export function validateIntegerInput(
  raw: string,
  options: {
    label?: string;
    required?: boolean;
    min?: number;
    max?: number;
  } = {}
): ValidationResult<number> {
  const { label = 'This field', required = true, min, max } = options;
  const trimmed = raw.trim();
  if (!trimmed) {
    if (!required) {
      return { valid: true, value: 0, error: null };
    }
    return { valid: false, value: null, error: `${label} is required` };
  }

  if (!/^[+-]?\d+$/.test(trimmed)) {
    return { valid: false, value: null, error: 'Enter a valid whole number' };
  }

  const parsed = Number(trimmed);
  if (!Number.isSafeInteger(parsed)) {
    return { valid: false, value: null, error: 'Enter a valid whole number' };
  }

  if (min !== undefined && parsed < min) {
    return {
      valid: false,
      value: null,
      error: min === 1 ? 'Must be at least 1' : `Must be at least ${min}`,
    };
  }
  if (max !== undefined && parsed > max) {
    return { valid: false, value: null, error: `Must be ${max} or less` };
  }

  return { valid: true, value: parsed, error: null };
}

export function validateDecimalInput(
  raw: string,
  options: {
    label?: string;
    required?: boolean;
    min?: number;
    max?: number;
    disallowZero?: boolean;
  } = {}
): ValidationResult<number> {
  const { label = 'This field', required = true, min, max, disallowZero = false } = options;
  const trimmed = raw.trim();
  if (!trimmed) {
    if (!required) {
      return { valid: true, value: 0, error: null };
    }
    return { valid: false, value: null, error: `${label} is required` };
  }

  if (!/^[+-]?(?:\d+\.?\d*|\.\d+)$/.test(trimmed)) {
    return { valid: false, value: null, error: 'Enter a valid number' };
  }

  const parsed = Number(trimmed);
  if (!Number.isFinite(parsed)) {
    return { valid: false, value: null, error: 'Enter a valid number' };
  }

  if (disallowZero && parsed === 0) {
    return { valid: false, value: null, error: 'Value cannot be 0' };
  }
  if (min !== undefined && parsed < min) {
    return { valid: false, value: null, error: `Must be at least ${min}` };
  }
  if (max !== undefined && parsed > max) {
    return { valid: false, value: null, error: `Must be ${max} or less` };
  }

  return { valid: true, value: parsed, error: null };
}

export function validateMoneyInput(
  raw: string,
  options: {
    label?: string;
    required?: boolean;
    minCents?: number;
    maxCents?: number;
  } = {}
): ValidationResult<number> {
  const { label = 'Amount', required = true, minCents = 0, maxCents = 100_000_000 } = options;
  const trimmed = raw.trim().replace(/,/g, '');
  if (!trimmed) {
    if (!required) {
      return { valid: true, value: 0, error: null };
    }
    return { valid: false, value: null, error: `${label} is required` };
  }

  if (!/^(?:\d+\.?\d*|\.\d+)$/.test(trimmed)) {
    return { valid: false, value: null, error: 'Enter a valid non-negative amount' };
  }

  const cents = majorInputToCents(trimmed);
  if (!Number.isSafeInteger(cents)) {
    return { valid: false, value: null, error: 'Enter a valid amount' };
  }

  if (cents < minCents) {
    if (minCents === 1) {
      return { valid: false, value: null, error: 'Must be greater than 0' };
    }
    return {
      valid: false,
      value: null,
      error: `Must be at least ${(minCents / 100).toFixed(2)}`,
    };
  }
  if (cents > maxCents) {
    return {
      valid: false,
      value: null,
      error: `Must be ${(maxCents / 100).toFixed(2)} or less`,
    };
  }

  return { valid: true, value: cents, error: null };
}

export function validateRequiredTextInput(
  raw: string,
  options: {
    label?: string;
    minLength?: number;
    maxLength?: number;
    exactLength?: number;
    pattern?: RegExp;
    patternMessage?: string;
    trim?: boolean;
  } = {}
): ValidationResult<string> {
  const {
    label = 'This field',
    minLength = 1,
    maxLength,
    exactLength,
    pattern,
    patternMessage = 'Invalid format',
    trim = true,
  } = options;
  const val = trim ? raw.trim() : raw;

  if (!val) {
    return { valid: false, value: null, error: `${label} is required` };
  }
  if (exactLength !== undefined && val.length !== exactLength) {
    return {
      valid: false,
      value: null,
      error: `Must be exactly ${exactLength} characters`,
    };
  }
  if (val.length < minLength) {
    return {
      valid: false,
      value: null,
      error: `Must be at least ${minLength} characters`,
    };
  }
  if (maxLength !== undefined && val.length > maxLength) {
    return {
      valid: false,
      value: null,
      error: `Must be ${maxLength} characters or fewer`,
    };
  }
  if (pattern && !pattern.test(val)) {
    return { valid: false, value: null, error: patternMessage };
  }

  return { valid: true, value: val, error: null };
}

export function validateEmailInput(
  raw: string,
  options: { label?: string; required?: boolean } = {}
): ValidationResult<string> {
  const { label = 'Email address', required = true } = options;
  const trimmed = raw.trim();
  if (!trimmed) {
    if (!required) {
      return { valid: true, value: '', error: null };
    }
    return { valid: false, value: null, error: `${label} is required` };
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmed)) {
    return { valid: false, value: null, error: 'Enter a valid email address' };
  }
  return { valid: true, value: trimmed, error: null };
}

export function validateExternalUrlInput(
  raw: string,
  options: { label?: string; required?: boolean } = {}
): ValidationResult<string> {
  const { label = 'URL', required = false } = options;
  const trimmed = raw.trim();
  if (!trimmed) {
    if (!required) {
      return { valid: true, value: '', error: null };
    }
    return { valid: false, value: null, error: `${label} is required` };
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return {
        valid: false,
        value: null,
        error: 'URL must start with http:// or https://',
      };
    }
    return { valid: true, value: trimmed, error: null };
  } catch {
    return {
      valid: false,
      value: null,
      error: 'Enter a valid http:// or https:// URL',
    };
  }
}

export function safeParseIntOrZero(raw: string): number {
  const trimmed = raw.trim();
  if (!/^[+-]?\d+$/.test(trimmed)) return 0;
  const parsed = Number(trimmed);
  return Number.isSafeInteger(parsed) ? parsed : 0;
}
