import type {
  ActivityBookingRecord,
  ActivityCategoryRecord,
  ActivityRecord,
  AuditLogEntry,
  AuditPurgeResult,
  AuditRetentionStatus,
  AuthResponse,
  BulkImportPreviewResult,
  BulkImportPreviewRow,
  CaptchaActionKey,
  GuestPortalBranding,
  GuestSessionInfo,
  HostedLegalDocument,
  HotelSettingsPublic,
  LegalPolicyKey,
  LoyaltyConfig,
  LoyaltySessionInfo,
  MaintenanceIssueRecord,
  OidcWhitelistEntry,
  PriceModifierRecord,
  PublicBookingConfirmation,
  PublicBookingResponse,
  PublicCaptchaConfig,
  PublicLegalConfig,
  PublicRoomTypeAvailability,
  ReservationRecord,
  ReservationWithFolio,
  RoomRecord,
  RoomTypeRecord,
  SlotAvailability,
  StayPricingQuote,
  SystemStatus,
  UserPublic,
  UserRole,
  HousekeepingStatus,
  MaintenanceStatus,
} from '../shared/types.ts';
import type {
  ActivityInput,
  AddCounterPaymentInput,
  AddFolioActivityInput,
  ChangePasswordInput,
  CreateMaintenanceIssueInput,
  CreateReservationInput,
  CreateUserInput,
  DeskPricingQuoteInput,
  FirstRunBootstrapInput,
  GuestBookActivityInput,
  GuestCheckInCodeLoginInput,
  GuestLinkStayInput,
  LoginInput,
  OidcWhitelistEntryInput,
  PriceModifierInput,
  PublicBookingAvailabilityInput,
  PublicCreateBookingInput,
  RoomInput,
  RoomTypeInput,
  SimulatePricingInput,
  UpdateBrandingSettingsInput,
  UpdateCaptchaSettingsInput,
  UpdateGuestAuthSettingsInput,
  UpdateLegalSettingsInput,
  UpdateLoyaltySettingsInput,
  UpdateOidcSettingsInput,
  UpdatePaymentSettingsInput,
  UpdateSmtpSettingsInput,
  VoidOrCreditInput,
} from '../shared/validation.ts';

export class ApiError extends Error {
  readonly status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

async function requestJson<T>(
  path: string,
  options: RequestInit = {},
  token?: string | null
): Promise<T> {
  const headers = new Headers(options.headers);
  headers.set('Accept', 'application/json');
  if (options.body && !(options.body instanceof FormData) && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  if (token) {
    headers.set('Authorization', `Bearer ${token}`);
  }

  const res = await fetch(path, {
    credentials: 'include',
    ...options,
    headers,
  });
  const text = await res.text();
  let data: unknown = {};
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = { error: text };
    }
  }

  if (!res.ok) {
    const errObj = data as { error?: string };
    throw new ApiError(errObj.error ?? `Request failed (${res.status})`, res.status);
  }
  return data as T;
}

export async function downloadAuthenticatedFile(
  path: string,
  token: string,
  fallbackFilename: string
): Promise<void> {
  const res = await fetch(path, {
    credentials: 'include',
    headers: token ? { Authorization: `Bearer ${token}` } : undefined,
  });
  if (!res.ok) {
    let msg = `Download failed (${res.status})`;
    try {
      const json = (await res.json()) as { error?: string };
      if (json.error) msg = json.error;
    } catch {
      // ignore non-json
    }
    throw new ApiError(msg, res.status);
  }
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fallbackFilename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

export interface TapeChartResponse {
  property: GuestPortalBranding;
  dbType: string;
  loyaltyConfig: LoyaltyConfig;
  roomTypes: RoomTypeRecord[];
  rooms: RoomRecord[];
  reservations: ReservationRecord[];
  activities: ActivityRecord[];
  stats: {
    arrivalsToday: number;
    departuresToday: number;
    inHouseGuests: number;
    totalRooms: number;
  };
}

export interface GuestActivityBookingResponse {
  booking: ActivityBookingRecord;
  stay: ReservationWithFolio;
  routing: 'HOSTED_CHECKOUT' | 'PAY_AT_COUNTER' | 'FOLIO_POSTED';
  routingReason?: string;
  checkoutUrl?: string;
  amountCents: number;
}

export interface GuestPayBalanceResponse {
  routing: 'HOSTED_CHECKOUT' | 'PAY_AT_COUNTER' | 'SETTLED';
  routingReason?: string;
  checkoutUrl?: string;
  amountCents: number;
}

export const api = {
  // Public & Auth
  getSystemStatus: () => requestJson<SystemStatus>('/api/system/status'),
  getGuestBranding: () => requestJson<GuestPortalBranding>('/api/guest/branding'),
  getPublicLegalConfig: () => requestJson<PublicLegalConfig>('/api/public/legal-config'),
  getHostedLegalDocument: (slug: LegalPolicyKey) =>
    requestJson<HostedLegalDocument>(`/api/public/legal/${encodeURIComponent(slug)}`),
  getPublicCaptchaConfig: (action: CaptchaActionKey) =>
    requestJson<PublicCaptchaConfig>(`/api/public/captcha/config?action=${encodeURIComponent(action)}`),

  bootstrapMasterAdmin: (input: FirstRunBootstrapInput) =>
    requestJson<AuthResponse>('/api/auth/bootstrap', {
      method: 'POST',
      body: JSON.stringify(input),
    }),

  login: (input: LoginInput) =>
    requestJson<AuthResponse>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify(input),
    }),

  logout: (token: string) =>
    requestJson<{ ok: boolean }>('/api/auth/logout', { method: 'POST' }, token),

  // Staff OIDC SSO & Local Testing Login (/staff)
  staffStartOidc: () =>
    requestJson<{ authorizationUrl: string }>('/api/staff/auth/oidc/start'),

  staffExchangeOidcCode: (code: string, state: string) =>
    requestJson<AuthResponse>('/api/staff/auth/oidc/exchange', {
      method: 'POST',
      body: JSON.stringify({ code, state }),
    }),

  staffLocalLogin: (input: LoginInput) =>
    requestJson<AuthResponse>('/api/staff/auth/local-login', {
      method: 'POST',
      body: JSON.stringify(input),
    }),

  staffChangePassword: (token: string, input: ChangePasswordInput) =>
    requestJson<{ user: UserPublic }>(
      '/api/staff/auth/change-password',
      { method: 'POST', body: JSON.stringify(input) },
      token
    ),

  // Admin Settings (ADMIN / MASTER_ADMIN only)
  getAdminSettings: (token: string) =>
    requestJson<HotelSettingsPublic>('/api/admin/settings', {}, token),

  updateBrandingSettings: (token: string, input: UpdateBrandingSettingsInput) =>
    requestJson<HotelSettingsPublic>(
      '/api/admin/settings/branding',
      { method: 'PUT', body: JSON.stringify(input) },
      token
    ),

  uploadLogo: (token: string, file: File) => {
    const form = new FormData();
    form.append('logo', file);
    return requestJson<HotelSettingsPublic>(
      '/api/admin/settings/logo',
      { method: 'POST', body: form },
      token
    );
  },

  updateOidcSettings: (token: string, input: UpdateOidcSettingsInput) =>
    requestJson<HotelSettingsPublic>(
      '/api/admin/settings/oidc',
      { method: 'PUT', body: JSON.stringify(input) },
      token
    ),

  listOidcWhitelist: (token: string) =>
    requestJson<{ entries: OidcWhitelistEntry[] }>('/api/admin/settings/oidc/whitelist', {}, token),

  upsertOidcWhitelistEntry: (token: string, input: OidcWhitelistEntryInput) =>
    requestJson<{ entry: OidcWhitelistEntry }>(
      '/api/admin/settings/oidc/whitelist',
      { method: 'POST', body: JSON.stringify(input) },
      token
    ),

  deleteOidcWhitelistEntry: (token: string, id: string) =>
    requestJson<{ ok: boolean }>(
      `/api/admin/settings/oidc/whitelist/${encodeURIComponent(id)}`,
      { method: 'DELETE' },
      token
    ),

  updateGuestAuthSettings: (token: string, input: UpdateGuestAuthSettingsInput) =>
    requestJson<HotelSettingsPublic>(
      '/api/admin/settings/guest-auth',
      { method: 'PUT', body: JSON.stringify(input) },
      token
    ),

  testWorkosConnection: (token: string) =>
    requestJson<{ ok: boolean; message: string }>(
      '/api/admin/settings/workos/test',
      { method: 'POST' },
      token
    ),

  updateSmtpSettings: (token: string, input: UpdateSmtpSettingsInput) =>
    requestJson<HotelSettingsPublic>(
      '/api/admin/settings/smtp',
      { method: 'PUT', body: JSON.stringify(input) },
      token
    ),

  sendSmtpTestEmail: (token: string, recipientEmail: string) =>
    requestJson<{ ok: boolean; message: string }>(
      '/api/admin/settings/smtp/test',
      { method: 'POST', body: JSON.stringify({ recipientEmail }) },
      token
    ),

  updatePaymentSettings: (token: string, input: UpdatePaymentSettingsInput) =>
    requestJson<HotelSettingsPublic>(
      '/api/admin/settings/payments',
      { method: 'PUT', body: JSON.stringify(input) },
      token
    ),

  updateCaptchaSettings: (token: string, input: UpdateCaptchaSettingsInput) =>
    requestJson<HotelSettingsPublic>(
      '/api/admin/settings/captcha',
      { method: 'PUT', body: JSON.stringify(input) },
      token
    ),

  testCaptchaVerification: (token: string, captchaToken: string) =>
    requestJson<{ ok: boolean; provider: string; score?: number; message: string }>(
      '/api/admin/settings/captcha/test',
      { method: 'POST', body: JSON.stringify({ token: captchaToken }) },
      token
    ),

  updateLegalSettings: (token: string, input: UpdateLegalSettingsInput) =>
    requestJson<HotelSettingsPublic>(
      '/api/admin/settings/legal',
      { method: 'PUT', body: JSON.stringify(input) },
      token
    ),

  // Staff & Audit Logs
  listUsers: (token: string) =>
    requestJson<{ users: UserPublic[] }>('/api/admin/users', {}, token),

  createUser: (token: string, input: CreateUserInput) =>
    requestJson<{ user: UserPublic }>(
      '/api/admin/users',
      { method: 'POST', body: JSON.stringify(input) },
      token
    ),

  updateUserRole: (
    token: string,
    userId: string,
    role: UserRole.ADMIN | UserRole.MANAGER | UserRole.FRONT_DESK | UserRole.HOUSEKEEPING
  ) =>
    requestJson<{ user: UserPublic }>(
      `/api/admin/users/${encodeURIComponent(userId)}/role`,
      { method: 'PATCH', body: JSON.stringify({ role }) },
      token
    ),

  updateUserStatus: (token: string, userId: string, isActive: boolean) =>
    requestJson<{ user: UserPublic }>(
      `/api/admin/users/${encodeURIComponent(userId)}/status`,
      { method: 'PATCH', body: JSON.stringify({ isActive }) },
      token
    ),

  deleteUser: (token: string, userId: string) =>
    requestJson<{ ok: boolean }>(
      `/api/admin/users/${encodeURIComponent(userId)}`,
      { method: 'DELETE' },
      token
    ),

  listAuditLogs: (token: string, query?: { action?: string; search?: string }) => {
    const params = new URLSearchParams();
    if (query?.action) params.set('action', query.action);
    if (query?.search) params.set('search', query.search);
    const qs = params.toString();
    return requestJson<{ logs: AuditLogEntry[] }>(
      `/api/admin/audit-logs${qs ? `?${qs}` : ''}`,
      {},
      token
    );
  },

  getAuditRetention: (token: string) =>
    requestJson<AuditRetentionStatus>('/api/admin/audit-logs/retention', {}, token),

  updateAuditRetention: (token: string, auditAutoClearEnabled: boolean) =>
    requestJson<AuditRetentionStatus>(
      '/api/admin/audit-logs/retention',
      { method: 'PUT', body: JSON.stringify({ auditAutoClearEnabled }) },
      token
    ),

  purgeAuditLogs: (token: string) =>
    requestJson<{ result: AuditPurgeResult; retention: AuditRetentionStatus }>(
      '/api/admin/audit-logs/purge',
      { method: 'POST' },
      token
    ),

  // Loyalty
  getLoyaltySettings: (token: string) =>
    requestJson<{ loyalty: LoyaltyConfig; currency: string }>('/api/admin/loyalty', {}, token),

  updateLoyaltySettings: (token: string, input: UpdateLoyaltySettingsInput) =>
    requestJson<{ loyalty: LoyaltyConfig; currency: string }>(
      '/api/admin/loyalty',
      { method: 'PUT', body: JSON.stringify(input) },
      token
    ),

  // Rooms & Bulk Importer
  listRoomTypes: (token: string, includeArchived = false) =>
    requestJson<{ roomTypes: RoomTypeRecord[] }>(
      `/api/admin/room-types${includeArchived ? '?includeArchived=true' : ''}`,
      {},
      token
    ),

  createRoomType: (token: string, input: RoomTypeInput) =>
    requestJson<{ roomType: RoomTypeRecord }>(
      '/api/admin/room-types',
      { method: 'POST', body: JSON.stringify(input) },
      token
    ),

  updateRoomType: (token: string, id: string, input: RoomTypeInput) =>
    requestJson<{ roomType: RoomTypeRecord }>(
      `/api/admin/room-types/${encodeURIComponent(id)}`,
      { method: 'PUT', body: JSON.stringify(input) },
      token
    ),

  archiveRoomType: (token: string, id: string) =>
    requestJson<{ roomType: RoomTypeRecord }>(
      `/api/admin/room-types/${encodeURIComponent(id)}/archive`,
      { method: 'POST' },
      token
    ),

  hardDeleteRoomType: (token: string, id: string) =>
    requestJson<{ ok: boolean }>(
      `/api/admin/room-types/${encodeURIComponent(id)}`,
      { method: 'DELETE' },
      token
    ),

  listRooms: (token: string, includeArchived = false) =>
    requestJson<{ rooms: RoomRecord[] }>(
      `/api/admin/rooms${includeArchived ? '?includeArchived=true' : ''}`,
      {},
      token
    ),

  createRoom: (token: string, input: RoomInput) =>
    requestJson<{ room: RoomRecord }>(
      '/api/admin/rooms',
      { method: 'POST', body: JSON.stringify(input) },
      token
    ),

  updateRoom: (token: string, id: string, input: RoomInput) =>
    requestJson<{ room: RoomRecord }>(
      `/api/admin/rooms/${encodeURIComponent(id)}`,
      { method: 'PUT', body: JSON.stringify(input) },
      token
    ),

  archiveRoom: (token: string, id: string) =>
    requestJson<{ room: RoomRecord }>(
      `/api/admin/rooms/${encodeURIComponent(id)}/archive`,
      { method: 'POST' },
      token
    ),

  hardDeleteRoom: (token: string, id: string) =>
    requestJson<{ ok: boolean }>(
      `/api/admin/rooms/${encodeURIComponent(id)}`,
      { method: 'DELETE' },
      token
    ),

  previewBulkRooms: (token: string, file: File) => {
    const form = new FormData();
    form.append('file', file);
    return requestJson<BulkImportPreviewResult>(
      '/api/admin/rooms/import/preview',
      { method: 'POST', body: form },
      token
    );
  },

  commitBulkRooms: (token: string, rows: BulkImportPreviewRow[]) =>
    requestJson<{ createdCount: number; rooms: RoomRecord[] }>(
      '/api/admin/rooms/import/commit',
      {
        method: 'POST',
        body: JSON.stringify({
          rows: rows.map((r) => ({
            roomNumber: r.roomNumber,
            floor: r.floor,
            roomTypeCode: r.roomTypeCode,
            housekeepingStatus: r.housekeepingStatus,
            notes: r.notes,
          })),
        }),
      },
      token
    ),

  // Activities & Custom Categories
  listActivityCategories: (token: string) =>
    requestJson<{ categories: ActivityCategoryRecord[] }>(
      '/api/admin/activity-categories',
      {},
      token
    ),

  createActivityCategory: (token: string, name: string) =>
    requestJson<{ category: ActivityCategoryRecord }>(
      '/api/admin/activity-categories',
      { method: 'POST', body: JSON.stringify({ name }) },
      token
    ),

  renameActivityCategory: (token: string, id: string, name: string) =>
    requestJson<{ category: ActivityCategoryRecord }>(
      `/api/admin/activity-categories/${encodeURIComponent(id)}`,
      { method: 'PATCH', body: JSON.stringify({ name }) },
      token
    ),

  deleteActivityCategory: (token: string, id: string) =>
    requestJson<{ ok: boolean }>(
      `/api/admin/activity-categories/${encodeURIComponent(id)}`,
      { method: 'DELETE' },
      token
    ),

  listActivities: (token: string, includeArchived = false) =>
    requestJson<{ activities: ActivityRecord[] }>(
      `/api/admin/activities${includeArchived ? '?includeArchived=true' : ''}`,
      {},
      token
    ),

  uploadActivityImage: (token: string, file: File) => {
    const form = new FormData();
    form.append('image', file);
    return requestJson<{ imageUrl: string }>(
      '/api/admin/activities/image',
      { method: 'POST', body: form },
      token
    );
  },

  createActivity: (token: string, input: ActivityInput) =>
    requestJson<{ activity: ActivityRecord }>(
      '/api/admin/activities',
      { method: 'POST', body: JSON.stringify(input) },
      token
    ),

  updateActivity: (token: string, id: string, input: ActivityInput) =>
    requestJson<{ activity: ActivityRecord }>(
      `/api/admin/activities/${encodeURIComponent(id)}`,
      { method: 'PUT', body: JSON.stringify(input) },
      token
    ),

  archiveActivity: (token: string, id: string) =>
    requestJson<{ activity: ActivityRecord }>(
      `/api/admin/activities/${encodeURIComponent(id)}/archive`,
      { method: 'POST' },
      token
    ),

  hardDeleteActivity: (token: string, id: string) =>
    requestJson<{ ok: boolean }>(
      `/api/admin/activities/${encodeURIComponent(id)}`,
      { method: 'DELETE' },
      token
    ),

  // Dynamic Price Modifiers (Yield Management)
  listPriceModifiers: (token: string) =>
    requestJson<{ modifiers: PriceModifierRecord[] }>('/api/admin/pricing-modifiers', {}, token),

  createPriceModifier: (token: string, input: PriceModifierInput) =>
    requestJson<{ modifier: PriceModifierRecord }>(
      '/api/admin/pricing-modifiers',
      { method: 'POST', body: JSON.stringify(input) },
      token
    ),

  updatePriceModifier: (token: string, id: string, input: PriceModifierInput) =>
    requestJson<{ modifier: PriceModifierRecord }>(
      `/api/admin/pricing-modifiers/${encodeURIComponent(id)}`,
      { method: 'PUT', body: JSON.stringify(input) },
      token
    ),

  deletePriceModifier: (token: string, id: string) =>
    requestJson<{ ok: boolean }>(
      `/api/admin/pricing-modifiers/${encodeURIComponent(id)}`,
      { method: 'DELETE' },
      token
    ),

  simulatePricing: (token: string, input: SimulatePricingInput) =>
    requestJson<{ quote: StayPricingQuote }>(
      '/api/admin/pricing-modifiers/simulate',
      { method: 'POST', body: JSON.stringify(input) },
      token
    ),

  quoteDeskPricing: (token: string, input: DeskPricingQuoteInput) =>
    requestJson<{ quote: StayPricingQuote }>(
      '/api/desk/pricing-quote',
      { method: 'POST', body: JSON.stringify(input) },
      token
    ),

  // Desk, Reservations, Folios & Housekeeping
  getTapeChart: (token: string) => requestJson<TapeChartResponse>('/api/desk/tape-chart', {}, token),

  getReservation: (token: string, id: string) =>
    requestJson<ReservationWithFolio>(`/api/reservations/${encodeURIComponent(id)}`, {}, token),

  createReservation: (token: string, input: CreateReservationInput) =>
    requestJson<ReservationWithFolio>(
      '/api/reservations',
      { method: 'POST', body: JSON.stringify(input) },
      token
    ),

  checkInReservation: (token: string, id: string) =>
    requestJson<ReservationWithFolio>(
      `/api/reservations/${encodeURIComponent(id)}/check-in`,
      { method: 'POST' },
      token
    ),

  moveReservationRoom: (token: string, id: string, targetRoomId: string) =>
    requestJson<ReservationWithFolio>(
      `/api/reservations/${encodeURIComponent(id)}/move`,
      { method: 'POST', body: JSON.stringify({ targetRoomId }) },
      token
    ),

  checkOutReservation: (token: string, id: string) =>
    requestJson<ReservationWithFolio>(
      `/api/reservations/${encodeURIComponent(id)}/check-out`,
      { method: 'POST' },
      token
    ),

  cancelReservation: (token: string, id: string) =>
    requestJson<ReservationWithFolio>(
      `/api/reservations/${encodeURIComponent(id)}/cancel`,
      { method: 'POST' },
      token
    ),

  addFolioActivity: (token: string, id: string, input: AddFolioActivityInput) =>
    requestJson<ReservationWithFolio>(
      `/api/reservations/${encodeURIComponent(id)}/folio/activity`,
      { method: 'POST', body: JSON.stringify(input) },
      token
    ),

  addCounterPayment: (token: string, id: string, input: AddCounterPaymentInput) =>
    requestJson<ReservationWithFolio>(
      `/api/reservations/${encodeURIComponent(id)}/folio/payment`,
      { method: 'POST', body: JSON.stringify(input) },
      token
    ),

  redeemLoyaltyPoints: (token: string, id: string, pointsToRedeem: number) =>
    requestJson<ReservationWithFolio>(
      `/api/reservations/${encodeURIComponent(id)}/folio/redeem-loyalty`,
      { method: 'POST', body: JSON.stringify({ pointsToRedeem }) },
      token
    ),

  addVoidOrCreditNote: (token: string, id: string, input: VoidOrCreditInput) =>
    requestJson<ReservationWithFolio>(
      `/api/reservations/${encodeURIComponent(id)}/folio/void-credit`,
      { method: 'POST', body: JSON.stringify(input) },
      token
    ),

  updateRoomHousekeeping: (token: string, roomId: string, housekeepingStatus: HousekeepingStatus) =>
    requestJson<{ room: RoomRecord }>(
      `/api/housekeeping/rooms/${encodeURIComponent(roomId)}`,
      { method: 'PATCH', body: JSON.stringify({ housekeepingStatus }) },
      token
    ),

  listMaintenanceIssues: (token: string) =>
    requestJson<{ issues: MaintenanceIssueRecord[] }>('/api/housekeeping/issues', {}, token),

  createMaintenanceIssue: (token: string, input: CreateMaintenanceIssueInput) =>
    requestJson<{ issue: MaintenanceIssueRecord }>(
      '/api/housekeeping/issues',
      { method: 'POST', body: JSON.stringify(input) },
      token
    ),

  updateMaintenanceStatus: (token: string, id: string, status: MaintenanceStatus) =>
    requestJson<{ issue: MaintenanceIssueRecord }>(
      `/api/housekeeping/issues/${encodeURIComponent(id)}`,
      { method: 'PATCH', body: JSON.stringify({ status }) },
      token
    ),

  // Guest Stay Portal (/) — Local Room + Check-In Code Only
  guestLoginWithCode: (input: GuestCheckInCodeLoginInput) =>
    requestJson<GuestSessionInfo>('/api/guest/auth/checkin-code', {
      method: 'POST',
      body: JSON.stringify(input),
    }),

  guestGetMe: (guestToken: string) =>
    requestJson<GuestSessionInfo>('/api/guest/me', {}, guestToken),

  guestLogout: (guestToken: string) =>
    requestJson<{ ok: boolean }>('/api/guest/logout', { method: 'POST' }, guestToken),

  // Loyalty Members Portal (/loyalty) — WorkOS AuthKit Only
  loyaltyStartWorkos: (captchaToken?: string, legalConsentAccepted?: boolean) => {
    const headers: Record<string, string> = {};
    if (captchaToken) headers['x-captcha-token'] = captchaToken;
    if (legalConsentAccepted) headers['x-legal-consent'] = 'true';
    const qs = legalConsentAccepted ? '?legalConsentAccepted=true' : '';
    return requestJson<{ authorizationUrl: string }>(`/api/loyalty/auth/workos/start${qs}`, {
      headers: Object.keys(headers).length > 0 ? headers : undefined,
    });
  },

  loyaltyExchangeWorkosCode: (code: string, state: string) =>
    requestJson<LoyaltySessionInfo>('/api/loyalty/auth/workos/exchange', {
      method: 'POST',
      body: JSON.stringify({ code, state }),
    }),

  loyaltyGetMe: (loyaltyToken: string) =>
    requestJson<LoyaltySessionInfo>('/api/loyalty/me', {}, loyaltyToken),

  loyaltyLinkStay: (loyaltyToken: string, input: GuestLinkStayInput) =>
    requestJson<LoyaltySessionInfo>(
      '/api/loyalty/link-stay',
      { method: 'POST', body: JSON.stringify(input) },
      loyaltyToken
    ),

  guestListActivities: () =>
    requestJson<{ activities: ActivityRecord[] }>('/api/guest/activities'),

  guestGetActivityAvailability: (activityId: string, dateIso: string) =>
    requestJson<{ activity: ActivityRecord; date: string; slots: SlotAvailability[] }>(
      `/api/guest/activities/${encodeURIComponent(activityId)}/availability?date=${encodeURIComponent(dateIso)}`
    ),

  guestBookActivity: (guestToken: string, input: GuestBookActivityInput) =>
    requestJson<GuestActivityBookingResponse>(
      '/api/guest/activities/book',
      { method: 'POST', body: JSON.stringify(input) },
      guestToken
    ),

  guestPayBalance: (
    guestToken: string,
    captchaToken?: string,
    legalConsentAccepted?: boolean
  ) =>
    requestJson<GuestPayBalanceResponse>(
      '/api/guest/pay-balance',
      {
        method: 'POST',
        body: JSON.stringify({
          mode: 'FOLIO_BALANCE',
          ...(captchaToken ? { captchaToken } : {}),
          ...(legalConsentAccepted ? { legalConsentAccepted } : {}),
        }),
      },
      guestToken
    ),

  // Public Self-Service Room Booking (/book)
  searchPublicAvailability: (input: PublicBookingAvailabilityInput) =>
    requestJson<{
      currency: string;
      taxRateBasisPoints: number;
      nightsCount: number;
      roomTypes: PublicRoomTypeAvailability[];
    }>('/api/public/book/availability', {
      method: 'POST',
      body: JSON.stringify(input),
    }),

  createPublicBooking: (input: PublicCreateBookingInput) =>
    requestJson<PublicBookingResponse>('/api/public/book', {
      method: 'POST',
      body: JSON.stringify(input),
    }),

  getPublicBookingStatus: (ref: string) =>
    requestJson<{ booking: PublicBookingConfirmation }>(
      `/api/public/book/status?ref=${encodeURIComponent(ref)}`
    ),
};
