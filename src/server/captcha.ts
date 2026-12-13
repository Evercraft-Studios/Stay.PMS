import crypto from 'node:crypto';
import { createChallenge, verifySolution, type Challenge, type Solution } from 'altcha-lib';
import { deriveKey as shaDeriveKey } from 'altcha-lib/algorithms/sha';
import {
  generateChallenge as capGenerateChallenge,
  validateChallenge as capValidateChallenge,
  type ChallengeResult as CapChallengeResult,
  type ValidateChallengeBody as CapValidateChallengeBody,
} from 'capjs-core';
import {
  CaptchaProvider,
  type CaptchaActionKey,
  type HotelSettingsRecord,
  type PublicCaptchaConfig,
} from '../shared/types.ts';
import type { CryptoService } from './crypto.ts';
import type { IPmsRepository } from './db/interface.ts';

export interface CaptchaReplayStore {
  tryConsumeCaptchaChallenge(
    challengeHash: string,
    expiresAtIso: string,
    nowIso: string
  ): Promise<boolean>;
  storeCapToken(tokenKey: string, expiresAtIso: string, nowIso: string): Promise<void>;
  tryConsumeCapToken(tokenKey: string, nowIso: string): Promise<boolean>;
}

export interface CaptchaVerificationResult {
  ok: boolean;
  error?: string;
  score?: number;
}

export interface VerifyCaptchaParams {
  settings: HotelSettingsRecord;
  cryptoSvc: CryptoService;
  replayStore: CaptchaReplayStore;
  action?: CaptchaActionKey;
  token: string | undefined | null;
  remoteIp?: string;
  bypassActionCheck?: boolean;
  altchaHmacKeyOverride?: string;
  capHmacKeyOverride?: string;
  fetchImpl?: typeof fetch;
}

const VALID_ACTIONS: readonly CaptchaActionKey[] = [
  'guestStayLogin',
  'loyaltyStayLink',
  'activityBooking',
  'guestPayment',
  'onlineRoomBooking',
  'onlineRoomSearch',
];

export function isValidCaptchaAction(value: string): value is CaptchaActionKey {
  return (VALID_ACTIONS as readonly string[]).includes(value);
}

export function normalizeCapEndpoint(raw: string): string {
  const base = raw.trim().replace(/\/+$/, '');
  return base ? `${base}/` : '';
}

function isPrivateOrReservedIpHost(hostname: string): boolean {
  const host = hostname.replace(/^\[|\]$/g, '').toLowerCase();
  if (
    host === 'localhost' ||
    host === '0.0.0.0' ||
    host === '::' ||
    host === '::1' ||
    host.endsWith('.local') ||
    host.endsWith('.internal')
  ) {
    return true;
  }

  const ipv4Parts = host.split('.');
  if (ipv4Parts.length === 4 && ipv4Parts.every((p) => /^\d{1,3}$/.test(p))) {
    const [a, b] = ipv4Parts.map((n) => Number(n));
    if (
      a === 0 ||
      a === 10 ||
      a === 127 ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 100 && b >= 64 && b <= 127)
    ) {
      return true;
    }
  }

  if (
    host.startsWith('fe80:') ||
    host.startsWith('fc') ||
    host.startsWith('fd') ||
    host.startsWith('::ffff:127.') ||
    host.startsWith('::ffff:10.') ||
    host.startsWith('::ffff:169.254.') ||
    host.startsWith('::ffff:192.168.')
  ) {
    return true;
  }

  return false;
}

export function assertSafeCapEndpointUrl(rawUrl: string): URL {
  const parsed = new URL(rawUrl.trim());
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new Error('Cap endpoint URL must use http or https protocol.');
  }
  const host = parsed.hostname.replace(/^\[|\]$/g, '').toLowerCase();
  if (
    host === '169.254.169.254' ||
    host.startsWith('169.254.') ||
    host === 'metadata.google.internal' ||
    host === 'metadata' ||
    host === 'fd00:ec2::254'
  ) {
    throw new Error('Blocked unsafe Cap metadata host.');
  }
  if (
    process.env.NODE_ENV === 'production' &&
    process.env.ALLOW_PRIVATE_CAP !== 'true' &&
    isPrivateOrReservedIpHost(host)
  ) {
    throw new Error(
      'Blocked private or loopback Cap host in production. Set ALLOW_PRIVATE_CAP=true only for trusted internal capd instances.'
    );
  }
  return parsed;
}

export function getPublicCaptchaConfigForAction(
  settings: HotelSettingsRecord,
  action: CaptchaActionKey
): PublicCaptchaConfig {
  const provider = settings.captchaProvider;
  const required =
    provider !== CaptchaProvider.NONE && Boolean(settings.captchaActions?.[action]);

  if (!required) {
    return {
      action,
      required: false,
      provider,
    };
  }

  if (provider === CaptchaProvider.ALTCHA) {
    return {
      action,
      required: true,
      provider,
      challengeUrl: '/api/public/captcha/altcha-challenge',
    };
  }

  if (provider === CaptchaProvider.CAP_EMBEDDED) {
    return {
      action,
      required: true,
      provider,
      capEndpoint: '/api/public/captcha/cap/',
    };
  }

  if (provider === CaptchaProvider.CAP_STANDALONE) {
    return {
      action,
      required: true,
      provider,
      siteKey: settings.captchaSiteKey,
      capEndpoint: normalizeCapEndpoint(settings.captchaCapEndpoint),
    };
  }

  return {
    action,
    required: true,
    provider,
    siteKey: settings.captchaSiteKey,
  };
}

export async function getOrCreateAltchaHmacKey(
  repo: Pick<IPmsRepository, 'ensureAltchaHmacKeyEnc'>,
  cryptoSvc: CryptoService
): Promise<string> {
  const encrypted = await repo.ensureAltchaHmacKeyEnc(() =>
    cryptoSvc.encrypt(crypto.randomBytes(32).toString('hex'))
  );
  const decrypted = cryptoSvc.decrypt(encrypted);
  if (decrypted && decrypted.length >= 16) {
    return decrypted;
  }
  throw new Error('Failed to decrypt server ALTCHA HMAC key');
}

export async function getOrCreateCapHmacKey(
  repo: Pick<IPmsRepository, 'ensureCapHmacKeyEnc'>,
  cryptoSvc: CryptoService
): Promise<string> {
  const encrypted = await repo.ensureCapHmacKeyEnc(() =>
    cryptoSvc.encrypt(crypto.randomBytes(32).toString('hex'))
  );
  const decrypted = cryptoSvc.decrypt(encrypted);
  if (decrypted && decrypted.length >= 16) {
    return decrypted;
  }
  throw new Error('Failed to decrypt server Cap HMAC key');
}

export async function createSelfHostedAltchaChallenge(params: {
  hmacKey: string;
  ttlSeconds?: number;
  keyPrefix?: string;
}): Promise<Challenge> {
  const ttl = Math.max(30, Math.min(900, params.ttlSeconds ?? 300));
  const expiresAt = Math.floor(Date.now() / 1000) + ttl;
  return createChallenge({
    algorithm: 'SHA-256',
    cost: 2,
    keyLength: 32,
    keyPrefix: params.keyPrefix ?? '000',
    expiresAt,
    hmacSignatureSecret: params.hmacKey,
    deriveKey: shaDeriveKey,
  });
}

interface DecodedAltchaPayload {
  challenge: Challenge;
  solution: Solution;
}

function decodeAltchaPayload(rawToken: string): DecodedAltchaPayload | null {
  try {
    const trimmed = rawToken.trim();
    const jsonStr = trimmed.startsWith('{')
      ? trimmed
      : Buffer.from(trimmed, 'base64').toString('utf8');
    const parsed = JSON.parse(jsonStr) as Partial<DecodedAltchaPayload>;
    if (
      !parsed ||
      typeof parsed !== 'object' ||
      !parsed.challenge ||
      typeof parsed.challenge !== 'object' ||
      !parsed.challenge.parameters ||
      typeof parsed.challenge.parameters !== 'object' ||
      typeof parsed.challenge.signature !== 'string' ||
      !parsed.solution ||
      typeof parsed.solution !== 'object'
    ) {
      return null;
    }
    return parsed as DecodedAltchaPayload;
  } catch {
    return null;
  }
}

async function verifyAltchaToken(params: {
  token: string;
  hmacKey: string;
  replayStore: CaptchaReplayStore;
}): Promise<CaptchaVerificationResult> {
  const decoded = decodeAltchaPayload(params.token);
  if (!decoded) {
    return { ok: false, error: 'Malformed CAPTCHA verification payload.' };
  }

  const chParams = decoded.challenge.parameters;
  if (chParams.algorithm !== 'SHA-256') {
    return { ok: false, error: 'Unsupported CAPTCHA challenge algorithm.' };
  }
  if (typeof chParams.expiresAt !== 'number' || !Number.isFinite(chParams.expiresAt)) {
    return { ok: false, error: 'CAPTCHA challenge is missing an expiration timestamp.' };
  }

  const verification = await verifySolution({
    challenge: decoded.challenge,
    solution: decoded.solution,
    deriveKey: shaDeriveKey,
    hmacSignatureSecret: params.hmacKey,
  });

  if (verification.expired) {
    return { ok: false, error: 'CAPTCHA challenge expired. Please try again.' };
  }
  if (!verification.verified || verification.invalidSignature || verification.invalidSolution) {
    return { ok: false, error: 'CAPTCHA solution could not be verified.' };
  }

  const challengeHash = crypto
    .createHash('sha256')
    .update(`${chParams.nonce}:${decoded.challenge.signature ?? ''}`)
    .digest('hex');
  const expiresAtIso = new Date((chParams.expiresAt + 60) * 1000).toISOString();
  const consumed = await params.replayStore.tryConsumeCaptchaChallenge(
    challengeHash,
    expiresAtIso,
    new Date().toISOString()
  );

  if (!consumed) {
    return {
      ok: false,
      error: 'CAPTCHA challenge has already been used. Please complete a new verification.',
    };
  }

  return { ok: true };
}

export async function createEmbeddedCapChallenge(secret: string): Promise<CapChallengeResult> {
  return capGenerateChallenge(secret, {
    instrumentation: true,
  });
}

export type EmbeddedCapRedeemResponse =
  | { success: true; token: string; expires: number }
  | { success: false; reason: string; error: string };

export async function redeemEmbeddedCapChallenge(params: {
  secret: string;
  body: CapValidateChallengeBody;
  replayStore: CaptchaReplayStore;
}): Promise<EmbeddedCapRedeemResponse> {
  const result = await capValidateChallenge(params.secret, params.body, {
    consumeNonce: async (sigHex, ttlMs) => {
      const nowIso = new Date().toISOString();
      const expiresAtIso = new Date(Date.now() + Math.max(1000, ttlMs)).toISOString();
      return params.replayStore.tryConsumeCaptchaChallenge(
        `cap:nonce:${sigHex}`,
        expiresAtIso,
        nowIso
      );
    },
  });

  if (!result.success) {
    return {
      success: false,
      reason: result.reason,
      error: result.error || `Challenge validation failed (${result.reason}).`,
    };
  }

  if (!result.tokenKey) {
    return {
      success: false,
      reason: 'token_store_error',
      error: 'Cap verification succeeded without a trackable tokenKey.',
    };
  }

  const nowIso = new Date().toISOString();
  const expiresAtIso = new Date(result.expires).toISOString();
  await params.replayStore.storeCapToken(result.tokenKey, expiresAtIso, nowIso);

  return {
    success: true,
    token: result.token,
    expires: result.expires,
  };
}

async function verifyEmbeddedCapToken(params: {
  token: string;
  replayStore: CaptchaReplayStore;
}): Promise<CaptchaVerificationResult> {
  const parts = params.token.split(':');
  if (parts.length !== 2) {
    return { ok: false, error: 'Malformed Cap verification token.' };
  }
  const [id, verToken] = parts;
  if (!/^[0-9a-f]{8,64}$/i.test(id) || !/^[0-9a-f]{16,128}$/i.test(verToken)) {
    return { ok: false, error: 'Malformed Cap verification token.' };
  }

  const tokenHash = crypto.createHash('sha256').update(verToken).digest('hex');
  const tokenKey = `${id}:${tokenHash}`;
  const consumed = await params.replayStore.tryConsumeCapToken(
    tokenKey,
    new Date().toISOString()
  );

  if (!consumed) {
    return {
      ok: false,
      error:
        'CAPTCHA verification token is invalid, expired, or has already been used. Please complete a new verification.',
    };
  }

  return { ok: true };
}

async function verifyStandaloneCapToken(params: {
  capEndpoint: string;
  secretKey: string;
  token: string;
  replayStore: CaptchaReplayStore;
  fetchImpl: typeof fetch;
}): Promise<CaptchaVerificationResult> {
  const trimmedEndpoint = params.capEndpoint.trim().replace(/\/+$/, '');
  if (!trimmedEndpoint) {
    return { ok: false, error: 'Cap Instance Endpoint is not configured.' };
  }

  let siteVerifyUrl: string;
  try {
    assertSafeCapEndpointUrl(trimmedEndpoint);
    siteVerifyUrl = `${trimmedEndpoint}/siteverify`;
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Invalid Cap Instance Endpoint URL.',
    };
  }

  let res: globalThis.Response;
  try {
    res = await params.fetchImpl(siteVerifyUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        secret: params.secretKey,
        response: params.token,
      }),
      signal: AbortSignal.timeout(8000),
    });
  } catch (err) {
    return {
      ok: false,
      error:
        err instanceof Error
          ? `Unable to reach Cap verification server: ${err.message}`
          : 'Unable to reach Cap verification server.',
    };
  }

  if (!res.ok) {
    return {
      ok: false,
      error: `Cap verification server returned HTTP ${res.status}.`,
    };
  }

  let data: { success?: boolean; error?: string };
  try {
    data = (await res.json()) as typeof data;
  } catch {
    return { ok: false, error: 'Invalid JSON response from Cap verification server.' };
  }

  if (data.success !== true) {
    return {
      ok: false,
      error: data.error
        ? `Cap verification failed (${data.error}).`
        : 'Cap verification failed. Please retry.',
    };
  }

  const tokenHash = crypto.createHash('sha256').update(params.token).digest('hex');
  const nowIso = new Date().toISOString();
  const expiresAtIso = new Date(Date.now() + 25 * 60 * 1000).toISOString();
  const consumed = await params.replayStore.tryConsumeCaptchaChallenge(
    `cap:standalone:${tokenHash}`,
    expiresAtIso,
    nowIso
  );
  if (!consumed) {
    return {
      ok: false,
      error: 'CAPTCHA token has already been used. Please complete a new verification.',
    };
  }

  return { ok: true };
}

async function verifyExternalProviderToken(params: {
  provider: CaptchaProvider;
  secretKey: string;
  siteKey: string;
  token: string;
  remoteIp?: string;
  minScore: number;
  fetchImpl: typeof fetch;
}): Promise<CaptchaVerificationResult> {
  let endpoint = '';
  const form = new URLSearchParams({
    secret: params.secretKey,
    response: params.token,
  });
  if (params.remoteIp) {
    form.set('remoteip', params.remoteIp);
  }

  switch (params.provider) {
    case CaptchaProvider.CLOUDFLARE_TURNSTILE:
      endpoint = 'https://challenges.cloudflare.com/turnstile/v0/siteverify';
      break;
    case CaptchaProvider.GOOGLE_RECAPTCHA_V2:
    case CaptchaProvider.GOOGLE_RECAPTCHA_V3:
      endpoint = 'https://www.google.com/recaptcha/api/siteverify';
      break;
    case CaptchaProvider.HCAPTCHA:
      endpoint = 'https://api.hcaptcha.com/siteverify';
      if (params.siteKey) form.set('sitekey', params.siteKey);
      break;
    default:
      return { ok: false, error: 'Unsupported CAPTCHA provider.' };
  }

  let res: globalThis.Response;
  try {
    res = await params.fetchImpl(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: form.toString(),
      signal: AbortSignal.timeout(8000),
    });
  } catch (err) {
    return {
      ok: false,
      error:
        err instanceof Error
          ? `Unable to reach CAPTCHA verification service: ${err.message}`
          : 'Unable to reach CAPTCHA verification service.',
    };
  }

  if (!res.ok) {
    return {
      ok: false,
      error: `CAPTCHA verification service returned HTTP ${res.status}.`,
    };
  }

  let data: {
    success?: boolean;
    score?: number;
    'error-codes'?: string[];
  };
  try {
    data = (await res.json()) as typeof data;
  } catch {
    return { ok: false, error: 'Invalid response from CAPTCHA verification service.' };
  }

  if (data.success !== true) {
    const codes = Array.isArray(data['error-codes']) ? data['error-codes'].join(', ') : '';
    return {
      ok: false,
      error: codes
        ? `CAPTCHA verification failed (${codes}).`
        : 'CAPTCHA verification failed. Please retry.',
    };
  }

  if (params.provider === CaptchaProvider.GOOGLE_RECAPTCHA_V3) {
    const score = typeof data.score === 'number' ? data.score : null;
    if (score === null || score < params.minScore) {
      return {
        ok: false,
        score: score ?? undefined,
        error: `Verification score did not meet the required threshold (${params.minScore}).`,
      };
    }
    return { ok: true, score };
  }

  return { ok: true };
}

export async function verifyCaptchaToken(
  params: VerifyCaptchaParams
): Promise<CaptchaVerificationResult> {
  const { settings, cryptoSvc, replayStore, action, token, remoteIp, bypassActionCheck } = params;
  const provider = settings.captchaProvider;

  if (provider === CaptchaProvider.NONE) {
    if (bypassActionCheck) {
      return { ok: false, error: 'CAPTCHA provider is currently disabled (NONE).' };
    }
    return { ok: true };
  }

  if (!bypassActionCheck) {
    if (!action || !settings.captchaActions?.[action]) {
      return { ok: true };
    }
  }

  const trimmedToken = typeof token === 'string' ? token.trim() : '';
  if (!trimmedToken) {
    return {
      ok: false,
      error: 'Please complete the human verification challenge before continuing.',
    };
  }

  if (provider === CaptchaProvider.ALTCHA) {
    const hmacKey =
      params.altchaHmacKeyOverride ??
      (settings.captchaAltchaHmacKeyEnc ? cryptoSvc.decrypt(settings.captchaAltchaHmacKeyEnc) : null);
    if (!hmacKey) {
      return { ok: false, error: 'Server ALTCHA verification key is not initialized.' };
    }
    return verifyAltchaToken({
      token: trimmedToken,
      hmacKey,
      replayStore,
    });
  }

  if (provider === CaptchaProvider.CAP_EMBEDDED) {
    return verifyEmbeddedCapToken({
      token: trimmedToken,
      replayStore,
    });
  }

  const secretKey = settings.captchaSecretKeyEnc
    ? cryptoSvc.decrypt(settings.captchaSecretKeyEnc)
    : null;
  if (!secretKey) {
    return {
      ok: false,
      error: 'CAPTCHA Secret Key is not configured or cannot be decrypted on the server.',
    };
  }

  if (provider === CaptchaProvider.CAP_STANDALONE) {
    return verifyStandaloneCapToken({
      capEndpoint: settings.captchaCapEndpoint,
      secretKey,
      token: trimmedToken,
      replayStore,
      fetchImpl: params.fetchImpl ?? fetch,
    });
  }

  return verifyExternalProviderToken({
    provider,
    secretKey,
    siteKey: settings.captchaSiteKey,
    token: trimmedToken,
    remoteIp,
    minScore: settings.captchaRecaptchaMinScore ?? 0.5,
    fetchImpl: params.fetchImpl ?? fetch,
  });
}
