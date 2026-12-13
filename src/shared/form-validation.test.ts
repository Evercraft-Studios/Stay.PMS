import test from 'node:test';
import assert from 'node:assert/strict';
import {
  safeParseIntOrZero,
  validateDecimalInput,
  validateEmailInput,
  validateExternalUrlInput,
  validateIntegerInput,
  validateMoneyInput,
  validateRequiredTextInput,
} from './form-validation.ts';

test('validateIntegerInput rejects empty string cleanly and validates integer ranges', () => {
  const empty = validateIntegerInput('', { label: 'Duration', min: 15, max: 1440 });
  assert.equal(empty.valid, false);
  assert.equal(empty.error, 'Duration is required');

  const decimal = validateIntegerInput('12.5', { min: 0 });
  assert.equal(decimal.valid, false);
  assert.equal(decimal.error, 'Enter a valid whole number');

  const belowMin = validateIntegerInput('0', { min: 1 });
  assert.equal(belowMin.valid, false);
  assert.equal(belowMin.error, 'Must be at least 1');

  const aboveMax = validateIntegerInput('20', { min: 1, max: 16 });
  assert.equal(aboveMax.valid, false);
  assert.equal(aboveMax.error, 'Must be 16 or less');

  const okZero = validateIntegerInput('0', { min: 0, max: 16 });
  assert.equal(okZero.valid, true);
  assert.equal(okZero.value, 0);

  const okNeg = validateIntegerInput('-250', { min: -1000, max: 10000 });
  assert.equal(okNeg.valid, true);
  assert.equal(okNeg.value, -250);
});

test('validateDecimalInput allows negative/positive/trailing decimal drafts until validated and rejects empty or zero when disallowed', () => {
  assert.equal(validateDecimalInput('', { label: 'Adjustment %' }).valid, false);
  assert.equal(validateDecimalInput('-', { min: -95, max: 500 }).valid, false);
  assert.equal(
    validateDecimalInput('0', { min: -95, max: 500, disallowZero: true }).error,
    'Value cannot be 0'
  );

  // Trailing decimal like "12." parses cleanly as 12 when submitted
  const trailingDot = validateDecimalInput('12.', { min: -95, max: 500 });
  assert.equal(trailingDot.valid, true);
  assert.equal(trailingDot.value, 12);

  const neg = validateDecimalInput('-12.5', { min: -95, max: 500, disallowZero: true });
  assert.equal(neg.valid, true);
  assert.equal(neg.value, -12.5);

  const plus = validateDecimalInput('+15', { min: -95, max: 500, disallowZero: true });
  assert.equal(plus.valid, true);
  assert.equal(plus.value, 15);
});

test('validateMoneyInput rejects blank or negative amounts and converts major string to integer cents', () => {
  assert.equal(validateMoneyInput('', { minCents: 1 }).error, 'Amount is required');
  assert.equal(validateMoneyInput('0.00', { minCents: 1 }).error, 'Must be greater than 0');
  assert.equal(validateMoneyInput('-5.00', { minCents: 0 }).error, 'Enter a valid non-negative amount');
  assert.equal(validateMoneyInput('abc', { minCents: 0 }).error, 'Enter a valid non-negative amount');

  const trailing = validateMoneyInput('25.', { minCents: 100 });
  assert.equal(trailing.valid, true);
  assert.equal(trailing.value, 2500);

  const exact = validateMoneyInput('125.95', { minCents: 100 });
  assert.equal(exact.valid, true);
  assert.equal(exact.value, 12595);
});

test('validateRequiredTextInput, validateEmailInput, validateExternalUrlInput, and safeParseIntOrZero work accurately', () => {
  assert.equal(validateRequiredTextInput('   ', { label: 'Guest Name', minLength: 2 }).error, 'Guest Name is required');
  assert.equal(validateRequiredTextInput('A', { label: 'Guest Name', minLength: 2 }).error, 'Must be at least 2 characters');
  assert.equal(validateRequiredTextInput('usd', { exactLength: 3 }).valid, true);
  assert.equal(
    validateRequiredTextInput('ab12', { exactLength: 6 }).error,
    'Must be exactly 6 characters'
  );

  assert.equal(validateEmailInput('', { required: false }).valid, true);
  assert.equal(validateEmailInput('', { required: true }).valid, false);
  assert.equal(validateEmailInput('not-email').error, 'Enter a valid email address');
  assert.equal(validateEmailInput('guest@example.com').valid, true);

  assert.equal(validateExternalUrlInput('javascript:alert(1)').valid, false);
  assert.equal(validateExternalUrlInput('https://example.com/terms').valid, true);

  assert.equal(safeParseIntOrZero(''), 0);
  assert.equal(safeParseIntOrZero('abc'), 0);
  assert.equal(safeParseIntOrZero('150'), 150);
});
