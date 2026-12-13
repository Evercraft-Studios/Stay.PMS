import crypto from 'node:crypto';
import {
  calculateEarnedLoyaltyPoints,
  calculateTaxCents,
  countNights,
  datesOverlapHalfOpen,
  matchLoyaltyTier,
  summarizeFolio,
} from '../../shared/money.ts';
import { calculateStayPricing } from '../../shared/pricing.ts';
import {
  AirwallexEnvironment,
  AvailabilityEvaluationScope,
  AvailabilityThresholdOperator,
  CaptchaProvider,
  FolioEntryType,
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
  ReservationStatus,
  UserRole,
  type ActivityBookingRecord,
  type ActivityCategoryRecord,
  type ActivityRecord,
  type AuditLogEntry,
  type AuditPurgeResult,
  type CaptchaActionsConfig,
  type DatabaseDialect,
  type FolioEntryRecord,
  type GuestProfileRecord,
  type HotelSettingsRecord,
  type LoyaltyTierRecord,
  type MaintenanceIssueRecord,
  type OidcAccessPolicy,
  type OidcWhitelistEntry,
  type PaymentAttemptRecord,
  type PriceModifierRecord,
  type PublicRoomTypeAvailability,
  type ReservationRecord,
  type ReservationWithFolio,
  type RoomRecord,
  type RoomTypeRecord,
  type SessionRecord,
  type StayPricingQuote,
  type UserRecord,
} from '../../shared/types.ts';
import type {
  ActivityInput,
  CommitBulkRoomsInput,
  CreateMaintenanceIssueInput,
  CreateReservationInput,
  PriceModifierInput,
  PublicCreateBookingInput,
  RoomInput,
  RoomTypeInput,
  UpdateBrandingSettingsInput,
  UpdateLegalSettingsInput,
  UpdateLoyaltySettingsInput,
} from '../../shared/validation.ts';
import type {
  AuditLogQuery,
  CreateUserParams,
  GuestSessionRecord,
  IPmsRepository,
  UpdateGuestAuthPersistence,
  UpdateOidcPersistence,
  UpdatePaymentPersistence,
  UpdateCaptchaPersistence,
  UpdateSmtpPersistence,
} from './interface.ts';
import type { SqlExecutor, SqlPrimitive } from './sql-dialect.ts';

export class DomainConflictError extends Error {
  readonly statusCode: number;
  constructor(message: string, statusCode: number = 409) {
    super(message);
    this.statusCode = statusCode;
  }
}

function toBool(value: unknown): boolean {
  return value === true || value === 1 || value === '1';
}

function toNum(value: unknown, fallback = 0): number {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

function toStr(value: unknown, fallback = ''): string {
  return typeof value === 'string' ? value : value == null ? fallback : String(value);
}

function normalizeUserRole(rawRole: string): UserRole {
  if (rawRole === 'STAFF') return UserRole.FRONT_DESK;
  if (Object.values(UserRole).includes(rawRole as UserRole)) {
    return rawRole as UserRole;
  }
  return UserRole.FRONT_DESK;
}

function generateAccessCode6(): string {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const bytes = crypto.randomBytes(6);
  let out = '';
  for (let i = 0; i < 6; i += 1) {
    out += alphabet[bytes[i] % alphabet.length];
  }
  return out;
}

function generateConfirmationCode(): string {
  const bytes = crypto.randomBytes(3);
  return `RES-${bytes.toString('hex').toUpperCase()}`;
}

function mapUserRow(row: Record<string, unknown>): UserRecord {
  return {
    id: toStr(row.id),
    email: toStr(row.email),
    fullName: toStr(row.full_name),
    role: normalizeUserRole(toStr(row.role)),
    passwordHash: toStr(row.password_hash),
    isImmutable: toBool(row.is_immutable),
    isActive: toBool(row.is_active),
    mustChangePassword: toBool(row.must_change_password),
    createdAt: toStr(row.created_at),
    updatedAt: toStr(row.updated_at),
  };
}

function mapOidcWhitelistRow(row: Record<string, unknown>): OidcWhitelistEntry {
  return {
    id: toStr(row.id),
    email: toStr(row.email).trim().toLowerCase(),
    role: normalizeUserRole(toStr(row.role)),
    createdAt: toStr(row.created_at),
  };
}

function mapLoyaltyTierRow(row: Record<string, unknown>): LoyaltyTierRecord {
  return {
    id: toStr(row.id),
    name: toStr(row.name),
    minPoints: toNum(row.min_points, 0),
    badgeColor: toStr(row.badge_color, '#8B5E3C'),
    earnMultiplierBps: toNum(row.earn_multiplier_bps, 100),
    benefits: toStr(row.benefits),
    sortOrder: toNum(row.sort_order, 0),
  };
}

function mapPriceModifierRow(row: Record<string, unknown>): PriceModifierRecord {
  let daysOfWeek: number[] = [];
  const rawDays = toStr(row.days_of_week);
  if (rawDays) {
    try {
      const parsed = JSON.parse(rawDays);
      if (Array.isArray(parsed)) {
        daysOfWeek = parsed.filter((d): d is number => typeof d === 'number' && d >= 0 && d <= 6);
      }
    } catch {
      daysOfWeek = [];
    }
  }
  return {
    id: toStr(row.id),
    name: toStr(row.name),
    isActive: toBool(row.is_active),
    priority: toNum(row.priority, 10),
    stackMode: toStr(row.stack_mode, ModifierStackMode.STACKABLE) as ModifierStackMode,
    percentageBps: toNum(row.percentage_bps, 0),
    targetScope: toStr(row.target_scope, ModifierTargetScope.ENTIRE_HOTEL) as ModifierTargetScope,
    targetRoomTypeId: row.target_room_type_id == null ? null : toStr(row.target_room_type_id),
    targetFloor: row.target_floor == null ? null : toStr(row.target_floor),
    targetRoomId: row.target_room_id == null ? null : toStr(row.target_room_id),
    conditionType: toStr(row.condition_type, ModifierConditionType.SEASONAL) as ModifierConditionType,
    startDate: row.start_date == null ? null : toStr(row.start_date),
    endDate: row.end_date == null ? null : toStr(row.end_date),
    daysOfWeek,
    evaluationScope:
      row.evaluation_scope == null
        ? null
        : (toStr(row.evaluation_scope) as AvailabilityEvaluationScope),
    thresholdOperator:
      row.threshold_operator == null
        ? null
        : (toStr(row.threshold_operator) as AvailabilityThresholdOperator),
    thresholdValue: row.threshold_value == null ? null : toNum(row.threshold_value),
    createdAt: toStr(row.created_at),
    updatedAt: toStr(row.updated_at),
  };
}

const DEFAULT_CAPTCHA_ACTIONS: CaptchaActionsConfig = {
  guestStayLogin: false,
  loyaltyStayLink: false,
  activityBooking: false,
  guestPayment: false,
  onlineRoomBooking: false,
  onlineRoomSearch: false,
};

function parseCaptchaActions(raw: string): CaptchaActionsConfig {
  if (!raw) return { ...DEFAULT_CAPTCHA_ACTIONS };
  try {
    const parsed = JSON.parse(raw) as Partial<CaptchaActionsConfig>;
    return {
      guestStayLogin: Boolean(parsed.guestStayLogin),
      loyaltyStayLink: Boolean(parsed.loyaltyStayLink),
      activityBooking: Boolean(parsed.activityBooking),
      guestPayment: Boolean(parsed.guestPayment),
      onlineRoomBooking: Boolean(parsed.onlineRoomBooking),
      onlineRoomSearch: Boolean(parsed.onlineRoomSearch),
    };
  } catch {
    return { ...DEFAULT_CAPTCHA_ACTIONS };
  }
}

function normalizeCaptchaProvider(raw: string): CaptchaProvider {
  if (Object.values(CaptchaProvider).includes(raw as CaptchaProvider)) {
    return raw as CaptchaProvider;
  }
  return CaptchaProvider.NONE;
}

function mapSettingsRow(
  row: Record<string, unknown>,
  tiers: LoyaltyTierRecord[]
): HotelSettingsRecord {
  const policyRaw = toStr(row.oidc_access_policy, 'ALLOWED_DOMAINS');
  const oidcAccessPolicy: OidcAccessPolicy =
    policyRaw === 'EMAIL_WHITELIST' ? 'EMAIL_WHITELIST' : 'ALLOWED_DOMAINS';
  const defaultRoleRaw = normalizeUserRole(toStr(row.oidc_default_role, UserRole.FRONT_DESK));
  const oidcDefaultRole =
    defaultRoleRaw === UserRole.HOUSEKEEPING ? UserRole.HOUSEKEEPING : UserRole.FRONT_DESK;

  return {
    id: toNum(row.id, 1),
    hotelName: toStr(row.hotel_name),
    hotelTagline: toStr(row.hotel_tagline),
    logoPath: toStr(row.logo_path),
    address: toStr(row.address),
    city: toStr(row.city),
    country: toStr(row.country),
    phone: toStr(row.phone),
    contactEmail: toStr(row.contact_email),
    taxId: toStr(row.tax_id),
    timezone: toStr(row.timezone, 'UTC'),
    currency: toStr(row.currency, 'USD'),
    checkInTime: toStr(row.check_in_time),
    checkOutTime: toStr(row.check_out_time),
    taxRateBasisPoints: toNum(row.tax_rate_basis_points, 1200),
    loyaltyEnabled: toBool(row.loyalty_enabled),
    loyaltyPointsPerDollar: toNum(row.loyalty_points_per_dollar, 10),
    loyaltyRedemptionCentsPerPoint: toNum(row.loyalty_redemption_cents_per_point, 1),
    tiers,
    emailNotificationsEnabled: toBool(row.email_notifications_enabled),
    emailStaffVerification: toBool(row.email_staff_verification),
    emailBookingConfirmations: toBool(row.email_booking_confirmations),
    emailActivityNotifications: toBool(row.email_activity_notifications),
    emailCheckoutInvoices: toBool(row.email_checkout_invoices),
    smtpHost: toStr(row.smtp_host),
    smtpPort: toNum(row.smtp_port, 587),
    smtpUser: toStr(row.smtp_user),
    smtpFromEmail: toStr(row.smtp_from_email),
    smtpPasswordEnc: row.smtp_password_enc == null ? null : toStr(row.smtp_password_enc),
    oidcEnabled: toBool(row.oidc_enabled),
    oidcIssuerUrl: toStr(row.oidc_issuer_url),
    oidcClientId: toStr(row.oidc_client_id),
    oidcClientSecretEnc:
      row.oidc_client_secret_enc == null ? null : toStr(row.oidc_client_secret_enc),
    oidcRedirectUri: toStr(row.oidc_redirect_uri),
    oidcAccessPolicy,
    oidcAllowedDomains: toStr(row.oidc_allowed_domains),
    oidcDefaultRole,
    allowLocalStaffLogin: toBool(row.allow_local_staff_login),
    guestAuthMode:
      (toStr(row.guest_auth_mode, GuestAuthMode.BOTH) as GuestAuthMode) || GuestAuthMode.BOTH,
    workosClientId: toStr(row.workos_client_id),
    workosApiKeyEnc: row.workos_api_key_enc == null ? null : toStr(row.workos_api_key_enc),
    workosRedirectUri: toStr(row.workos_redirect_uri),
    paymentProvider:
      (toStr(row.payment_provider, PaymentGatewayProvider.NONE) as PaymentGatewayProvider) ||
      PaymentGatewayProvider.NONE,
    onlinePaymentLimitCents: toNum(row.online_payment_limit_cents, 50000),
    onlinePaymentLimitScope:
      (toStr(
        row.online_payment_limit_scope,
        OnlinePaymentLimitScope.PER_TRANSACTION
      ) as OnlinePaymentLimitScope) || OnlinePaymentLimitScope.PER_TRANSACTION,
    stripePublishableKey: toStr(row.stripe_publishable_key),
    stripeSecretKeyEnc:
      row.stripe_secret_key_enc == null ? null : toStr(row.stripe_secret_key_enc),
    stripeWebhookSecretEnc:
      row.stripe_webhook_secret_enc == null ? null : toStr(row.stripe_webhook_secret_enc),
    airwallexEnvironment:
      (toStr(row.airwallex_environment, AirwallexEnvironment.SANDBOX) as AirwallexEnvironment) ||
      AirwallexEnvironment.SANDBOX,
    airwallexClientId: toStr(row.airwallex_client_id),
    airwallexApiKeyEnc:
      row.airwallex_api_key_enc == null ? null : toStr(row.airwallex_api_key_enc),
    airwallexWebhookSecretEnc:
      row.airwallex_webhook_secret_enc == null ? null : toStr(row.airwallex_webhook_secret_enc),
    captchaProvider: normalizeCaptchaProvider(toStr(row.captcha_provider, CaptchaProvider.NONE)),
    captchaSiteKey: toStr(row.captcha_site_key),
    captchaSecretKeyEnc:
      row.captcha_secret_key_enc == null ? null : toStr(row.captcha_secret_key_enc),
    captchaAltchaHmacKeyEnc:
      row.captcha_altcha_hmac_key_enc == null ? null : toStr(row.captcha_altcha_hmac_key_enc),
    captchaCapEndpoint: toStr(row.captcha_cap_endpoint),
    captchaCapHmacKeyEnc:
      row.captcha_cap_hmac_key_enc == null ? null : toStr(row.captcha_cap_hmac_key_enc),
    captchaRecaptchaMinScore: Math.max(
      0,
      Math.min(1, toNum(row.captcha_recaptcha_min_score_bps, 500) / 1000)
    ),
    captchaActions: parseCaptchaActions(toStr(row.captcha_actions_json)),
    termsMode:
      (toStr(row.terms_mode, LegalPolicyMode.DISABLED) as LegalPolicyMode) ||
      LegalPolicyMode.DISABLED,
    termsExternalUrl: toStr(row.terms_external_url),
    termsContent: toStr(row.terms_content),
    privacyMode:
      (toStr(row.privacy_mode, LegalPolicyMode.DISABLED) as LegalPolicyMode) ||
      LegalPolicyMode.DISABLED,
    privacyExternalUrl: toStr(row.privacy_external_url),
    privacyContent: toStr(row.privacy_content),
    cookiePolicyMode:
      (toStr(row.cookie_policy_mode, LegalPolicyMode.DISABLED) as LegalPolicyMode) ||
      LegalPolicyMode.DISABLED,
    cookiePolicyExternalUrl: toStr(row.cookie_policy_external_url),
    cookiePolicyContent: toStr(row.cookie_policy_content),
    legalUpdatedAt: toStr(row.legal_updated_at),
    publicBookingEnabled:
      row.public_booking_enabled === undefined ? true : toBool(row.public_booking_enabled),
    auditAutoClearEnabled: toBool(row.audit_auto_clear_enabled),
    lastAuditCleanupAt: toStr(row.last_audit_cleanup_at),
    updatedAt: toStr(row.updated_at),
  };
}

function mapSessionRow(row: Record<string, unknown>): SessionRecord {
  return {
    tokenHash: toStr(row.token_hash),
    userId: toStr(row.user_id),
    expiresAt: toStr(row.expires_at),
    createdAt: toStr(row.created_at),
  };
}

function mapGuestSessionRow(row: Record<string, unknown>): GuestSessionRecord {
  return {
    tokenHash: toStr(row.token_hash),
    authMethod:
      toStr(row.auth_method) === 'WORKOS_AUTHKIT' ? 'WORKOS_AUTHKIT' : 'CHECKIN_CODE',
    guestEmail: row.guest_email == null ? null : toStr(row.guest_email),
    guestName: row.guest_name == null ? null : toStr(row.guest_name),
    reservationId: row.reservation_id == null ? null : toStr(row.reservation_id),
    expiresAt: toStr(row.expires_at),
    createdAt: toStr(row.created_at),
  };
}

function mapAuditRow(row: Record<string, unknown>): AuditLogEntry {
  return {
    id: toStr(row.id),
    actorEmail: toStr(row.actor_email),
    actorRole: toStr(row.actor_role, 'SYSTEM'),
    action: toStr(row.action),
    target: toStr(row.target),
    details: toStr(row.details),
    createdAt: toStr(row.created_at),
  };
}

function mapRoomTypeRow(row: Record<string, unknown>): RoomTypeRecord {
  return {
    id: toStr(row.id),
    name: toStr(row.name),
    code: toStr(row.code),
    description: toStr(row.description),
    baseRateCents: toNum(row.base_rate_cents),
    maxOccupancy: toNum(row.max_occupancy, 2),
    archivedAt: row.archived_at == null ? null : toStr(row.archived_at),
    createdAt: toStr(row.created_at),
    updatedAt: toStr(row.updated_at),
  };
}

function mapRoomRow(row: Record<string, unknown>): RoomRecord {
  return {
    id: toStr(row.id),
    roomNumber: toStr(row.room_number),
    floor: toStr(row.floor),
    roomTypeId: toStr(row.room_type_id),
    roomTypeName: row.room_type_name == null ? undefined : toStr(row.room_type_name),
    roomTypeCode: row.room_type_code == null ? undefined : toStr(row.room_type_code),
    baseRateCents: row.base_rate_cents == null ? undefined : toNum(row.base_rate_cents),
    maxOccupancy: row.max_occupancy == null ? undefined : toNum(row.max_occupancy),
    housekeepingStatus: toStr(row.housekeeping_status, HousekeepingStatus.CLEAN) as HousekeepingStatus,
    notes: toStr(row.notes),
    archivedAt: row.archived_at == null ? null : toStr(row.archived_at),
    createdAt: toStr(row.created_at),
    updatedAt: toStr(row.updated_at),
  };
}

function mapActivityCategoryRow(row: Record<string, unknown>): ActivityCategoryRecord {
  return {
    id: toStr(row.id),
    name: toStr(row.name),
    createdAt: toStr(row.created_at),
    updatedAt: toStr(row.updated_at),
  };
}

function mapActivityRow(row: Record<string, unknown>): ActivityRecord {
  return {
    id: toStr(row.id),
    name: toStr(row.name),
    category: toStr(row.category),
    description: toStr(row.description),
    imageUrl: row.image_path ? toStr(row.image_path) : null,
    priceCents: toNum(row.price_cents),
    durationMinutes: toNum(row.duration_minutes, 60),
    maxCapacityPerSlot: toNum(row.max_capacity_per_slot, 6),
    isActive: toBool(row.is_active),
    archivedAt: row.archived_at == null ? null : toStr(row.archived_at),
    createdAt: toStr(row.created_at),
    updatedAt: toStr(row.updated_at),
  };
}

function mapGuestRow(row: Record<string, unknown>): GuestProfileRecord {
  return {
    id: toStr(row.id),
    email: toStr(row.email),
    fullName: toStr(row.full_name),
    phone: toStr(row.phone),
    loyaltyPoints: toNum(row.loyalty_points, 0),
    archivedAt: row.archived_at == null ? null : toStr(row.archived_at),
    createdAt: toStr(row.created_at),
    updatedAt: toStr(row.updated_at),
  };
}

function mapReservationRow(row: Record<string, unknown>): ReservationRecord {
  let nightlyPricing: StayPricingQuote | null = null;
  const rawPricing = toStr(row.nightly_pricing_json);
  if (rawPricing) {
    try {
      nightlyPricing = JSON.parse(rawPricing) as StayPricingQuote;
    } catch {
      nightlyPricing = null;
    }
  }
  return {
    id: toStr(row.id),
    confirmationCode: toStr(row.confirmation_code),
    roomId: toStr(row.room_id),
    roomNumber: row.room_number == null ? undefined : toStr(row.room_number),
    roomTypeName: row.room_type_name == null ? undefined : toStr(row.room_type_name),
    guestId: toStr(row.guest_id),
    guestName: toStr(row.guest_name),
    guestEmail: toStr(row.guest_email),
    guestPhone: toStr(row.guest_phone),
    guestLoyaltyPoints:
      row.guest_loyalty_points == null ? undefined : toNum(row.guest_loyalty_points),
    checkInDate: toStr(row.check_in_date),
    checkOutDate: toStr(row.check_out_date),
    adults: toNum(row.adults, 1),
    children: toNum(row.children, 0),
    status: toStr(row.status, ReservationStatus.CONFIRMED) as ReservationStatus,
    accessCode: row.access_code == null ? null : toStr(row.access_code),
    accessCodeExpiredAt:
      row.access_code_expired_at == null ? null : toStr(row.access_code_expired_at),
    finalInvoiceNumber:
      row.final_invoice_number == null ? null : toStr(row.final_invoice_number),
    notes: toStr(row.notes),
    loyaltyPointsAwarded: toNum(row.loyalty_points_awarded, 0),
    rateOverrideCents:
      row.rate_override_cents == null ? null : toNum(row.rate_override_cents),
    nightlyPricing,
    legalConsentAcceptedAt:
      row.legal_consent_accepted_at == null ? null : toStr(row.legal_consent_accepted_at),
    paymentExpiresAt: row.payment_expires_at == null ? null : toStr(row.payment_expires_at),
    createdAt: toStr(row.created_at),
    updatedAt: toStr(row.updated_at),
  };
}

function mapFolioEntryRow(row: Record<string, unknown>): FolioEntryRecord {
  return {
    id: toStr(row.id),
    reservationId: toStr(row.reservation_id),
    entryType: toStr(row.entry_type) as FolioEntryType,
    description: toStr(row.description),
    amountCents: toNum(row.amount_cents),
    paymentMethod: row.payment_method == null ? null : (toStr(row.payment_method) as PaymentMethod),
    referenceEntryId: row.reference_entry_id == null ? null : toStr(row.reference_entry_id),
    createdByEmail: toStr(row.created_by_email),
    createdAt: toStr(row.created_at),
  };
}

function mapActivityBookingRow(row: Record<string, unknown>): ActivityBookingRecord {
  return {
    id: toStr(row.id),
    activityId: toStr(row.activity_id),
    activityName: row.activity_name == null ? undefined : toStr(row.activity_name),
    reservationId: toStr(row.reservation_id),
    slotDate: toStr(row.slot_date),
    slotTime: toStr(row.slot_time),
    quantity: toNum(row.quantity),
    totalCents: toNum(row.total_cents),
    legalConsentAcceptedAt:
      row.legal_consent_accepted_at == null ? null : toStr(row.legal_consent_accepted_at),
    createdAt: toStr(row.created_at),
  };
}

function mapPaymentAttemptRow(row: Record<string, unknown>): PaymentAttemptRecord {
  return {
    id: toStr(row.id),
    provider: toStr(row.provider) as PaymentGatewayProvider,
    providerSessionId: toStr(row.provider_session_id),
    requestId: toStr(row.request_id),
    reservationId: toStr(row.reservation_id),
    amountCents: toNum(row.amount_cents),
    currency: toStr(row.currency, 'USD'),
    status: toStr(row.status, 'PENDING') as 'PENDING' | 'PAID' | 'FAILED',
    description: toStr(row.description),
    createdAt: toStr(row.created_at),
    paidAt: row.paid_at == null ? null : toStr(row.paid_at),
  };
}

function mapMaintenanceRow(row: Record<string, unknown>): MaintenanceIssueRecord {
  return {
    id: toStr(row.id),
    roomId: toStr(row.room_id),
    roomNumber: row.room_number == null ? undefined : toStr(row.room_number),
    title: toStr(row.title),
    description: toStr(row.description),
    severity: toStr(row.severity, MaintenanceSeverity.MEDIUM) as MaintenanceSeverity,
    status: toStr(row.status, MaintenanceStatus.OPEN) as MaintenanceStatus,
    reportedByEmail: toStr(row.reported_by_email),
    resolvedByEmail: row.resolved_by_email == null ? null : toStr(row.resolved_by_email),
    resolvedAt: row.resolved_at == null ? null : toStr(row.resolved_at),
    createdAt: toStr(row.created_at),
    updatedAt: toStr(row.updated_at),
  };
}

function getDdlStatements(dialect: DatabaseDialect): string[] {
  if (dialect === 'mysql') {
    return [
      `CREATE TABLE IF NOT EXISTS users (
        id VARCHAR(64) PRIMARY KEY,
        email VARCHAR(191) NOT NULL UNIQUE,
        full_name VARCHAR(160) NOT NULL,
        role VARCHAR(32) NOT NULL,
        password_hash VARCHAR(255) NOT NULL,
        is_immutable TINYINT(1) NOT NULL DEFAULT 0,
        is_active TINYINT(1) NOT NULL DEFAULT 1,
        must_change_password TINYINT(1) NOT NULL DEFAULT 0,
        created_at VARCHAR(40) NOT NULL,
        updated_at VARCHAR(40) NOT NULL
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,
      `CREATE TABLE IF NOT EXISTS hotel_settings (
        id INT PRIMARY KEY,
        hotel_name VARCHAR(160) NOT NULL,
        hotel_tagline VARCHAR(255) NOT NULL,
        logo_path VARCHAR(255) NOT NULL DEFAULT '',
        address VARCHAR(255) NOT NULL,
        city VARCHAR(120) NOT NULL,
        country VARCHAR(120) NOT NULL,
        phone VARCHAR(64) NOT NULL,
        contact_email VARCHAR(191) NOT NULL,
        tax_id VARCHAR(120) NOT NULL DEFAULT '',
        timezone VARCHAR(80) NOT NULL,
        currency VARCHAR(8) NOT NULL,
        check_in_time VARCHAR(16) NOT NULL,
        check_out_time VARCHAR(16) NOT NULL,
        tax_rate_basis_points INT NOT NULL DEFAULT 1000,
        loyalty_enabled TINYINT(1) NOT NULL DEFAULT 1,
        loyalty_points_per_dollar INT NOT NULL DEFAULT 10,
        loyalty_redemption_cents_per_point INT NOT NULL DEFAULT 1,
        bronze_min_points INT NOT NULL DEFAULT 0,
        silver_min_points INT NOT NULL DEFAULT 1000,
        gold_min_points INT NOT NULL DEFAULT 5000,
        bronze_perks VARCHAR(255) NOT NULL DEFAULT '',
        silver_perks VARCHAR(255) NOT NULL DEFAULT '',
        gold_perks VARCHAR(255) NOT NULL DEFAULT '',
        email_notifications_enabled TINYINT(1) NOT NULL DEFAULT 0,
        email_staff_verification TINYINT(1) NOT NULL DEFAULT 1,
        email_booking_confirmations TINYINT(1) NOT NULL DEFAULT 1,
        email_activity_notifications TINYINT(1) NOT NULL DEFAULT 1,
        email_checkout_invoices TINYINT(1) NOT NULL DEFAULT 1,
        smtp_host VARCHAR(200) NOT NULL,
        smtp_port INT NOT NULL DEFAULT 587,
        smtp_user VARCHAR(191) NOT NULL,
        smtp_from_email VARCHAR(191) NOT NULL,
        smtp_password_enc TEXT NULL,
        oidc_enabled TINYINT(1) NOT NULL DEFAULT 0,
        oidc_issuer_url VARCHAR(255) NOT NULL,
        oidc_client_id VARCHAR(200) NOT NULL,
        oidc_client_secret_enc TEXT NULL,
        oidc_redirect_uri VARCHAR(300) NOT NULL DEFAULT '',
        oidc_access_policy VARCHAR(32) NOT NULL DEFAULT 'ALLOWED_DOMAINS',
        oidc_allowed_domains TEXT NULL,
        oidc_default_role VARCHAR(32) NOT NULL DEFAULT 'FRONT_DESK',
        allow_local_staff_login TINYINT(1) NOT NULL DEFAULT 0,
        guest_auth_mode VARCHAR(32) NOT NULL DEFAULT 'BOTH',
        workos_client_id VARCHAR(200) NOT NULL,
        workos_api_key_enc TEXT NULL,
        workos_redirect_uri VARCHAR(255) NOT NULL DEFAULT '',
        payment_provider VARCHAR(32) NOT NULL DEFAULT 'NONE',
        online_payment_limit_cents INT NOT NULL DEFAULT 50000,
        online_payment_limit_scope VARCHAR(32) NOT NULL DEFAULT 'PER_TRANSACTION',
        stripe_publishable_key VARCHAR(200) NOT NULL,
        stripe_secret_key_enc TEXT NULL,
        stripe_webhook_secret_enc TEXT NULL,
        airwallex_environment VARCHAR(32) NOT NULL DEFAULT 'SANDBOX',
        airwallex_client_id VARCHAR(200) NOT NULL,
        airwallex_api_key_enc TEXT NULL,
        airwallex_webhook_secret_enc TEXT NULL,
        captcha_provider VARCHAR(32) NOT NULL DEFAULT 'NONE',
        captcha_site_key VARCHAR(300) NOT NULL DEFAULT '',
        captcha_secret_key_enc TEXT NULL,
        captcha_altcha_hmac_key_enc TEXT NULL,
        captcha_cap_endpoint VARCHAR(400) NOT NULL DEFAULT '',
        captcha_cap_hmac_key_enc TEXT NULL,
        captcha_recaptcha_min_score_bps INT NOT NULL DEFAULT 500,
        captcha_actions_json TEXT NULL,
        terms_mode VARCHAR(24) NOT NULL DEFAULT 'DISABLED',
        terms_external_url VARCHAR(500) NOT NULL DEFAULT '',
        terms_content LONGTEXT NULL,
        privacy_mode VARCHAR(24) NOT NULL DEFAULT 'DISABLED',
        privacy_external_url VARCHAR(500) NOT NULL DEFAULT '',
        privacy_content LONGTEXT NULL,
        cookie_policy_mode VARCHAR(24) NOT NULL DEFAULT 'DISABLED',
        cookie_policy_external_url VARCHAR(500) NOT NULL DEFAULT '',
        cookie_policy_content LONGTEXT NULL,
        legal_updated_at VARCHAR(40) NOT NULL DEFAULT '',
        public_booking_enabled TINYINT(1) NOT NULL DEFAULT 1,
        audit_auto_clear_enabled TINYINT(1) NOT NULL DEFAULT 0,
        last_audit_cleanup_at VARCHAR(40) NOT NULL DEFAULT '',
        updated_at VARCHAR(40) NOT NULL
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,
      `CREATE TABLE IF NOT EXISTS oidc_whitelist (
        id VARCHAR(64) PRIMARY KEY,
        email VARCHAR(191) NOT NULL UNIQUE,
        role VARCHAR(32) NOT NULL,
        created_at VARCHAR(40) NOT NULL
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,
      `CREATE TABLE IF NOT EXISTS loyalty_tiers (
        id VARCHAR(64) PRIMARY KEY,
        name VARCHAR(80) NOT NULL,
        min_points INT NOT NULL DEFAULT 0,
        badge_color VARCHAR(32) NOT NULL DEFAULT '#8B5E3C',
        earn_multiplier_bps INT NOT NULL DEFAULT 100,
        benefits VARCHAR(320) NOT NULL DEFAULT '',
        sort_order INT NOT NULL DEFAULT 0,
        created_at VARCHAR(40) NOT NULL,
        updated_at VARCHAR(40) NOT NULL
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,
      `CREATE TABLE IF NOT EXISTS price_modifiers (
        id VARCHAR(64) PRIMARY KEY,
        name VARCHAR(160) NOT NULL,
        is_active TINYINT(1) NOT NULL DEFAULT 1,
        priority INT NOT NULL DEFAULT 10,
        stack_mode VARCHAR(24) NOT NULL DEFAULT 'STACKABLE',
        percentage_bps INT NOT NULL DEFAULT 0,
        target_scope VARCHAR(32) NOT NULL DEFAULT 'ENTIRE_HOTEL',
        target_room_type_id VARCHAR(64) NULL,
        target_floor VARCHAR(32) NULL,
        target_room_id VARCHAR(64) NULL,
        condition_type VARCHAR(24) NOT NULL DEFAULT 'SEASONAL',
        start_date VARCHAR(16) NULL,
        end_date VARCHAR(16) NULL,
        days_of_week VARCHAR(64) NOT NULL DEFAULT '[]',
        evaluation_scope VARCHAR(32) NULL,
        threshold_operator VARCHAR(32) NULL,
        threshold_value INT NULL,
        created_at VARCHAR(40) NOT NULL,
        updated_at VARCHAR(40) NOT NULL
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,
      `CREATE TABLE IF NOT EXISTS sessions (
        token_hash VARCHAR(128) PRIMARY KEY,
        user_id VARCHAR(64) NOT NULL,
        expires_at VARCHAR(40) NOT NULL,
        created_at VARCHAR(40) NOT NULL,
        INDEX idx_sessions_user_id (user_id),
        CONSTRAINT fk_sessions_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,
      `CREATE TABLE IF NOT EXISTS guest_sessions (
        token_hash VARCHAR(128) PRIMARY KEY,
        auth_method VARCHAR(32) NOT NULL,
        guest_email VARCHAR(191) NULL,
        guest_name VARCHAR(160) NULL,
        reservation_id VARCHAR(64) NULL,
        expires_at VARCHAR(40) NOT NULL,
        created_at VARCHAR(40) NOT NULL
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,
      `CREATE TABLE IF NOT EXISTS audit_logs (
        id VARCHAR(64) PRIMARY KEY,
        actor_email VARCHAR(191) NOT NULL,
        actor_role VARCHAR(32) NOT NULL DEFAULT 'SYSTEM',
        action VARCHAR(80) NOT NULL,
        target VARCHAR(160) NOT NULL,
        details TEXT NOT NULL,
        created_at VARCHAR(40) NOT NULL
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,
      `CREATE TABLE IF NOT EXISTS room_types (
        id VARCHAR(64) PRIMARY KEY,
        name VARCHAR(120) NOT NULL,
        code VARCHAR(24) NOT NULL UNIQUE,
        description TEXT NOT NULL,
        base_rate_cents INT NOT NULL,
        max_occupancy INT NOT NULL,
        archived_at VARCHAR(40) NULL,
        created_at VARCHAR(40) NOT NULL,
        updated_at VARCHAR(40) NOT NULL
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,
      `CREATE TABLE IF NOT EXISTS rooms (
        id VARCHAR(64) PRIMARY KEY,
        room_number VARCHAR(32) NOT NULL UNIQUE,
        floor VARCHAR(32) NOT NULL,
        room_type_id VARCHAR(64) NOT NULL,
        housekeeping_status VARCHAR(32) NOT NULL DEFAULT 'CLEAN',
        notes TEXT NOT NULL,
        archived_at VARCHAR(40) NULL,
        created_at VARCHAR(40) NOT NULL,
        updated_at VARCHAR(40) NOT NULL,
        CONSTRAINT fk_rooms_type FOREIGN KEY (room_type_id) REFERENCES room_types(id)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,
      `CREATE TABLE IF NOT EXISTS activity_categories (
        id VARCHAR(64) PRIMARY KEY,
        name VARCHAR(80) NOT NULL UNIQUE,
        created_at VARCHAR(40) NOT NULL,
        updated_at VARCHAR(40) NOT NULL
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,
      `CREATE TABLE IF NOT EXISTS activities (
        id VARCHAR(64) PRIMARY KEY,
        name VARCHAR(160) NOT NULL,
        category VARCHAR(80) NOT NULL,
        description TEXT NOT NULL,
        image_path VARCHAR(255) NOT NULL DEFAULT '',
        price_cents INT NOT NULL,
        duration_minutes INT NOT NULL,
        max_capacity_per_slot INT NOT NULL,
        is_active TINYINT(1) NOT NULL DEFAULT 1,
        archived_at VARCHAR(40) NULL,
        created_at VARCHAR(40) NOT NULL,
        updated_at VARCHAR(40) NOT NULL
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,
      `CREATE TABLE IF NOT EXISTS guests (
        id VARCHAR(64) PRIMARY KEY,
        email VARCHAR(191) NOT NULL UNIQUE,
        full_name VARCHAR(160) NOT NULL,
        phone VARCHAR(64) NOT NULL,
        loyalty_points INT NOT NULL DEFAULT 0,
        archived_at VARCHAR(40) NULL,
        created_at VARCHAR(40) NOT NULL,
        updated_at VARCHAR(40) NOT NULL
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,
      `CREATE TABLE IF NOT EXISTS reservations (
        id VARCHAR(64) PRIMARY KEY,
        confirmation_code VARCHAR(32) NOT NULL UNIQUE,
        room_id VARCHAR(64) NOT NULL,
        guest_id VARCHAR(64) NOT NULL,
        check_in_date VARCHAR(16) NOT NULL,
        check_out_date VARCHAR(16) NOT NULL,
        adults INT NOT NULL DEFAULT 1,
        children INT NOT NULL DEFAULT 0,
        status VARCHAR(32) NOT NULL,
        access_code VARCHAR(16) NULL,
        access_code_expired_at VARCHAR(40) NULL,
        final_invoice_number VARCHAR(32) NULL,
        notes TEXT NOT NULL,
        loyalty_points_awarded INT NOT NULL DEFAULT 0,
        rate_override_cents INT NULL,
        nightly_pricing_json TEXT NULL,
        legal_consent_accepted_at VARCHAR(40) NULL,
        payment_expires_at VARCHAR(40) NULL,
        created_at VARCHAR(40) NOT NULL,
        updated_at VARCHAR(40) NOT NULL,
        CONSTRAINT fk_res_room FOREIGN KEY (room_id) REFERENCES rooms(id),
        CONSTRAINT fk_res_guest FOREIGN KEY (guest_id) REFERENCES guests(id)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,
      `CREATE TABLE IF NOT EXISTS folio_entries (
        id VARCHAR(64) PRIMARY KEY,
        reservation_id VARCHAR(64) NOT NULL,
        entry_type VARCHAR(32) NOT NULL,
        description VARCHAR(255) NOT NULL,
        amount_cents INT NOT NULL,
        payment_method VARCHAR(32) NULL,
        reference_entry_id VARCHAR(64) NULL,
        created_by_email VARCHAR(191) NOT NULL,
        created_at VARCHAR(40) NOT NULL,
        CONSTRAINT fk_folio_res FOREIGN KEY (reservation_id) REFERENCES reservations(id)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,
      `CREATE TABLE IF NOT EXISTS activity_bookings (
        id VARCHAR(64) PRIMARY KEY,
        activity_id VARCHAR(64) NOT NULL,
        reservation_id VARCHAR(64) NOT NULL,
        slot_date VARCHAR(16) NOT NULL,
        slot_time VARCHAR(16) NOT NULL,
        quantity INT NOT NULL,
        total_cents INT NOT NULL,
        legal_consent_accepted_at VARCHAR(40) NULL,
        created_at VARCHAR(40) NOT NULL,
        CONSTRAINT fk_ab_act FOREIGN KEY (activity_id) REFERENCES activities(id),
        CONSTRAINT fk_ab_res FOREIGN KEY (reservation_id) REFERENCES reservations(id)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,
      `CREATE TABLE IF NOT EXISTS payment_attempts (
        id VARCHAR(64) PRIMARY KEY,
        provider VARCHAR(32) NOT NULL,
        provider_session_id VARCHAR(191) NOT NULL,
        request_id VARCHAR(64) NOT NULL UNIQUE,
        reservation_id VARCHAR(64) NOT NULL,
        amount_cents INT NOT NULL,
        currency VARCHAR(8) NOT NULL,
        status VARCHAR(24) NOT NULL,
        description VARCHAR(255) NOT NULL,
        created_at VARCHAR(40) NOT NULL,
        paid_at VARCHAR(40) NULL,
        UNIQUE KEY uniq_provider_session (provider, provider_session_id)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,
      `CREATE TABLE IF NOT EXISTS maintenance_issues (
        id VARCHAR(64) PRIMARY KEY,
        room_id VARCHAR(64) NOT NULL,
        title VARCHAR(160) NOT NULL,
        description TEXT NOT NULL,
        severity VARCHAR(24) NOT NULL,
        status VARCHAR(24) NOT NULL,
        reported_by_email VARCHAR(191) NOT NULL,
        resolved_by_email VARCHAR(191) NULL,
        resolved_at VARCHAR(40) NULL,
        created_at VARCHAR(40) NOT NULL,
        updated_at VARCHAR(40) NOT NULL,
        CONSTRAINT fk_maint_room FOREIGN KEY (room_id) REFERENCES rooms(id)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,
      `CREATE TABLE IF NOT EXISTS invoice_sequences (
        invoice_year INT PRIMARY KEY,
        last_number INT NOT NULL DEFAULT 0
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,
      `CREATE TABLE IF NOT EXISTS captcha_used_challenges (
        challenge_hash VARCHAR(128) PRIMARY KEY,
        expires_at VARCHAR(40) NOT NULL
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,
      `CREATE TABLE IF NOT EXISTS captcha_cap_tokens (
        token_key VARCHAR(160) PRIMARY KEY,
        expires_at VARCHAR(40) NOT NULL
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,
    ];
  }

  const boolType = dialect === 'postgres' ? 'BOOLEAN' : 'INTEGER';
  const boolTrue = dialect === 'postgres' ? 'TRUE' : '1';
  const boolFalse = dialect === 'postgres' ? 'FALSE' : '0';

  return [
    `CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      email TEXT NOT NULL UNIQUE,
      full_name TEXT NOT NULL,
      role TEXT NOT NULL,
      password_hash TEXT NOT NULL,
      is_immutable ${boolType} NOT NULL DEFAULT ${boolFalse},
      is_active ${boolType} NOT NULL DEFAULT ${boolTrue},
      must_change_password ${boolType} NOT NULL DEFAULT ${boolFalse},
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    )`,
    `CREATE TABLE IF NOT EXISTS hotel_settings (
      id INTEGER PRIMARY KEY,
      hotel_name TEXT NOT NULL,
      hotel_tagline TEXT NOT NULL,
      logo_path TEXT NOT NULL DEFAULT '',
      address TEXT NOT NULL,
      city TEXT NOT NULL,
      country TEXT NOT NULL,
      phone TEXT NOT NULL,
      contact_email TEXT NOT NULL,
      tax_id TEXT NOT NULL DEFAULT '',
      timezone TEXT NOT NULL,
      currency TEXT NOT NULL,
      check_in_time TEXT NOT NULL,
      check_out_time TEXT NOT NULL,
      tax_rate_basis_points INTEGER NOT NULL DEFAULT 1000,
      loyalty_enabled ${boolType} NOT NULL DEFAULT ${boolTrue},
      loyalty_points_per_dollar INTEGER NOT NULL DEFAULT 10,
      loyalty_redemption_cents_per_point INTEGER NOT NULL DEFAULT 1,
      bronze_min_points INTEGER NOT NULL DEFAULT 0,
      silver_min_points INTEGER NOT NULL DEFAULT 1000,
      gold_min_points INTEGER NOT NULL DEFAULT 5000,
      bronze_perks TEXT NOT NULL DEFAULT '',
      silver_perks TEXT NOT NULL DEFAULT '',
      gold_perks TEXT NOT NULL DEFAULT '',
      email_notifications_enabled ${boolType} NOT NULL DEFAULT ${boolFalse},
      email_staff_verification ${boolType} NOT NULL DEFAULT ${boolTrue},
      email_booking_confirmations ${boolType} NOT NULL DEFAULT ${boolTrue},
      email_activity_notifications ${boolType} NOT NULL DEFAULT ${boolTrue},
      email_checkout_invoices ${boolType} NOT NULL DEFAULT ${boolTrue},
      smtp_host TEXT NOT NULL,
      smtp_port INTEGER NOT NULL DEFAULT 587,
      smtp_user TEXT NOT NULL,
      smtp_from_email TEXT NOT NULL,
      smtp_password_enc TEXT,
      oidc_enabled ${boolType} NOT NULL DEFAULT ${boolFalse},
      oidc_issuer_url TEXT NOT NULL,
      oidc_client_id TEXT NOT NULL,
      oidc_client_secret_enc TEXT,
      oidc_redirect_uri TEXT NOT NULL DEFAULT '',
      oidc_access_policy TEXT NOT NULL DEFAULT 'ALLOWED_DOMAINS',
      oidc_allowed_domains TEXT NOT NULL DEFAULT '',
      oidc_default_role TEXT NOT NULL DEFAULT 'FRONT_DESK',
      allow_local_staff_login ${boolType} NOT NULL DEFAULT ${boolFalse},
      guest_auth_mode TEXT NOT NULL DEFAULT 'BOTH',
      workos_client_id TEXT NOT NULL,
      workos_api_key_enc TEXT,
      workos_redirect_uri TEXT NOT NULL DEFAULT '',
      payment_provider TEXT NOT NULL DEFAULT 'NONE',
      online_payment_limit_cents INTEGER NOT NULL DEFAULT 50000,
      online_payment_limit_scope TEXT NOT NULL DEFAULT 'PER_TRANSACTION',
      stripe_publishable_key TEXT NOT NULL,
      stripe_secret_key_enc TEXT,
      stripe_webhook_secret_enc TEXT,
      airwallex_environment TEXT NOT NULL DEFAULT 'SANDBOX',
      airwallex_client_id TEXT NOT NULL,
      airwallex_api_key_enc TEXT,
      airwallex_webhook_secret_enc TEXT,
      captcha_provider TEXT NOT NULL DEFAULT 'NONE',
      captcha_site_key TEXT NOT NULL DEFAULT '',
      captcha_secret_key_enc TEXT,
      captcha_altcha_hmac_key_enc TEXT,
      captcha_cap_endpoint TEXT NOT NULL DEFAULT '',
      captcha_cap_hmac_key_enc TEXT,
      captcha_recaptcha_min_score_bps INTEGER NOT NULL DEFAULT 500,
      captcha_actions_json TEXT,
      terms_mode TEXT NOT NULL DEFAULT 'DISABLED',
      terms_external_url TEXT NOT NULL DEFAULT '',
      terms_content TEXT NOT NULL DEFAULT '',
      privacy_mode TEXT NOT NULL DEFAULT 'DISABLED',
      privacy_external_url TEXT NOT NULL DEFAULT '',
      privacy_content TEXT NOT NULL DEFAULT '',
      cookie_policy_mode TEXT NOT NULL DEFAULT 'DISABLED',
      cookie_policy_external_url TEXT NOT NULL DEFAULT '',
      cookie_policy_content TEXT NOT NULL DEFAULT '',
      legal_updated_at TEXT NOT NULL DEFAULT '',
      public_booking_enabled ${boolType} NOT NULL DEFAULT ${boolTrue},
      audit_auto_clear_enabled ${boolType} NOT NULL DEFAULT ${boolFalse},
      last_audit_cleanup_at TEXT NOT NULL DEFAULT '',
      updated_at TEXT NOT NULL
    )`,
    `CREATE TABLE IF NOT EXISTS oidc_whitelist (
      id TEXT PRIMARY KEY,
      email TEXT NOT NULL UNIQUE,
      role TEXT NOT NULL,
      created_at TEXT NOT NULL
    )`,
    `CREATE TABLE IF NOT EXISTS loyalty_tiers (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      min_points INTEGER NOT NULL DEFAULT 0,
      badge_color TEXT NOT NULL DEFAULT '#8B5E3C',
      earn_multiplier_bps INTEGER NOT NULL DEFAULT 100,
      benefits TEXT NOT NULL DEFAULT '',
      sort_order INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    )`,
    `CREATE TABLE IF NOT EXISTS price_modifiers (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      is_active ${boolType} NOT NULL DEFAULT ${boolTrue},
      priority INTEGER NOT NULL DEFAULT 10,
      stack_mode TEXT NOT NULL DEFAULT 'STACKABLE',
      percentage_bps INTEGER NOT NULL DEFAULT 0,
      target_scope TEXT NOT NULL DEFAULT 'ENTIRE_HOTEL',
      target_room_type_id TEXT,
      target_floor TEXT,
      target_room_id TEXT,
      condition_type TEXT NOT NULL DEFAULT 'SEASONAL',
      start_date TEXT,
      end_date TEXT,
      days_of_week TEXT NOT NULL DEFAULT '[]',
      evaluation_scope TEXT,
      threshold_operator TEXT,
      threshold_value INTEGER,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    )`,
    `CREATE TABLE IF NOT EXISTS sessions (
      token_hash TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      expires_at TEXT NOT NULL,
      created_at TEXT NOT NULL
    )`,
    `CREATE TABLE IF NOT EXISTS guest_sessions (
      token_hash TEXT PRIMARY KEY,
      auth_method TEXT NOT NULL,
      guest_email TEXT,
      guest_name TEXT,
      reservation_id TEXT,
      expires_at TEXT NOT NULL,
      created_at TEXT NOT NULL
    )`,
    `CREATE TABLE IF NOT EXISTS audit_logs (
      id TEXT PRIMARY KEY,
      actor_email TEXT NOT NULL,
      actor_role TEXT NOT NULL DEFAULT 'SYSTEM',
      action TEXT NOT NULL,
      target TEXT NOT NULL,
      details TEXT NOT NULL,
      created_at TEXT NOT NULL
    )`,
    `CREATE TABLE IF NOT EXISTS room_types (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      code TEXT NOT NULL UNIQUE,
      description TEXT NOT NULL,
      base_rate_cents INTEGER NOT NULL,
      max_occupancy INTEGER NOT NULL,
      archived_at TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    )`,
    `CREATE TABLE IF NOT EXISTS rooms (
      id TEXT PRIMARY KEY,
      room_number TEXT NOT NULL UNIQUE,
      floor TEXT NOT NULL,
      room_type_id TEXT NOT NULL REFERENCES room_types(id),
      housekeeping_status TEXT NOT NULL DEFAULT 'CLEAN',
      notes TEXT NOT NULL,
      archived_at TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    )`,
    `CREATE TABLE IF NOT EXISTS activity_categories (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL UNIQUE,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    )`,
    `CREATE TABLE IF NOT EXISTS activities (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      category TEXT NOT NULL,
      description TEXT NOT NULL,
      image_path TEXT NOT NULL DEFAULT '',
      price_cents INTEGER NOT NULL,
      duration_minutes INTEGER NOT NULL,
      max_capacity_per_slot INTEGER NOT NULL,
      is_active ${boolType} NOT NULL DEFAULT ${boolTrue},
      archived_at TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    )`,
    `CREATE TABLE IF NOT EXISTS guests (
      id TEXT PRIMARY KEY,
      email TEXT NOT NULL UNIQUE,
      full_name TEXT NOT NULL,
      phone TEXT NOT NULL,
      loyalty_points INTEGER NOT NULL DEFAULT 0,
      archived_at TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    )`,
    `CREATE TABLE IF NOT EXISTS reservations (
      id TEXT PRIMARY KEY,
      confirmation_code TEXT NOT NULL UNIQUE,
      room_id TEXT NOT NULL REFERENCES rooms(id),
      guest_id TEXT NOT NULL REFERENCES guests(id),
      check_in_date TEXT NOT NULL,
      check_out_date TEXT NOT NULL,
      adults INTEGER NOT NULL DEFAULT 1,
      children INTEGER NOT NULL DEFAULT 0,
      status TEXT NOT NULL,
      access_code TEXT,
      access_code_expired_at TEXT,
      final_invoice_number TEXT,
      notes TEXT NOT NULL,
      loyalty_points_awarded INTEGER NOT NULL DEFAULT 0,
      rate_override_cents INTEGER,
      nightly_pricing_json TEXT,
      legal_consent_accepted_at TEXT,
      payment_expires_at TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    )`,
    `CREATE TABLE IF NOT EXISTS folio_entries (
      id TEXT PRIMARY KEY,
      reservation_id TEXT NOT NULL REFERENCES reservations(id),
      entry_type TEXT NOT NULL,
      description TEXT NOT NULL,
      amount_cents INTEGER NOT NULL,
      payment_method TEXT,
      reference_entry_id TEXT,
      created_by_email TEXT NOT NULL,
      created_at TEXT NOT NULL
    )`,
    `CREATE TABLE IF NOT EXISTS activity_bookings (
      id TEXT PRIMARY KEY,
      activity_id TEXT NOT NULL REFERENCES activities(id),
      reservation_id TEXT NOT NULL REFERENCES reservations(id),
      slot_date TEXT NOT NULL,
      slot_time TEXT NOT NULL,
      quantity INTEGER NOT NULL,
      total_cents INTEGER NOT NULL,
      legal_consent_accepted_at TEXT,
      created_at TEXT NOT NULL
    )`,
    `CREATE TABLE IF NOT EXISTS payment_attempts (
      id TEXT PRIMARY KEY,
      provider TEXT NOT NULL,
      provider_session_id TEXT NOT NULL,
      request_id TEXT NOT NULL UNIQUE,
      reservation_id TEXT NOT NULL,
      amount_cents INTEGER NOT NULL,
      currency TEXT NOT NULL,
      status TEXT NOT NULL,
      description TEXT NOT NULL,
      created_at TEXT NOT NULL,
      paid_at TEXT,
      UNIQUE (provider, provider_session_id)
    )`,
    `CREATE TABLE IF NOT EXISTS maintenance_issues (
      id TEXT PRIMARY KEY,
      room_id TEXT NOT NULL REFERENCES rooms(id),
      title TEXT NOT NULL,
      description TEXT NOT NULL,
      severity TEXT NOT NULL,
      status TEXT NOT NULL,
      reported_by_email TEXT NOT NULL,
      resolved_by_email TEXT,
      resolved_at TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    )`,
    `CREATE TABLE IF NOT EXISTS invoice_sequences (
      invoice_year INTEGER PRIMARY KEY,
      last_number INTEGER NOT NULL DEFAULT 0
    )`,
    `CREATE TABLE IF NOT EXISTS captcha_used_challenges (
      challenge_hash TEXT PRIMARY KEY,
      expires_at TEXT NOT NULL
    )`,
    `CREATE TABLE IF NOT EXISTS captcha_cap_tokens (
      token_key TEXT PRIMARY KEY,
      expires_at TEXT NOT NULL
    )`,
  ];
}

export class SqlPmsRepository implements IPmsRepository {
  private readonly db: SqlExecutor;

  constructor(executor: SqlExecutor) {
    this.db = executor;
  }

  getDialect(): DatabaseDialect {
    return this.db.dialect;
  }

  async ping(): Promise<boolean> {
    try {
      await this.db.query('SELECT 1 AS ok');
      return true;
    } catch {
      return false;
    }
  }

  async close(): Promise<void> {
    await this.db.close();
  }

  private async ensureColumn(
    tableName: string,
    columnName: string,
    definitionSql: string
  ): Promise<void> {
    if (this.db.dialect === 'sqlite') {
      const cols = await this.db.query(`PRAGMA table_info(${tableName})`);
      if (!cols.some((c) => toStr(c.name) === columnName)) {
        await this.db.execute(`ALTER TABLE ${tableName} ADD COLUMN ${columnName} ${definitionSql}`);
      }
      return;
    }
    if (this.db.dialect === 'postgres') {
      await this.db.execute(
        `ALTER TABLE ${tableName} ADD COLUMN IF NOT EXISTS ${columnName} ${definitionSql}`
      );
      return;
    }
    const rows = await this.db.query(
      `SELECT COLUMN_NAME FROM information_schema.columns
       WHERE table_schema = DATABASE() AND table_name = ? AND column_name = ?`,
      [tableName, columnName]
    );
    if (rows.length === 0) {
      await this.db.execute(`ALTER TABLE ${tableName} ADD COLUMN ${columnName} ${definitionSql}`);
    }
  }

  async initSchema(): Promise<void> {
    const ddl = getDdlStatements(this.db.dialect);
    await this.db.execBatch(ddl);

    const boolType =
      this.db.dialect === 'postgres'
        ? 'BOOLEAN'
        : this.db.dialect === 'mysql'
          ? 'TINYINT(1)'
          : 'INTEGER';
    const boolTrue = this.db.dialect === 'postgres' ? 'TRUE' : '1';
    const boolFalse = this.db.dialect === 'postgres' ? 'FALSE' : '0';
    const intType = this.db.dialect === 'mysql' ? 'INT' : 'INTEGER';
    const textEmpty =
      this.db.dialect === 'mysql' ? "VARCHAR(255) NOT NULL DEFAULT ''" : "TEXT NOT NULL DEFAULT ''";
    const textNull = 'TEXT NULL';

    // Idempotent column migrations for existing DBs
    await this.ensureColumn('users', 'must_change_password', `${boolType} NOT NULL DEFAULT ${boolFalse}`);
    await this.ensureColumn('hotel_settings', 'logo_path', textEmpty);
    await this.ensureColumn('hotel_settings', 'tax_id', textEmpty);
    await this.ensureColumn('hotel_settings', 'loyalty_redemption_cents_per_point', `${intType} NOT NULL DEFAULT 1`);
    await this.ensureColumn('hotel_settings', 'bronze_min_points', `${intType} NOT NULL DEFAULT 0`);
    await this.ensureColumn('hotel_settings', 'silver_min_points', `${intType} NOT NULL DEFAULT 1000`);
    await this.ensureColumn('hotel_settings', 'gold_min_points', `${intType} NOT NULL DEFAULT 5000`);
    await this.ensureColumn('hotel_settings', 'bronze_perks', textEmpty);
    await this.ensureColumn('hotel_settings', 'silver_perks', textEmpty);
    await this.ensureColumn('hotel_settings', 'gold_perks', textEmpty);
    await this.ensureColumn('hotel_settings', 'oidc_enabled', `${boolType} NOT NULL DEFAULT ${boolFalse}`);
    await this.ensureColumn('hotel_settings', 'oidc_redirect_uri', textEmpty);
    await this.ensureColumn(
      'hotel_settings',
      'oidc_access_policy',
      this.db.dialect === 'mysql'
        ? "VARCHAR(32) NOT NULL DEFAULT 'ALLOWED_DOMAINS'"
        : "TEXT NOT NULL DEFAULT 'ALLOWED_DOMAINS'"
    );
    await this.ensureColumn('hotel_settings', 'oidc_allowed_domains', textNull);
    await this.ensureColumn(
      'hotel_settings',
      'oidc_default_role',
      this.db.dialect === 'mysql'
        ? "VARCHAR(32) NOT NULL DEFAULT 'FRONT_DESK'"
        : "TEXT NOT NULL DEFAULT 'FRONT_DESK'"
    );
    await this.ensureColumn('hotel_settings', 'allow_local_staff_login', `${boolType} NOT NULL DEFAULT ${boolFalse}`);
    await this.ensureColumn('hotel_settings', 'email_staff_verification', `${boolType} NOT NULL DEFAULT ${boolTrue}`);
    await this.ensureColumn('hotel_settings', 'email_booking_confirmations', `${boolType} NOT NULL DEFAULT ${boolTrue}`);
    await this.ensureColumn('hotel_settings', 'email_activity_notifications', `${boolType} NOT NULL DEFAULT ${boolTrue}`);
    await this.ensureColumn('hotel_settings', 'email_checkout_invoices', `${boolType} NOT NULL DEFAULT ${boolTrue}`);
    await this.ensureColumn('hotel_settings', 'guest_auth_mode', this.db.dialect === 'mysql' ? "VARCHAR(32) NOT NULL DEFAULT 'BOTH'" : "TEXT NOT NULL DEFAULT 'BOTH'");
    await this.ensureColumn('hotel_settings', 'workos_redirect_uri', textEmpty);
    await this.ensureColumn('hotel_settings', 'payment_provider', this.db.dialect === 'mysql' ? "VARCHAR(32) NOT NULL DEFAULT 'NONE'" : "TEXT NOT NULL DEFAULT 'NONE'");
    await this.ensureColumn('hotel_settings', 'online_payment_limit_cents', `${intType} NOT NULL DEFAULT 50000`);
    await this.ensureColumn('hotel_settings', 'online_payment_limit_scope', this.db.dialect === 'mysql' ? "VARCHAR(32) NOT NULL DEFAULT 'PER_TRANSACTION'" : "TEXT NOT NULL DEFAULT 'PER_TRANSACTION'");
    await this.ensureColumn('hotel_settings', 'airwallex_environment', this.db.dialect === 'mysql' ? "VARCHAR(32) NOT NULL DEFAULT 'SANDBOX'" : "TEXT NOT NULL DEFAULT 'SANDBOX'");
    await this.ensureColumn('hotel_settings', 'airwallex_webhook_secret_enc', textNull);
    await this.ensureColumn('hotel_settings', 'captcha_provider', this.db.dialect === 'mysql' ? "VARCHAR(32) NOT NULL DEFAULT 'NONE'" : "TEXT NOT NULL DEFAULT 'NONE'");
    await this.ensureColumn('hotel_settings', 'captcha_site_key', this.db.dialect === 'mysql' ? "VARCHAR(300) NOT NULL DEFAULT ''" : "TEXT NOT NULL DEFAULT ''");
    await this.ensureColumn('hotel_settings', 'captcha_secret_key_enc', textNull);
    await this.ensureColumn('hotel_settings', 'captcha_altcha_hmac_key_enc', textNull);
    await this.ensureColumn(
      'hotel_settings',
      'captcha_cap_endpoint',
      this.db.dialect === 'mysql' ? "VARCHAR(400) NOT NULL DEFAULT ''" : "TEXT NOT NULL DEFAULT ''"
    );
    await this.ensureColumn('hotel_settings', 'captcha_cap_hmac_key_enc', textNull);
    await this.ensureColumn('hotel_settings', 'captcha_recaptcha_min_score_bps', `${intType} NOT NULL DEFAULT 500`);
    await this.ensureColumn('hotel_settings', 'captcha_actions_json', textNull);
    await this.ensureColumn('audit_logs', 'actor_role', this.db.dialect === 'mysql' ? "VARCHAR(32) NOT NULL DEFAULT 'SYSTEM'" : "TEXT NOT NULL DEFAULT 'SYSTEM'");
    await this.ensureColumn('reservations', 'rate_override_cents', `${intType} NULL`);
    await this.ensureColumn('reservations', 'nightly_pricing_json', textNull);
    await this.ensureColumn('reservations', 'legal_consent_accepted_at', textNull);
    await this.ensureColumn('activity_bookings', 'legal_consent_accepted_at', textNull);
    const legalModeCol =
      this.db.dialect === 'mysql' ? "VARCHAR(24) NOT NULL DEFAULT 'DISABLED'" : "TEXT NOT NULL DEFAULT 'DISABLED'";
    const legalUrlCol =
      this.db.dialect === 'mysql' ? "VARCHAR(500) NOT NULL DEFAULT ''" : "TEXT NOT NULL DEFAULT ''";
    const legalContentCol = this.db.dialect === 'mysql' ? 'LONGTEXT NULL' : "TEXT NOT NULL DEFAULT ''";
    await this.ensureColumn('hotel_settings', 'terms_mode', legalModeCol);
    await this.ensureColumn('hotel_settings', 'terms_external_url', legalUrlCol);
    await this.ensureColumn('hotel_settings', 'terms_content', legalContentCol);
    await this.ensureColumn('hotel_settings', 'privacy_mode', legalModeCol);
    await this.ensureColumn('hotel_settings', 'privacy_external_url', legalUrlCol);
    await this.ensureColumn('hotel_settings', 'privacy_content', legalContentCol);
    await this.ensureColumn('hotel_settings', 'cookie_policy_mode', legalModeCol);
    await this.ensureColumn('hotel_settings', 'cookie_policy_external_url', legalUrlCol);
    await this.ensureColumn('hotel_settings', 'cookie_policy_content', legalContentCol);
    await this.ensureColumn(
      'hotel_settings',
      'legal_updated_at',
      this.db.dialect === 'mysql' ? "VARCHAR(40) NOT NULL DEFAULT ''" : "TEXT NOT NULL DEFAULT ''"
    );
    await this.ensureColumn(
      'hotel_settings',
      'public_booking_enabled',
      `${boolType} NOT NULL DEFAULT ${boolTrue}`
    );
    await this.ensureColumn(
      'hotel_settings',
      'audit_auto_clear_enabled',
      `${boolType} NOT NULL DEFAULT ${boolFalse}`
    );
    await this.ensureColumn(
      'hotel_settings',
      'last_audit_cleanup_at',
      this.db.dialect === 'mysql' ? "VARCHAR(40) NOT NULL DEFAULT ''" : "TEXT NOT NULL DEFAULT ''"
    );
    await this.ensureColumn('reservations', 'payment_expires_at', textNull);

    const existing = await this.db.query('SELECT id FROM hotel_settings WHERE id = ?', [1]);
    if (existing.length === 0) {
      const now = new Date().toISOString();
      await this.db.execute(
        `INSERT INTO hotel_settings (
          id, hotel_name, hotel_tagline, logo_path, address, city, country, phone, contact_email, tax_id,
          timezone, currency, check_in_time, check_out_time, tax_rate_basis_points,
          loyalty_enabled, loyalty_points_per_dollar, loyalty_redemption_cents_per_point,
          bronze_min_points, silver_min_points, gold_min_points, bronze_perks, silver_perks, gold_perks,
          email_notifications_enabled, email_staff_verification, email_booking_confirmations,
          email_activity_notifications, email_checkout_invoices,
          smtp_host, smtp_port, smtp_user, smtp_from_email, smtp_password_enc,
          oidc_enabled, oidc_issuer_url, oidc_client_id, oidc_client_secret_enc,
          oidc_redirect_uri, oidc_access_policy, oidc_allowed_domains, oidc_default_role, allow_local_staff_login,
          guest_auth_mode, workos_client_id, workos_api_key_enc, workos_redirect_uri,
          payment_provider, online_payment_limit_cents, online_payment_limit_scope,
          stripe_publishable_key, stripe_secret_key_enc, stripe_webhook_secret_enc,
          airwallex_environment, airwallex_client_id, airwallex_api_key_enc, airwallex_webhook_secret_enc,
          captcha_provider, captcha_site_key, captcha_secret_key_enc, captcha_altcha_hmac_key_enc,
          captcha_cap_endpoint, captcha_cap_hmac_key_enc,
          captcha_recaptcha_min_score_bps, captcha_actions_json,
          terms_mode, terms_external_url, terms_content,
          privacy_mode, privacy_external_url, privacy_content,
          cookie_policy_mode, cookie_policy_external_url, cookie_policy_content,
          legal_updated_at, public_booking_enabled, audit_auto_clear_enabled, last_audit_cleanup_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          1,
          '',
          '',
          '',
          '',
          '',
          '',
          '',
          '',
          '',
          'UTC',
          'USD',
          '',
          '',
          1200,
          false,
          10,
          1,
          0,
          1000,
          5000,
          '',
          '',
          '',
          false,
          true,
          true,
          true,
          true,
          '',
          587,
          '',
          '',
          null,
          false,
          '',
          '',
          null,
          '',
          'ALLOWED_DOMAINS',
          '',
          UserRole.FRONT_DESK,
          false,
          GuestAuthMode.CHECKIN_CODE_ONLY,
          '',
          null,
          '',
          PaymentGatewayProvider.NONE,
          50000,
          OnlinePaymentLimitScope.PER_TRANSACTION,
          '',
          null,
          null,
          AirwallexEnvironment.SANDBOX,
          '',
          null,
          null,
          CaptchaProvider.NONE,
          '',
          null,
          null,
          '',
          null,
          500,
          JSON.stringify(DEFAULT_CAPTCHA_ACTIONS),
          LegalPolicyMode.DISABLED,
          '',
          '',
          LegalPolicyMode.DISABLED,
          '',
          '',
          LegalPolicyMode.DISABLED,
          '',
          '',
          '',
          true,
          false,
          '',
          now,
        ]
      );
    }
  }

  // =========================================================================
  // USERS & AUTH
  // =========================================================================
  async findUserById(id: string): Promise<UserRecord | null> {
    const rows = await this.db.query('SELECT * FROM users WHERE id = ? LIMIT 1', [id]);
    return rows.length > 0 ? mapUserRow(rows[0]) : null;
  }

  async findUserByEmail(email: string): Promise<UserRecord | null> {
    const normalized = email.trim().toLowerCase();
    const rows = await this.db.query('SELECT * FROM users WHERE LOWER(email) = ? LIMIT 1', [
      normalized,
    ]);
    return rows.length > 0 ? mapUserRow(rows[0]) : null;
  }

  async listUsers(): Promise<UserRecord[]> {
    const rows = await this.db.query(
      'SELECT * FROM users ORDER BY is_immutable DESC, created_at ASC'
    );
    return rows.map(mapUserRow);
  }

  async hasMasterAdmin(): Promise<boolean> {
    const rows = await this.db.query('SELECT id FROM users WHERE role = ? LIMIT 1', [
      UserRole.MASTER_ADMIN,
    ]);
    return rows.length > 0;
  }

  async createUser(params: CreateUserParams): Promise<UserRecord> {
    if (params.role === UserRole.MASTER_ADMIN) {
      throw new Error('MASTER_ADMIN accounts must be created via bootstrapper');
    }
    const now = new Date().toISOString();
    const email = params.email.trim().toLowerCase();
    await this.db.execute(
      `INSERT INTO users (id, email, full_name, role, password_hash, is_immutable, is_active, must_change_password, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        params.id,
        email,
        params.fullName.trim(),
        params.role,
        params.passwordHash,
        false,
        true,
        Boolean(params.mustChangePassword),
        now,
        now,
      ]
    );
    const created = await this.findUserById(params.id);
    if (!created) throw new Error('Failed to read created user');
    return created;
  }

  async upsertMasterAdmin(params: {
    id: string;
    email: string;
    fullName: string;
    passwordHash: string;
  }): Promise<UserRecord> {
    const email = params.email.trim().toLowerCase();
    const now = new Date().toISOString();

    return this.db.withTransaction(async (tx) => {
      const existingMaster = await tx.query('SELECT * FROM users WHERE role = ? LIMIT 1', [
        UserRole.MASTER_ADMIN,
      ]);

      if (existingMaster.length > 0) {
        const masterId = toStr(existingMaster[0].id);
        await tx.execute(
          `UPDATE users SET email = ?, full_name = ?, password_hash = ?, is_immutable = ?, is_active = ?, must_change_password = ?, updated_at = ? WHERE id = ?`,
          [email, params.fullName.trim(), params.passwordHash, true, true, false, now, masterId]
        );
        const rows = await tx.query('SELECT * FROM users WHERE id = ? LIMIT 1', [masterId]);
        return mapUserRow(rows[0]);
      }

      const existingByEmail = await tx.query(
        'SELECT * FROM users WHERE LOWER(email) = ? LIMIT 1',
        [email]
      );
      if (existingByEmail.length > 0) {
        const existingId = toStr(existingByEmail[0].id);
        await tx.execute(
          `UPDATE users SET role = ?, full_name = ?, password_hash = ?, is_immutable = ?, is_active = ?, must_change_password = ?, updated_at = ? WHERE id = ?`,
          [
            UserRole.MASTER_ADMIN,
            params.fullName.trim(),
            params.passwordHash,
            true,
            true,
            false,
            now,
            existingId,
          ]
        );
        const rows = await tx.query('SELECT * FROM users WHERE id = ? LIMIT 1', [existingId]);
        return mapUserRow(rows[0]);
      }

      await tx.execute(
        `INSERT INTO users (id, email, full_name, role, password_hash, is_immutable, is_active, must_change_password, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          params.id,
          email,
          params.fullName.trim(),
          UserRole.MASTER_ADMIN,
          params.passwordHash,
          true,
          true,
          false,
          now,
          now,
        ]
      );
      const rows = await tx.query('SELECT * FROM users WHERE id = ? LIMIT 1', [params.id]);
      return mapUserRow(rows[0]);
    });
  }

  async updateUserActiveStatus(id: string, isActive: boolean): Promise<UserRecord> {
    const existing = await this.findUserById(id);
    if (!existing) throw new Error('User not found');
    if (existing.isImmutable || existing.role === UserRole.MASTER_ADMIN) {
      throw new Error('MASTER_ADMIN account is immutable and cannot be modified');
    }
    const now = new Date().toISOString();
    await this.db.execute('UPDATE users SET is_active = ?, updated_at = ? WHERE id = ?', [
      isActive,
      now,
      id,
    ]);
    const updated = await this.findUserById(id);
    if (!updated) throw new Error('User not found after update');
    return updated;
  }

  async updateUserRole(id: string, role: UserRole): Promise<UserRecord> {
    const existing = await this.findUserById(id);
    if (!existing) throw new DomainConflictError('User not found', 404);
    if (existing.isImmutable || existing.role === UserRole.MASTER_ADMIN) {
      throw new DomainConflictError('MASTER_ADMIN account is immutable and cannot be modified', 403);
    }
    if (role === UserRole.MASTER_ADMIN) {
      throw new DomainConflictError('Cannot assign MASTER_ADMIN role', 403);
    }
    const now = new Date().toISOString();
    await this.db.execute('UPDATE users SET role = ?, updated_at = ? WHERE id = ?', [role, now, id]);
    const updated = await this.findUserById(id);
    if (!updated) throw new Error('User not found after update');
    return updated;
  }

  async updateUserPassword(
    id: string,
    passwordHash: string,
    mustChangePassword: boolean
  ): Promise<UserRecord> {
    const existing = await this.findUserById(id);
    if (!existing) throw new DomainConflictError('User not found', 404);
    const now = new Date().toISOString();
    await this.db.execute(
      'UPDATE users SET password_hash = ?, must_change_password = ?, updated_at = ? WHERE id = ?',
      [passwordHash, mustChangePassword, now, id]
    );
    const updated = await this.findUserById(id);
    if (!updated) throw new Error('User not found after update');
    return updated;
  }

  async deleteUser(id: string): Promise<void> {
    const existing = await this.findUserById(id);
    if (!existing) throw new Error('User not found');
    if (existing.isImmutable || existing.role === UserRole.MASTER_ADMIN) {
      throw new Error('MASTER_ADMIN account is immutable and cannot be deleted');
    }
    await this.db.execute('DELETE FROM users WHERE id = ?', [id]);
  }

  // =========================================================================
  // OIDC STAFF WHITELIST
  // =========================================================================
  async listOidcWhitelist(): Promise<OidcWhitelistEntry[]> {
    const rows = await this.db.query('SELECT * FROM oidc_whitelist ORDER BY created_at ASC');
    return rows.map(mapOidcWhitelistRow);
  }

  async findOidcWhitelistByEmail(email: string): Promise<OidcWhitelistEntry | null> {
    const rows = await this.db.query('SELECT * FROM oidc_whitelist WHERE LOWER(email) = ? LIMIT 1', [
      email.trim().toLowerCase(),
    ]);
    return rows.length > 0 ? mapOidcWhitelistRow(rows[0]) : null;
  }

  async upsertOidcWhitelistEntry(email: string, role: UserRole): Promise<OidcWhitelistEntry> {
    const normalized = email.trim().toLowerCase();
    const existing = await this.findOidcWhitelistByEmail(normalized);
    if (existing) {
      await this.db.execute('UPDATE oidc_whitelist SET role = ? WHERE id = ?', [role, existing.id]);
      return { ...existing, role };
    }
    const id = crypto.randomUUID();
    const now = new Date().toISOString();
    await this.db.execute(
      'INSERT INTO oidc_whitelist (id, email, role, created_at) VALUES (?, ?, ?, ?)',
      [id, normalized, role, now]
    );
    return { id, email: normalized, role, createdAt: now };
  }

  async deleteOidcWhitelistEntry(id: string): Promise<void> {
    await this.db.execute('DELETE FROM oidc_whitelist WHERE id = ?', [id]);
  }

  // =========================================================================
  // HOTEL SETTINGS & DYNAMIC LOYALTY TIERS
  // =========================================================================
  async getHotelSettings(): Promise<HotelSettingsRecord> {
    const [rows, tierRows] = await Promise.all([
      this.db.query('SELECT * FROM hotel_settings WHERE id = ? LIMIT 1', [1]),
      this.db.query('SELECT * FROM loyalty_tiers ORDER BY sort_order ASC, min_points ASC'),
    ]);
    if (rows.length === 0) throw new Error('HotelSettings singleton row not initialized');
    return mapSettingsRow(rows[0], tierRows.map(mapLoyaltyTierRow));
  }

  async updateBrandingSettings(input: UpdateBrandingSettingsInput): Promise<HotelSettingsRecord> {
    const now = new Date().toISOString();
    await this.db.execute(
      `UPDATE hotel_settings SET
        hotel_name = ?, hotel_tagline = ?, address = ?, city = ?, country = ?,
        phone = ?, contact_email = ?, tax_id = ?, timezone = ?, currency = ?,
        check_in_time = ?, check_out_time = ?, tax_rate_basis_points = ?,
        loyalty_enabled = ?, loyalty_points_per_dollar = ?, public_booking_enabled = ?, updated_at = ?
       WHERE id = ?`,
      [
        input.hotelName,
        input.hotelTagline,
        input.address,
        input.city,
        input.country,
        input.phone,
        input.contactEmail,
        input.taxId,
        input.timezone,
        input.currency,
        input.checkInTime,
        input.checkOutTime,
        input.taxRateBasisPoints,
        input.loyaltyEnabled,
        input.loyaltyPointsPerDollar,
        input.publicBookingEnabled ?? true,
        now,
        1,
      ]
    );
    return this.getHotelSettings();
  }

  async updateLogoPath(logoPath: string): Promise<HotelSettingsRecord> {
    const now = new Date().toISOString();
    await this.db.execute('UPDATE hotel_settings SET logo_path = ?, updated_at = ? WHERE id = ?', [
      logoPath,
      now,
      1,
    ]);
    return this.getHotelSettings();
  }

  async updateLoyaltySettings(input: UpdateLoyaltySettingsInput): Promise<HotelSettingsRecord> {
    const now = new Date().toISOString();
    await this.db.withTransaction(async (tx) => {
      await tx.execute(
        `UPDATE hotel_settings SET
          loyalty_enabled = ?,
          loyalty_points_per_dollar = ?,
          loyalty_redemption_cents_per_point = ?,
          updated_at = ?
         WHERE id = ?`,
        [
          input.loyaltyEnabled,
          input.loyaltyPointsPerDollar,
          input.loyaltyRedemptionCentsPerPoint,
          now,
          1,
        ]
      );

      await tx.execute('DELETE FROM loyalty_tiers');
      const ordered = input.tiers
        .slice()
        .map((t, idx) => ({
          ...t,
          sortOrder: typeof t.sortOrder === 'number' ? t.sortOrder : idx,
        }))
        .sort((a, b) => a.sortOrder - b.sortOrder || a.minPoints - b.minPoints);

      for (let i = 0; i < ordered.length; i += 1) {
        const tier = ordered[i];
        await tx.execute(
          `INSERT INTO loyalty_tiers (id, name, min_points, badge_color, earn_multiplier_bps, benefits, sort_order, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            tier.id || crypto.randomUUID(),
            tier.name.trim(),
            tier.minPoints,
            tier.badgeColor,
            tier.earnMultiplierBps,
            tier.benefits,
            i,
            now,
            now,
          ]
        );
      }
    });
    return this.getHotelSettings();
  }

  async updateOidcSettings(input: UpdateOidcPersistence): Promise<HotelSettingsRecord> {
    const now = new Date().toISOString();
    const sets = [
      'oidc_enabled = ?',
      'oidc_issuer_url = ?',
      'oidc_client_id = ?',
      'oidc_redirect_uri = ?',
      'oidc_access_policy = ?',
      'oidc_allowed_domains = ?',
      'oidc_default_role = ?',
      'allow_local_staff_login = ?',
      'updated_at = ?',
    ];
    const params: SqlPrimitive[] = [
      input.oidcEnabled,
      input.oidcIssuerUrl,
      input.oidcClientId,
      input.oidcRedirectUri,
      input.oidcAccessPolicy,
      input.oidcAllowedDomains,
      input.oidcDefaultRole,
      input.allowLocalStaffLogin,
      now,
    ];

    if (input.oidcClientSecretEnc !== undefined) {
      sets.push('oidc_client_secret_enc = ?');
      params.push(input.oidcClientSecretEnc ?? null);
    }
    params.push(1);
    await this.db.execute(`UPDATE hotel_settings SET ${sets.join(', ')} WHERE id = ?`, params);
    return this.getHotelSettings();
  }

  async updateLegalSettings(input: UpdateLegalSettingsInput): Promise<HotelSettingsRecord> {
    const now = new Date().toISOString();
    await this.db.execute(
      `UPDATE hotel_settings
       SET terms_mode = ?, terms_external_url = ?, terms_content = ?,
           privacy_mode = ?, privacy_external_url = ?, privacy_content = ?,
           cookie_policy_mode = ?, cookie_policy_external_url = ?, cookie_policy_content = ?,
           legal_updated_at = ?, updated_at = ?
       WHERE id = ?`,
      [
        input.termsMode,
        input.termsExternalUrl,
        input.termsContent,
        input.privacyMode,
        input.privacyExternalUrl,
        input.privacyContent,
        input.cookiePolicyMode,
        input.cookiePolicyExternalUrl,
        input.cookiePolicyContent,
        now,
        now,
        1,
      ]
    );
    return this.getHotelSettings();
  }

  async updateGuestAuthSettings(input: UpdateGuestAuthPersistence): Promise<HotelSettingsRecord> {
    const now = new Date().toISOString();
    const sets = [
      'guest_auth_mode = ?',
      'workos_client_id = ?',
      'workos_redirect_uri = ?',
      'updated_at = ?',
    ];
    const params: SqlPrimitive[] = [
      input.guestAuthMode,
      input.workosClientId,
      input.workosRedirectUri,
      now,
    ];
    if (input.workosApiKeyEnc !== undefined) {
      sets.push('workos_api_key_enc = ?');
      params.push(input.workosApiKeyEnc ?? null);
    }
    params.push(1);
    await this.db.execute(`UPDATE hotel_settings SET ${sets.join(', ')} WHERE id = ?`, params);
    return this.getHotelSettings();
  }

  async updateSmtpSettings(input: UpdateSmtpPersistence): Promise<HotelSettingsRecord> {
    const now = new Date().toISOString();
    const sets = [
      'smtp_host = ?',
      'smtp_port = ?',
      'smtp_user = ?',
      'smtp_from_email = ?',
      'email_notifications_enabled = ?',
      'email_staff_verification = ?',
      'email_booking_confirmations = ?',
      'email_activity_notifications = ?',
      'email_checkout_invoices = ?',
      'updated_at = ?',
    ];
    const params: SqlPrimitive[] = [
      input.smtpHost,
      input.smtpPort,
      input.smtpUser,
      input.smtpFromEmail,
      input.emailNotificationsEnabled,
      input.emailStaffVerification,
      input.emailBookingConfirmations,
      input.emailActivityNotifications,
      input.emailCheckoutInvoices,
      now,
    ];
    if (input.smtpPasswordEnc !== undefined) {
      sets.push('smtp_password_enc = ?');
      params.push(input.smtpPasswordEnc ?? null);
    }
    params.push(1);
    await this.db.execute(`UPDATE hotel_settings SET ${sets.join(', ')} WHERE id = ?`, params);
    return this.getHotelSettings();
  }

  async updatePaymentSettings(input: UpdatePaymentPersistence): Promise<HotelSettingsRecord> {
    const now = new Date().toISOString();
    const sets = [
      'payment_provider = ?',
      'online_payment_limit_cents = ?',
      'online_payment_limit_scope = ?',
      'stripe_publishable_key = ?',
      'airwallex_environment = ?',
      'airwallex_client_id = ?',
      'updated_at = ?',
    ];
    const params: SqlPrimitive[] = [
      input.paymentProvider,
      input.onlinePaymentLimitCents,
      input.onlinePaymentLimitScope,
      input.stripePublishableKey,
      input.airwallexEnvironment,
      input.airwallexClientId,
      now,
    ];
    if (input.stripeSecretKeyEnc !== undefined) {
      sets.push('stripe_secret_key_enc = ?');
      params.push(input.stripeSecretKeyEnc ?? null);
    }
    if (input.stripeWebhookSecretEnc !== undefined) {
      sets.push('stripe_webhook_secret_enc = ?');
      params.push(input.stripeWebhookSecretEnc ?? null);
    }
    if (input.airwallexApiKeyEnc !== undefined) {
      sets.push('airwallex_api_key_enc = ?');
      params.push(input.airwallexApiKeyEnc ?? null);
    }
    if (input.airwallexWebhookSecretEnc !== undefined) {
      sets.push('airwallex_webhook_secret_enc = ?');
      params.push(input.airwallexWebhookSecretEnc ?? null);
    }
    params.push(1);
    await this.db.execute(`UPDATE hotel_settings SET ${sets.join(', ')} WHERE id = ?`, params);
    return this.getHotelSettings();
  }

  async updateCaptchaSettings(input: UpdateCaptchaPersistence): Promise<HotelSettingsRecord> {
    const now = new Date().toISOString();
    const minScoreBps = Math.max(0, Math.min(1000, Math.round(input.captchaRecaptchaMinScore * 1000)));
    const sets = [
      'captcha_provider = ?',
      'captcha_site_key = ?',
      'captcha_recaptcha_min_score_bps = ?',
      'captcha_actions_json = ?',
      'updated_at = ?',
    ];
    const params: SqlPrimitive[] = [
      input.captchaProvider,
      input.captchaSiteKey,
      minScoreBps,
      JSON.stringify(input.captchaActions),
      now,
    ];
    if (input.captchaSecretKeyEnc !== undefined) {
      sets.push('captcha_secret_key_enc = ?');
      params.push(input.captchaSecretKeyEnc ?? null);
    }
    if (input.captchaAltchaHmacKeyEnc !== undefined) {
      sets.push('captcha_altcha_hmac_key_enc = ?');
      params.push(input.captchaAltchaHmacKeyEnc ?? null);
    }
    if (input.captchaCapEndpoint !== undefined) {
      sets.push('captcha_cap_endpoint = ?');
      params.push(input.captchaCapEndpoint);
    }
    if (input.captchaCapHmacKeyEnc !== undefined) {
      sets.push('captcha_cap_hmac_key_enc = ?');
      params.push(input.captchaCapHmacKeyEnc ?? null);
    }
    params.push(1);
    await this.db.execute(`UPDATE hotel_settings SET ${sets.join(', ')} WHERE id = ?`, params);
    return this.getHotelSettings();
  }

  async ensureAltchaHmacKeyEnc(generateEncrypted: () => string): Promise<string> {
    return this.db.withTransaction(async (tx) => {
      const rows = await tx.query(
        'SELECT captcha_altcha_hmac_key_enc FROM hotel_settings WHERE id = ? LIMIT 1',
        [1]
      );
      const existing = rows[0] ? toStr(rows[0].captcha_altcha_hmac_key_enc) : '';
      if (existing) return existing;
      const generated = generateEncrypted();
      await tx.execute(
        'UPDATE hotel_settings SET captcha_altcha_hmac_key_enc = ?, updated_at = ? WHERE id = ?',
        [generated, new Date().toISOString(), 1]
      );
      return generated;
    });
  }

  async ensureCapHmacKeyEnc(generateEncrypted: () => string): Promise<string> {
    return this.db.withTransaction(async (tx) => {
      const rows = await tx.query(
        'SELECT captcha_cap_hmac_key_enc FROM hotel_settings WHERE id = ? LIMIT 1',
        [1]
      );
      const existing = rows[0] ? toStr(rows[0].captcha_cap_hmac_key_enc) : '';
      if (existing) return existing;
      const generated = generateEncrypted();
      await tx.execute(
        'UPDATE hotel_settings SET captcha_cap_hmac_key_enc = ?, updated_at = ? WHERE id = ?',
        [generated, new Date().toISOString(), 1]
      );
      return generated;
    });
  }

  async tryConsumeCaptchaChallenge(
    challengeHash: string,
    expiresAtIso: string,
    nowIso: string
  ): Promise<boolean> {
    try {
      return await this.db.withTransaction(async (tx) => {
        await tx.execute('DELETE FROM captcha_used_challenges WHERE expires_at <= ?', [nowIso]);
        const existing = await tx.query(
          'SELECT challenge_hash FROM captcha_used_challenges WHERE challenge_hash = ? LIMIT 1',
          [challengeHash]
        );
        if (existing.length > 0) return false;
        await tx.execute(
          'INSERT INTO captcha_used_challenges (challenge_hash, expires_at) VALUES (?, ?)',
          [challengeHash, expiresAtIso]
        );
        return true;
      });
    } catch {
      return false;
    }
  }

  async storeCapToken(tokenKey: string, expiresAtIso: string, nowIso: string): Promise<void> {
    await this.db.withTransaction(async (tx) => {
      await tx.execute('DELETE FROM captcha_cap_tokens WHERE expires_at <= ?', [nowIso]);
      await tx.execute('DELETE FROM captcha_cap_tokens WHERE token_key = ?', [tokenKey]);
      await tx.execute('INSERT INTO captcha_cap_tokens (token_key, expires_at) VALUES (?, ?)', [
        tokenKey,
        expiresAtIso,
      ]);
    });
  }

  async tryConsumeCapToken(tokenKey: string, nowIso: string): Promise<boolean> {
    try {
      return await this.db.withTransaction(async (tx) => {
        await tx.execute('DELETE FROM captcha_cap_tokens WHERE expires_at <= ?', [nowIso]);
        const existing = await tx.query(
          'SELECT token_key FROM captcha_cap_tokens WHERE token_key = ? LIMIT 1',
          [tokenKey]
        );
        if (existing.length === 0) return false;
        const del = await tx.execute('DELETE FROM captcha_cap_tokens WHERE token_key = ?', [
          tokenKey,
        ]);
        return del.changes > 0;
      });
    } catch {
      return false;
    }
  }

  // =========================================================================
  // SESSIONS (STAFF & GUEST)
  // =========================================================================
  async createSession(session: Omit<SessionRecord, 'createdAt'>): Promise<SessionRecord> {
    const now = new Date().toISOString();
    await this.db.execute(
      'INSERT INTO sessions (token_hash, user_id, expires_at, created_at) VALUES (?, ?, ?, ?)',
      [session.tokenHash, session.userId, session.expiresAt, now]
    );
    return { ...session, createdAt: now };
  }

  async findValidSession(tokenHash: string, nowIso: string): Promise<SessionRecord | null> {
    const rows = await this.db.query(
      'SELECT * FROM sessions WHERE token_hash = ? AND expires_at > ? LIMIT 1',
      [tokenHash, nowIso]
    );
    return rows.length > 0 ? mapSessionRow(rows[0]) : null;
  }

  async deleteSession(tokenHash: string): Promise<void> {
    await this.db.execute('DELETE FROM sessions WHERE token_hash = ?', [tokenHash]);
  }

  async pruneExpiredSessions(nowIso: string): Promise<void> {
    await this.db.execute('DELETE FROM sessions WHERE expires_at <= ?', [nowIso]);
  }

  async createGuestSession(
    session: Omit<GuestSessionRecord, 'createdAt'>
  ): Promise<GuestSessionRecord> {
    const now = new Date().toISOString();
    await this.db.execute(
      `INSERT INTO guest_sessions (token_hash, auth_method, guest_email, guest_name, reservation_id, expires_at, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [
        session.tokenHash,
        session.authMethod,
        session.guestEmail,
        session.guestName,
        session.reservationId,
        session.expiresAt,
        now,
      ]
    );
    return { ...session, createdAt: now };
  }

  async findValidGuestSession(
    tokenHash: string,
    nowIso: string
  ): Promise<GuestSessionRecord | null> {
    const rows = await this.db.query(
      'SELECT * FROM guest_sessions WHERE token_hash = ? AND expires_at > ? LIMIT 1',
      [tokenHash, nowIso]
    );
    return rows.length > 0 ? mapGuestSessionRow(rows[0]) : null;
  }

  async linkGuestSessionReservation(tokenHash: string, reservationId: string): Promise<void> {
    await this.db.execute('UPDATE guest_sessions SET reservation_id = ? WHERE token_hash = ?', [
      reservationId,
      tokenHash,
    ]);
  }

  async deleteGuestSession(tokenHash: string): Promise<void> {
    await this.db.execute('DELETE FROM guest_sessions WHERE token_hash = ?', [tokenHash]);
  }

  // =========================================================================
  // AUDIT LOGS (IMMUTABLE)
  // =========================================================================
  async appendAuditLog(entry: Omit<AuditLogEntry, 'createdAt'>): Promise<AuditLogEntry> {
    const now = new Date().toISOString();
    await this.db.execute(
      'INSERT INTO audit_logs (id, actor_email, actor_role, action, target, details, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
      [entry.id, entry.actorEmail, entry.actorRole, entry.action, entry.target, entry.details, now]
    );
    return { ...entry, createdAt: now };
  }

  async listAuditLogs(query: AuditLogQuery = {}): Promise<AuditLogEntry[]> {
    const safeLimit = Math.max(1, Math.min(250, Math.floor(query.limit ?? 100)));
    const conditions: string[] = [];
    const params: SqlPrimitive[] = [];

    if (query.action && query.action.trim().length > 0) {
      conditions.push('action = ?');
      params.push(query.action.trim());
    }
    if (query.search && query.search.trim().length > 0) {
      const pattern = `%${query.search.trim().toLowerCase()}%`;
      conditions.push(
        '(LOWER(actor_email) LIKE ? OR LOWER(action) LIKE ? OR LOWER(target) LIKE ? OR LOWER(details) LIKE ?)'
      );
      params.push(pattern, pattern, pattern, pattern);
    }

    const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
    params.push(safeLimit);

    const rows = await this.db.query(
      `SELECT * FROM audit_logs ${whereClause} ORDER BY created_at DESC LIMIT ?`,
      params
    );
    return rows.map(mapAuditRow);
  }

  async updateAuditRetentionSettings(enabled: boolean): Promise<HotelSettingsRecord> {
    const now = new Date().toISOString();
    await this.db.execute(
      'UPDATE hotel_settings SET audit_auto_clear_enabled = ?, updated_at = ? WHERE id = ?',
      [enabled, now, 1]
    );
    return this.getHotelSettings();
  }

  async purgeOldAuditLogsTx(params: {
    actorEmail: string;
    actorRole: string;
    cutoffIso: string;
    nowIso: string;
    reason: 'AUTOMATIC' | 'MANUAL';
  }): Promise<AuditPurgeResult> {
    const permanentLogId = crypto.randomUUID();
    let deletedCount = 0;

    await this.db.withTransaction(async (tx) => {
      const countRows = await tx.query(
        `SELECT COUNT(*) AS cnt FROM audit_logs WHERE created_at < ? AND action != 'AUDIT_LOG_PURGE'`,
        [params.cutoffIso]
      );
      deletedCount = countRows.length > 0 ? toNum(countRows[0].cnt, 0) : 0;

      if (deletedCount > 0) {
        await tx.execute(
          `DELETE FROM audit_logs WHERE created_at < ? AND action != 'AUDIT_LOG_PURGE'`,
          [params.cutoffIso]
        );
      }

      await tx.execute(
        'UPDATE hotel_settings SET last_audit_cleanup_at = ?, updated_at = ? WHERE id = ?',
        [params.nowIso, params.nowIso, 1]
      );

      await tx.execute(
        `INSERT INTO audit_logs (id, actor_email, actor_role, action, target, details, created_at)
         VALUES (?, ?, ?, 'AUDIT_LOG_PURGE', 'audit_logs', ?, ?)`,
        [
          permanentLogId,
          params.actorEmail,
          params.actorRole,
          `${params.reason} 30-day audit retention cleanup: purged ${deletedCount} record(s) older than ${params.cutoffIso}. Permanent retention audit entry preserved.`,
          params.nowIso,
        ]
      );
    });

    return {
      deletedCount,
      cutoffIso: params.cutoffIso,
      executedAt: params.nowIso,
      permanentLogId,
      lastAuditCleanupAt: params.nowIso,
    };
  }

  // =========================================================================
  // ROOM TYPES & ROOMS
  // =========================================================================
  async listRoomTypes(includeArchived: boolean = false): Promise<RoomTypeRecord[]> {
    const where = includeArchived ? '' : 'WHERE archived_at IS NULL';
    const rows = await this.db.query(
      `SELECT * FROM room_types ${where} ORDER BY base_rate_cents ASC, name ASC`
    );
    return rows.map(mapRoomTypeRow);
  }

  async findRoomTypeById(id: string): Promise<RoomTypeRecord | null> {
    const rows = await this.db.query('SELECT * FROM room_types WHERE id = ? LIMIT 1', [id]);
    return rows.length > 0 ? mapRoomTypeRow(rows[0]) : null;
  }

  async createRoomType(input: RoomTypeInput): Promise<RoomTypeRecord> {
    const dup = await this.db.query('SELECT id FROM room_types WHERE UPPER(code) = ? LIMIT 1', [
      input.code.toUpperCase(),
    ]);
    if (dup.length > 0) {
      throw new DomainConflictError(`Room type code "${input.code}" already exists.`);
    }
    const id = crypto.randomUUID();
    const now = new Date().toISOString();
    await this.db.execute(
      `INSERT INTO room_types (id, name, code, description, base_rate_cents, max_occupancy, archived_at, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, NULL, ?, ?)`,
      [id, input.name, input.code.toUpperCase(), input.description, input.baseRateCents, input.maxOccupancy, now, now]
    );
    return (await this.findRoomTypeById(id))!;
  }

  async updateRoomType(id: string, input: RoomTypeInput): Promise<RoomTypeRecord> {
    const existing = await this.findRoomTypeById(id);
    if (!existing) throw new DomainConflictError('Room type not found', 404);
    const dup = await this.db.query(
      'SELECT id FROM room_types WHERE UPPER(code) = ? AND id != ? LIMIT 1',
      [input.code.toUpperCase(), id]
    );
    if (dup.length > 0) {
      throw new DomainConflictError(`Room type code "${input.code}" already exists.`);
    }
    const now = new Date().toISOString();
    await this.db.execute(
      `UPDATE room_types SET name = ?, code = ?, description = ?, base_rate_cents = ?, max_occupancy = ?, updated_at = ? WHERE id = ?`,
      [input.name, input.code.toUpperCase(), input.description, input.baseRateCents, input.maxOccupancy, now, id]
    );
    return (await this.findRoomTypeById(id))!;
  }

  async archiveRoomType(id: string): Promise<RoomTypeRecord> {
    const existing = await this.findRoomTypeById(id);
    if (!existing) throw new DomainConflictError('Room type not found', 404);
    const now = new Date().toISOString();
    await this.db.execute('UPDATE room_types SET archived_at = ?, updated_at = ? WHERE id = ?', [
      now,
      now,
      id,
    ]);
    return (await this.findRoomTypeById(id))!;
  }

  async hardDeleteRoomType(id: string): Promise<void> {
    const linked = await this.db.query('SELECT id FROM rooms WHERE room_type_id = ? LIMIT 1', [id]);
    if (linked.length > 0) {
      throw new DomainConflictError(
        'Cannot hard-delete a room type that has assigned rooms. Archive it instead.'
      );
    }
    await this.db.execute('DELETE FROM room_types WHERE id = ?', [id]);
  }

  async listRooms(includeArchived: boolean = false): Promise<RoomRecord[]> {
    const where = includeArchived ? '' : 'WHERE r.archived_at IS NULL AND rt.archived_at IS NULL';
    const rows = await this.db.query(
      `SELECT r.*, rt.name AS room_type_name, rt.code AS room_type_code, rt.base_rate_cents, rt.max_occupancy
       FROM rooms r
       JOIN room_types rt ON r.room_type_id = rt.id
       ${where}
       ORDER BY rt.base_rate_cents ASC, r.room_number ASC`
    );
    return rows.map(mapRoomRow);
  }

  async findRoomById(id: string): Promise<RoomRecord | null> {
    const rows = await this.db.query(
      `SELECT r.*, rt.name AS room_type_name, rt.code AS room_type_code, rt.base_rate_cents, rt.max_occupancy
       FROM rooms r
       JOIN room_types rt ON r.room_type_id = rt.id
       WHERE r.id = ? LIMIT 1`,
      [id]
    );
    return rows.length > 0 ? mapRoomRow(rows[0]) : null;
  }

  async findRoomByNumber(roomNumber: string): Promise<RoomRecord | null> {
    const rows = await this.db.query(
      `SELECT r.*, rt.name AS room_type_name, rt.code AS room_type_code, rt.base_rate_cents, rt.max_occupancy
       FROM rooms r
       JOIN room_types rt ON r.room_type_id = rt.id
       WHERE LOWER(r.room_number) = ? AND r.archived_at IS NULL LIMIT 1`,
      [roomNumber.trim().toLowerCase()]
    );
    return rows.length > 0 ? mapRoomRow(rows[0]) : null;
  }

  async createRoom(input: RoomInput): Promise<RoomRecord> {
    const rt = await this.findRoomTypeById(input.roomTypeId);
    if (!rt || rt.archivedAt) {
      throw new DomainConflictError('Selected room type does not exist or is archived.', 400);
    }
    const dup = await this.db.query('SELECT id FROM rooms WHERE LOWER(room_number) = ? LIMIT 1', [
      input.roomNumber.trim().toLowerCase(),
    ]);
    if (dup.length > 0) {
      throw new DomainConflictError(`Room number "${input.roomNumber}" already exists.`);
    }
    const id = crypto.randomUUID();
    const now = new Date().toISOString();
    await this.db.execute(
      `INSERT INTO rooms (id, room_number, floor, room_type_id, housekeeping_status, notes, archived_at, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, NULL, ?, ?)`,
      [id, input.roomNumber.trim(), input.floor.trim(), input.roomTypeId, input.housekeepingStatus, input.notes, now, now]
    );
    return (await this.findRoomById(id))!;
  }

  async updateRoom(id: string, input: RoomInput): Promise<RoomRecord> {
    const existing = await this.findRoomById(id);
    if (!existing) throw new DomainConflictError('Room not found', 404);
    const dup = await this.db.query(
      'SELECT id FROM rooms WHERE LOWER(room_number) = ? AND id != ? LIMIT 1',
      [input.roomNumber.trim().toLowerCase(), id]
    );
    if (dup.length > 0) {
      throw new DomainConflictError(`Room number "${input.roomNumber}" already exists.`);
    }
    const now = new Date().toISOString();
    await this.db.execute(
      `UPDATE rooms SET room_number = ?, floor = ?, room_type_id = ?, housekeeping_status = ?, notes = ?, updated_at = ? WHERE id = ?`,
      [input.roomNumber.trim(), input.floor.trim(), input.roomTypeId, input.housekeepingStatus, input.notes, now, id]
    );
    return (await this.findRoomById(id))!;
  }

  async updateRoomHousekeepingStatus(
    id: string,
    status: HousekeepingStatus
  ): Promise<RoomRecord> {
    const existing = await this.findRoomById(id);
    if (!existing) throw new DomainConflictError('Room not found', 404);
    const now = new Date().toISOString();
    await this.db.execute(
      'UPDATE rooms SET housekeeping_status = ?, updated_at = ? WHERE id = ?',
      [status, now, id]
    );
    return (await this.findRoomById(id))!;
  }

  async archiveRoom(id: string): Promise<RoomRecord> {
    const existing = await this.findRoomById(id);
    if (!existing) throw new DomainConflictError('Room not found', 404);
    const now = new Date().toISOString();
    await this.db.execute('UPDATE rooms SET archived_at = ?, updated_at = ? WHERE id = ?', [
      now,
      now,
      id,
    ]);
    return (await this.findRoomById(id))!;
  }

  async hardDeleteRoom(id: string): Promise<void> {
    const linked = await this.db.query(
      'SELECT id FROM reservations WHERE room_id = ? LIMIT 1',
      [id]
    );
    if (linked.length > 0) {
      throw new DomainConflictError(
        'Cannot hard-delete a room with reservation history. Archive it instead.'
      );
    }
    await this.db.execute('DELETE FROM maintenance_issues WHERE room_id = ?', [id]);
    await this.db.execute('DELETE FROM rooms WHERE id = ?', [id]);
  }

  async bulkCreateRoomsTx(rows: CommitBulkRoomsInput['rows']): Promise<RoomRecord[]> {
    const now = new Date().toISOString();
    const createdIds: string[] = [];

    await this.db.withTransaction(async (tx) => {
      const rtRows = await tx.query('SELECT id, code FROM room_types WHERE archived_at IS NULL');
      const codeToTypeId = new Map<string, string>();
      for (const r of rtRows) {
        codeToTypeId.set(toStr(r.code).toUpperCase(), toStr(r.id));
      }

      const existingRooms = await tx.query('SELECT room_number FROM rooms');
      const seenNumbers = new Set<string>(
        existingRooms.map((r) => toStr(r.room_number).trim().toLowerCase())
      );

      for (const row of rows) {
        const normNum = row.roomNumber.trim().toLowerCase();
        if (seenNumbers.has(normNum)) {
          throw new DomainConflictError(`Duplicate room number "${row.roomNumber}" in transaction.`);
        }
        const typeId = codeToTypeId.get(row.roomTypeCode.trim().toUpperCase());
        if (!typeId) {
          throw new DomainConflictError(`Invalid room type code "${row.roomTypeCode}".`, 400);
        }
        seenNumbers.add(normNum);
        const id = crypto.randomUUID();
        createdIds.push(id);
        await tx.execute(
          `INSERT INTO rooms (id, room_number, floor, room_type_id, housekeeping_status, notes, archived_at, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, NULL, ?, ?)`,
          [id, row.roomNumber.trim(), row.floor.trim(), typeId, row.housekeepingStatus, row.notes, now, now]
        );
      }
    });

    const all = await this.listRooms(false);
    const idSet = new Set(createdIds);
    return all.filter((r) => idSet.has(r.id));
  }

  // =========================================================================
  // ACTIVITIES CATALOG & CAPACITY BOOKINGS
  // =========================================================================
  async listActivityCategories(): Promise<ActivityCategoryRecord[]> {
    const rows = await this.db.query(
      'SELECT * FROM activity_categories ORDER BY LOWER(name) ASC, name ASC'
    );
    return rows.map(mapActivityCategoryRow);
  }

  async findActivityCategoryById(id: string): Promise<ActivityCategoryRecord | null> {
    const rows = await this.db.query('SELECT * FROM activity_categories WHERE id = ? LIMIT 1', [
      id,
    ]);
    return rows.length > 0 ? mapActivityCategoryRow(rows[0]) : null;
  }

  async createActivityCategory(name: string): Promise<ActivityCategoryRecord> {
    const trimmed = name.trim();
    const dup = await this.db.query(
      'SELECT id FROM activity_categories WHERE LOWER(name) = ? LIMIT 1',
      [trimmed.toLowerCase()]
    );
    if (dup.length > 0) {
      throw new DomainConflictError(`Category "${trimmed}" already exists.`, 409);
    }
    const id = crypto.randomUUID();
    const now = new Date().toISOString();
    await this.db.execute(
      'INSERT INTO activity_categories (id, name, created_at, updated_at) VALUES (?, ?, ?, ?)',
      [id, trimmed, now, now]
    );
    return (await this.findActivityCategoryById(id))!;
  }

  async renameActivityCategory(id: string, name: string): Promise<ActivityCategoryRecord> {
    const trimmed = name.trim();
    return this.db.withTransaction(async (tx) => {
      const existingRows = await tx.query(
        'SELECT * FROM activity_categories WHERE id = ? LIMIT 1',
        [id]
      );
      if (existingRows.length === 0) {
        throw new DomainConflictError('Activity category not found.', 404);
      }
      const existing = mapActivityCategoryRow(existingRows[0]);
      const dup = await tx.query(
        'SELECT id FROM activity_categories WHERE LOWER(name) = ? AND id <> ? LIMIT 1',
        [trimmed.toLowerCase(), id]
      );
      if (dup.length > 0) {
        throw new DomainConflictError(`Category "${trimmed}" already exists.`, 409);
      }
      const now = new Date().toISOString();
      await tx.execute('UPDATE activity_categories SET name = ?, updated_at = ? WHERE id = ?', [
        trimmed,
        now,
        id,
      ]);
      if (existing.name !== trimmed) {
        await tx.execute('UPDATE activities SET category = ?, updated_at = ? WHERE category = ?', [
          trimmed,
          now,
          existing.name,
        ]);
      }
      const updatedRows = await tx.query(
        'SELECT * FROM activity_categories WHERE id = ? LIMIT 1',
        [id]
      );
      return mapActivityCategoryRow(updatedRows[0]);
    });
  }

  async deleteActivityCategory(id: string): Promise<void> {
    const existing = await this.findActivityCategoryById(id);
    if (!existing) {
      throw new DomainConflictError('Activity category not found.', 404);
    }
    const linked = await this.db.query(
      'SELECT id FROM activities WHERE category = ? LIMIT 1',
      [existing.name]
    );
    if (linked.length > 0) {
      throw new DomainConflictError(
        `Cannot delete "${existing.name}" because activities are still assigned to it.`,
        409
      );
    }
    await this.db.execute('DELETE FROM activity_categories WHERE id = ?', [id]);
  }

  async listActivities(options?: {
    includeArchived?: boolean;
    activeOnly?: boolean;
  }): Promise<ActivityRecord[]> {
    const clauses: string[] = [];
    const params: SqlPrimitive[] = [];
    if (!options?.includeArchived) {
      clauses.push('archived_at IS NULL');
    }
    if (options?.activeOnly) {
      clauses.push('is_active = ?');
      params.push(true);
    }
    const where = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
    const rows = await this.db.query(
      `SELECT * FROM activities ${where} ORDER BY category ASC, name ASC`,
      params
    );
    return rows.map(mapActivityRow);
  }

  async findActivityById(id: string): Promise<ActivityRecord | null> {
    const rows = await this.db.query('SELECT * FROM activities WHERE id = ? LIMIT 1', [id]);
    return rows.length > 0 ? mapActivityRow(rows[0]) : null;
  }

  async createActivity(input: ActivityInput): Promise<ActivityRecord> {
    const id = crypto.randomUUID();
    const now = new Date().toISOString();
    await this.db.execute(
      `INSERT INTO activities (id, name, category, description, image_path, price_cents, duration_minutes, max_capacity_per_slot, is_active, archived_at, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?)`,
      [
        id,
        input.name,
        input.category,
        input.description,
        input.imageUrl ?? '',
        input.priceCents,
        input.durationMinutes,
        input.maxCapacityPerSlot,
        input.isActive,
        now,
        now,
      ]
    );
    return (await this.findActivityById(id))!;
  }

  async updateActivity(id: string, input: ActivityInput): Promise<ActivityRecord> {
    const existing = await this.findActivityById(id);
    if (!existing) throw new DomainConflictError('Activity not found', 404);
    const now = new Date().toISOString();
    const imagePath = input.imageUrl !== undefined ? input.imageUrl ?? '' : existing.imageUrl ?? '';
    await this.db.execute(
      `UPDATE activities SET name = ?, category = ?, description = ?, image_path = ?, price_cents = ?, duration_minutes = ?, max_capacity_per_slot = ?, is_active = ?, updated_at = ? WHERE id = ?`,
      [
        input.name,
        input.category,
        input.description,
        imagePath,
        input.priceCents,
        input.durationMinutes,
        input.maxCapacityPerSlot,
        input.isActive,
        now,
        id,
      ]
    );
    return (await this.findActivityById(id))!;
  }

  async archiveActivity(id: string): Promise<ActivityRecord> {
    const existing = await this.findActivityById(id);
    if (!existing) throw new DomainConflictError('Activity not found', 404);
    const now = new Date().toISOString();
    await this.db.execute('UPDATE activities SET archived_at = ?, updated_at = ? WHERE id = ?', [
      now,
      now,
      id,
    ]);
    return (await this.findActivityById(id))!;
  }

  async hardDeleteActivity(id: string): Promise<void> {
    const linked = await this.db.query(
      'SELECT id FROM activity_bookings WHERE activity_id = ? LIMIT 1',
      [id]
    );
    if (linked.length > 0) {
      throw new DomainConflictError(
        'Cannot hard-delete an activity with guest bookings. Archive it instead.'
      );
    }
    await this.db.execute('DELETE FROM activities WHERE id = ?', [id]);
  }

  async getActivityBookedCount(
    activityId: string,
    slotDate: string,
    slotTime: string
  ): Promise<number> {
    const rows = await this.db.query(
      `SELECT SUM(quantity) AS total_qty FROM activity_bookings
       WHERE activity_id = ? AND slot_date = ? AND slot_time = ?`,
      [activityId, slotDate, slotTime]
    );
    return rows.length > 0 ? toNum(rows[0].total_qty, 0) : 0;
  }

  async bookActivityForReservationTx(params: {
    reservationId: string;
    activityId: string;
    slotDate: string;
    slotTime: string;
    quantity: number;
    actorEmail: string;
    postTax: boolean;
    alreadyPaidOnCheckout?: boolean;
    legalConsentAcceptedAt?: string | null;
  }): Promise<ActivityBookingRecord> {
    const bookingId = crypto.randomUUID();
    const now = new Date().toISOString();

    await this.db.withTransaction(async (tx) => {
      const actRows = await tx.query(
        'SELECT * FROM activities WHERE id = ? AND archived_at IS NULL AND is_active = ? LIMIT 1',
        [params.activityId, true]
      );
      if (actRows.length === 0) {
        throw new DomainConflictError('Activity is unavailable.', 404);
      }
      const act = mapActivityRow(actRows[0]);

      const bookedRows = await tx.query(
        `SELECT SUM(quantity) AS total_qty FROM activity_bookings
         WHERE activity_id = ? AND slot_date = ? AND slot_time = ?`,
        [params.activityId, params.slotDate, params.slotTime]
      );
      const alreadyBooked = bookedRows.length > 0 ? toNum(bookedRows[0].total_qty, 0) : 0;
      if (alreadyBooked + params.quantity > act.maxCapacityPerSlot) {
        throw new DomainConflictError(
          `Only ${Math.max(0, act.maxCapacityPerSlot - alreadyBooked)} spot(s) left for ${act.name} at ${params.slotTime} on ${params.slotDate}.`
        );
      }

      const subtotalCents = act.priceCents * params.quantity;
      await tx.execute(
        `INSERT INTO activity_bookings (id, activity_id, reservation_id, slot_date, slot_time, quantity, total_cents, legal_consent_accepted_at, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          bookingId,
          act.id,
          params.reservationId,
          params.slotDate,
          params.slotTime,
          params.quantity,
          subtotalCents,
          params.legalConsentAcceptedAt ?? null,
          now,
        ]
      );

      await tx.execute(
        `INSERT INTO folio_entries (id, reservation_id, entry_type, description, amount_cents, payment_method, reference_entry_id, created_by_email, created_at)
         VALUES (?, ?, ?, ?, ?, NULL, NULL, ?, ?)`,
        [
          crypto.randomUUID(),
          params.reservationId,
          FolioEntryType.ACTIVITY,
          `${act.name} (${params.quantity}x · ${params.slotDate} ${params.slotTime})`,
          subtotalCents,
          params.actorEmail,
          now,
        ]
      );

      if (params.postTax && subtotalCents > 0) {
        const settingsRows = await tx.query('SELECT tax_rate_basis_points FROM hotel_settings WHERE id = 1');
        const taxBps = settingsRows.length > 0 ? toNum(settingsRows[0].tax_rate_basis_points, 0) : 0;
        const taxCents = calculateTaxCents(subtotalCents, taxBps);
        if (taxCents > 0) {
          await tx.execute(
            `INSERT INTO folio_entries (id, reservation_id, entry_type, description, amount_cents, payment_method, reference_entry_id, created_by_email, created_at)
             VALUES (?, ?, ?, ?, ?, NULL, NULL, ?, ?)`,
            [
              crypto.randomUUID(),
              params.reservationId,
              FolioEntryType.TAX,
              `Tax on ${act.name} (${(taxBps / 100).toFixed(2)}%)`,
              taxCents,
              params.actorEmail,
              now,
            ]
          );
        }
      }
    });

    const rows = await this.db.query(
      `SELECT ab.*, a.name AS activity_name
       FROM activity_bookings ab
       JOIN activities a ON ab.activity_id = a.id
       WHERE ab.id = ? LIMIT 1`,
      [bookingId]
    );
    return mapActivityBookingRow(rows[0]);
  }

  // =========================================================================
  // RESERVATIONS, GUESTS & FOLIO LEDGER
  // =========================================================================
  async findGuestByEmail(email: string): Promise<GuestProfileRecord | null> {
    const rows = await this.db.query('SELECT * FROM guests WHERE LOWER(email) = ? LIMIT 1', [
      email.trim().toLowerCase(),
    ]);
    return rows.length > 0 ? mapGuestRow(rows[0]) : null;
  }

  async listReservations(): Promise<ReservationRecord[]> {
    const rows = await this.db.query(
      `SELECT res.*, r.room_number, rt.name AS room_type_name,
              g.full_name AS guest_name, g.email AS guest_email, g.phone AS guest_phone, g.loyalty_points AS guest_loyalty_points
       FROM reservations res
       JOIN rooms r ON res.room_id = r.id
       JOIN room_types rt ON r.room_type_id = rt.id
       JOIN guests g ON res.guest_id = g.id
       ORDER BY res.check_in_date ASC, res.created_at DESC`
    );
    return rows.map(mapReservationRow);
  }

  async findReservationWithFolio(reservationId: string): Promise<ReservationWithFolio | null> {
    const rows = await this.db.query(
      `SELECT res.*, r.room_number, rt.name AS room_type_name,
              g.full_name AS guest_name, g.email AS guest_email, g.phone AS guest_phone, g.loyalty_points AS guest_loyalty_points
       FROM reservations res
       JOIN rooms r ON res.room_id = r.id
       JOIN room_types rt ON r.room_type_id = rt.id
       JOIN guests g ON res.guest_id = g.id
       WHERE res.id = ? LIMIT 1`,
      [reservationId]
    );
    if (rows.length === 0) return null;

    const reservation = mapReservationRow(rows[0]);
    const entryRows = await this.db.query(
      'SELECT * FROM folio_entries WHERE reservation_id = ? ORDER BY created_at ASC',
      [reservationId]
    );
    const folioEntries = entryRows.map(mapFolioEntryRow);

    const abRows = await this.db.query(
      `SELECT ab.*, a.name AS activity_name
       FROM activity_bookings ab
       JOIN activities a ON ab.activity_id = a.id
       WHERE ab.reservation_id = ?
       ORDER BY ab.slot_date ASC, ab.slot_time ASC`,
      [reservationId]
    );

    return {
      reservation,
      folioEntries,
      summary: summarizeFolio(folioEntries),
      activityBookings: abRows.map(mapActivityBookingRow),
    };
  }

  async findReservationByConfirmationCode(
    confirmationCode: string
  ): Promise<ReservationWithFolio | null> {
    const rows = await this.db.query(
      'SELECT id FROM reservations WHERE UPPER(confirmation_code) = ? LIMIT 1',
      [confirmationCode.trim().toUpperCase()]
    );
    if (rows.length === 0) return null;
    return this.findReservationWithFolio(toStr(rows[0].id));
  }

  async expireStalePaymentHolds(nowIso: string = new Date().toISOString()): Promise<number> {
    const expiredRows = await this.db.query(
      `SELECT id FROM reservations
       WHERE status = ? AND payment_expires_at IS NOT NULL AND payment_expires_at <= ?`,
      [ReservationStatus.PENDING_PAYMENT, nowIso]
    );
    if (expiredRows.length === 0) return 0;
    await this.db.execute(
      `UPDATE reservations
       SET status = ?, updated_at = ?
       WHERE status = ? AND payment_expires_at IS NOT NULL AND payment_expires_at <= ?`,
      [ReservationStatus.EXPIRED, nowIso, ReservationStatus.PENDING_PAYMENT, nowIso]
    );
    return expiredRows.length;
  }

  async getPublicRoomAvailability(params: {
    checkInDate: string;
    checkOutDate: string;
    adults: number;
    children: number;
    nowIso?: string;
  }): Promise<{
    currency: string;
    taxRateBasisPoints: number;
    nightsCount: number;
    roomTypes: PublicRoomTypeAvailability[];
  }> {
    const nowIso = params.nowIso ?? new Date().toISOString();
    await this.expireStalePaymentHolds(nowIso);

    const nightsCount = countNights(params.checkInDate, params.checkOutDate);
    if (nightsCount <= 0) {
      throw new DomainConflictError('Stay must be at least 1 night.', 400);
    }

    const totalGuests = params.adults + params.children;
    const [settings, roomTypes, allRooms, allResRows, modRows] = await Promise.all([
      this.getHotelSettings(),
      this.listRoomTypes(false),
      this.listRooms(false),
      this.db.query(
        `SELECT * FROM reservations
         WHERE status IN (?, ?) OR (status = ? AND (payment_expires_at IS NULL OR payment_expires_at > ?))`,
        [
          ReservationStatus.CONFIRMED,
          ReservationStatus.CHECKED_IN,
          ReservationStatus.PENDING_PAYMENT,
          nowIso,
        ]
      ),
      this.db.query(
        'SELECT * FROM price_modifiers WHERE is_active = ? ORDER BY priority ASC, created_at ASC',
        [true]
      ),
    ]);

    const blockingReservations = allResRows.map(mapReservationRow);
    const modifiers = modRows.map(mapPriceModifierRow);

    const eligibleTypes = roomTypes.filter((rt) => rt.maxOccupancy >= totalGuests);
    const results: PublicRoomTypeAvailability[] = [];

    for (const rt of eligibleTypes) {
      const physicalRooms = allRooms.filter(
        (r) =>
          r.roomTypeId === rt.id &&
          r.archivedAt === null &&
          r.housekeepingStatus !== HousekeepingStatus.OUT_OF_ORDER
      );
      if (physicalRooms.length === 0) continue;

      const availableRooms = physicalRooms.filter((room) => {
        for (const existing of blockingReservations) {
          if (
            existing.roomId === room.id &&
            datesOverlapHalfOpen(
              params.checkInDate,
              params.checkOutDate,
              existing.checkInDate,
              existing.checkOutDate
            )
          ) {
            return false;
          }
        }
        return true;
      });

      if (availableRooms.length === 0) continue;

      const quote = calculateStayPricing({
        room: availableRooms[0],
        rooms: allRooms,
        reservations: blockingReservations,
        modifiers,
        checkInDate: params.checkInDate,
        checkOutDate: params.checkOutDate,
        taxRateBasisPoints: settings.taxRateBasisPoints,
        nowIso,
      });

      results.push({
        roomTypeId: rt.id,
        name: rt.name,
        code: rt.code,
        description: rt.description,
        maxOccupancy: rt.maxOccupancy,
        availableCount: availableRooms.length,
        currency: settings.currency,
        checkInDate: params.checkInDate,
        checkOutDate: params.checkOutDate,
        nightsCount: quote.nightsCount,
        baseRateCents: rt.baseRateCents,
        baseSubtotalCents: quote.baseSubtotalCents,
        roomSubtotalCents: quote.roomSubtotalCents,
        taxRateBasisPoints: settings.taxRateBasisPoints,
        taxCents: quote.taxCents,
        totalWithTaxCents: quote.totalWithTaxCents,
        nights: quote.nights,
      });
    }

    return {
      currency: settings.currency,
      taxRateBasisPoints: settings.taxRateBasisPoints,
      nightsCount,
      roomTypes: results,
    };
  }

  async createPublicBookingTx(params: {
    input: PublicCreateBookingInput;
    holdExpiresAtIso: string | null;
    legalConsentAcceptedAt: string | null;
    nowIso?: string;
  }): Promise<{ stay: ReservationWithFolio; quote: StayPricingQuote }> {
    const { input, holdExpiresAtIso, legalConsentAcceptedAt } = params;
    const nowIso = params.nowIso ?? new Date().toISOString();
    const reservationId = crypto.randomUUID();
    let computedQuote: StayPricingQuote | null = null;

    await this.db.withTransaction(async (tx) => {
      // Sweep expired holds inside transaction before checking availability
      await tx.execute(
        `UPDATE reservations
         SET status = ?, updated_at = ?
         WHERE status = ? AND payment_expires_at IS NOT NULL AND payment_expires_at <= ?`,
        [ReservationStatus.EXPIRED, nowIso, ReservationStatus.PENDING_PAYMENT, nowIso]
      );

      const rtRows = await tx.query(
        'SELECT * FROM room_types WHERE id = ? AND archived_at IS NULL LIMIT 1',
        [input.roomTypeId]
      );
      if (rtRows.length === 0) {
        throw new DomainConflictError('Selected room category is unavailable.', 404);
      }
      const roomType = mapRoomTypeRow(rtRows[0]);
      if (input.adults + input.children > roomType.maxOccupancy) {
        throw new DomainConflictError(
          `Selected room category permits up to ${roomType.maxOccupancy} guests.`,
          400
        );
      }

      const nights = countNights(input.checkInDate, input.checkOutDate);
      if (nights <= 0) {
        throw new DomainConflictError('Stay must be at least 1 night.', 400);
      }

      const [allRoomsRows, blockingResRows, modRows, settingsRows] = await Promise.all([
        tx.query(
          `SELECT r.*, rt.name AS room_type_name, rt.code AS room_type_code, rt.base_rate_cents, rt.max_occupancy
           FROM rooms r
           JOIN room_types rt ON r.room_type_id = rt.id
           WHERE r.archived_at IS NULL AND rt.archived_at IS NULL
           ORDER BY r.room_number ASC`
        ),
        tx.query(
          `SELECT * FROM reservations
           WHERE status IN (?, ?) OR (status = ? AND (payment_expires_at IS NULL OR payment_expires_at > ?))`,
          [
            ReservationStatus.CONFIRMED,
            ReservationStatus.CHECKED_IN,
            ReservationStatus.PENDING_PAYMENT,
            nowIso,
          ]
        ),
        tx.query(
          'SELECT * FROM price_modifiers WHERE is_active = ? ORDER BY priority ASC, created_at ASC',
          [true]
        ),
        tx.query('SELECT tax_rate_basis_points FROM hotel_settings WHERE id = 1'),
      ]);

      const allRooms = allRoomsRows.map(mapRoomRow);
      const blockingReservations = blockingResRows.map(mapReservationRow);
      const modifiers = modRows.map(mapPriceModifierRow);

      const candidateRooms = allRooms.filter(
        (r) =>
          r.roomTypeId === roomType.id &&
          r.housekeepingStatus !== HousekeepingStatus.OUT_OF_ORDER
      );

      const assignedRoom = candidateRooms.find((candidate) => {
        for (const b of blockingReservations) {
          if (
            b.roomId === candidate.id &&
            datesOverlapHalfOpen(input.checkInDate, input.checkOutDate, b.checkInDate, b.checkOutDate)
          ) {
            return false;
          }
        }
        return true;
      });

      if (!assignedRoom) {
        throw new DomainConflictError(
          `No rooms in ${roomType.name} remain available for ${input.checkInDate} to ${input.checkOutDate}. Please search again.`,
          409
        );
      }

      const taxBps = settingsRows.length > 0 ? toNum(settingsRows[0].tax_rate_basis_points, 0) : 0;
      const pricingQuote = calculateStayPricing({
        room: assignedRoom,
        rooms: allRooms,
        reservations: blockingReservations,
        modifiers,
        checkInDate: input.checkInDate,
        checkOutDate: input.checkOutDate,
        taxRateBasisPoints: taxBps,
        nowIso,
      });
      computedQuote = pricingQuote;

      const normEmail = input.guestEmail.trim().toLowerCase();
      const guestRows = await tx.query('SELECT * FROM guests WHERE LOWER(email) = ? LIMIT 1', [
        normEmail,
      ]);
      let guestId: string;
      if (guestRows.length > 0) {
        guestId = toStr(guestRows[0].id);
        await tx.execute(
          'UPDATE guests SET full_name = ?, phone = ?, updated_at = ? WHERE id = ?',
          [input.guestName.trim(), input.guestPhone.trim(), nowIso, guestId]
        );
      } else {
        guestId = crypto.randomUUID();
        await tx.execute(
          `INSERT INTO guests (id, email, full_name, phone, loyalty_points, archived_at, created_at, updated_at)
           VALUES (?, ?, ?, ?, 0, NULL, ?, ?)`,
          [guestId, normEmail, input.guestName.trim(), input.guestPhone.trim(), nowIso, nowIso]
        );
      }

      const initialStatus = holdExpiresAtIso
        ? ReservationStatus.PENDING_PAYMENT
        : ReservationStatus.CONFIRMED;
      const confirmationCode = generateConfirmationCode();

      await tx.execute(
        `INSERT INTO reservations (
          id, confirmation_code, room_id, guest_id, check_in_date, check_out_date,
          adults, children, status, access_code, access_code_expired_at,
          final_invoice_number, notes, loyalty_points_awarded, rate_override_cents, nightly_pricing_json,
          legal_consent_accepted_at, payment_expires_at, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL, NULL, ?, 0, NULL, ?, ?, ?, ?, ?)`,
        [
          reservationId,
          confirmationCode,
          assignedRoom.id,
          guestId,
          input.checkInDate,
          input.checkOutDate,
          input.adults,
          input.children,
          initialStatus,
          input.notes,
          JSON.stringify(pricingQuote),
          legalConsentAcceptedAt,
          holdExpiresAtIso,
          nowIso,
          nowIso,
        ]
      );

      const appliedRuleNames = Array.from(
        new Set(pricingQuote.nights.flatMap((n) => n.appliedModifiers.map((m) => m.name)))
      );
      const roomChargeDesc =
        appliedRuleNames.length > 0
          ? `${nights} night(s) · ${roomType.name} (Online · Yield: ${appliedRuleNames.join(', ')})`
          : `${nights} night(s) · ${roomType.name} (Online Booking)`;

      await tx.execute(
        `INSERT INTO folio_entries (id, reservation_id, entry_type, description, amount_cents, payment_method, reference_entry_id, created_by_email, created_at)
         VALUES (?, ?, ?, ?, ?, NULL, NULL, ?, ?)`,
        [
          crypto.randomUUID(),
          reservationId,
          FolioEntryType.ROOM_NIGHT,
          roomChargeDesc.slice(0, 255),
          pricingQuote.roomSubtotalCents,
          normEmail,
          nowIso,
        ]
      );

      if (pricingQuote.taxCents > 0) {
        await tx.execute(
          `INSERT INTO folio_entries (id, reservation_id, entry_type, description, amount_cents, payment_method, reference_entry_id, created_by_email, created_at)
           VALUES (?, ?, ?, ?, ?, NULL, NULL, ?, ?)`,
          [
            crypto.randomUUID(),
            reservationId,
            FolioEntryType.TAX,
            `Occupancy Tax (${(taxBps / 100).toFixed(2)}%)`,
            pricingQuote.taxCents,
            normEmail,
            nowIso,
          ]
        );
      }

      await tx.execute(
        `INSERT INTO audit_logs (id, actor_email, actor_role, action, target, details, created_at)
         VALUES (?, ?, 'GUEST', ?, ?, ?, ?)`,
        [
          crypto.randomUUID(),
          normEmail,
          initialStatus === ReservationStatus.PENDING_PAYMENT
            ? 'ONLINE_BOOKING_HOLD_CREATED'
            : 'ONLINE_BOOKING_CONFIRMED',
          confirmationCode,
          `Online self-service booking for ${roomType.name} (${input.checkInDate} to ${input.checkOutDate}, total ${pricingQuote.totalWithTaxCents}c, status=${initialStatus}).`,
          nowIso,
        ]
      );
    });

    const stay = (await this.findReservationWithFolio(reservationId))!;
    return { stay, quote: computedQuote! };
  }

  async cancelUnpaidBookingHoldTx(reservationId: string, reason: string): Promise<void> {
    const now = new Date().toISOString();
    await this.db.withTransaction(async (tx) => {
      const rows = await tx.query('SELECT * FROM reservations WHERE id = ? LIMIT 1', [
        reservationId,
      ]);
      if (rows.length === 0) return;
      const res = mapReservationRow(rows[0]);
      if (res.status !== ReservationStatus.PENDING_PAYMENT) return;
      await tx.execute(
        `UPDATE reservations SET status = ?, payment_expires_at = NULL, updated_at = ? WHERE id = ?`,
        [ReservationStatus.CANCELLED, now, reservationId]
      );
      await tx.execute(
        `INSERT INTO audit_logs (id, actor_email, actor_role, action, target, details, created_at)
         VALUES (?, ?, 'SYSTEM', 'ONLINE_BOOKING_HOLD_RELEASED', ?, ?, ?)`,
        [
          crypto.randomUUID(),
          res.guestEmail || 'system',
          res.confirmationCode,
          reason,
          now,
        ]
      );
    });
  }

  async findActiveStayByRoomAndCode(
    roomNumber: string,
    accessCode: string
  ): Promise<ReservationRecord | null> {
    const rows = await this.db.query(
      `SELECT res.*, r.room_number, rt.name AS room_type_name,
              g.full_name AS guest_name, g.email AS guest_email, g.phone AS guest_phone, g.loyalty_points AS guest_loyalty_points
       FROM reservations res
       JOIN rooms r ON res.room_id = r.id
       JOIN room_types rt ON r.room_type_id = rt.id
       JOIN guests g ON res.guest_id = g.id
       WHERE LOWER(r.room_number) = ?
         AND UPPER(res.access_code) = ?
         AND res.status = ?
         AND res.access_code_expired_at IS NULL
       LIMIT 1`,
      [roomNumber.trim().toLowerCase(), accessCode.trim().toUpperCase(), ReservationStatus.CHECKED_IN]
    );
    return rows.length > 0 ? mapReservationRow(rows[0]) : null;
  }

  async findActiveStayByGuestEmail(email: string): Promise<ReservationRecord | null> {
    const rows = await this.db.query(
      `SELECT res.*, r.room_number, rt.name AS room_type_name,
              g.full_name AS guest_name, g.email AS guest_email, g.phone AS guest_phone, g.loyalty_points AS guest_loyalty_points
       FROM reservations res
       JOIN rooms r ON res.room_id = r.id
       JOIN room_types rt ON r.room_type_id = rt.id
       JOIN guests g ON res.guest_id = g.id
       WHERE LOWER(g.email) = ?
         AND res.status IN (?, ?)
       ORDER BY res.check_in_date DESC
       LIMIT 1`,
      [email.trim().toLowerCase(), ReservationStatus.CHECKED_IN, ReservationStatus.CONFIRMED]
    );
    return rows.length > 0 ? mapReservationRow(rows[0]) : null;
  }

  async findActiveStayByLastNameAndCode(
    lastName: string,
    accessCode: string
  ): Promise<ReservationRecord | null> {
    const normLast = lastName.trim().toLowerCase();
    const rows = await this.db.query(
      `SELECT res.*, r.room_number, rt.name AS room_type_name,
              g.full_name AS guest_name, g.email AS guest_email, g.phone AS guest_phone, g.loyalty_points AS guest_loyalty_points
       FROM reservations res
       JOIN rooms r ON res.room_id = r.id
       JOIN room_types rt ON r.room_type_id = rt.id
       JOIN guests g ON res.guest_id = g.id
       WHERE UPPER(res.access_code) = ?
         AND res.status = ?
         AND res.access_code_expired_at IS NULL`,
      [accessCode.trim().toUpperCase(), ReservationStatus.CHECKED_IN]
    );
    for (const row of rows) {
      const mapped = mapReservationRow(row);
      const parts = mapped.guestName.trim().toLowerCase().split(/\s+/);
      const surname = parts[parts.length - 1] ?? '';
      if (surname === normLast || mapped.guestName.trim().toLowerCase().includes(normLast)) {
        return mapped;
      }
    }
    return null;
  }

  // =========================================================================
  // DYNAMIC PRICE MODIFIERS (YIELD MANAGEMENT)
  // =========================================================================
  async listPriceModifiers(): Promise<PriceModifierRecord[]> {
    const rows = await this.db.query(
      'SELECT * FROM price_modifiers ORDER BY priority ASC, created_at ASC'
    );
    return rows.map(mapPriceModifierRow);
  }

  async findPriceModifierById(id: string): Promise<PriceModifierRecord | null> {
    const rows = await this.db.query('SELECT * FROM price_modifiers WHERE id = ? LIMIT 1', [id]);
    return rows.length > 0 ? mapPriceModifierRow(rows[0]) : null;
  }

  async createPriceModifier(input: PriceModifierInput): Promise<PriceModifierRecord> {
    const id = crypto.randomUUID();
    const now = new Date().toISOString();
    await this.db.execute(
      `INSERT INTO price_modifiers (
        id, name, is_active, priority, stack_mode, percentage_bps,
        target_scope, target_room_type_id, target_floor, target_room_id,
        condition_type, start_date, end_date, days_of_week,
        evaluation_scope, threshold_operator, threshold_value,
        created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        id,
        input.name.trim(),
        input.isActive,
        input.priority,
        input.stackMode,
        input.percentageBps,
        input.targetScope,
        input.targetScope === ModifierTargetScope.ROOM_TYPE ? input.targetRoomTypeId ?? null : null,
        input.targetScope === ModifierTargetScope.FLOOR ? input.targetFloor?.trim() ?? null : null,
        input.targetScope === ModifierTargetScope.SPECIFIC_ROOM ? input.targetRoomId ?? null : null,
        input.conditionType,
        input.conditionType === ModifierConditionType.SEASONAL ? input.startDate ?? null : null,
        input.conditionType === ModifierConditionType.SEASONAL ? input.endDate ?? null : null,
        JSON.stringify(
          input.conditionType === ModifierConditionType.SEASONAL ? input.daysOfWeek ?? [] : []
        ),
        input.conditionType === ModifierConditionType.AVAILABILITY
          ? input.evaluationScope ?? null
          : null,
        input.conditionType === ModifierConditionType.AVAILABILITY
          ? input.thresholdOperator ?? null
          : null,
        input.conditionType === ModifierConditionType.AVAILABILITY
          ? input.thresholdValue ?? null
          : null,
        now,
        now,
      ]
    );
    return (await this.findPriceModifierById(id))!;
  }

  async updatePriceModifier(id: string, input: PriceModifierInput): Promise<PriceModifierRecord> {
    const existing = await this.findPriceModifierById(id);
    if (!existing) throw new DomainConflictError('Price modifier not found', 404);
    const now = new Date().toISOString();
    await this.db.execute(
      `UPDATE price_modifiers SET
        name = ?, is_active = ?, priority = ?, stack_mode = ?, percentage_bps = ?,
        target_scope = ?, target_room_type_id = ?, target_floor = ?, target_room_id = ?,
        condition_type = ?, start_date = ?, end_date = ?, days_of_week = ?,
        evaluation_scope = ?, threshold_operator = ?, threshold_value = ?,
        updated_at = ?
       WHERE id = ?`,
      [
        input.name.trim(),
        input.isActive,
        input.priority,
        input.stackMode,
        input.percentageBps,
        input.targetScope,
        input.targetScope === ModifierTargetScope.ROOM_TYPE ? input.targetRoomTypeId ?? null : null,
        input.targetScope === ModifierTargetScope.FLOOR ? input.targetFloor?.trim() ?? null : null,
        input.targetScope === ModifierTargetScope.SPECIFIC_ROOM ? input.targetRoomId ?? null : null,
        input.conditionType,
        input.conditionType === ModifierConditionType.SEASONAL ? input.startDate ?? null : null,
        input.conditionType === ModifierConditionType.SEASONAL ? input.endDate ?? null : null,
        JSON.stringify(
          input.conditionType === ModifierConditionType.SEASONAL ? input.daysOfWeek ?? [] : []
        ),
        input.conditionType === ModifierConditionType.AVAILABILITY
          ? input.evaluationScope ?? null
          : null,
        input.conditionType === ModifierConditionType.AVAILABILITY
          ? input.thresholdOperator ?? null
          : null,
        input.conditionType === ModifierConditionType.AVAILABILITY
          ? input.thresholdValue ?? null
          : null,
        now,
        id,
      ]
    );
    return (await this.findPriceModifierById(id))!;
  }

  async deletePriceModifier(id: string): Promise<void> {
    const existing = await this.findPriceModifierById(id);
    if (!existing) throw new DomainConflictError('Price modifier not found', 404);
    await this.db.execute('DELETE FROM price_modifiers WHERE id = ?', [id]);
  }

  async createReservationTx(
    input: CreateReservationInput,
    actorEmail: string
  ): Promise<ReservationWithFolio> {
    const reservationId = crypto.randomUUID();
    const now = new Date().toISOString();

    await this.db.withTransaction(async (tx) => {
      const roomRows = await tx.query(
        `SELECT r.*, rt.name AS room_type_name, rt.base_rate_cents
         FROM rooms r
         JOIN room_types rt ON r.room_type_id = rt.id
         WHERE r.id = ? AND r.archived_at IS NULL LIMIT 1`,
        [input.roomId]
      );
      if (roomRows.length === 0) {
        throw new DomainConflictError('Room not found or archived.', 404);
      }
      const room = mapRoomRow(roomRows[0]);
      if (room.housekeepingStatus === HousekeepingStatus.OUT_OF_ORDER) {
        throw new DomainConflictError(`Room ${room.roomNumber} is currently Out of Order.`);
      }

      // Expire stale unpaid holds before validating overlap
      await tx.execute(
        `UPDATE reservations
         SET status = ?, updated_at = ?
         WHERE status = ? AND payment_expires_at IS NOT NULL AND payment_expires_at <= ?`,
        [ReservationStatus.EXPIRED, now, ReservationStatus.PENDING_PAYMENT, now]
      );

      // Half-open interval overlap check inside DB transaction (including unexpired PENDING_PAYMENT holds)
      const existingBookings = await tx.query(
        `SELECT id, check_in_date, check_out_date, confirmation_code, status
         FROM reservations
         WHERE room_id = ?
           AND (status IN (?, ?) OR (status = ? AND (payment_expires_at IS NULL OR payment_expires_at > ?)))`,
        [
          input.roomId,
          ReservationStatus.CONFIRMED,
          ReservationStatus.CHECKED_IN,
          ReservationStatus.PENDING_PAYMENT,
          now,
        ]
      );
      for (const b of existingBookings) {
        const bIn = toStr(b.check_in_date);
        const bOut = toStr(b.check_out_date);
        if (datesOverlapHalfOpen(input.checkInDate, input.checkOutDate, bIn, bOut)) {
          throw new DomainConflictError(
            `Double-booking prevented: Room ${room.roomNumber} is already reserved (${toStr(b.confirmation_code)}, ${bIn} to ${bOut}).`
          );
        }
      }

      const nights = countNights(input.checkInDate, input.checkOutDate);
      if (nights <= 0) {
        throw new DomainConflictError('Stay must be at least 1 night.', 400);
      }

      // Compute & snapshot dynamic nightly pricing inside transaction
      const [allRoomsRows, allResRows, modRows, settingsRows] = await Promise.all([
        tx.query(
          `SELECT r.*, rt.name AS room_type_name, rt.code AS room_type_code, rt.base_rate_cents, rt.max_occupancy
           FROM rooms r
           JOIN room_types rt ON r.room_type_id = rt.id
           WHERE r.archived_at IS NULL AND rt.archived_at IS NULL`
        ),
        tx.query(
          `SELECT * FROM reservations
           WHERE status IN (?, ?) OR (status = ? AND (payment_expires_at IS NULL OR payment_expires_at > ?))`,
          [
            ReservationStatus.CONFIRMED,
            ReservationStatus.CHECKED_IN,
            ReservationStatus.PENDING_PAYMENT,
            now,
          ]
        ),
        tx.query(
          'SELECT * FROM price_modifiers WHERE is_active = ? ORDER BY priority ASC, created_at ASC',
          [true]
        ),
        tx.query('SELECT tax_rate_basis_points FROM hotel_settings WHERE id = 1'),
      ]);

      const taxBps = settingsRows.length > 0 ? toNum(settingsRows[0].tax_rate_basis_points, 0) : 0;
      const pricingQuote = calculateStayPricing({
        room,
        rooms: allRoomsRows.map(mapRoomRow),
        reservations: allResRows.map(mapReservationRow),
        modifiers: modRows.map(mapPriceModifierRow),
        checkInDate: input.checkInDate,
        checkOutDate: input.checkOutDate,
        taxRateBasisPoints: taxBps,
        overrideNightlyRateCents:
          input.overrideNightlyRateCents !== undefined ? input.overrideNightlyRateCents : null,
      });

      // Upsert Guest Profile
      const normEmail = input.guestEmail.trim().toLowerCase();
      const guestRows = await tx.query('SELECT * FROM guests WHERE LOWER(email) = ? LIMIT 1', [
        normEmail,
      ]);
      let guestId: string;
      if (guestRows.length > 0) {
        guestId = toStr(guestRows[0].id);
        await tx.execute(
          'UPDATE guests SET full_name = ?, phone = ?, updated_at = ? WHERE id = ?',
          [input.guestName.trim(), input.guestPhone.trim(), now, guestId]
        );
      } else {
        guestId = crypto.randomUUID();
        await tx.execute(
          `INSERT INTO guests (id, email, full_name, phone, loyalty_points, archived_at, created_at, updated_at)
           VALUES (?, ?, ?, ?, 0, NULL, ?, ?)`,
          [guestId, normEmail, input.guestName.trim(), input.guestPhone.trim(), now, now]
        );
      }

      const confirmationCode = generateConfirmationCode();
      await tx.execute(
        `INSERT INTO reservations (
          id, confirmation_code, room_id, guest_id, check_in_date, check_out_date,
          adults, children, status, access_code, access_code_expired_at,
          final_invoice_number, notes, loyalty_points_awarded, rate_override_cents, nightly_pricing_json,
          created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL, NULL, ?, 0, ?, ?, ?, ?)`,
        [
          reservationId,
          confirmationCode,
          input.roomId,
          guestId,
          input.checkInDate,
          input.checkOutDate,
          input.adults,
          input.children,
          ReservationStatus.CONFIRMED,
          input.notes,
          pricingQuote.rateOverrideCents,
          JSON.stringify(pricingQuote),
          now,
          now,
        ]
      );

      // Post snapshotted itemized room nights + tax to Folio Ledger
      const appliedRuleNames = Array.from(
        new Set(pricingQuote.nights.flatMap((n) => n.appliedModifiers.map((m) => m.name)))
      );
      const roomChargeDesc =
        pricingQuote.rateOverrideCents != null
          ? `${nights} night(s) · Room ${room.roomNumber} (${room.roomTypeName ?? 'Standard'} · Override Rate)`
          : appliedRuleNames.length > 0
            ? `${nights} night(s) · Room ${room.roomNumber} (${room.roomTypeName ?? 'Standard'} · Yield: ${appliedRuleNames.join(', ')})`
            : `${nights} night(s) · Room ${room.roomNumber} (${room.roomTypeName ?? 'Standard'})`;

      await tx.execute(
        `INSERT INTO folio_entries (id, reservation_id, entry_type, description, amount_cents, payment_method, reference_entry_id, created_by_email, created_at)
         VALUES (?, ?, ?, ?, ?, NULL, NULL, ?, ?)`,
        [
          crypto.randomUUID(),
          reservationId,
          FolioEntryType.ROOM_NIGHT,
          roomChargeDesc.slice(0, 255),
          pricingQuote.roomSubtotalCents,
          actorEmail,
          now,
        ]
      );

      if (pricingQuote.taxCents > 0) {
        await tx.execute(
          `INSERT INTO folio_entries (id, reservation_id, entry_type, description, amount_cents, payment_method, reference_entry_id, created_by_email, created_at)
           VALUES (?, ?, ?, ?, ?, NULL, NULL, ?, ?)`,
          [
            crypto.randomUUID(),
            reservationId,
            FolioEntryType.TAX,
            `Occupancy Tax (${(taxBps / 100).toFixed(2)}%)`,
            pricingQuote.taxCents,
            actorEmail,
            now,
          ]
        );
      }
    });

    return (await this.findReservationWithFolio(reservationId))!;
  }

  async recordReservationLegalConsent(reservationId: string, acceptedAtIso: string): Promise<void> {
    await this.db.execute(
      `UPDATE reservations
       SET legal_consent_accepted_at = COALESCE(legal_consent_accepted_at, ?), updated_at = ?
       WHERE id = ?`,
      [acceptedAtIso, acceptedAtIso, reservationId]
    );
  }

  async checkInReservationTx(
    reservationId: string,
    actorEmail: string
  ): Promise<ReservationWithFolio> {
    const now = new Date().toISOString();
    await this.db.withTransaction(async (tx) => {
      const rows = await tx.query('SELECT * FROM reservations WHERE id = ? LIMIT 1', [
        reservationId,
      ]);
      if (rows.length === 0) throw new DomainConflictError('Reservation not found', 404);
      const res = mapReservationRow(rows[0]);
      if (res.status !== ReservationStatus.CONFIRMED) {
        throw new DomainConflictError(`Cannot check in reservation with status ${res.status}.`);
      }

      const accessCode = generateAccessCode6();
      await tx.execute(
        `UPDATE reservations SET status = ?, access_code = ?, access_code_expired_at = NULL, updated_at = ? WHERE id = ?`,
        [ReservationStatus.CHECKED_IN, accessCode, now, reservationId]
      );
      await tx.execute(
        `INSERT INTO audit_logs (id, actor_email, actor_role, action, target, details, created_at)
         VALUES (?, ?, 'STAFF', 'RESERVATION_CHECKED_IN', ?, ?, ?)`,
        [
          crypto.randomUUID(),
          actorEmail,
          res.confirmationCode,
          `Checked in reservation and generated guest portal access code.`,
          now,
        ]
      );
    });
    return (await this.findReservationWithFolio(reservationId))!;
  }

  async moveReservationRoomTx(
    reservationId: string,
    targetRoomId: string,
    actorEmail: string
  ): Promise<ReservationWithFolio> {
    const now = new Date().toISOString();
    await this.db.withTransaction(async (tx) => {
      const resRows = await tx.query('SELECT * FROM reservations WHERE id = ? LIMIT 1', [
        reservationId,
      ]);
      if (resRows.length === 0) throw new DomainConflictError('Reservation not found', 404);
      const res = mapReservationRow(resRows[0]);
      if (
        res.status !== ReservationStatus.CONFIRMED &&
        res.status !== ReservationStatus.CHECKED_IN
      ) {
        throw new DomainConflictError(`Cannot move a ${res.status} reservation.`);
      }

      const roomRows = await tx.query(
        'SELECT * FROM rooms WHERE id = ? AND archived_at IS NULL LIMIT 1',
        [targetRoomId]
      );
      if (roomRows.length === 0) throw new DomainConflictError('Target room not found', 404);
      const targetRoom = mapRoomRow(roomRows[0]);
      if (targetRoom.housekeepingStatus === HousekeepingStatus.OUT_OF_ORDER) {
        throw new DomainConflictError(`Room ${targetRoom.roomNumber} is Out of Order.`);
      }

      const others = await tx.query(
        `SELECT id, check_in_date, check_out_date, confirmation_code
         FROM reservations
         WHERE room_id = ? AND id != ?
           AND (status IN (?, ?) OR (status = ? AND (payment_expires_at IS NULL OR payment_expires_at > ?)))`,
        [
          targetRoomId,
          reservationId,
          ReservationStatus.CONFIRMED,
          ReservationStatus.CHECKED_IN,
          ReservationStatus.PENDING_PAYMENT,
          now,
        ]
      );
      for (const b of others) {
        if (
          datesOverlapHalfOpen(
            res.checkInDate,
            res.checkOutDate,
            toStr(b.check_in_date),
            toStr(b.check_out_date)
          )
        ) {
          throw new DomainConflictError(
            `Room ${targetRoom.roomNumber} has an overlapping reservation (${toStr(b.confirmation_code)}).`
          );
        }
      }

      await tx.execute('UPDATE reservations SET room_id = ?, updated_at = ? WHERE id = ?', [
        targetRoomId,
        now,
        reservationId,
      ]);
      await tx.execute(
        `INSERT INTO audit_logs (id, actor_email, actor_role, action, target, details, created_at)
         VALUES (?, ?, 'STAFF', 'RESERVATION_ROOM_MOVED', ?, ?, ?)`,
        [
          crypto.randomUUID(),
          actorEmail,
          res.confirmationCode,
          `Moved reservation to Room ${targetRoom.roomNumber}.`,
          now,
        ]
      );
    });
    return (await this.findReservationWithFolio(reservationId))!;
  }

  async checkOutReservationTx(
    reservationId: string,
    actorEmail: string
  ): Promise<ReservationWithFolio> {
    const now = new Date().toISOString();
    const year = new Date().getUTCFullYear();

    await this.db.withTransaction(async (tx) => {
      const resRows = await tx.query('SELECT * FROM reservations WHERE id = ? LIMIT 1', [
        reservationId,
      ]);
      if (resRows.length === 0) throw new DomainConflictError('Reservation not found', 404);
      const res = mapReservationRow(resRows[0]);
      if (res.status !== ReservationStatus.CHECKED_IN) {
        throw new DomainConflictError('Only checked-in reservations can be checked out.');
      }

      const entryRows = await tx.query('SELECT * FROM folio_entries WHERE reservation_id = ?', [
        reservationId,
      ]);
      const entries = entryRows.map(mapFolioEntryRow);
      const summary = summarizeFolio(entries);
      if (summary.balanceDueCents > 0) {
        throw new DomainConflictError(
          `Cannot check out with outstanding folio balance (${summary.balanceDueCents} cents due). Collect payment or post a credit note first.`
        );
      }

      // Generate sequential invoice number INV-YYYY-XXXX atomically
      const seqRows = await tx.query(
        'SELECT last_number FROM invoice_sequences WHERE invoice_year = ? LIMIT 1',
        [year]
      );
      let nextSeq = 1;
      if (seqRows.length === 0) {
        await tx.execute(
          'INSERT INTO invoice_sequences (invoice_year, last_number) VALUES (?, ?)',
          [year, 1]
        );
      } else {
        nextSeq = toNum(seqRows[0].last_number, 0) + 1;
        await tx.execute(
          'UPDATE invoice_sequences SET last_number = ? WHERE invoice_year = ?',
          [nextSeq, year]
        );
      }
      const invoiceNumber = `INV-${year}-${String(nextSeq).padStart(4, '0')}`;

      // Award Loyalty Points when paid in full & loyalty enabled (applying matched tier multiplier)
      const [settingsRows, tierRows, guestRows] = await Promise.all([
        tx.query('SELECT * FROM hotel_settings WHERE id = 1'),
        tx.query('SELECT * FROM loyalty_tiers ORDER BY sort_order ASC, min_points ASC'),
        tx.query('SELECT loyalty_points FROM guests WHERE id = ? LIMIT 1', [res.guestId]),
      ]);
      const tiers = tierRows.map(mapLoyaltyTierRow);
      const settings = mapSettingsRow(settingsRows[0], tiers);
      const guestPoints = guestRows.length > 0 ? toNum(guestRows[0].loyalty_points, 0) : 0;
      const matchedTier = matchLoyaltyTier(guestPoints, tiers);
      const multiplierBps = matchedTier?.earnMultiplierBps ?? 100;

      let pointsAwarded = 0;
      if (settings.loyaltyEnabled && summary.balanceDueCents <= 0) {
        const netChargesCents = Math.max(0, summary.chargesCents + summary.taxCents);
        pointsAwarded = calculateEarnedLoyaltyPoints(
          netChargesCents,
          settings.loyaltyPointsPerDollar,
          multiplierBps
        );
        if (pointsAwarded > 0) {
          await tx.execute(
            'UPDATE guests SET loyalty_points = loyalty_points + ?, updated_at = ? WHERE id = ?',
            [pointsAwarded, now, res.guestId]
          );
        }
      }

      // Expire guest portal access code & set room DIRTY
      await tx.execute(
        `UPDATE reservations
         SET status = ?, access_code = NULL, access_code_expired_at = ?, final_invoice_number = ?, loyalty_points_awarded = ?, updated_at = ?
         WHERE id = ?`,
        [
          ReservationStatus.CHECKED_OUT,
          now,
          invoiceNumber,
          pointsAwarded,
          now,
          reservationId,
        ]
      );
      await tx.execute(
        'UPDATE rooms SET housekeeping_status = ?, updated_at = ? WHERE id = ?',
        [HousekeepingStatus.DIRTY, now, res.roomId]
      );
      await tx.execute(
        `INSERT INTO audit_logs (id, actor_email, actor_role, action, target, details, created_at)
         VALUES (?, ?, 'STAFF', 'RESERVATION_CHECKED_OUT', ?, ?, ?)`,
        [
          crypto.randomUUID(),
          actorEmail,
          res.confirmationCode,
          `Checked out; issued ${invoiceNumber}; expired accessCode; awarded ${pointsAwarded} loyalty points.`,
          now,
        ]
      );
    });

    return (await this.findReservationWithFolio(reservationId))!;
  }

  async cancelReservationTx(
    reservationId: string,
    actorEmail: string
  ): Promise<ReservationWithFolio> {
    const now = new Date().toISOString();
    await this.db.withTransaction(async (tx) => {
      const resRows = await tx.query('SELECT * FROM reservations WHERE id = ? LIMIT 1', [
        reservationId,
      ]);
      if (resRows.length === 0) throw new DomainConflictError('Reservation not found', 404);
      const res = mapReservationRow(resRows[0]);
      if (res.status === ReservationStatus.CHECKED_OUT) {
        throw new DomainConflictError('Checked-out stays cannot be cancelled.');
      }
      await tx.execute(
        `UPDATE reservations SET status = ?, access_code = NULL, access_code_expired_at = ?, updated_at = ? WHERE id = ?`,
        [ReservationStatus.CANCELLED, now, now, reservationId]
      );
      await tx.execute(
        `INSERT INTO audit_logs (id, actor_email, actor_role, action, target, details, created_at)
         VALUES (?, ?, 'STAFF', 'RESERVATION_CANCELLED', ?, ?, ?)`,
        [
          crypto.randomUUID(),
          actorEmail,
          res.confirmationCode,
          `Cancelled reservation and revoked guest access code.`,
          now,
        ]
      );
    });
    return (await this.findReservationWithFolio(reservationId))!;
  }

  async addFolioActivityChargeTx(params: {
    reservationId: string;
    activityId: string;
    quantity: number;
    actorEmail: string;
  }): Promise<ReservationWithFolio> {
    const now = new Date().toISOString();
    await this.db.withTransaction(async (tx) => {
      const actRows = await tx.query(
        'SELECT * FROM activities WHERE id = ? AND archived_at IS NULL LIMIT 1',
        [params.activityId]
      );
      if (actRows.length === 0) throw new DomainConflictError('Activity not found', 404);
      const act = mapActivityRow(actRows[0]);
      const subtotalCents = act.priceCents * params.quantity;

      await tx.execute(
        `INSERT INTO folio_entries (id, reservation_id, entry_type, description, amount_cents, payment_method, reference_entry_id, created_by_email, created_at)
         VALUES (?, ?, ?, ?, ?, NULL, NULL, ?, ?)`,
        [
          crypto.randomUUID(),
          params.reservationId,
          FolioEntryType.ACTIVITY,
          `${act.name} (${params.quantity}x)`,
          subtotalCents,
          params.actorEmail,
          now,
        ]
      );

      const settingsRows = await tx.query('SELECT tax_rate_basis_points FROM hotel_settings WHERE id = 1');
      const taxBps = settingsRows.length > 0 ? toNum(settingsRows[0].tax_rate_basis_points, 0) : 0;
      const taxCents = calculateTaxCents(subtotalCents, taxBps);
      if (taxCents > 0) {
        await tx.execute(
          `INSERT INTO folio_entries (id, reservation_id, entry_type, description, amount_cents, payment_method, reference_entry_id, created_by_email, created_at)
           VALUES (?, ?, ?, ?, ?, NULL, NULL, ?, ?)`,
          [
            crypto.randomUUID(),
            params.reservationId,
            FolioEntryType.TAX,
            `Tax on ${act.name} (${(taxBps / 100).toFixed(2)}%)`,
            taxCents,
            params.actorEmail,
            now,
          ]
        );
      }
    });
    return (await this.findReservationWithFolio(params.reservationId))!;
  }

  async addCounterPaymentTx(params: {
    reservationId: string;
    amountCents: number;
    paymentMethod: PaymentMethod;
    referenceNote: string;
    actorEmail: string;
  }): Promise<ReservationWithFolio> {
    const now = new Date().toISOString();
    await this.db.withTransaction(async (tx) => {
      const rows = await tx.query('SELECT id FROM reservations WHERE id = ? LIMIT 1', [
        params.reservationId,
      ]);
      if (rows.length === 0) throw new DomainConflictError('Reservation not found', 404);
      const desc = params.referenceNote
        ? `Counter Payment (${params.paymentMethod}) — ${params.referenceNote}`
        : `Counter Payment (${params.paymentMethod})`;

      await tx.execute(
        `INSERT INTO folio_entries (id, reservation_id, entry_type, description, amount_cents, payment_method, reference_entry_id, created_by_email, created_at)
         VALUES (?, ?, ?, ?, ?, ?, NULL, ?, ?)`,
        [
          crypto.randomUUID(),
          params.reservationId,
          FolioEntryType.PAYMENT,
          desc,
          -Math.abs(params.amountCents),
          params.paymentMethod,
          params.actorEmail,
          now,
        ]
      );
    });
    return (await this.findReservationWithFolio(params.reservationId))!;
  }

  async redeemLoyaltyPointsTx(params: {
    reservationId: string;
    pointsToRedeem: number;
    actorEmail: string;
  }): Promise<ReservationWithFolio> {
    const now = new Date().toISOString();
    await this.db.withTransaction(async (tx) => {
      const settingsRows = await tx.query('SELECT * FROM hotel_settings WHERE id = 1');
      const settings = mapSettingsRow(settingsRows[0], []);
      if (!settings.loyaltyEnabled) {
        throw new DomainConflictError('Loyalty program is currently disabled.', 400);
      }

      const resRows = await tx.query('SELECT * FROM reservations WHERE id = ? LIMIT 1', [
        params.reservationId,
      ]);
      if (resRows.length === 0) throw new DomainConflictError('Reservation not found', 404);
      const res = mapReservationRow(resRows[0]);

      const guestRows = await tx.query('SELECT * FROM guests WHERE id = ? LIMIT 1', [res.guestId]);
      const guest = mapGuestRow(guestRows[0]);
      if (guest.loyaltyPoints < params.pointsToRedeem) {
        throw new DomainConflictError(
          `Guest has ${guest.loyaltyPoints} loyalty points available; cannot redeem ${params.pointsToRedeem}.`
        );
      }

      const creditCents = params.pointsToRedeem * settings.loyaltyRedemptionCentsPerPoint;
      await tx.execute(
        'UPDATE guests SET loyalty_points = loyalty_points - ?, updated_at = ? WHERE id = ?',
        [params.pointsToRedeem, now, guest.id]
      );

      await tx.execute(
        `INSERT INTO folio_entries (id, reservation_id, entry_type, description, amount_cents, payment_method, reference_entry_id, created_by_email, created_at)
         VALUES (?, ?, ?, ?, ?, NULL, NULL, ?, ?)`,
        [
          crypto.randomUUID(),
          params.reservationId,
          FolioEntryType.LOYALTY_REDEMPTION,
          `Loyalty Redemption (${params.pointsToRedeem} pts)`,
          -Math.abs(creditCents),
          params.actorEmail,
          now,
        ]
      );
    });
    return (await this.findReservationWithFolio(params.reservationId))!;
  }

  async addVoidOrCreditNoteTx(params: {
    reservationId: string;
    mode: 'VOID' | 'CREDIT_NOTE';
    amountCents: number;
    reason: string;
    referenceEntryId?: string;
    actorEmail: string;
  }): Promise<ReservationWithFolio> {
    const now = new Date().toISOString();
    await this.db.withTransaction(async (tx) => {
      const rows = await tx.query('SELECT id FROM reservations WHERE id = ? LIMIT 1', [
        params.reservationId,
      ]);
      if (rows.length === 0) throw new DomainConflictError('Reservation not found', 404);
      const entryType =
        params.mode === 'VOID' ? FolioEntryType.VOID : FolioEntryType.CREDIT_NOTE;
      await tx.execute(
        `INSERT INTO folio_entries (id, reservation_id, entry_type, description, amount_cents, payment_method, reference_entry_id, created_by_email, created_at)
         VALUES (?, ?, ?, ?, ?, NULL, ?, ?, ?)`,
        [
          crypto.randomUUID(),
          params.reservationId,
          entryType,
          `${params.mode === 'VOID' ? 'Void Adjustment' : 'Credit Note'}: ${params.reason}`,
          -Math.abs(params.amountCents),
          params.referenceEntryId ?? null,
          params.actorEmail,
          now,
        ]
      );
      await tx.execute(
        `INSERT INTO audit_logs (id, actor_email, actor_role, action, target, details, created_at)
         VALUES (?, ?, 'STAFF', ?, ?, ?, ?)`,
        [
          crypto.randomUUID(),
          params.actorEmail,
          params.mode === 'VOID' ? 'FOLIO_VOID_POSTED' : 'FOLIO_CREDIT_NOTE_POSTED',
          params.reservationId,
          `${params.mode} ${params.amountCents} cents — ${params.reason}`,
          now,
        ]
      );
    });
    return (await this.findReservationWithFolio(params.reservationId))!;
  }

  // =========================================================================
  // PAYMENT ATTEMPTS & IDEMPOTENT WEBHOOKS
  // =========================================================================
  async createPaymentAttempt(params: {
    id: string;
    provider: PaymentGatewayProvider;
    providerSessionId: string;
    requestId: string;
    reservationId: string;
    amountCents: number;
    currency: string;
    description: string;
  }): Promise<PaymentAttemptRecord> {
    const now = new Date().toISOString();
    await this.db.execute(
      `INSERT INTO payment_attempts (id, provider, provider_session_id, request_id, reservation_id, amount_cents, currency, status, description, created_at, paid_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'PENDING', ?, ?, NULL)`,
      [
        params.id,
        params.provider,
        params.providerSessionId,
        params.requestId,
        params.reservationId,
        params.amountCents,
        params.currency,
        params.description,
        now,
      ]
    );
    const rows = await this.db.query('SELECT * FROM payment_attempts WHERE id = ? LIMIT 1', [
      params.id,
    ]);
    return mapPaymentAttemptRow(rows[0]);
  }

  async findPaymentAttemptByProviderSession(
    provider: PaymentGatewayProvider,
    providerSessionId: string
  ): Promise<PaymentAttemptRecord | null> {
    const rows = await this.db.query(
      'SELECT * FROM payment_attempts WHERE provider = ? AND provider_session_id = ? LIMIT 1',
      [provider, providerSessionId]
    );
    return rows.length > 0 ? mapPaymentAttemptRow(rows[0]) : null;
  }

  async markPaymentAttemptPaidAndRecordFolioTx(params: {
    provider: PaymentGatewayProvider;
    providerSessionId: string;
    paymentMethod: PaymentMethod;
    actorLabel: string;
  }): Promise<{
    alreadyProcessed: boolean;
    attempt: PaymentAttemptRecord | null;
    confirmedReservationId?: string | null;
    newlyConfirmedBooking?: boolean;
  }> {
    const now = new Date().toISOString();
    return this.db.withTransaction(async (tx) => {
      const rows = await tx.query(
        'SELECT * FROM payment_attempts WHERE provider = ? AND provider_session_id = ? LIMIT 1',
        [params.provider, params.providerSessionId]
      );
      if (rows.length === 0) {
        return { alreadyProcessed: false, attempt: null };
      }
      const attempt = mapPaymentAttemptRow(rows[0]);
      if (attempt.status === 'PAID') {
        return { alreadyProcessed: true, attempt };
      }

      await tx.execute(
        'UPDATE payment_attempts SET status = ?, paid_at = ? WHERE id = ?',
        ['PAID', now, attempt.id]
      );

      await tx.execute(
        `INSERT INTO folio_entries (id, reservation_id, entry_type, description, amount_cents, payment_method, reference_entry_id, created_by_email, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          crypto.randomUUID(),
          attempt.reservationId,
          FolioEntryType.PAYMENT,
          `${attempt.description} (${params.provider} Verified)`,
          -Math.abs(attempt.amountCents),
          params.paymentMethod,
          attempt.id,
          params.actorLabel,
          now,
        ]
      );

      let newlyConfirmedBooking = false;
      const resRows = await tx.query('SELECT * FROM reservations WHERE id = ? LIMIT 1', [
        attempt.reservationId,
      ]);
      if (resRows.length > 0) {
        const res = mapReservationRow(resRows[0]);
        if (res.status === ReservationStatus.PENDING_PAYMENT) {
          await tx.execute(
            `UPDATE reservations SET status = ?, payment_expires_at = NULL, updated_at = ? WHERE id = ?`,
            [ReservationStatus.CONFIRMED, now, res.id]
          );
          newlyConfirmedBooking = true;
          await tx.execute(
            `INSERT INTO audit_logs (id, actor_email, actor_role, action, target, details, created_at)
             VALUES (?, ?, 'WEBHOOK', 'ONLINE_BOOKING_CONFIRMED', ?, ?, ?)`,
            [
              crypto.randomUUID(),
              params.actorLabel,
              res.confirmationCode,
              `Confirmed online booking hold after verified ${params.provider} payment (${attempt.amountCents} ${attempt.currency}).`,
              now,
            ]
          );
        }
      }

      await tx.execute(
        `INSERT INTO audit_logs (id, actor_email, actor_role, action, target, details, created_at)
         VALUES (?, ?, 'WEBHOOK', 'ONLINE_PAYMENT_SETTLED', ?, ?, ?)`,
        [
          crypto.randomUUID(),
          params.actorLabel,
          attempt.reservationId,
          `Settled ${attempt.amountCents} ${attempt.currency} via ${params.provider} (${params.providerSessionId}).`,
          now,
        ]
      );

      const updated = await tx.query('SELECT * FROM payment_attempts WHERE id = ? LIMIT 1', [
        attempt.id,
      ]);
      return {
        alreadyProcessed: false,
        attempt: mapPaymentAttemptRow(updated[0]),
        confirmedReservationId: attempt.reservationId,
        newlyConfirmedBooking,
      };
    });
  }

  // =========================================================================
  // MAINTENANCE ISSUES
  // =========================================================================
  async listMaintenanceIssues(): Promise<MaintenanceIssueRecord[]> {
    const rows = await this.db.query(
      `SELECT m.*, r.room_number
       FROM maintenance_issues m
       JOIN rooms r ON m.room_id = r.id
       ORDER BY CASE WHEN m.status = 'RESOLVED' THEN 1 ELSE 0 END ASC, m.created_at DESC`
    );
    return rows.map(mapMaintenanceRow);
  }

  async createMaintenanceIssue(
    input: CreateMaintenanceIssueInput,
    reportedByEmail: string
  ): Promise<MaintenanceIssueRecord> {
    const id = crypto.randomUUID();
    const now = new Date().toISOString();
    await this.db.execute(
      `INSERT INTO maintenance_issues (id, room_id, title, description, severity, status, reported_by_email, resolved_by_email, resolved_at, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, NULL, NULL, ?, ?)`,
      [
        id,
        input.roomId,
        input.title,
        input.description,
        input.severity,
        MaintenanceStatus.OPEN,
        reportedByEmail,
        now,
        now,
      ]
    );
    const rows = await this.db.query(
      `SELECT m.*, r.room_number FROM maintenance_issues m JOIN rooms r ON m.room_id = r.id WHERE m.id = ? LIMIT 1`,
      [id]
    );
    return mapMaintenanceRow(rows[0]);
  }

  async updateMaintenanceStatus(
    id: string,
    status: MaintenanceStatus,
    actorEmail: string
  ): Promise<MaintenanceIssueRecord> {
    const now = new Date().toISOString();
    const resolvedBy = status === MaintenanceStatus.RESOLVED ? actorEmail : null;
    const resolvedAt = status === MaintenanceStatus.RESOLVED ? now : null;
    await this.db.execute(
      `UPDATE maintenance_issues SET status = ?, resolved_by_email = ?, resolved_at = ?, updated_at = ? WHERE id = ?`,
      [status, resolvedBy, resolvedAt, now, id]
    );
    const rows = await this.db.query(
      `SELECT m.*, r.room_number FROM maintenance_issues m JOIN rooms r ON m.room_id = r.id WHERE m.id = ? LIMIT 1`,
      [id]
    );
    if (rows.length === 0) throw new DomainConflictError('Maintenance issue not found', 404);
    return mapMaintenanceRow(rows[0]);
  }
}
