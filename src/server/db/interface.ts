import type {
  ActivityBookingRecord,
  ActivityCategoryRecord,
  ActivityRecord,
  AuditLogEntry,
  AuditPurgeResult,
  CaptchaActionsConfig,
  CaptchaProvider,
  DatabaseDialect,
  GuestProfileRecord,
  HotelSettingsRecord,
  HousekeepingStatus,
  MaintenanceIssueRecord,
  MaintenanceStatus,
  OidcAccessPolicy,
  OidcWhitelistEntry,
  PaymentAttemptRecord,
  PaymentGatewayProvider,
  PaymentMethod,
  PriceModifierRecord,
  PublicRoomTypeAvailability,
  ReservationRecord,
  ReservationWithFolio,
  RoomRecord,
  RoomTypeRecord,
  SessionRecord,
  StayPricingQuote,
  UserRecord,
  UserRole,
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

export interface CreateUserParams {
  id: string;
  email: string;
  fullName: string;
  role: UserRole;
  passwordHash: string;
  isImmutable: boolean;
  mustChangePassword?: boolean;
}

export interface UpdateOidcPersistence {
  oidcEnabled: boolean;
  oidcIssuerUrl: string;
  oidcClientId: string;
  oidcClientSecretEnc?: string | null;
  oidcRedirectUri: string;
  oidcAccessPolicy: OidcAccessPolicy;
  oidcAllowedDomains: string;
  oidcDefaultRole: UserRole;
  allowLocalStaffLogin: boolean;
}

export interface UpdateGuestAuthPersistence {
  guestAuthMode: string;
  workosClientId: string;
  workosApiKeyEnc?: string | null;
  workosRedirectUri: string;
}

export interface UpdateSmtpPersistence {
  smtpHost: string;
  smtpPort: number;
  smtpUser: string;
  smtpFromEmail: string;
  smtpPasswordEnc?: string | null;
  emailNotificationsEnabled: boolean;
  emailStaffVerification: boolean;
  emailBookingConfirmations: boolean;
  emailActivityNotifications: boolean;
  emailCheckoutInvoices: boolean;
}

export interface UpdatePaymentPersistence {
  paymentProvider: string;
  onlinePaymentLimitCents: number;
  onlinePaymentLimitScope: string;
  stripePublishableKey: string;
  stripeSecretKeyEnc?: string | null;
  stripeWebhookSecretEnc?: string | null;
  airwallexEnvironment: string;
  airwallexClientId: string;
  airwallexApiKeyEnc?: string | null;
  airwallexWebhookSecretEnc?: string | null;
}

export interface UpdateCaptchaPersistence {
  captchaProvider: CaptchaProvider;
  captchaSiteKey: string;
  captchaSecretKeyEnc?: string | null;
  captchaAltchaHmacKeyEnc?: string | null;
  captchaCapEndpoint?: string;
  captchaCapHmacKeyEnc?: string | null;
  captchaRecaptchaMinScore: number;
  captchaActions: CaptchaActionsConfig;
}

export interface AuditLogQuery {
  action?: string;
  search?: string;
  limit?: number;
}

export interface GuestSessionRecord {
  tokenHash: string;
  authMethod: 'WORKOS_AUTHKIT' | 'CHECKIN_CODE';
  guestEmail: string | null;
  guestName: string | null;
  reservationId: string | null;
  expiresAt: string;
  createdAt: string;
}

export interface IPmsRepository {
  getDialect(): DatabaseDialect;
  initSchema(): Promise<void>;
  ping(): Promise<boolean>;
  close(): Promise<void>;

  // Users
  findUserById(id: string): Promise<UserRecord | null>;
  findUserByEmail(email: string): Promise<UserRecord | null>;
  listUsers(): Promise<UserRecord[]>;
  hasMasterAdmin(): Promise<boolean>;
  createUser(params: CreateUserParams): Promise<UserRecord>;
  upsertMasterAdmin(params: {
    id: string;
    email: string;
    fullName: string;
    passwordHash: string;
  }): Promise<UserRecord>;
  updateUserActiveStatus(id: string, isActive: boolean): Promise<UserRecord>;
  updateUserRole(id: string, role: UserRole): Promise<UserRecord>;
  updateUserPassword(
    id: string,
    passwordHash: string,
    mustChangePassword: boolean
  ): Promise<UserRecord>;
  deleteUser(id: string): Promise<void>;

  // OIDC Staff Whitelist
  listOidcWhitelist(): Promise<OidcWhitelistEntry[]>;
  findOidcWhitelistByEmail(email: string): Promise<OidcWhitelistEntry | null>;
  upsertOidcWhitelistEntry(email: string, role: UserRole): Promise<OidcWhitelistEntry>;
  deleteOidcWhitelistEntry(id: string): Promise<void>;

  // Hotel Settings & Dynamic Loyalty Tiers
  getHotelSettings(): Promise<HotelSettingsRecord>;
  updateBrandingSettings(input: UpdateBrandingSettingsInput): Promise<HotelSettingsRecord>;
  updateLogoPath(logoPath: string): Promise<HotelSettingsRecord>;
  updateLoyaltySettings(input: UpdateLoyaltySettingsInput): Promise<HotelSettingsRecord>;
  updateOidcSettings(input: UpdateOidcPersistence): Promise<HotelSettingsRecord>;
  updateGuestAuthSettings(input: UpdateGuestAuthPersistence): Promise<HotelSettingsRecord>;
  updateSmtpSettings(input: UpdateSmtpPersistence): Promise<HotelSettingsRecord>;
  updatePaymentSettings(input: UpdatePaymentPersistence): Promise<HotelSettingsRecord>;
  updateCaptchaSettings(input: UpdateCaptchaPersistence): Promise<HotelSettingsRecord>;
  updateLegalSettings(input: UpdateLegalSettingsInput): Promise<HotelSettingsRecord>;
  ensureAltchaHmacKeyEnc(generateEncrypted: () => string): Promise<string>;
  ensureCapHmacKeyEnc(generateEncrypted: () => string): Promise<string>;
  tryConsumeCaptchaChallenge(
    challengeHash: string,
    expiresAtIso: string,
    nowIso: string
  ): Promise<boolean>;
  storeCapToken(tokenKey: string, expiresAtIso: string, nowIso: string): Promise<void>;
  tryConsumeCapToken(tokenKey: string, nowIso: string): Promise<boolean>;

  // Staff Sessions
  createSession(session: Omit<SessionRecord, 'createdAt'>): Promise<SessionRecord>;
  findValidSession(tokenHash: string, nowIso: string): Promise<SessionRecord | null>;
  deleteSession(tokenHash: string): Promise<void>;
  pruneExpiredSessions(nowIso: string): Promise<void>;

  // Guest Portal Sessions
  createGuestSession(session: Omit<GuestSessionRecord, 'createdAt'>): Promise<GuestSessionRecord>;
  findValidGuestSession(tokenHash: string, nowIso: string): Promise<GuestSessionRecord | null>;
  linkGuestSessionReservation(tokenHash: string, reservationId: string): Promise<void>;
  deleteGuestSession(tokenHash: string): Promise<void>;

  // Immutable Audit Log & 30-Day Retention
  appendAuditLog(entry: Omit<AuditLogEntry, 'createdAt'>): Promise<AuditLogEntry>;
  listAuditLogs(query?: AuditLogQuery): Promise<AuditLogEntry[]>;
  updateAuditRetentionSettings(enabled: boolean): Promise<HotelSettingsRecord>;
  purgeOldAuditLogsTx(params: {
    actorEmail: string;
    actorRole: string;
    cutoffIso: string;
    nowIso: string;
    reason: 'AUTOMATIC' | 'MANUAL';
  }): Promise<AuditPurgeResult>;

  // Room Types & Rooms
  listRoomTypes(includeArchived?: boolean): Promise<RoomTypeRecord[]>;
  findRoomTypeById(id: string): Promise<RoomTypeRecord | null>;
  createRoomType(input: RoomTypeInput): Promise<RoomTypeRecord>;
  updateRoomType(id: string, input: RoomTypeInput): Promise<RoomTypeRecord>;
  archiveRoomType(id: string): Promise<RoomTypeRecord>;
  hardDeleteRoomType(id: string): Promise<void>;

  listRooms(includeArchived?: boolean): Promise<RoomRecord[]>;
  findRoomById(id: string): Promise<RoomRecord | null>;
  findRoomByNumber(roomNumber: string): Promise<RoomRecord | null>;
  createRoom(input: RoomInput): Promise<RoomRecord>;
  updateRoom(id: string, input: RoomInput): Promise<RoomRecord>;
  updateRoomHousekeepingStatus(id: string, status: HousekeepingStatus): Promise<RoomRecord>;
  archiveRoom(id: string): Promise<RoomRecord>;
  hardDeleteRoom(id: string): Promise<void>;
  bulkCreateRoomsTx(rows: CommitBulkRoomsInput['rows']): Promise<RoomRecord[]>;

  // Dynamic Price Modifiers (Yield Management)
  listPriceModifiers(): Promise<PriceModifierRecord[]>;
  findPriceModifierById(id: string): Promise<PriceModifierRecord | null>;
  createPriceModifier(input: PriceModifierInput): Promise<PriceModifierRecord>;
  updatePriceModifier(id: string, input: PriceModifierInput): Promise<PriceModifierRecord>;
  deletePriceModifier(id: string): Promise<void>;

  // Activities Catalog & Capacity Bookings
  listActivityCategories(): Promise<ActivityCategoryRecord[]>;
  findActivityCategoryById(id: string): Promise<ActivityCategoryRecord | null>;
  createActivityCategory(name: string): Promise<ActivityCategoryRecord>;
  renameActivityCategory(id: string, name: string): Promise<ActivityCategoryRecord>;
  deleteActivityCategory(id: string): Promise<void>;
  listActivities(options?: {
    includeArchived?: boolean;
    activeOnly?: boolean;
  }): Promise<ActivityRecord[]>;
  findActivityById(id: string): Promise<ActivityRecord | null>;
  createActivity(input: ActivityInput): Promise<ActivityRecord>;
  updateActivity(id: string, input: ActivityInput): Promise<ActivityRecord>;
  archiveActivity(id: string): Promise<ActivityRecord>;
  hardDeleteActivity(id: string): Promise<void>;
  getActivityBookedCount(activityId: string, slotDate: string, slotTime: string): Promise<number>;
  bookActivityForReservationTx(params: {
    reservationId: string;
    activityId: string;
    slotDate: string;
    slotTime: string;
    quantity: number;
    actorEmail: string;
    postTax: boolean;
    alreadyPaidOnCheckout?: boolean;
    legalConsentAcceptedAt?: string | null;
  }): Promise<ActivityBookingRecord>;

  // Reservations, Guests & Folios
  findGuestByEmail(email: string): Promise<GuestProfileRecord | null>;
  listReservations(): Promise<ReservationRecord[]>;
  findReservationWithFolio(reservationId: string): Promise<ReservationWithFolio | null>;
  findReservationByConfirmationCode(confirmationCode: string): Promise<ReservationWithFolio | null>;
  findActiveStayByRoomAndCode(
    roomNumber: string,
    accessCode: string
  ): Promise<ReservationRecord | null>;
  findActiveStayByGuestEmail(email: string): Promise<ReservationRecord | null>;
  findActiveStayByLastNameAndCode(
    lastName: string,
    accessCode: string
  ): Promise<ReservationRecord | null>;
  expireStalePaymentHolds(nowIso?: string): Promise<number>;
  getPublicRoomAvailability(params: {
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
  }>;
  createPublicBookingTx(params: {
    input: PublicCreateBookingInput;
    holdExpiresAtIso: string | null;
    legalConsentAcceptedAt: string | null;
    nowIso?: string;
  }): Promise<{ stay: ReservationWithFolio; quote: StayPricingQuote }>;
  cancelUnpaidBookingHoldTx(reservationId: string, reason: string): Promise<void>;
  createReservationTx(
    input: CreateReservationInput,
    actorEmail: string
  ): Promise<ReservationWithFolio>;
  checkInReservationTx(reservationId: string, actorEmail: string): Promise<ReservationWithFolio>;
  moveReservationRoomTx(
    reservationId: string,
    targetRoomId: string,
    actorEmail: string
  ): Promise<ReservationWithFolio>;
  checkOutReservationTx(reservationId: string, actorEmail: string): Promise<ReservationWithFolio>;
  cancelReservationTx(reservationId: string, actorEmail: string): Promise<ReservationWithFolio>;
  recordReservationLegalConsent(reservationId: string, acceptedAtIso: string): Promise<void>;

  // Append-only Folio Ledger Operations
  addFolioActivityChargeTx(params: {
    reservationId: string;
    activityId: string;
    quantity: number;
    actorEmail: string;
  }): Promise<ReservationWithFolio>;
  addCounterPaymentTx(params: {
    reservationId: string;
    amountCents: number;
    paymentMethod: PaymentMethod;
    referenceNote: string;
    actorEmail: string;
  }): Promise<ReservationWithFolio>;
  redeemLoyaltyPointsTx(params: {
    reservationId: string;
    pointsToRedeem: number;
    actorEmail: string;
  }): Promise<ReservationWithFolio>;
  addVoidOrCreditNoteTx(params: {
    reservationId: string;
    mode: 'VOID' | 'CREDIT_NOTE';
    amountCents: number;
    reason: string;
    referenceEntryId?: string;
    actorEmail: string;
  }): Promise<ReservationWithFolio>;

  // Online Payment Attempts & Idempotent Webhooks
  createPaymentAttempt(params: {
    id: string;
    provider: PaymentGatewayProvider;
    providerSessionId: string;
    requestId: string;
    reservationId: string;
    amountCents: number;
    currency: string;
    description: string;
  }): Promise<PaymentAttemptRecord>;
  findPaymentAttemptByProviderSession(
    provider: PaymentGatewayProvider,
    providerSessionId: string
  ): Promise<PaymentAttemptRecord | null>;
  markPaymentAttemptPaidAndRecordFolioTx(params: {
    provider: PaymentGatewayProvider;
    providerSessionId: string;
    paymentMethod: PaymentMethod;
    actorLabel: string;
  }): Promise<{
    alreadyProcessed: boolean;
    attempt: PaymentAttemptRecord | null;
    confirmedReservationId?: string | null;
    newlyConfirmedBooking?: boolean;
  }>;

  // Maintenance Issues
  listMaintenanceIssues(): Promise<MaintenanceIssueRecord[]>;
  createMaintenanceIssue(
    input: CreateMaintenanceIssueInput,
    reportedByEmail: string
  ): Promise<MaintenanceIssueRecord>;
  updateMaintenanceStatus(
    id: string,
    status: MaintenanceStatus,
    actorEmail: string
  ): Promise<MaintenanceIssueRecord>;
}
