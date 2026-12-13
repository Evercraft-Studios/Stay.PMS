import { z } from 'zod';
import {
  AirwallexEnvironment,
  AvailabilityEvaluationScope,
  AvailabilityThresholdOperator,
  CaptchaProvider,
  GuestAuthMode,
  HousekeepingStatus,
  LegalPolicyMode,
  MaintenanceSeverity,
  MaintenanceStatus,
  ModifierConditionType,
  ModifierStackMode,
  ModifierTargetScope,
  OnlinePaymentLimitScope,
  PaymentGatewayProvider,
  PaymentMethod,
  UserRole,
} from './types.ts';

export const loginSchema = z.object({
  email: z.string().trim().email('Enter a valid email address').max(160),
  password: z.string().min(1, 'Password is required').max(200),
});

export const changePasswordSchema = z.object({
  currentPassword: z.string().min(1, 'Current password is required').max(200),
  newPassword: z.string().min(8, 'New password must be at least 8 characters').max(200),
});

export const firstRunBootstrapSchema = z.object({
  email: z.string().trim().email('Enter a valid email address').max(160),
  fullName: z.string().trim().min(2, 'Full name must be at least 2 characters').max(120),
  password: z.string().min(8, 'Master password must be at least 8 characters').max(200),
  hotelName: z.string().trim().max(120).optional().default(''),
});

export const createUserSchema = z.object({
  email: z.string().trim().email('Enter a valid email address').max(160),
  fullName: z.string().trim().min(2, 'Full name is required').max(120),
  password: z.string().min(8, 'Password must be at least 8 characters').max(200),
  role: z.enum([
    UserRole.ADMIN,
    UserRole.MANAGER,
    UserRole.FRONT_DESK,
    UserRole.HOUSEKEEPING,
  ]),
  mustChangePassword: z.boolean().optional().default(false),
});

export const updateUserRoleSchema = z.object({
  role: z.enum([
    UserRole.ADMIN,
    UserRole.MANAGER,
    UserRole.FRONT_DESK,
    UserRole.HOUSEKEEPING,
  ]),
});

export const updateBrandingSettingsSchema = z.object({
  hotelName: z.string().trim().min(2, 'Hotel name is required').max(120),
  hotelTagline: z.string().trim().max(240),
  address: z.string().trim().max(240),
  city: z.string().trim().max(120),
  country: z.string().trim().max(120),
  phone: z.string().trim().max(60),
  contactEmail: z
    .string()
    .trim()
    .refine((v) => v === '' || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v), 'Invalid contact email'),
  taxId: z.string().trim().max(80),
  timezone: z.string().trim().min(2).max(80),
  currency: z.string().trim().length(3, 'Use 3-letter ISO currency code').toUpperCase(),
  checkInTime: z
    .string()
    .trim()
    .refine((v) => v === '' || /^\d{2}:\d{2}$/.test(v), 'Use HH:MM format'),
  checkOutTime: z
    .string()
    .trim()
    .refine((v) => v === '' || /^\d{2}:\d{2}$/.test(v), 'Use HH:MM format'),
  taxRateBasisPoints: z.number().int().min(0).max(5000),
  loyaltyEnabled: z.boolean(),
  loyaltyPointsPerDollar: z.number().int().min(0).max(1000),
  publicBookingEnabled: z.boolean().optional().default(true),
});

export const loyaltyTierSchema = z.object({
  id: z.string().trim().min(1).max(64).optional(),
  name: z.string().trim().min(1, 'Tier name is required').max(60),
  minPoints: z.number().int().min(0, 'Min points must be 0 or greater').max(10000000),
  badgeColor: z
    .string()
    .trim()
    .regex(/^#[0-9A-Fa-f]{6}$/, 'Use a 6-digit hex color (e.g. #8B5E3C)'),
  earnMultiplierBps: z.number().int().min(50).max(1000).default(100),
  benefits: z.string().trim().max(300).default(''),
  sortOrder: z.number().int().min(0).max(1000).optional(),
});

export const updateLoyaltySettingsSchema = z.object({
  loyaltyEnabled: z.boolean(),
  loyaltyPointsPerDollar: z.number().int().min(0).max(1000),
  loyaltyRedemptionCentsPerPoint: z.number().int().min(1).max(1000),
  tiers: z.array(loyaltyTierSchema).max(20),
});

export const updateOidcSettingsSchema = z.object({
  oidcEnabled: z.boolean(),
  oidcIssuerUrl: z
    .string()
    .trim()
    .refine(
      (v) => v === '' || isValidExternalHttpUrl(v),
      'OIDC Issuer must be an http/https URL'
    ),
  oidcClientId: z.string().trim().max(200),
  oidcClientSecret: z.string().max(500).optional(),
  clearOidcClientSecret: z.boolean().optional(),
  oidcRedirectUri: z
    .string()
    .trim()
    .max(300)
    .refine(
      (v) => v === '' || isValidExternalHttpUrl(v),
      'OIDC Redirect URI must be an http/https URL'
    )
    .optional()
    .default(''),
  oidcAccessPolicy: z
    .enum(['ALLOWED_DOMAINS', 'EMAIL_WHITELIST'])
    .optional()
    .default('ALLOWED_DOMAINS'),
  oidcAllowedDomains: z.string().trim().max(1000).optional().default(''),
  oidcDefaultRole: z
    .enum([UserRole.FRONT_DESK, UserRole.HOUSEKEEPING])
    .optional()
    .default(UserRole.FRONT_DESK),
  allowLocalStaffLogin: z.boolean().optional().default(false),
});

export const oidcWhitelistEntrySchema = z.object({
  email: z
    .string()
    .trim()
    .email('Enter a valid email address')
    .max(160)
    .transform((v) => v.toLowerCase()),
  role: z.enum([
    UserRole.ADMIN,
    UserRole.MANAGER,
    UserRole.FRONT_DESK,
    UserRole.HOUSEKEEPING,
  ]),
});

export const updateGuestAuthSettingsSchema = z.object({
  guestAuthMode: z.nativeEnum(GuestAuthMode),
  workosClientId: z.string().trim().max(200),
  workosApiKey: z.string().max(500).optional(),
  clearWorkosApiKey: z.boolean().optional(),
  workosRedirectUri: z
    .string()
    .trim()
    .refine(
      (v) => v === '' || isValidExternalHttpUrl(v),
      'WorkOS Redirect URI must be an http/https URL'
    ),
});

export const updateSmtpSettingsSchema = z.object({
  smtpHost: z.string().trim().max(200),
  smtpPort: z.number().int().min(1).max(65535),
  smtpUser: z.string().trim().max(160),
  smtpFromEmail: z
    .string()
    .trim()
    .refine((v) => v === '' || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v), 'Invalid sender email'),
  smtpPassword: z.string().max(500).optional(),
  clearSmtpPassword: z.boolean().optional(),
  emailNotificationsEnabled: z.boolean(),
  emailStaffVerification: z.boolean(),
  emailBookingConfirmations: z.boolean(),
  emailActivityNotifications: z.boolean(),
  emailCheckoutInvoices: z.boolean(),
});

export const smtpTestEmailSchema = z.object({
  recipientEmail: z.string().trim().email('Enter a valid recipient email address').max(160),
});

export const updatePaymentSettingsSchema = z.object({
  paymentProvider: z.nativeEnum(PaymentGatewayProvider),
  onlinePaymentLimitCents: z.number().int().min(0).max(100000000),
  onlinePaymentLimitScope: z.nativeEnum(OnlinePaymentLimitScope),
  stripePublishableKey: z.string().trim().max(200),
  stripeSecretKey: z.string().max(500).optional(),
  clearStripeSecretKey: z.boolean().optional(),
  stripeWebhookSecret: z.string().max(500).optional(),
  clearStripeWebhookSecret: z.boolean().optional(),
  airwallexEnvironment: z.nativeEnum(AirwallexEnvironment),
  airwallexClientId: z.string().trim().max(200),
  airwallexApiKey: z.string().max(500).optional(),
  clearAirwallexApiKey: z.boolean().optional(),
  airwallexWebhookSecret: z.string().max(500).optional(),
  clearAirwallexWebhookSecret: z.boolean().optional(),
});

export const captchaActionsSchema = z.object({
  guestStayLogin: z.boolean().default(false),
  loyaltyStayLink: z.boolean().default(false),
  activityBooking: z.boolean().default(false),
  guestPayment: z.boolean().default(false),
  onlineRoomBooking: z.boolean().default(false),
  onlineRoomSearch: z.boolean().default(false),
});

export const updateCaptchaSettingsSchema = z
  .object({
    captchaProvider: z.nativeEnum(CaptchaProvider),
    captchaSiteKey: z.string().trim().max(300).default(''),
    captchaSecretKey: z.string().max(500).optional(),
    clearCaptchaSecretKey: z.boolean().optional(),
    captchaCapEndpoint: z.string().trim().max(400).optional().default(''),
    captchaRecaptchaMinScore: z.number().min(0).max(1).default(0.5),
    captchaActions: captchaActionsSchema,
  })
  .superRefine((val, ctx) => {
    if (val.captchaCapEndpoint && !isValidExternalHttpUrl(val.captchaCapEndpoint)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['captchaCapEndpoint'],
        message: 'Cap Instance Endpoint must be a valid http:// or https:// URL',
      });
    }
    if (
      val.captchaProvider === CaptchaProvider.CAP_STANDALONE &&
      !isValidExternalHttpUrl(val.captchaCapEndpoint)
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['captchaCapEndpoint'],
        message: 'Cap Instance Endpoint (http:// or https://) is required for External capd mode',
      });
    }
  });

export const testCaptchaSchema = z.object({
  token: z.string().trim().min(1, 'Complete the verification widget first').max(8192),
});

export function isValidExternalHttpUrl(raw: string): boolean {
  const trimmed = raw.trim();
  if (!trimmed) return false;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

export const updateLegalSettingsSchema = z
  .object({
    termsMode: z.nativeEnum(LegalPolicyMode),
    termsExternalUrl: z.string().trim().max(500).default(''),
    termsContent: z.string().trim().max(100000).default(''),
    privacyMode: z.nativeEnum(LegalPolicyMode),
    privacyExternalUrl: z.string().trim().max(500).default(''),
    privacyContent: z.string().trim().max(100000).default(''),
    cookiePolicyMode: z.nativeEnum(LegalPolicyMode),
    cookiePolicyExternalUrl: z.string().trim().max(500).default(''),
    cookiePolicyContent: z.string().trim().max(100000).default(''),
  })
  .superRefine((val, ctx) => {
    const checkPolicy = (
      mode: LegalPolicyMode,
      externalUrl: string,
      content: string,
      urlField: 'termsExternalUrl' | 'privacyExternalUrl' | 'cookiePolicyExternalUrl',
      contentField: 'termsContent' | 'privacyContent' | 'cookiePolicyContent',
      label: string
    ) => {
      if (externalUrl && !isValidExternalHttpUrl(externalUrl)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: [urlField],
          message: `${label} URL must start with http:// or https://`,
        });
      }
      if (mode === LegalPolicyMode.EXTERNAL_URL && !isValidExternalHttpUrl(externalUrl)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: [urlField],
          message: `Enter a valid http:// or https:// URL for ${label}`,
        });
      }
      if (mode === LegalPolicyMode.HOSTED_TEXT && !content.trim()) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: [contentField],
          message: `Enter policy text for ${label} when using the built-in plain-text page`,
        });
      }
    };

    checkPolicy(
      val.termsMode,
      val.termsExternalUrl,
      val.termsContent,
      'termsExternalUrl',
      'termsContent',
      'Terms of Service'
    );
    checkPolicy(
      val.privacyMode,
      val.privacyExternalUrl,
      val.privacyContent,
      'privacyExternalUrl',
      'privacyContent',
      'Privacy Policy'
    );
    checkPolicy(
      val.cookiePolicyMode,
      val.cookiePolicyExternalUrl,
      val.cookiePolicyContent,
      'cookiePolicyExternalUrl',
      'cookiePolicyContent',
      'Cookie Policy'
    );
  });

export const roomTypeSchema = z.object({
  name: z.string().trim().min(2, 'Room type name is required').max(100),
  code: z
    .string()
    .trim()
    .min(2, 'Code must be 2–12 characters')
    .max(12)
    .regex(/^[A-Za-z0-9_-]+$/, 'Use letters, numbers, or dashes only')
    .transform((v) => v.toUpperCase()),
  description: z.string().trim().max(400),
  baseRateCents: z.number().int().min(100, 'Base rate must be at least 100 cents').max(100000000),
  maxOccupancy: z.number().int().min(1).max(16),
});

export const roomSchema = z.object({
  roomNumber: z.string().trim().min(1, 'Room number is required').max(20),
  floor: z.string().trim().min(1, 'Floor is required').max(20),
  roomTypeId: z.string().trim().min(1, 'Room type is required'),
  housekeepingStatus: z.nativeEnum(HousekeepingStatus).default(HousekeepingStatus.CLEAN),
  notes: z.string().trim().max(300).default(''),
});

export const commitBulkRoomsSchema = z.object({
  rows: z
    .array(
      z.object({
        roomNumber: z.string().trim().min(1).max(20),
        floor: z.string().trim().min(1).max(20),
        roomTypeCode: z.string().trim().min(1).max(12),
        housekeepingStatus: z.nativeEnum(HousekeepingStatus).default(HousekeepingStatus.CLEAN),
        notes: z.string().trim().max(300).default(''),
      })
    )
    .min(1, 'At least one valid row is required')
    .max(500),
});

export const activityCategorySchema = z.object({
  name: z.string().trim().min(1, 'Category name is required').max(60, 'Category name is too long'),
});

export const activitySchema = z.object({
  name: z.string().trim().min(2, 'Activity name is required').max(120),
  category: z.string().trim().min(1, 'Select or create an activity category').max(60),
  description: z.string().trim().max(500),
  priceCents: z.number().int().min(0).max(50000000),
  durationMinutes: z.number().int().min(15).max(1440),
  maxCapacityPerSlot: z.number().int().min(1).max(200),
  isActive: z.boolean().default(true),
  imageUrl: z
    .string()
    .trim()
    .max(300)
    .refine(
      (v) =>
        v === '' ||
        /^\/uploads\/[a-zA-Z0-9_-]+\.(png|jpg|jpeg|webp)$/.test(v) ||
        isValidExternalHttpUrl(v),
      'Image URL must be an uploaded asset or valid http/https URL'
    )
    .nullable()
    .optional(),
});

const isoDateRegex = /^\d{4}-\d{2}-\d{2}$/;

export const priceModifierSchema = z
  .object({
    name: z.string().trim().min(2, 'Rule name is required').max(120),
    isActive: z.boolean().default(true),
    priority: z.number().int().min(-1000).max(10000).default(10),
    stackMode: z.nativeEnum(ModifierStackMode),
    percentageBps: z
      .number()
      .int()
      .min(-9500, 'Markdown cannot exceed -95%')
      .max(50000, 'Markup cannot exceed +500%')
      .refine((v) => v !== 0, 'Percentage adjustment cannot be 0'),
    targetScope: z.nativeEnum(ModifierTargetScope),
    targetRoomTypeId: z.string().trim().nullable().optional().default(null),
    targetFloor: z.string().trim().max(20).nullable().optional().default(null),
    targetRoomId: z.string().trim().nullable().optional().default(null),
    conditionType: z.nativeEnum(ModifierConditionType),
    startDate: z.string().regex(isoDateRegex, 'Use YYYY-MM-DD').nullable().optional().default(null),
    endDate: z.string().regex(isoDateRegex, 'Use YYYY-MM-DD').nullable().optional().default(null),
    daysOfWeek: z.array(z.number().int().min(0).max(6)).max(7).default([]),
    evaluationScope: z.nativeEnum(AvailabilityEvaluationScope).nullable().optional().default(null),
    thresholdOperator: z.nativeEnum(AvailabilityThresholdOperator).nullable().optional().default(null),
    thresholdValue: z.number().int().min(0).max(10000).nullable().optional().default(null),
  })
  .superRefine((d, ctx) => {
    if (d.targetScope === ModifierTargetScope.ROOM_TYPE && !d.targetRoomTypeId) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'Select a target room type.' });
    }
    if (d.targetScope === ModifierTargetScope.FLOOR && !d.targetFloor) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'Specify a target floor.' });
    }
    if (d.targetScope === ModifierTargetScope.SPECIFIC_ROOM && !d.targetRoomId) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'Select a target room.' });
    }
    if (d.conditionType === ModifierConditionType.SEASONAL) {
      if (!d.startDate || !d.endDate) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: 'Start date and end date are required for seasonal modifiers.',
        });
      } else if (d.endDate < d.startDate) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: 'End date must be on or after start date.',
        });
      }
    }
    if (d.conditionType === ModifierConditionType.AVAILABILITY) {
      if (!d.evaluationScope || !d.thresholdOperator || d.thresholdValue == null) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: 'Evaluation scope, operator, and threshold are required for availability rules.',
        });
      } else if (
        d.thresholdOperator !== AvailabilityThresholdOperator.AVAILABLE_COUNT_LTE &&
        d.thresholdValue > 100
      ) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: 'Percentage threshold must be between 0 and 100.',
        });
      }
    }
  });

export const simulatePricingSchema = z
  .object({
    roomId: z.string().trim().min(1).optional(),
    roomTypeId: z.string().trim().min(1).optional(),
    checkInDate: z.string().regex(isoDateRegex, 'Use YYYY-MM-DD format'),
    checkOutDate: z.string().regex(isoDateRegex, 'Use YYYY-MM-DD format'),
  })
  .refine((d) => Boolean(d.roomId || d.roomTypeId), 'Select a room or room type')
  .refine((d) => d.checkOutDate > d.checkInDate, 'Check-out date must be after check-in date');

export const deskPricingQuoteSchema = z
  .object({
    roomId: z.string().trim().min(1, 'Room is required'),
    checkInDate: z.string().regex(isoDateRegex, 'Use YYYY-MM-DD format'),
    checkOutDate: z.string().regex(isoDateRegex, 'Use YYYY-MM-DD format'),
    overrideNightlyRateCents: z.number().int().min(0).max(100000000).nullable().optional(),
  })
  .refine((d) => d.checkOutDate > d.checkInDate, 'Check-out date must be after check-in date');

export const createReservationSchema = z
  .object({
    roomId: z.string().trim().min(1, 'Room is required'),
    guestName: z.string().trim().min(2, 'Guest full name is required').max(120),
    guestEmail: z.string().trim().email('Valid guest email is required').max(160),
    guestPhone: z.string().trim().max(60).default(''),
    checkInDate: z.string().regex(isoDateRegex, 'Use YYYY-MM-DD format'),
    checkOutDate: z.string().regex(isoDateRegex, 'Use YYYY-MM-DD format'),
    adults: z.number().int().min(1).max(16).default(1),
    children: z.number().int().min(0).max(16).default(0),
    notes: z.string().trim().max(400).default(''),
    overrideNightlyRateCents: z.number().int().min(0).max(100000000).nullable().optional(),
    overrideReason: z.string().trim().max(240).optional(),
  })
  .refine((d) => d.checkOutDate > d.checkInDate, 'Check-out date must be after check-in date');

export const moveRoomSchema = z.object({
  targetRoomId: z.string().trim().min(1, 'Target room is required'),
});

export const addFolioActivitySchema = z.object({
  activityId: z.string().trim().min(1, 'Activity is required'),
  quantity: z.number().int().min(1).max(20).default(1),
});

export const addCounterPaymentSchema = z.object({
  amountCents: z.number().int().min(1, 'Payment amount must be positive').max(100000000),
  paymentMethod: z.enum([
    PaymentMethod.CASH,
    PaymentMethod.EFTPOS,
    PaymentMethod.BANK_TRANSFER,
  ]),
  referenceNote: z.string().trim().max(200).default(''),
});

export const redeemLoyaltySchema = z.object({
  pointsToRedeem: z.number().int().min(1, 'Enter points to redeem').max(10000000),
});

export const voidOrCreditSchema = z.object({
  mode: z.enum(['VOID', 'CREDIT_NOTE']),
  amountCents: z.number().int().min(1, 'Credit/Void amount must be positive').max(100000000),
  reason: z.string().trim().min(3, 'Reason is required for audit compliance').max(240),
  referenceEntryId: z.string().trim().optional(),
});

export const updateHousekeepingSchema = z.object({
  housekeepingStatus: z.nativeEnum(HousekeepingStatus),
});

export const createMaintenanceIssueSchema = z.object({
  roomId: z.string().trim().min(1, 'Room is required'),
  title: z.string().trim().min(3, 'Issue title is required').max(120),
  description: z.string().trim().max(500).default(''),
  severity: z.nativeEnum(MaintenanceSeverity).default(MaintenanceSeverity.MEDIUM),
});

export const updateMaintenanceStatusSchema = z.object({
  status: z.nativeEnum(MaintenanceStatus),
});

export const guestCheckInCodeLoginSchema = z.object({
  roomNumber: z.string().trim().min(1, 'Room number is required').max(20),
  accessCode: z
    .string()
    .trim()
    .length(6, 'Enter the 6-character check-in code')
    .transform((v) => v.toUpperCase()),
  captchaToken: z.string().max(8192).optional(),
  legalConsentAccepted: z.boolean().optional(),
});

export const guestLinkStaySchema = z.object({
  lastName: z.string().trim().min(1, 'Last name is required').max(120),
  accessCode: z
    .string()
    .trim()
    .length(6, 'Enter the 6-character check-in code')
    .transform((v) => v.toUpperCase()),
  captchaToken: z.string().max(8192).optional(),
  legalConsentAccepted: z.boolean().optional(),
});

export const guestBookActivitySchema = z.object({
  activityId: z.string().trim().min(1, 'Activity is required'),
  slotDate: z.string().regex(isoDateRegex, 'Use YYYY-MM-DD date'),
  slotTime: z.string().regex(/^\d{2}:\d{2}$/, 'Use HH:MM time slot'),
  quantity: z.number().int().min(1).max(20),
  payNowOnline: z.boolean().default(false),
  captchaToken: z.string().max(8192).optional(),
  legalConsentAccepted: z.boolean().optional(),
});

export const guestCheckoutPaySchema = z.object({
  mode: z.enum(['FOLIO_BALANCE']),
  captchaToken: z.string().max(8192).optional(),
  legalConsentAccepted: z.boolean().optional(),
});

export const publicBookingAvailabilitySchema = z
  .object({
    checkInDate: z.string().regex(isoDateRegex, 'Use YYYY-MM-DD format'),
    checkOutDate: z.string().regex(isoDateRegex, 'Use YYYY-MM-DD format'),
    adults: z.number().int().min(1).max(16).default(1),
    children: z.number().int().min(0).max(16).default(0),
    captchaToken: z.string().max(8192).optional(),
  })
  .refine((d) => d.checkOutDate > d.checkInDate, 'Check-out date must be after check-in date');

export const publicCreateBookingSchema = z
  .object({
    roomTypeId: z.string().trim().min(1, 'Select a room category'),
    checkInDate: z.string().regex(isoDateRegex, 'Use YYYY-MM-DD format'),
    checkOutDate: z.string().regex(isoDateRegex, 'Use YYYY-MM-DD format'),
    adults: z.number().int().min(1).max(16).default(1),
    children: z.number().int().min(0).max(16).default(0),
    guestName: z.string().trim().min(2, 'Full name is required').max(120),
    guestEmail: z.string().trim().email('Valid email address is required').max(160),
    guestPhone: z.string().trim().max(60).default(''),
    notes: z.string().trim().max(500).default(''),
    captchaToken: z.string().max(8192).optional(),
    legalConsentAccepted: z.boolean().optional(),
  })
  .refine((d) => d.checkOutDate > d.checkInDate, 'Check-out date must be after check-in date');

export const updateAuditRetentionSchema = z.object({
  auditAutoClearEnabled: z.boolean(),
});

export type LoginInput = z.infer<typeof loginSchema>;
export type ChangePasswordInput = z.infer<typeof changePasswordSchema>;
export type FirstRunBootstrapInput = z.infer<typeof firstRunBootstrapSchema>;
export type CreateUserInput = z.infer<typeof createUserSchema>;
export type UpdateUserRoleInput = z.infer<typeof updateUserRoleSchema>;
export type UpdateBrandingSettingsInput = z.infer<typeof updateBrandingSettingsSchema>;
export type LoyaltyTierInput = z.infer<typeof loyaltyTierSchema>;
export type UpdateLoyaltySettingsInput = z.infer<typeof updateLoyaltySettingsSchema>;
export type UpdateOidcSettingsInput = z.infer<typeof updateOidcSettingsSchema>;
export type OidcWhitelistEntryInput = z.infer<typeof oidcWhitelistEntrySchema>;
export type UpdateGuestAuthSettingsInput = z.infer<typeof updateGuestAuthSettingsSchema>;
export type UpdateSmtpSettingsInput = z.infer<typeof updateSmtpSettingsSchema>;
export type SmtpTestEmailInput = z.infer<typeof smtpTestEmailSchema>;
export type UpdatePaymentSettingsInput = z.infer<typeof updatePaymentSettingsSchema>;
export type UpdateCaptchaSettingsInput = z.infer<typeof updateCaptchaSettingsSchema>;
export type TestCaptchaInput = z.infer<typeof testCaptchaSchema>;
export type UpdateLegalSettingsInput = z.infer<typeof updateLegalSettingsSchema>;
export type RoomTypeInput = z.infer<typeof roomTypeSchema>;
export type RoomInput = z.infer<typeof roomSchema>;
export type CommitBulkRoomsInput = z.infer<typeof commitBulkRoomsSchema>;
export type ActivityInput = z.infer<typeof activitySchema>;
export type PriceModifierInput = z.infer<typeof priceModifierSchema>;
export type SimulatePricingInput = z.infer<typeof simulatePricingSchema>;
export type DeskPricingQuoteInput = z.infer<typeof deskPricingQuoteSchema>;
export type CreateReservationInput = z.infer<typeof createReservationSchema>;
export type MoveRoomInput = z.infer<typeof moveRoomSchema>;
export type AddFolioActivityInput = z.infer<typeof addFolioActivitySchema>;
export type AddCounterPaymentInput = z.infer<typeof addCounterPaymentSchema>;
export type RedeemLoyaltyInput = z.infer<typeof redeemLoyaltySchema>;
export type VoidOrCreditInput = z.infer<typeof voidOrCreditSchema>;
export type UpdateHousekeepingInput = z.infer<typeof updateHousekeepingSchema>;
export type CreateMaintenanceIssueInput = z.infer<typeof createMaintenanceIssueSchema>;
export type UpdateMaintenanceStatusInput = z.infer<typeof updateMaintenanceStatusSchema>;
export type GuestCheckInCodeLoginInput = z.infer<typeof guestCheckInCodeLoginSchema>;
export type GuestLinkStayInput = z.infer<typeof guestLinkStaySchema>;
export type GuestBookActivityInput = z.infer<typeof guestBookActivitySchema>;
export type PublicBookingAvailabilityInput = z.infer<typeof publicBookingAvailabilitySchema>;
export type PublicCreateBookingInput = z.infer<typeof publicCreateBookingSchema>;
export type UpdateAuditRetentionInput = z.infer<typeof updateAuditRetentionSchema>;
