import crypto from 'node:crypto';
import type { CryptoService } from './crypto.ts';
import type { HotelSettingsRecord } from '../shared/types.ts';

const EPHEMERAL_OIDC_STATE_KEY = crypto.randomBytes(32);

function getOidcStateSecret(): Buffer {
  const envKey = process.env.MASTER_ENCRYPTION_KEY?.trim();
  if (envKey) {
    return crypto.createHash('sha256').update(`oidc-state:${envKey}`).digest();
  }
  return EPHEMERAL_OIDC_STATE_KEY;
}

interface OidcDiscoveryDoc {
  authorization_endpoint: string;
  token_endpoint: string;
  userinfo_endpoint?: string;
}

function isPrivateOrReservedIp(hostname: string): boolean {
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

  // IPv4 literal check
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

  // IPv6 private/link-local/mapped-v4 prefixes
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

export function assertSafeOidcUrl(rawUrl: string): URL {
  const parsed = new URL(rawUrl);
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new Error('OIDC URL must use http or https protocol.');
  }
  const host = parsed.hostname.replace(/^\[|\]$/g, '').toLowerCase();
  // Always block cloud instance metadata endpoints
  if (
    host === '169.254.169.254' ||
    host.startsWith('169.254.') ||
    host === 'metadata.google.internal' ||
    host === 'metadata' ||
    host === 'fd00:ec2::254'
  ) {
    throw new Error('Blocked unsafe OIDC metadata host.');
  }
  // In production, block private/loopback SSRF targets unless operator explicitly opts in
  if (
    process.env.NODE_ENV === 'production' &&
    process.env.ALLOW_PRIVATE_OIDC !== 'true' &&
    isPrivateOrReservedIp(host)
  ) {
    throw new Error(
      'Blocked private or loopback OIDC host in production. Set ALLOW_PRIVATE_OIDC=true only for trusted internal IdPs.'
    );
  }
  return parsed;
}

async function discoverOidcMetadata(issuerUrl: string): Promise<OidcDiscoveryDoc> {
  const cleanIssuer = issuerUrl.trim().replace(/\/+$/, '');
  const discoveryUrl = `${cleanIssuer}/.well-known/openid-configuration`;
  assertSafeOidcUrl(discoveryUrl);

  const res = await fetch(discoveryUrl, {
    headers: { Accept: 'application/json' },
    signal: AbortSignal.timeout(8000),
  });
  if (!res.ok) {
    throw new Error(`OIDC discovery failed (${res.status}) at ${discoveryUrl}`);
  }
  const doc = (await res.json()) as Partial<OidcDiscoveryDoc>;
  if (!doc.authorization_endpoint || !doc.token_endpoint) {
    throw new Error('OIDC discovery metadata missing authorization_endpoint or token_endpoint.');
  }
  assertSafeOidcUrl(doc.authorization_endpoint);
  assertSafeOidcUrl(doc.token_endpoint);
  if (doc.userinfo_endpoint) {
    assertSafeOidcUrl(doc.userinfo_endpoint);
  }
  return {
    authorization_endpoint: doc.authorization_endpoint,
    token_endpoint: doc.token_endpoint,
    userinfo_endpoint: doc.userinfo_endpoint,
  };
}

interface OidcStatePayload {
  ts: number;
  cv: string;
  nonce: string;
}

function signOidcState(payload: OidcStatePayload): string {
  const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto
    .createHmac('sha256', getOidcStateSecret())
    .update(encoded)
    .digest('base64url');
  return `${encoded}.${sig}`;
}

export function verifyAndDecodeOidcState(state: string): OidcStatePayload | null {
  const parts = state.split('.');
  if (parts.length !== 2) return null;
  const [encoded, sig] = parts;
  const expectedSig = crypto
    .createHmac('sha256', getOidcStateSecret())
    .update(encoded)
    .digest('base64url');
  const a = Buffer.from(sig);
  const b = Buffer.from(expectedSig);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    return null;
  }
  try {
    const parsed = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as OidcStatePayload;
    if (
      typeof parsed.ts !== 'number' ||
      typeof parsed.cv !== 'string' ||
      typeof parsed.nonce !== 'string'
    ) {
      return null;
    }
    const ageMs = Date.now() - parsed.ts;
    if (ageMs > 15 * 60 * 1000 || parsed.ts > Date.now() + 60_000) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export async function buildOidcAuthorizeUrl(params: {
  settings: HotelSettingsRecord;
  redirectUri: string;
}): Promise<{ authorizationUrl: string }> {
  const { settings, redirectUri } = params;
  if (!settings.oidcEnabled || !settings.oidcIssuerUrl.trim() || !settings.oidcClientId.trim()) {
    throw new Error('SSO not configured by Administrator.');
  }

  const discovery = await discoverOidcMetadata(settings.oidcIssuerUrl);
  const codeVerifier = crypto.randomBytes(32).toString('base64url');
  const codeChallenge = crypto.createHash('sha256').update(codeVerifier).digest('base64url');
  const nonce = crypto.randomBytes(12).toString('hex');
  const state = signOidcState({ ts: Date.now(), cv: codeVerifier, nonce });

  const url = new URL(discovery.authorization_endpoint);
  url.searchParams.set('response_type', 'code');
  url.searchParams.set('client_id', settings.oidcClientId.trim());
  url.searchParams.set('redirect_uri', redirectUri);
  url.searchParams.set('scope', 'openid profile email');
  url.searchParams.set('state', state);
  url.searchParams.set('nonce', nonce);
  url.searchParams.set('code_challenge', codeChallenge);
  url.searchParams.set('code_challenge_method', 'S256');

  return { authorizationUrl: url.toString() };
}

interface OidcClaims {
  email?: unknown;
  email_verified?: unknown;
  name?: unknown;
  given_name?: unknown;
  family_name?: unknown;
}

function decodeIdTokenClaims(idToken: string): OidcClaims | null {
  const parts = idToken.split('.');
  if (parts.length !== 3) return null;
  try {
    return JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8')) as OidcClaims;
  } catch {
    return null;
  }
}

function extractNameFromClaims(claims: OidcClaims | null, fallbackEmail: string): string {
  if (claims) {
    if (typeof claims.name === 'string' && claims.name.trim()) {
      return claims.name.trim();
    }
    const combined = [claims.given_name, claims.family_name]
      .filter((v): v is string => typeof v === 'string' && v.trim().length > 0)
      .join(' ')
      .trim();
    if (combined) return combined;
  }
  const localPart = fallbackEmail.split('@')[0] || 'Staff Member';
  return localPart;
}

export async function exchangeOidcCodeForUser(params: {
  settings: HotelSettingsRecord;
  cryptoSvc: CryptoService;
  code: string;
  state: string;
  redirectUri: string;
}): Promise<{ email: string; fullName: string }> {
  const { settings, cryptoSvc, code, state, redirectUri } = params;
  if (!settings.oidcEnabled || !settings.oidcIssuerUrl.trim() || !settings.oidcClientId.trim()) {
    throw new Error('SSO not configured by Administrator.');
  }

  const decodedState = verifyAndDecodeOidcState(state);
  if (!decodedState) {
    throw new Error('Invalid or expired OIDC state parameter.');
  }

  const discovery = await discoverOidcMetadata(settings.oidcIssuerUrl);
  const body = new URLSearchParams({
    grant_type: 'authorization_code',
    code,
    redirect_uri: redirectUri,
    client_id: settings.oidcClientId.trim(),
    code_verifier: decodedState.cv,
  });

  if (settings.oidcClientSecretEnc) {
    const clientSecret = cryptoSvc.decrypt(settings.oidcClientSecretEnc);
    if (clientSecret) {
      body.set('client_secret', clientSecret);
    }
  }

  const tokenRes = await fetch(discovery.token_endpoint, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
      Accept: 'application/json',
    },
    body: body.toString(),
    signal: AbortSignal.timeout(8000),
  });

  if (!tokenRes.ok) {
    throw new Error(`OIDC token exchange failed (${tokenRes.status}).`);
  }

  const tokens = (await tokenRes.json()) as {
    access_token?: string;
    id_token?: string;
  };

  let userinfoClaims: OidcClaims | null = null;
  if (tokens.access_token && discovery.userinfo_endpoint) {
    const uiRes = await fetch(discovery.userinfo_endpoint, {
      headers: {
        Authorization: `Bearer ${tokens.access_token}`,
        Accept: 'application/json',
      },
      signal: AbortSignal.timeout(8000),
    });
    if (uiRes.ok) {
      userinfoClaims = (await uiRes.json()) as OidcClaims;
    }
  }

  const idClaims = tokens.id_token ? decodeIdTokenClaims(tokens.id_token) : null;
  const primaryClaims = userinfoClaims?.email ? userinfoClaims : idClaims;

  if (!primaryClaims || typeof primaryClaims.email !== 'string' || !primaryClaims.email.trim()) {
    throw new Error('OIDC identity provider did not return an email address.');
  }

  // Enforce verified email claim check when provided
  if (
    userinfoClaims?.email_verified === false ||
    userinfoClaims?.email_verified === 'false' ||
    idClaims?.email_verified === false ||
    idClaims?.email_verified === 'false'
  ) {
    throw new Error('OIDC identity provider reports that this email address is not verified.');
  }

  const email = primaryClaims.email.trim().toLowerCase();
  const fullName =
    extractNameFromClaims(userinfoClaims, '') ||
    extractNameFromClaims(idClaims, email) ||
    email;

  return { email, fullName };
}
