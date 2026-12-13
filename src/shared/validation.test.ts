import test from 'node:test';
import assert from 'node:assert/strict';
import {
  loginSchema,
  firstRunBootstrapSchema,
  createUserSchema,
  updateBrandingSettingsSchema,
  updateLoyaltySettingsSchema,
  updateOidcSettingsSchema,
  updateSmtpSettingsSchema,
  smtpTestEmailSchema,
  priceModifierSchema,
  updateLegalSettingsSchema,
  isValidExternalHttpUrl,
  publicBookingAvailabilitySchema,
  publicCreateBookingSchema,
  updateAuditRetentionSchema,
  updateCaptchaSettingsSchema,
} from './validation.ts';
import {
  AvailabilityEvaluationScope,
  AvailabilityThresholdOperator,
  CaptchaProvider,
  LegalPolicyMode,
  ModifierConditionType,
  ModifierStackMode,
  ModifierTargetScope,
  UserRole,
} from './types.ts';

test('loginSchema validates email and password', () => {
  assert.equal(loginSchema.safeParse({ email: 'admin@hotel.com', password: 'secret' }).success, true);
  assert.equal(loginSchema.safeParse({ email: 'not-an-email', password: 'secret' }).success, false);
});

test('firstRunBootstrapSchema enforces 8+ char password', () => {
  assert.equal(
    firstRunBootstrapSchema.safeParse({
      email: 'master@hotel.com',
      fullName: 'Owner',
      password: '123',
      hotelName: 'Grand Harbor Hotel',
    }).success,
    false
  );
  assert.equal(
    firstRunBootstrapSchema.safeParse({
      email: 'master@hotel.com',
      fullName: 'Owner',
      password: 'StrongPassword123',
      hotelName: 'Grand Harbor Hotel',
    }).success,
    true
  );
});

test('createUserSchema supports ADMIN/MANAGER/FRONT_DESK/HOUSEKEEPING and blocks MASTER_ADMIN', () => {
  assert.equal(
    createUserSchema.safeParse({
      email: 'hacker@hotel.com',
      fullName: 'Rogue',
      password: 'Password123',
      role: UserRole.MASTER_ADMIN,
    }).success,
    false
  );

  for (const role of [
    UserRole.ADMIN,
    UserRole.MANAGER,
    UserRole.FRONT_DESK,
    UserRole.HOUSEKEEPING,
  ]) {
    assert.equal(
      createUserSchema.safeParse({
        email: `${role.toLowerCase()}@hotel.com`,
        fullName: 'Team Member',
        password: 'Password123',
        role,
      }).success,
      true
    );
  }
});

test('updateBrandingSettingsSchema normalizes currency and validates taxId + integer tax basis points', () => {
  const parsed = updateBrandingSettingsSchema.parse({
    hotelName: 'Grand Harbor Hotel',
    hotelTagline: 'Waterfront Property',
    address: '12 Harbor Lane',
    city: 'Kyoto',
    country: 'Japan',
    phone: '+81 75 000 0000',
    contactEmail: 'concierge@hotel.example',
    taxId: 'JP-992841-VAT',
    timezone: 'Asia/Tokyo',
    currency: 'jpy',
    checkInTime: '15:00',
    checkOutTime: '11:00',
    taxRateBasisPoints: 1000,
    loyaltyEnabled: true,
    loyaltyPointsPerDollar: 10,
  });
  assert.equal(parsed.currency, 'JPY');
  assert.equal(parsed.taxId, 'JP-992841-VAT');
  assert.equal(parsed.publicBookingEnabled, true);

  assert.equal(
    updateBrandingSettingsSchema.safeParse({
      ...parsed,
      taxRateBasisPoints: 10.5,
    }).success,
    false
  );
});

test('updateOidcSettingsSchema validates issuer URL, redirect URI, access policy, and default role', () => {
  assert.equal(
    updateOidcSettingsSchema.safeParse({
      oidcEnabled: true,
      oidcIssuerUrl: 'ftp://invalid.example.com',
      oidcClientId: 'cid',
    }).success,
    false
  );
  assert.equal(
    updateOidcSettingsSchema.safeParse({
      oidcEnabled: true,
      oidcIssuerUrl: 'https://sso.hotel.example',
      oidcClientId: 'hotel-pms',
      oidcRedirectUri: 'https://hotel.example/api/auth/staff/oidc/callback',
      oidcAccessPolicy: 'ALLOWED_DOMAINS',
      oidcAllowedDomains: 'hotel.example',
      oidcDefaultRole: UserRole.FRONT_DESK,
      allowLocalStaffLogin: false,
    }).success,
    true
  );
});

test('updateLoyaltySettingsSchema validates dynamic loyalty tier arrays and color format', () => {
  assert.equal(
    updateLoyaltySettingsSchema.safeParse({
      loyaltyEnabled: true,
      loyaltyPointsPerDollar: 10,
      loyaltyRedemptionCentsPerPoint: 1,
      tiers: [
        {
          id: 'tier-1',
          name: 'Founding Member',
          minPoints: 0,
          badgeColor: '#1E3A2F',
          earnMultiplierBps: 125,
          benefits: 'Complimentary espresso',
          sortOrder: 0,
        },
      ],
    }).success,
    true
  );
  assert.equal(
    updateLoyaltySettingsSchema.safeParse({
      loyaltyEnabled: true,
      loyaltyPointsPerDollar: 10,
      loyaltyRedemptionCentsPerPoint: 1,
      tiers: [
        {
          id: 'bad',
          name: 'BadColor',
          minPoints: 0,
          badgeColor: 'not-hex',
          earnMultiplierBps: 100,
          benefits: '',
          sortOrder: 0,
        },
      ],
    }).success,
    false
  );
});

test('priceModifierSchema validates target scopes and seasonal/availability conditions', () => {
  assert.equal(
    priceModifierSchema.safeParse({
      name: 'High Occupancy Surge',
      isActive: true,
      priority: 10,
      stackMode: ModifierStackMode.STACKABLE,
      percentageBps: 1500,
      targetScope: ModifierTargetScope.FLOOR,
      targetFloor: '3',
      conditionType: ModifierConditionType.AVAILABILITY,
      evaluationScope: AvailabilityEvaluationScope.TARGET_FLOOR,
      thresholdOperator: AvailabilityThresholdOperator.OCCUPIED_PCT_GTE,
      thresholdValue: 80,
    }).success,
    true
  );

  // Missing endDate on SEASONAL fails
  assert.equal(
    priceModifierSchema.safeParse({
      name: 'Invalid Seasonal',
      isActive: true,
      priority: 10,
      stackMode: ModifierStackMode.STACKABLE,
      percentageBps: 1000,
      targetScope: ModifierTargetScope.ENTIRE_HOTEL,
      conditionType: ModifierConditionType.SEASONAL,
      startDate: '2026-07-01',
    }).success,
    false
  );
});

test('updateSmtpSettingsSchema & smtpTestEmailSchema validate port and recipient', () => {
  assert.equal(
    updateSmtpSettingsSchema.safeParse({
      smtpHost: 'smtp.postmarkapp.com',
      smtpPort: 587,
      smtpUser: 'pm-key',
      smtpFromEmail: 'stay@hotel.example',
      emailNotificationsEnabled: true,
      emailStaffVerification: true,
      emailBookingConfirmations: true,
      emailActivityNotifications: false,
      emailCheckoutInvoices: true,
    }).success,
    true
  );
  assert.equal(smtpTestEmailSchema.safeParse({ recipientEmail: 'bad' }).success, false);
  assert.equal(smtpTestEmailSchema.safeParse({ recipientEmail: 'qa@hotel.example' }).success, true);
});

test('updateLegalSettingsSchema validates modes, rejects unsafe URL schemes, and requires hosted text content', () => {
  assert.equal(isValidExternalHttpUrl('https://hotel.example/terms'), true);
  assert.equal(isValidExternalHttpUrl('http://hotel.example/privacy'), true);
  assert.equal(isValidExternalHttpUrl('javascript:alert(1)'), false);
  assert.equal(isValidExternalHttpUrl('data:text/html,<script>'), false);

  assert.equal(
    updateLegalSettingsSchema.safeParse({
      termsMode: LegalPolicyMode.DISABLED,
      termsExternalUrl: '',
      termsContent: '',
      privacyMode: LegalPolicyMode.EXTERNAL_URL,
      privacyExternalUrl: 'https://hotel.example/privacy',
      privacyContent: '',
      cookiePolicyMode: LegalPolicyMode.HOSTED_TEXT,
      cookiePolicyExternalUrl: '',
      cookiePolicyContent: 'Essential session cookies only.',
    }).success,
    true
  );

  // Reject javascript: external URL
  assert.equal(
    updateLegalSettingsSchema.safeParse({
      termsMode: LegalPolicyMode.EXTERNAL_URL,
      termsExternalUrl: 'javascript:alert(1)',
      termsContent: '',
      privacyMode: LegalPolicyMode.DISABLED,
      privacyExternalUrl: '',
      privacyContent: '',
      cookiePolicyMode: LegalPolicyMode.DISABLED,
      cookiePolicyExternalUrl: '',
      cookiePolicyContent: '',
    }).success,
    false
  );

  // Reject empty HOSTED_TEXT content
  assert.equal(
    updateLegalSettingsSchema.safeParse({
      termsMode: LegalPolicyMode.HOSTED_TEXT,
      termsExternalUrl: '',
      termsContent: '   ',
      privacyMode: LegalPolicyMode.DISABLED,
      privacyExternalUrl: '',
      privacyContent: '',
      cookiePolicyMode: LegalPolicyMode.DISABLED,
      cookiePolicyExternalUrl: '',
      cookiePolicyContent: '',
    }).success,
    false
  );
});

test('publicBookingAvailabilitySchema, publicCreateBookingSchema, auditRetention, and captchaActions validate cleanly', () => {
  assert.equal(
    publicBookingAvailabilitySchema.safeParse({
      checkInDate: '2027-03-10',
      checkOutDate: '2027-03-12',
      adults: 2,
      children: 1,
    }).success,
    true
  );
  assert.equal(
    publicBookingAvailabilitySchema.safeParse({
      checkInDate: '2027-03-12',
      checkOutDate: '2027-03-10',
      adults: 2,
      children: 0,
    }).success,
    false
  );

  assert.equal(
    publicCreateBookingSchema.safeParse({
      roomTypeId: 'rt-1',
      checkInDate: '2027-03-10',
      checkOutDate: '2027-03-12',
      adults: 2,
      children: 0,
      guestName: 'Ada Lovelace',
      guestEmail: 'ada@example.com',
      legalConsentAccepted: true,
    }).success,
    true
  );
  assert.equal(
    publicCreateBookingSchema.safeParse({
      roomTypeId: '',
      checkInDate: '2027-03-10',
      checkOutDate: '2027-03-12',
      guestName: 'A',
      guestEmail: 'bad-email',
    }).success,
    false
  );

  assert.equal(updateAuditRetentionSchema.safeParse({ auditAutoClearEnabled: true }).success, true);
  assert.equal(updateAuditRetentionSchema.safeParse({ auditAutoClearEnabled: 'yes' }).success, false);

  const capParsed = updateCaptchaSettingsSchema.parse({
    captchaProvider: CaptchaProvider.ALTCHA,
    captchaSiteKey: '',
    captchaRecaptchaMinScore: 0.5,
    captchaActions: {
      guestStayLogin: true,
      loyaltyStayLink: false,
      activityBooking: false,
      guestPayment: false,
      onlineRoomBooking: true,
      onlineRoomSearch: true,
    },
  });
  assert.equal(capParsed.captchaActions.onlineRoomBooking, true);
  assert.equal(capParsed.captchaActions.onlineRoomSearch, true);

  // CAP_EMBEDDED requires zero external keys or endpoints
  const capEmbeddedParsed = updateCaptchaSettingsSchema.parse({
    captchaProvider: CaptchaProvider.CAP_EMBEDDED,
    captchaSiteKey: '',
    captchaCapEndpoint: '',
    captchaRecaptchaMinScore: 0.5,
    captchaActions: {
      guestStayLogin: true,
      loyaltyStayLink: false,
      activityBooking: false,
      guestPayment: false,
      onlineRoomBooking: true,
      onlineRoomSearch: false,
    },
  });
  assert.equal(capEmbeddedParsed.captchaProvider, CaptchaProvider.CAP_EMBEDDED);

  // CAP_STANDALONE requires a valid http(s) capEndpoint URL
  assert.equal(
    updateCaptchaSettingsSchema.safeParse({
      captchaProvider: CaptchaProvider.CAP_STANDALONE,
      captchaSiteKey: 'site123',
      captchaCapEndpoint: '',
      captchaRecaptchaMinScore: 0.5,
      captchaActions: {
        guestStayLogin: true,
        loyaltyStayLink: false,
        activityBooking: false,
        guestPayment: false,
        onlineRoomBooking: false,
        onlineRoomSearch: false,
      },
    }).success,
    false
  );
  assert.equal(
    updateCaptchaSettingsSchema.safeParse({
      captchaProvider: CaptchaProvider.CAP_STANDALONE,
      captchaSiteKey: 'site123',
      captchaCapEndpoint: 'javascript:alert(1)',
      captchaRecaptchaMinScore: 0.5,
      captchaActions: {
        guestStayLogin: true,
        loyaltyStayLink: false,
        activityBooking: false,
        guestPayment: false,
        onlineRoomBooking: false,
        onlineRoomSearch: false,
      },
    }).success,
    false
  );
  assert.equal(
    updateCaptchaSettingsSchema.safeParse({
      captchaProvider: CaptchaProvider.CAP_STANDALONE,
      captchaSiteKey: 'site123',
      captchaCapEndpoint: 'https://cap.example.com/site123/',
      captchaRecaptchaMinScore: 0.5,
      captchaActions: {
        guestStayLogin: true,
        loyaltyStayLink: false,
        activityBooking: false,
        guestPayment: false,
        onlineRoomBooking: false,
        onlineRoomSearch: false,
      },
    }).success,
    true
  );
});

