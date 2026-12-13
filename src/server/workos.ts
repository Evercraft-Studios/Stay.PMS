import { WorkOS } from '@workos-inc/node';
import crypto from 'node:crypto';
import type { CryptoService } from './crypto.ts';
import type { HotelSettingsRecord } from '../shared/types.ts';

const EPHEMERAL_STATE_KEY = crypto.randomBytes(32);

function getStateSecret(): Buffer {
  const envKey = process.env.MASTER_ENCRYPTION_KEY?.trim();
  if (envKey) {
    return crypto.createHash('sha256').update(`workos-state:${envKey}`).digest();
  }
  return EPHEMERAL_STATE_KEY;
}

export function createWorkosClientFromSettings(
  settings: HotelSettingsRecord,
  cryptoSvc: CryptoService
): { workos: WorkOS; clientId: string } {
  const clientId = settings.workosClientId.trim();
  if (!clientId) {
    throw new Error('WorkOS Client ID is not configured in Admin Settings.');
  }
  if (!settings.workosApiKeyEnc) {
    throw new Error('WorkOS API Key is not configured in Admin Settings.');
  }
  const decryptedKey = cryptoSvc.decrypt(settings.workosApiKeyEnc);
  const apiKey = decryptedKey?.trim() ?? '';
  if (!apiKey) {
    throw new Error('WorkOS API Key could not be decrypted.');
  }
  return {
    workos: new WorkOS(apiKey),
    clientId,
  };
}

export async function testWorkosConnection(
  settings: HotelSettingsRecord,
  cryptoSvc: CryptoService
): Promise<{ ok: boolean; message: string }> {
  const { workos, clientId } = createWorkosClientFromSettings(settings, cryptoSvc);
  // Dynamically exercise the instantiated WorkOS SDK against User Management API
  const page = await workos.userManagement.listUsers({ limit: 1 });
  return {
    ok: true,
    message: `WorkOS connection verified for client ${clientId} (${page.data.length} user record(s) sampled).`,
  };
}

function getCookieSecret(): Buffer {
  const envKey = process.env.MASTER_ENCRYPTION_KEY?.trim();
  if (envKey) {
    return crypto.createHash('sha256').update(`loyalty-cookie:${envKey}`).digest();
  }
  return EPHEMERAL_STATE_KEY;
}

export function signLoyaltySessionCookie(rawToken: string): string {
  const sig = crypto
    .createHmac('sha256', getCookieSecret())
    .update(rawToken)
    .digest('base64url');
  return `${rawToken}.${sig}`;
}

export function verifyLoyaltySessionCookie(cookieValue: string | undefined): string | null {
  if (!cookieValue) return null;
  const dotIdx = cookieValue.lastIndexOf('.');
  if (dotIdx <= 0) return null;
  const rawToken = cookieValue.slice(0, dotIdx);
  const sig = cookieValue.slice(dotIdx + 1);
  if (!rawToken || !sig) return null;
  const expectedSig = crypto
    .createHmac('sha256', getCookieSecret())
    .update(rawToken)
    .digest('base64url');
  const a = Buffer.from(sig);
  const b = Buffer.from(expectedSig);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    return null;
  }
  return rawToken;
}

export function parseCookieHeader(cookieHeader: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!cookieHeader) return out;
  for (const part of cookieHeader.split(';')) {
    const eqIdx = part.indexOf('=');
    if (eqIdx <= 0) continue;
    const key = part.slice(0, eqIdx).trim();
    const val = part.slice(eqIdx + 1).trim();
    if (!key) continue;
    try {
      out[key] = decodeURIComponent(val);
    } catch {
      out[key] = val;
    }
  }
  return out;
}

export function signWorkosState(): string {
  const payload = `${Date.now()}:${crypto.randomBytes(12).toString('hex')}`;
  const sig = crypto
    .createHmac('sha256', getStateSecret())
    .update(payload)
    .digest('base64url');
  return `${Buffer.from(payload).toString('base64url')}.${sig}`;
}

export function verifyWorkosState(state: string): boolean {
  const parts = state.split('.');
  if (parts.length !== 2) return false;
  const [encodedPayload, sig] = parts;
  let payload: string;
  try {
    payload = Buffer.from(encodedPayload, 'base64url').toString('utf8');
  } catch {
    return false;
  }
  const expectedSig = crypto
    .createHmac('sha256', getStateSecret())
    .update(payload)
    .digest('base64url');

  const a = Buffer.from(sig);
  const b = Buffer.from(expectedSig);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    return false;
  }

  const tsStr = payload.split(':')[0];
  const issuedAt = Number(tsStr);
  if (!Number.isFinite(issuedAt)) return false;
  // Valid for 15 minutes
  return Date.now() - issuedAt <= 15 * 60 * 1000 && issuedAt <= Date.now() + 60_000;
}

export function buildWorkosAuthKitUrl(params: {
  settings: HotelSettingsRecord;
  cryptoSvc: CryptoService;
  fallbackRedirectUri: string;
}): { authorizationUrl: string; state: string } {
  const { workos, clientId } = createWorkosClientFromSettings(params.settings, params.cryptoSvc);
  const redirectUri = params.settings.workosRedirectUri.trim() || params.fallbackRedirectUri;
  const state = signWorkosState();

  const authorizationUrl = workos.userManagement.getAuthorizationUrl({
    provider: 'authkit',
    clientId,
    redirectUri,
    state,
  });

  return { authorizationUrl, state };
}

export async function authenticateWorkosCode(params: {
  settings: HotelSettingsRecord;
  cryptoSvc: CryptoService;
  code: string;
}): Promise<{ email: string; fullName: string }> {
  const { workos, clientId } = createWorkosClientFromSettings(params.settings, params.cryptoSvc);
  const authResponse = await workos.userManagement.authenticateWithCode({
    clientId,
    code: params.code,
  });
  const u = authResponse.user;
  const fullName = [u.firstName, u.lastName].filter(Boolean).join(' ').trim() || u.email;
  return {
    email: u.email.trim().toLowerCase(),
    fullName,
  };
}
