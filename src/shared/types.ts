export enum UserRole {
  MASTER_ADMIN = 'MASTER_ADMIN',
  ADMIN = 'ADMIN',
  MANAGER = 'MANAGER',
  FRONT_DESK = 'FRONT_DESK',
  HOUSEKEEPING = 'HOUSEKEEPING',
}

export enum HousekeepingStatus {
  CLEAN = 'CLEAN',
  DIRTY = 'DIRTY',
  INSPECTED = 'INSPECTED',
  OUT_OF_ORDER = 'OUT_OF_ORDER',
}

export enum ReservationStatus {
  PENDING_PAYMENT = 'PENDING_PAYMENT',
  CONFIRMED = 'CONFIRMED',
  CHECKED_IN = 'CHECKED_IN',
  CHECKED_OUT = 'CHECKED_OUT',
  CANCELLED = 'CANCELLED',
  EXPIRED = 'EXPIRED',
}

export enum FolioEntryType {
  ROOM_NIGHT = 'ROOM_NIGHT',
  ACTIVITY = 'ACTIVITY',
  TAX = 'TAX',
  LOYALTY_REDEMPTION = 'LOYALTY_REDEMPTION',
  PAYMENT = 'PAYMENT',
  CREDIT_NOTE = 'CREDIT_NOTE',
  VOID = 'VOID',
}

export enum PaymentMethod {
  CASH = 'CASH',
  EFTPOS = 'EFTPOS',
  BANK_TRANSFER = 'BANK_TRANSFER',
  STRIPE_ONLINE = 'STRIPE_ONLINE',
  AIRWALLEX_ONLINE = 'AIRWALLEX_ONLINE',
}

export enum PaymentGatewayProvider {
  NONE = 'NONE',
  STRIPE = 'STRIPE',
  AIRWALLEX = 'AIRWALLEX',
}

export enum AirwallexEnvironment {
  SANDBOX = 'SANDBOX',
  PRODUCTION = 'PRODUCTION',
}

export enum OnlinePaymentLimitScope {
  PER_TRANSACTION = 'PER_TRANSACTION',
  PER_STAY_TOTAL = 'PER_STAY_TOTAL',
}

export interface ActivityCategoryRecord {
  id: string;
  name: string;
  createdAt: string;
  updatedAt: string;
}

export enum MaintenanceSeverity {
  LOW = 'LOW',
  MEDIUM = 'MEDIUM',
  HIGH = 'HIGH',
  URGENT = 'URGENT',
}

export enum MaintenanceStatus {
  OPEN = 'OPEN',
  IN_PROGRESS = 'IN_PROGRESS',
  RESOLVED = 'RESOLVED',
}

export enum GuestAuthMode {
  WORKOS_AUTHKIT = 'WORKOS_AUTHKIT',
  CHECKIN_CODE_ONLY = 'CHECKIN_CODE_ONLY',
  BOTH = 'BOTH',
}

export enum ModifierStackMode {
  STACKABLE = 'STACKABLE',
  EXCLUSIVE = 'EXCLUSIVE',
}

export enum ModifierTargetScope {
  ENTIRE_HOTEL = 'ENTIRE_HOTEL',
  ROOM_TYPE = 'ROOM_TYPE',
  FLOOR = 'FLOOR',
  SPECIFIC_ROOM = 'SPECIFIC_ROOM',
}

export enum ModifierConditionType {
  SEASONAL = 'SEASONAL',
  AVAILABILITY = 'AVAILABILITY',
}

export enum AvailabilityEvaluationScope {
  ENTIRE_HOTEL = 'ENTIRE_HOTEL',
  TARGET_ROOM_TYPE = 'TARGET_ROOM_TYPE',
  TARGET_FLOOR = 'TARGET_FLOOR',
}

export enum AvailabilityThresholdOperator {
  AVAILABLE_PCT_LTE = 'AVAILABLE_PCT_LTE',
  AVAILABLE_PCT_GTE = 'AVAILABLE_PCT_GTE',
  OCCUPIED_PCT_GTE = 'OCCUPIED_PCT_GTE',
  AVAILABLE_COUNT_LTE = 'AVAILABLE_COUNT_LTE',
}

export enum CaptchaProvider {
  NONE = 'NONE',
  CLOUDFLARE_TURNSTILE = 'CLOUDFLARE_TURNSTILE',
  GOOGLE_RECAPTCHA_V2 = 'GOOGLE_RECAPTCHA_V2',
  GOOGLE_RECAPTCHA_V3 = 'GOOGLE_RECAPTCHA_V3',
  HCAPTCHA = 'HCAPTCHA',
  ALTCHA = 'ALTCHA',
  CAP_EMBEDDED = 'CAP_EMBEDDED',
  CAP_STANDALONE = 'CAP_STANDALONE',
}

export type CaptchaActionKey =
  | 'guestStayLogin'
  | 'loyaltyStayLink'
  | 'activityBooking'
  | 'guestPayment'
  | 'onlineRoomBooking'
  | 'onlineRoomSearch';

export interface CaptchaActionsConfig {
  guestStayLogin: boolean;
  loyaltyStayLink: boolean;
  activityBooking: boolean;
  guestPayment: boolean;
  onlineRoomBooking: boolean;
  onlineRoomSearch: boolean;
}

export interface PublicCaptchaConfig {
  action: CaptchaActionKey;
  required: boolean;
  provider: CaptchaProvider;
  siteKey?: string;
  challengeUrl?: string;
  capEndpoint?: string;
}

export enum LegalPolicyMode {
  DISABLED = 'DISABLED',
  EXTERNAL_URL = 'EXTERNAL_URL',
  HOSTED_TEXT = 'HOSTED_TEXT',
}

export type LegalPolicyKey = 'terms' | 'privacy' | 'cookies';

export interface PublicLegalPolicyItem {
  enabled: boolean;
  mode: LegalPolicyMode;
  title: string;
  url: string | null;
}

export interface PublicLegalConfig {
  terms: PublicLegalPolicyItem;
  privacy: PublicLegalPolicyItem;
  cookies: PublicLegalPolicyItem;
  consentRequired: boolean;
  updatedAt: string;
}

export interface HostedLegalDocument {
  key: LegalPolicyKey;
  title: string;
  content: string;
  hotelName: string;
  updatedAt: string;
}

export type OidcAccessPolicy = 'ALLOWED_DOMAINS' | 'EMAIL_WHITELIST';

export type DatabaseDialect = 'sqlite' | 'postgres' | 'mysql';

export type AppRoute =
  | '/'
  | '/book'
  | '/loyalty'
  | '/legal/terms'
  | '/legal/privacy'
  | '/legal/cookies'
  | '/404'
  | '/staff'
  | '/staff/housekeeping'
  | '/admin'
  | '/admin/settings'
  | '/admin/settings/payments'
  | '/admin/staff'
  | '/admin/audit'
  | '/admin/rooms'
  | '/admin/pricing'
  | '/admin/loyalty'
  | '/admin/activities';

export interface UserRecord {
  id: string;
  email: string;
  fullName: string;
  role: UserRole;
  passwordHash: string;
  isImmutable: boolean;
  isActive: boolean;
  mustChangePassword: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface UserPublic {
  id: string;
  email: string;
  fullName: string;
  role: UserRole;
  isImmutable: boolean;
  isActive: boolean;
  mustChangePassword: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface OidcWhitelistEntry {
  id: string;
  email: string;
  role: UserRole;
  createdAt: string;
}

export interface SecretStatus {
  configured: boolean;
  maskedTail: string | null;
}

export type EncryptedSecretField =
  | 'smtpPassword'
  | 'oidcClientSecret'
  | 'workosApiKey'
  | 'stripeSecretKey'
  | 'stripeWebhookSecret'
  | 'airwallexApiKey'
  | 'airwallexWebhookSecret'
  | 'captchaSecretKey';

export interface LoyaltyTierRecord {
  id: string;
  name: string;
  minPoints: number;
  badgeColor: string;
  earnMultiplierBps: number;
  benefits: string;
  sortOrder: number;
}

export interface LoyaltyConfig {
  loyaltyEnabled: boolean;
  loyaltyPointsPerDollar: number;
  loyaltyRedemptionCentsPerPoint: number;
  tiers: LoyaltyTierRecord[];
}

export interface HotelSettingsRecord extends LoyaltyConfig {
  id: number;
  hotelName: string;
  hotelTagline: string;
  logoPath: string;
  address: string;
  city: string;
  country: string;
  phone: string;
  contactEmail: string;
  taxId: string;
  timezone: string;
  currency: string;
  checkInTime: string;
  checkOutTime: string;
  taxRateBasisPoints: number;
  emailNotificationsEnabled: boolean;
  emailStaffVerification: boolean;
  emailBookingConfirmations: boolean;
  emailActivityNotifications: boolean;
  emailCheckoutInvoices: boolean;
  smtpHost: string;
  smtpPort: number;
  smtpUser: string;
  smtpFromEmail: string;
  smtpPasswordEnc: string | null;
  oidcEnabled: boolean;
  oidcIssuerUrl: string;
  oidcClientId: string;
  oidcClientSecretEnc: string | null;
  oidcRedirectUri: string;
  oidcAccessPolicy: OidcAccessPolicy;
  oidcAllowedDomains: string;
  oidcDefaultRole: UserRole;
  allowLocalStaffLogin: boolean;
  guestAuthMode: GuestAuthMode;
  workosClientId: string;
  workosApiKeyEnc: string | null;
  workosRedirectUri: string;
  paymentProvider: PaymentGatewayProvider;
  onlinePaymentLimitCents: number;
  onlinePaymentLimitScope: OnlinePaymentLimitScope;
  stripePublishableKey: string;
  stripeSecretKeyEnc: string | null;
  stripeWebhookSecretEnc: string | null;
  airwallexEnvironment: AirwallexEnvironment;
  airwallexClientId: string;
  airwallexApiKeyEnc: string | null;
  airwallexWebhookSecretEnc: string | null;
  captchaProvider: CaptchaProvider;
  captchaSiteKey: string;
  captchaSecretKeyEnc: string | null;
  captchaAltchaHmacKeyEnc: string | null;
  captchaCapEndpoint: string;
  captchaCapHmacKeyEnc: string | null;
  captchaRecaptchaMinScore: number;
  captchaActions: CaptchaActionsConfig;
  termsMode: LegalPolicyMode;
  termsExternalUrl: string;
  termsContent: string;
  privacyMode: LegalPolicyMode;
  privacyExternalUrl: string;
  privacyContent: string;
  cookiePolicyMode: LegalPolicyMode;
  cookiePolicyExternalUrl: string;
  cookiePolicyContent: string;
  legalUpdatedAt: string;
  publicBookingEnabled: boolean;
  auditAutoClearEnabled: boolean;
  lastAuditCleanupAt: string;
  updatedAt: string;
}

export interface HotelSettingsPublic extends LoyaltyConfig {
  hotelName: string;
  hotelTagline: string;
  logoUrl: string | null;
  address: string;
  city: string;
  country: string;
  phone: string;
  contactEmail: string;
  taxId: string;
  timezone: string;
  currency: string;
  checkInTime: string;
  checkOutTime: string;
  taxRateBasisPoints: number;
  emailNotificationsEnabled: boolean;
  emailStaffVerification: boolean;
  emailBookingConfirmations: boolean;
  emailActivityNotifications: boolean;
  emailCheckoutInvoices: boolean;
  smtpHost: string;
  smtpPort: number;
  smtpUser: string;
  smtpFromEmail: string;
  oidcEnabled: boolean;
  oidcIssuerUrl: string;
  oidcClientId: string;
  oidcRedirectUri: string;
  oidcAccessPolicy: OidcAccessPolicy;
  oidcAllowedDomains: string;
  oidcDefaultRole: UserRole;
  allowLocalStaffLogin: boolean;
  guestAuthMode: GuestAuthMode;
  workosClientId: string;
  workosRedirectUri: string;
  paymentProvider: PaymentGatewayProvider;
  onlinePaymentLimitCents: number;
  onlinePaymentLimitScope: OnlinePaymentLimitScope;
  stripePublishableKey: string;
  airwallexEnvironment: AirwallexEnvironment;
  airwallexClientId: string;
  captchaProvider: CaptchaProvider;
  captchaSiteKey: string;
  captchaCapEndpoint: string;
  captchaRecaptchaMinScore: number;
  captchaActions: CaptchaActionsConfig;
  termsMode: LegalPolicyMode;
  termsExternalUrl: string;
  termsContent: string;
  privacyMode: LegalPolicyMode;
  privacyExternalUrl: string;
  privacyContent: string;
  cookiePolicyMode: LegalPolicyMode;
  cookiePolicyExternalUrl: string;
  cookiePolicyContent: string;
  legalUpdatedAt: string;
  publicBookingEnabled: boolean;
  auditAutoClearEnabled: boolean;
  lastAuditCleanupAt: string;
  secrets: Record<EncryptedSecretField, SecretStatus>;
  updatedAt: string;
}

export interface GuestPortalBranding {
  propertyConfigured: boolean;
  publicBookingEnabled: boolean;
  hotelName: string;
  hotelTagline: string;
  logoUrl: string | null;
  address: string;
  city: string;
  country: string;
  phone: string;
  contactEmail: string;
  currency: string;
  checkInTime: string;
  checkOutTime: string;
  loyaltyEnabled: boolean;
  loyalty: LoyaltyConfig;
  workosConfigured: boolean;
  paymentProvider: PaymentGatewayProvider;
  onlinePaymentLimitCents: number;
  onlinePaymentLimitScope: OnlinePaymentLimitScope;
}

export interface LoyaltySessionInfo {
  token: string;
  guestEmail: string;
  guestName: string;
  loyaltyPoints: number;
  tierName: string;
  tierColor: string | null;
  tierPerks: string;
  tierEarnMultiplierBps: number;
  loyaltyConfig: LoyaltyConfig;
  currency: string;
  activeStay: ReservationWithFolio | null;
  needsStayLink: boolean;
}

export interface SessionRecord {
  tokenHash: string;
  userId: string;
  expiresAt: string;
  createdAt: string;
}

export interface AuditLogEntry {
  id: string;
  actorEmail: string;
  actorRole: string;
  action: string;
  target: string;
  details: string;
  createdAt: string;
}

export interface SystemStatus {
  dbType: DatabaseDialect;
  dbConnected: boolean;
  encryptionKeyConfigured: boolean;
  encryptionWarning: string | null;
  masterAdminBootstrapped: boolean;
  firstRunRequired: boolean;
  envManagedMasterAdmin: boolean;
  oidcEnabled: boolean;
  oidcIssuerUrl: string;
  allowLocalStaffLogin: boolean;
}

export interface AuthResponse {
  token: string;
  user: UserPublic;
}

export interface RoomTypeRecord {
  id: string;
  name: string;
  code: string;
  description: string;
  baseRateCents: number;
  maxOccupancy: number;
  archivedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface RoomRecord {
  id: string;
  roomNumber: string;
  floor: string;
  roomTypeId: string;
  roomTypeName?: string;
  roomTypeCode?: string;
  baseRateCents?: number;
  maxOccupancy?: number;
  housekeepingStatus: HousekeepingStatus;
  notes: string;
  archivedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface ActivityRecord {
  id: string;
  name: string;
  category: string;
  description: string;
  imageUrl: string | null;
  priceCents: number;
  durationMinutes: number;
  maxCapacityPerSlot: number;
  isActive: boolean;
  archivedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface ActivityBookingRecord {
  id: string;
  activityId: string;
  activityName?: string;
  reservationId: string;
  slotDate: string;
  slotTime: string;
  quantity: number;
  totalCents: number;
  legalConsentAcceptedAt?: string | null;
  createdAt: string;
}

export interface SlotAvailability {
  slotTime: string;
  bookedCount: number;
  maxCapacity: number;
  remaining: number;
}

export interface GuestProfileRecord {
  id: string;
  email: string;
  fullName: string;
  phone: string;
  loyaltyPoints: number;
  archivedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface PriceModifierRecord {
  id: string;
  name: string;
  isActive: boolean;
  priority: number;
  stackMode: ModifierStackMode;
  percentageBps: number;
  targetScope: ModifierTargetScope;
  targetRoomTypeId: string | null;
  targetFloor: string | null;
  targetRoomId: string | null;
  conditionType: ModifierConditionType;
  startDate: string | null;
  endDate: string | null;
  daysOfWeek: number[];
  evaluationScope: AvailabilityEvaluationScope | null;
  thresholdOperator: AvailabilityThresholdOperator | null;
  thresholdValue: number | null;
  createdAt: string;
  updatedAt: string;
}

export interface AppliedModifierDetail {
  id: string;
  name: string;
  percentageBps: number;
  stackMode: ModifierStackMode;
  deltaCents: number;
}

export interface NightlyPricingBreakdown {
  date: string;
  baseRateCents: number;
  appliedModifiers: AppliedModifierDetail[];
  finalRateCents: number;
}

export interface StayPricingQuote {
  roomId: string;
  roomNumber: string;
  roomTypeId: string;
  roomTypeName: string;
  floor: string;
  checkInDate: string;
  checkOutDate: string;
  nightsCount: number;
  baseSubtotalCents: number;
  roomSubtotalCents: number;
  taxRateBasisPoints: number;
  taxCents: number;
  totalWithTaxCents: number;
  rateOverrideCents: number | null;
  nights: NightlyPricingBreakdown[];
}

export interface ReservationRecord {
  id: string;
  confirmationCode: string;
  roomId: string;
  roomNumber?: string;
  roomTypeName?: string;
  guestId: string;
  guestName: string;
  guestEmail: string;
  guestPhone: string;
  guestLoyaltyPoints?: number;
  checkInDate: string;
  checkOutDate: string;
  adults: number;
  children: number;
  status: ReservationStatus;
  accessCode: string | null;
  accessCodeExpiredAt: string | null;
  finalInvoiceNumber: string | null;
  notes: string;
  loyaltyPointsAwarded: number;
  rateOverrideCents: number | null;
  nightlyPricing: StayPricingQuote | null;
  legalConsentAcceptedAt?: string | null;
  paymentExpiresAt?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface PublicRoomTypeAvailability {
  roomTypeId: string;
  name: string;
  code: string;
  description: string;
  maxOccupancy: number;
  availableCount: number;
  currency: string;
  checkInDate: string;
  checkOutDate: string;
  nightsCount: number;
  baseRateCents: number;
  baseSubtotalCents: number;
  roomSubtotalCents: number;
  taxRateBasisPoints: number;
  taxCents: number;
  totalWithTaxCents: number;
  nights: NightlyPricingBreakdown[];
}

export interface PublicBookingConfirmation {
  confirmationCode: string;
  status: ReservationStatus;
  roomTypeName: string;
  checkInDate: string;
  checkOutDate: string;
  nightsCount: number;
  adults: number;
  children: number;
  roomSubtotalCents: number;
  taxCents: number;
  totalWithTaxCents: number;
  balanceDueCents: number;
  currency: string;
  paymentExpiresAt: string | null;
}

export interface PublicBookingResponse {
  booking: PublicBookingConfirmation;
  routing: 'HOSTED_CHECKOUT' | 'CONFIRMED_COUNTER';
  routingReason?: string;
  checkoutUrl?: string;
}

export interface AuditRetentionStatus {
  auditAutoClearEnabled: boolean;
  lastAuditCleanupAt: string;
}

export interface AuditPurgeResult {
  deletedCount: number;
  cutoffIso: string;
  executedAt: string;
  permanentLogId: string;
  lastAuditCleanupAt: string;
}

export interface FolioEntryRecord {
  id: string;
  reservationId: string;
  entryType: FolioEntryType;
  description: string;
  amountCents: number;
  paymentMethod: PaymentMethod | null;
  referenceEntryId: string | null;
  createdByEmail: string;
  createdAt: string;
}

export interface FolioSummary {
  chargesCents: number;
  taxCents: number;
  paymentsAndCreditsCents: number;
  balanceDueCents: number;
}

export interface ReservationWithFolio {
  reservation: ReservationRecord;
  folioEntries: FolioEntryRecord[];
  summary: FolioSummary;
  activityBookings?: ActivityBookingRecord[];
}

export interface PaymentAttemptRecord {
  id: string;
  provider: PaymentGatewayProvider;
  providerSessionId: string;
  requestId: string;
  reservationId: string;
  amountCents: number;
  currency: string;
  status: 'PENDING' | 'PAID' | 'FAILED';
  description: string;
  createdAt: string;
  paidAt: string | null;
}

export interface MaintenanceIssueRecord {
  id: string;
  roomId: string;
  roomNumber?: string;
  title: string;
  description: string;
  severity: MaintenanceSeverity;
  status: MaintenanceStatus;
  reportedByEmail: string;
  resolvedByEmail: string | null;
  resolvedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface BulkImportPreviewRow {
  rowNumber: number;
  roomNumber: string;
  floor: string;
  roomTypeCode: string;
  housekeepingStatus: HousekeepingStatus;
  notes: string;
  valid: boolean;
  errors: string[];
}

export interface BulkImportPreviewResult {
  rows: BulkImportPreviewRow[];
  validCount: number;
  errorCount: number;
}

export interface GuestSessionInfo {
  token: string;
  authMethod: 'WORKOS_AUTHKIT' | 'CHECKIN_CODE';
  guestEmail: string | null;
  guestName: string | null;
  needsStayLink: boolean;
  stay: ReservationWithFolio | null;
  loyaltyConfig: LoyaltyConfig;
  currency: string;
  taxRateBasisPoints: number;
  paymentProvider: PaymentGatewayProvider;
  onlinePaymentLimitCents: number;
  onlinePaymentLimitScope: OnlinePaymentLimitScope;
}
