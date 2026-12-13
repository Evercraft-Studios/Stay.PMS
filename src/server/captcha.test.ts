import test from 'node:test';
import assert from 'node:assert/strict';
import { solveChallenge } from 'altcha-lib';
import { deriveKey as shaDeriveKey } from 'altcha-lib/algorithms/sha';
import {
  generateChallenge as capGenerateChallenge,
  hashwxHash,
  hashwxReady,
  hashwxSeed,
  hashwxTarget,
  type Format2ChallengeResult,
} from 'capjs-core';
import { createCryptoService } from './crypto.ts';
import {
  createEmbeddedCapChallenge,
  createSelfHostedAltchaChallenge,
  getPublicCaptchaConfigForAction,
  redeemEmbeddedCapChallenge,
  verifyCaptchaToken,
  type CaptchaReplayStore,
} from './captcha.ts';
import {
  AirwallexEnvironment,
  CaptchaProvider,
  GuestAuthMode,
  LegalPolicyMode,
  OnlinePaymentLimitScope,
  PaymentGatewayProvider,
  UserRole,
  type HotelSettingsRecord,
} from '../shared/types.ts';

const TEST_MASTER_KEY = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';

function createMemoryReplayStore(): CaptchaReplayStore {
  const used = new Map<string, string>();
  const capTokens = new Map<string, string>();
  return {
    async tryConsumeCaptchaChallenge(challengeHash, expiresAtIso, nowIso) {
      for (const [k, exp] of used.entries()) {
        if (exp <= nowIso) used.delete(k);
      }
      if (used.has(challengeHash)) return false;
      used.set(challengeHash, expiresAtIso);
      return true;
    },
    async storeCapToken(tokenKey, expiresAtIso, nowIso) {
      for (const [k, exp] of capTokens.entries()) {
        if (exp <= nowIso) capTokens.delete(k);
      }
      capTokens.set(tokenKey, expiresAtIso);
    },
    async tryConsumeCapToken(tokenKey, nowIso) {
      for (const [k, exp] of capTokens.entries()) {
        if (exp <= nowIso) capTokens.delete(k);
      }
      const exp = capTokens.get(tokenKey);
      if (!exp) return false;
      capTokens.delete(tokenKey);
      return true;
    },
  };
}

function makeSettings(overrides: Partial<HotelSettingsRecord> = {}): HotelSettingsRecord {
  return {
    id: 1,
    hotelName: 'Test Property',
    hotelTagline: '',
    logoPath: '',
    address: '',
    city: '',
    country: '',
    phone: '',
    contactEmail: '',
    taxId: '',
    timezone: 'UTC',
    currency: 'USD',
    checkInTime: '15:00',
    checkOutTime: '11:00',
    taxRateBasisPoints: 1000,
    loyaltyEnabled: true,
    loyaltyPointsPerDollar: 10,
    loyaltyRedemptionCentsPerPoint: 1,
    tiers: [],
    emailNotificationsEnabled: false,
    emailStaffVerification: false,
    emailBookingConfirmations: false,
    emailActivityNotifications: false,
    emailCheckoutInvoices: false,
    smtpHost: '',
    smtpPort: 587,
    smtpUser: '',
    smtpFromEmail: '',
    smtpPasswordEnc: null,
    oidcEnabled: false,
    oidcIssuerUrl: '',
    oidcClientId: '',
    oidcClientSecretEnc: null,
    oidcRedirectUri: '',
    oidcAccessPolicy: 'ALLOWED_DOMAINS',
    oidcAllowedDomains: '',
    oidcDefaultRole: UserRole.FRONT_DESK,
    allowLocalStaffLogin: false,
    guestAuthMode: GuestAuthMode.BOTH,
    workosClientId: '',
    workosApiKeyEnc: null,
    workosRedirectUri: '',
    paymentProvider: PaymentGatewayProvider.NONE,
    onlinePaymentLimitCents: 50000,
    onlinePaymentLimitScope: OnlinePaymentLimitScope.PER_TRANSACTION,
    stripePublishableKey: '',
    stripeSecretKeyEnc: null,
    stripeWebhookSecretEnc: null,
    airwallexEnvironment: AirwallexEnvironment.SANDBOX,
    airwallexClientId: '',
    airwallexApiKeyEnc: null,
    airwallexWebhookSecretEnc: null,
    captchaProvider: CaptchaProvider.NONE,
    captchaSiteKey: '',
    captchaSecretKeyEnc: null,
    captchaCapEndpoint: '',
    captchaCapHmacKeyEnc: null,
    captchaAltchaHmacKeyEnc: null,
    captchaRecaptchaMinScore: 0.5,
    captchaActions: {
      guestStayLogin: false,
      loyaltyStayLink: false,
      activityBooking: false,
      guestPayment: false,
      onlineRoomBooking: false,
      onlineRoomSearch: false,
    },
    termsMode: LegalPolicyMode.DISABLED,
    termsExternalUrl: '',
    termsContent: '',
    privacyMode: LegalPolicyMode.DISABLED,
    privacyExternalUrl: '',
    privacyContent: '',
    cookiePolicyMode: LegalPolicyMode.DISABLED,
    cookiePolicyExternalUrl: '',
    cookiePolicyContent: '',
    legalUpdatedAt: '',
    publicBookingEnabled: true,
    auditAutoClearEnabled: false,
    lastAuditCleanupAt: '',
    updatedAt: new Date().toISOString(),
    ...overrides,
  };
}

test('getPublicCaptchaConfigForAction respects toggles and never exposes secrets', () => {
  const noneCfg = getPublicCaptchaConfigForAction(makeSettings(), 'guestStayLogin');
  assert.equal(noneCfg.required, false);
  assert.equal(noneCfg.provider, CaptchaProvider.NONE);

  const altchaSettings = makeSettings({
    captchaProvider: CaptchaProvider.ALTCHA,
    captchaActions: {
      guestStayLogin: true,
      loyaltyStayLink: false,
      activityBooking: true,
      guestPayment: false,
      onlineRoomBooking: true,
      onlineRoomSearch: false,
    },
  });
  const loginCfg = getPublicCaptchaConfigForAction(altchaSettings, 'guestStayLogin');
  assert.equal(loginCfg.required, true);
  assert.equal(loginCfg.challengeUrl, '/api/public/captcha/altcha-challenge');
  assert.equal(
    getPublicCaptchaConfigForAction(altchaSettings, 'loyaltyStayLink').required,
    false
  );
  assert.equal(
    getPublicCaptchaConfigForAction(altchaSettings, 'onlineRoomBooking').required,
    true
  );
  assert.equal(
    getPublicCaptchaConfigForAction(altchaSettings, 'onlineRoomSearch').required,
    false
  );

  const turnstileCfg = getPublicCaptchaConfigForAction(
    makeSettings({
      captchaProvider: CaptchaProvider.CLOUDFLARE_TURNSTILE,
      captchaSiteKey: 'pk_turnstile_123',
      captchaSecretKeyEnc: 'encrypted-secret',
      captchaActions: {
        guestStayLogin: true,
        loyaltyStayLink: false,
        activityBooking: false,
        guestPayment: false,
        onlineRoomBooking: false,
        onlineRoomSearch: false,
      },
    }),
    'guestStayLogin'
  );
  assert.equal(turnstileCfg.required, true);
  assert.equal(turnstileCfg.siteKey, 'pk_turnstile_123');
  assert.equal('secretKey' in turnstileCfg, false);
});

test('Self-Hosted ALTCHA verification validates solved PoW, detects tampering, and blocks replay', async () => {
  const cryptoSvc = createCryptoService(TEST_MASTER_KEY);
  const hmacKey = 'super-secret-altcha-hmac-key-0123456789abcdef';
  const replayStore = createMemoryReplayStore();
  const settings = makeSettings({
    captchaProvider: CaptchaProvider.ALTCHA,
    captchaAltchaHmacKeyEnc: cryptoSvc.encrypt(hmacKey),
    captchaActions: {
      guestStayLogin: true,
      loyaltyStayLink: false,
      activityBooking: false,
      guestPayment: false,
      onlineRoomBooking: false,
      onlineRoomSearch: false,
    },
  });

  // Disabled action passes without token
  const disabledActionRes = await verifyCaptchaToken({
    settings,
    cryptoSvc,
    replayStore,
    action: 'loyaltyStayLink',
    token: undefined,
  });
  assert.equal(disabledActionRes.ok, true);

  // Enabled action rejects empty token
  const emptyRes = await verifyCaptchaToken({
    settings,
    cryptoSvc,
    replayStore,
    action: 'guestStayLogin',
    token: '',
  });
  assert.equal(emptyRes.ok, false);

  // Create & solve real challenge
  const challenge = await createSelfHostedAltchaChallenge({
    hmacKey,
    ttlSeconds: 120,
    keyPrefix: '0',
  });
  const solution = await solveChallenge({
    challenge,
    deriveKey: shaDeriveKey,
  });
  assert.ok(solution, 'Expected ALTCHA solver to find valid counter');

  const validToken = Buffer.from(
    JSON.stringify({ challenge, solution }),
    'utf8'
  ).toString('base64');

  const passRes = await verifyCaptchaToken({
    settings,
    cryptoSvc,
    replayStore,
    action: 'guestStayLogin',
    token: validToken,
  });
  assert.equal(passRes.ok, true);

  // Single-use replay check: reusing identical solved payload MUST fail
  const replayRes = await verifyCaptchaToken({
    settings,
    cryptoSvc,
    replayStore,
    action: 'guestStayLogin',
    token: validToken,
  });
  assert.equal(replayRes.ok, false);
  assert.match(replayRes.error ?? '', /already been used/i);

  // Tampered counter fails verification
  const tamperedToken = Buffer.from(
    JSON.stringify({
      challenge,
      solution: { ...solution, counter: solution.counter + 99999 },
    }),
    'utf8'
  ).toString('base64');
  const tamperRes = await verifyCaptchaToken({
    settings,
    cryptoSvc,
    replayStore,
    action: 'guestStayLogin',
    token: tamperedToken,
  });
  assert.equal(tamperRes.ok, false);
});

test('Third-party CAPTCHA providers (Turnstile, reCAPTCHA v2/v3 score threshold, hCaptcha)', async () => {
  const cryptoSvc = createCryptoService(TEST_MASTER_KEY);
  const replayStore = createMemoryReplayStore();
  const secretEnc = cryptoSvc.encrypt('sk_test_provider_secret');

  // Turnstile success
  const turnstilePass = await verifyCaptchaToken({
    settings: makeSettings({
      captchaProvider: CaptchaProvider.CLOUDFLARE_TURNSTILE,
      captchaSiteKey: 'pk_1',
      captchaSecretKeyEnc: secretEnc,
      captchaActions: {
        guestStayLogin: true,
        loyaltyStayLink: false,
        activityBooking: false,
        guestPayment: false,
        onlineRoomBooking: false,
        onlineRoomSearch: false,
      },
    }),
    cryptoSvc,
    replayStore,
    action: 'guestStayLogin',
    token: 'tok-ok',
    fetchImpl: async () =>
      new Response(JSON.stringify({ success: true }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
  });
  assert.equal(turnstilePass.ok, true);

  // reCAPTCHA v3 below minScore fails, above minScore passes
  const v3Settings = makeSettings({
    captchaProvider: CaptchaProvider.GOOGLE_RECAPTCHA_V3,
    captchaSiteKey: 'pk_v3',
    captchaSecretKeyEnc: secretEnc,
    captchaRecaptchaMinScore: 0.5,
    captchaActions: {
      guestStayLogin: true,
      loyaltyStayLink: false,
      activityBooking: false,
      guestPayment: false,
      onlineRoomBooking: false,
      onlineRoomSearch: false,
    },
  });

  const v3LowScore = await verifyCaptchaToken({
    settings: v3Settings,
    cryptoSvc,
    replayStore,
    action: 'guestStayLogin',
    token: 'tok-bot',
    fetchImpl: async () =>
      new Response(JSON.stringify({ success: true, score: 0.2 }), { status: 200 }),
  });
  assert.equal(v3LowScore.ok, false);
  assert.match(v3LowScore.error ?? '', /threshold/i);

  const v3HighScore = await verifyCaptchaToken({
    settings: v3Settings,
    cryptoSvc,
    replayStore,
    action: 'guestStayLogin',
    token: 'tok-human',
    fetchImpl: async () =>
      new Response(JSON.stringify({ success: true, score: 0.85 }), { status: 200 }),
  });
  assert.equal(v3HighScore.ok, true);
  assert.equal(v3HighScore.score, 0.85);

  // hCaptcha failure propagation
  const hcaptchaFail = await verifyCaptchaToken({
    settings: makeSettings({
      captchaProvider: CaptchaProvider.HCAPTCHA,
      captchaSiteKey: 'pk_h',
      captchaSecretKeyEnc: secretEnc,
      captchaActions: {
        guestStayLogin: false,
        loyaltyStayLink: false,
        activityBooking: false,
        guestPayment: true,
        onlineRoomBooking: false,
        onlineRoomSearch: false,
      },
    }),
    cryptoSvc,
    replayStore,
    action: 'guestPayment',
    token: 'tok-bad',
    fetchImpl: async (url, init) => {
      assert.equal(String(url), 'https://api.hcaptcha.com/siteverify');
      assert.match(String(init?.body), /sitekey=pk_h/);
      return new Response(
        JSON.stringify({ success: false, 'error-codes': ['invalid-input-response'] }),
        { status: 200 }
      );
    },
  });
  assert.equal(hcaptchaFail.ok, false);
  assert.match(hcaptchaFail.error ?? '', /invalid-input-response/);
});

test('Cap Embedded (CAP_EMBEDDED): generates format-2 challenge, validates hashwx solutions, blocks nonce & token replay', async () => {
  const cryptoSvc = createCryptoService(TEST_MASTER_KEY);
  const capSecret = 'cap-embedded-hmac-secret-0123456789abcdef';
  const replayStore = createMemoryReplayStore();
  const settings = makeSettings({
    captchaProvider: CaptchaProvider.CAP_EMBEDDED,
    captchaCapHmacKeyEnc: cryptoSvc.encrypt(capSecret),
    captchaActions: {
      guestStayLogin: true,
      loyaltyStayLink: false,
      activityBooking: false,
      guestPayment: false,
      onlineRoomBooking: true,
      onlineRoomSearch: false,
    },
  });

  const pubCfg = getPublicCaptchaConfigForAction(settings, 'guestStayLogin');
  assert.equal(pubCfg.required, true);
  assert.equal(pubCfg.provider, CaptchaProvider.CAP_EMBEDDED);
  assert.equal(pubCfg.capEndpoint, '/api/public/captcha/cap/');
  assert.equal('secretKey' in pubCfg, false);

  // Embedded challenge generation includes hashwx + instrumentation (format 2)
  const embeddedChallenge = await createEmbeddedCapChallenge(capSecret);
  assert.equal('format' in embeddedChallenge && embeddedChallenge.format, 2);
  if ('challenges' in embeddedChallenge) {
    assert.ok(embeddedChallenge.challenges.some((c) => c.protocol === 'hashwx'));
    assert.ok(embeddedChallenge.challenges.some((c) => c.protocol === 'instrumentation'));
  }

  // Generate and solve a lightweight hashwx challenge with capjs-core
  const challenge = (await capGenerateChallenge(capSecret, {
    protocols: ['hashwx'],
    hashwxChallengeCount: 2,
    hashwxDifficulty: 20,
  })) as Format2ChallengeResult;

  const state = await hashwxReady();
  const solutions: Array<{ nonce: number }> = [];
  for (const item of challenge.challenges) {
    const payload = item.payload as { c: string; d: number; n: number };
    const chalBytes = Uint8Array.from(Buffer.from(payload.c, 'hex'));
    const target = hashwxTarget(payload.d);
    let foundNonce = -1;
    let seed = hashwxSeed(chalBytes, 0);
    for (let nonce = 0; nonce < 2000; nonce += 1) {
      if (nonce > 0 && nonce % payload.n === 0) {
        seed = hashwxSeed(chalBytes, Math.floor(nonce / payload.n));
      }
      if (hashwxHash(state, seed, BigInt(nonce)) <= target) {
        foundNonce = nonce;
        break;
      }
    }
    assert.ok(foundNonce >= 0, 'Expected to solve low-difficulty hashwx challenge');
    solutions.push({ nonce: foundNonce });
  }

  const redeemed = await redeemEmbeddedCapChallenge({
    secret: capSecret,
    body: { token: challenge.token, solutions },
    replayStore,
  });
  assert.equal(redeemed.success, true);
  if (!redeemed.success) throw new Error('Expected redeem to succeed');
  assert.ok(redeemed.token.includes(':'));

  // Re-redeeming the exact same challenge nonce must fail (consumeNonce atomic check)
  const doubleRedeem = await redeemEmbeddedCapChallenge({
    secret: capSecret,
    body: { token: challenge.token, solutions },
    replayStore,
  });
  assert.equal(doubleRedeem.success, false);
  if (!doubleRedeem.success) {
    assert.equal(doubleRedeem.reason, 'already_redeemed');
  }

  // Redeemed token validates once on submit
  const firstVerify = await verifyCaptchaToken({
    settings,
    cryptoSvc,
    replayStore,
    action: 'guestStayLogin',
    token: redeemed.token,
  });
  assert.equal(firstVerify.ok, true);

  // Replaying the same redeemed token fails
  const secondVerify = await verifyCaptchaToken({
    settings,
    cryptoSvc,
    replayStore,
    action: 'guestStayLogin',
    token: redeemed.token,
  });
  assert.equal(secondVerify.ok, false);

  // Malformed or unknown tokens fail
  const badTokenVerify = await verifyCaptchaToken({
    settings,
    cryptoSvc,
    replayStore,
    action: 'guestStayLogin',
    token: 'deadbeefcafebabe:0123456789abcdef0123456789abcdef',
  });
  assert.equal(badTokenVerify.ok, false);
});

test('Cap Standalone (CAP_STANDALONE): endpoint normalization, siteverify call, replay block & SSRF guard', async () => {
  const cryptoSvc = createCryptoService(TEST_MASTER_KEY);
  const replayStore = createMemoryReplayStore();
  const settings = makeSettings({
    captchaProvider: CaptchaProvider.CAP_STANDALONE,
    captchaSiteKey: 'mySiteKey',
    captchaSecretKeyEnc: cryptoSvc.encrypt('cap_standalone_secret_xyz'),
    captchaCapEndpoint: 'https://cap.hotel.example/mySiteKey',
    captchaActions: {
      guestStayLogin: true,
      loyaltyStayLink: false,
      activityBooking: false,
      guestPayment: false,
      onlineRoomBooking: false,
      onlineRoomSearch: false,
    },
  });

  const pubCfg = getPublicCaptchaConfigForAction(settings, 'guestStayLogin');
  assert.equal(pubCfg.required, true);
  assert.equal(pubCfg.siteKey, 'mySiteKey');
  assert.equal(pubCfg.capEndpoint, 'https://cap.hotel.example/mySiteKey/');

  // Calls POST <endpoint>/siteverify with JSON { secret, response }
  const passRes = await verifyCaptchaToken({
    settings,
    cryptoSvc,
    replayStore,
    action: 'guestStayLogin',
    token: 'standalone-tok-1',
    fetchImpl: async (url, init) => {
      assert.equal(String(url), 'https://cap.hotel.example/mySiteKey/siteverify');
      assert.equal(init?.method, 'POST');
      const parsed = JSON.parse(String(init?.body)) as { secret: string; response: string };
      assert.equal(parsed.secret, 'cap_standalone_secret_xyz');
      assert.equal(parsed.response, 'standalone-tok-1');
      return new Response(JSON.stringify({ success: true }), { status: 200 });
    },
  });
  assert.equal(passRes.ok, true);

  // Single-use replay check rejects reusing the same standalone token
  const replayRes = await verifyCaptchaToken({
    settings,
    cryptoSvc,
    replayStore,
    action: 'guestStayLogin',
    token: 'standalone-tok-1',
    fetchImpl: async () => new Response(JSON.stringify({ success: true }), { status: 200 }),
  });
  assert.equal(replayRes.ok, false);

  // Blocks cloud metadata endpoints
  const ssrfRes = await verifyCaptchaToken({
    settings: {
      ...settings,
      captchaCapEndpoint: 'http://169.254.169.254/latest/meta-data',
    },
    cryptoSvc,
    replayStore,
    action: 'guestStayLogin',
    token: 'standalone-tok-2',
  });
  assert.equal(ssrfRes.ok, false);
  assert.match(ssrfRes.error ?? '', /Blocked unsafe Cap metadata host/i);
});

