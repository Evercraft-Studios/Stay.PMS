import test from 'node:test';
import assert from 'node:assert/strict';
import bcrypt from 'bcryptjs';
import crypto from 'node:crypto';
import { createSqliteExecutor } from './sql-dialect.ts';
import { SqlPmsRepository } from './sql-repository.ts';
import { resolveDbConfig } from './factory.ts';
import { UserRole } from '../../shared/types.ts';

test('resolveDbConfig defaults to sqlite fallback when env vars are unset', () => {
  const cfg = resolveDbConfig({});
  assert.equal(cfg.dbType, 'sqlite');
  assert.ok(cfg.sqlitePath?.endsWith('preview.db'));
});

test('resolveDbConfig supports postgres and mysql profiles', () => {
  const pg = resolveDbConfig({
    DB_TYPE: 'postgres',
    DATABASE_URL: 'postgresql://user:pass@localhost:5432/pms',
  });
  assert.equal(pg.dbType, 'postgres');

  const my = resolveDbConfig({
    DB_TYPE: 'mysql',
    DATABASE_URL: 'mysql://user:pass@localhost:3306/pms',
  });
  assert.equal(my.dbType, 'mysql');
});

test('SqlPmsRepository bootstraps immutable MASTER_ADMIN, starts with empty property defaults, and supports all 5 roles', async () => {
  const repo = new SqlPmsRepository(createSqliteExecutor(':memory:'));
  await repo.initSchema();

  const initialSettings = await repo.getHotelSettings();
  assert.equal(initialSettings.hotelName, '');
  assert.equal(initialSettings.address, '');
  assert.equal(initialSettings.loyaltyEnabled, false);

  assert.equal((await repo.listRoomTypes(true)).length, 0);
  assert.equal((await repo.listRooms(true)).length, 0);
  assert.equal((await repo.listActivities({ includeArchived: true })).length, 0);
  assert.equal((await repo.listActivityCategories()).length, 0);
  assert.equal((await repo.listPriceModifiers()).length, 0);
  assert.equal((await repo.listReservations()).length, 0);

  assert.equal(await repo.hasMasterAdmin(), false);

  const hash = await bcrypt.hash('MasterSecret!23', 10);
  const master = await repo.upsertMasterAdmin({
    id: crypto.randomUUID(),
    email: 'owner@hotel.test',
    fullName: 'Property Owner',
    passwordHash: hash,
  });

  assert.equal(master.role, UserRole.MASTER_ADMIN);
  assert.equal(master.isImmutable, true);

  await assert.rejects(() => repo.deleteUser(master.id), /immutable/i);
  await assert.rejects(() => repo.updateUserActiveStatus(master.id, false), /immutable/i);

  const managerHash = await bcrypt.hash('ManagerSecret!23', 10);
  const manager = await repo.createUser({
    id: crypto.randomUUID(),
    email: 'manager@hotel.test',
    fullName: 'Operations Manager',
    role: UserRole.MANAGER,
    passwordHash: managerHash,
    isImmutable: false,
  });
  assert.equal(manager.role, UserRole.MANAGER);

  const hkHash = await bcrypt.hash('HkSecret!23', 10);
  const hk = await repo.createUser({
    id: crypto.randomUUID(),
    email: 'hk@hotel.test',
    fullName: 'Housekeeping Lead',
    role: UserRole.HOUSEKEEPING,
    passwordHash: hkHash,
    isImmutable: false,
  });
  assert.equal(hk.role, UserRole.HOUSEKEEPING);

  await repo.deleteUser(hk.id);
  assert.equal(await repo.findUserById(hk.id), null);

  await repo.close();
});

test('SqlPmsRepository persists Branding/TaxID/Logo, OIDC SSO, SMTP toggles, and AuditLog filters', async () => {
  const repo = new SqlPmsRepository(createSqliteExecutor(':memory:'));
  await repo.initSchema();

  await repo.updateBrandingSettings({
    hotelName: 'Grand Hotel',
    hotelTagline: 'Coastal Resort',
    address: '8 Coastal Blvd',
    city: 'Carmel',
    country: 'United States',
    phone: '+1 831 555 0199',
    contactEmail: 'hello@hotel.test',
    taxId: 'US-EIN-94-3321000',
    timezone: 'America/Los_Angeles',
    currency: 'USD',
    checkInTime: '15:00',
    checkOutTime: '11:00',
    taxRateBasisPoints: 1050,
    loyaltyEnabled: true,
    loyaltyPointsPerDollar: 15,
    publicBookingEnabled: false,
  });

  await repo.updateLogoPath('/uploads/logo-test.png');

  await repo.updateOidcSettings({
    oidcEnabled: true,
    oidcIssuerUrl: 'https://sso.hotel.test',
    oidcClientId: 'hotel-pms',
    oidcClientSecretEnc: 'v1:oidc-secret',
    oidcRedirectUri: 'https://hotel.test/api/auth/staff/oidc/callback',
    oidcAccessPolicy: 'ALLOWED_DOMAINS',
    oidcAllowedDomains: 'hotel.test',
    oidcDefaultRole: UserRole.FRONT_DESK,
    allowLocalStaffLogin: true,
  });

  await repo.updateGuestAuthSettings({
    guestAuthMode: 'BOTH',
    workosClientId: 'client_workos',
    workosApiKeyEnc: 'v1:workos-key',
    workosRedirectUri: 'https://hotel.test/loyalty',
  });

  await repo.updateSmtpSettings({
    smtpHost: 'smtp.postmarkapp.com',
    smtpPort: 587,
    smtpUser: 'pm-key',
    smtpFromEmail: 'stay@hotel.test',
    smtpPasswordEnc: 'v1:encrypted-smtp',
    emailNotificationsEnabled: true,
    emailStaffVerification: true,
    emailBookingConfirmations: true,
    emailActivityNotifications: false,
    emailCheckoutInvoices: true,
  });

  const saved = await repo.getHotelSettings();
  assert.equal(saved.hotelName, 'Grand Hotel');
  assert.equal(saved.taxId, 'US-EIN-94-3321000');
  assert.equal(saved.logoPath, '/uploads/logo-test.png');
  assert.equal(saved.oidcEnabled, true);
  assert.equal(saved.workosClientId, 'client_workos');
  assert.equal(saved.emailActivityNotifications, false);
  assert.equal(saved.emailCheckoutInvoices, true);
  assert.equal(saved.publicBookingEnabled, false);

  await repo.appendAuditLog({
    id: crypto.randomUUID(),
    actorEmail: 'owner@hotel.test',
    actorRole: UserRole.MASTER_ADMIN,
    action: 'SETTINGS_BRANDING_UPDATED',
    target: 'Grand Hotel',
    details: 'Updated branding and Tax ID.',
  });
  await repo.appendAuditLog({
    id: crypto.randomUUID(),
    actorEmail: 'owner@hotel.test',
    actorRole: UserRole.MASTER_ADMIN,
    action: 'SETTINGS_SMTP_UPDATED',
    target: 'smtp.postmarkapp.com',
    details: 'Updated SMTP toggles.',
  });

  const allLogs = await repo.listAuditLogs();
  assert.equal(allLogs.length, 2);

  const filtered = await repo.listAuditLogs({ action: 'SETTINGS_SMTP_UPDATED' });
  assert.equal(filtered.length, 1);
  assert.equal(filtered[0].target, 'smtp.postmarkapp.com');

  await repo.close();
});

test('SqlPmsRepository prevents double-bookings, runs transactional room import, awards loyalty on paid checkout, and records webhooks idempotently', async () => {
  const repo = new SqlPmsRepository(createSqliteExecutor(':memory:'));
  await repo.initSchema();

  await repo.updateLoyaltySettings({
    loyaltyEnabled: true,
    loyaltyPointsPerDollar: 10,
    loyaltyRedemptionCentsPerPoint: 1,
    tiers: [
      {
        id: 'tier-base',
        name: 'Member',
        minPoints: 0,
        badgeColor: '#64748B',
        earnMultiplierBps: 100,
        benefits: 'Standard earn',
        sortOrder: 0,
      },
      {
        id: 'tier-gold',
        name: 'Gold',
        minPoints: 1000,
        badgeColor: '#9A6B3E',
        earnMultiplierBps: 150,
        benefits: '1.5x points earn',
        sortOrder: 1,
      },
    ],
  });

  await repo.createRoomType({
    name: 'Garden Suite',
    code: 'CTS',
    description: 'Garden view king',
    baseRateCents: 20000,
    maxOccupancy: 2,
  });

  const rooms = await repo.bulkCreateRoomsTx([
    {
      roomNumber: '101',
      floor: '1',
      roomTypeCode: 'CTS',
      housekeepingStatus: 'CLEAN' as never,
      notes: 'First floor',
    },
    {
      roomNumber: '102',
      floor: '1',
      roomTypeCode: 'CTS',
      housekeepingStatus: 'CLEAN' as never,
      notes: 'Corner',
    },
  ]);
  assert.equal(rooms.length, 2);

  // Create booking 2026-06-10 to 2026-06-12 (2 nights = 40000 + 12% tax 4800 = 44800)
  const stay1 = await repo.createReservationTx(
    {
      roomId: rooms[0].id,
      guestName: 'Alice Smith',
      guestEmail: 'alice@example.com',
      guestPhone: '+15551234',
      checkInDate: '2026-06-10',
      checkOutDate: '2026-06-12',
      adults: 2,
      children: 0,
      notes: '',
    },
    'desk@hotel.test'
  );
  assert.equal(stay1.summary.balanceDueCents, 44800);

  // Overlapping booking on same room must throw DomainConflictError
  await assert.rejects(
    () =>
      repo.createReservationTx(
        {
          roomId: rooms[0].id,
          guestName: 'Bob Overlap',
          guestEmail: 'bob@example.com',
          guestPhone: '',
          checkInDate: '2026-06-11',
          checkOutDate: '2026-06-13',
          adults: 1,
          children: 0,
          notes: '',
        },
        'desk@hotel.test'
      ),
    /Double-booking prevented/i
  );

  // Back-to-back check-in on same day check-out (2026-06-12 to 2026-06-14) succeeds!
  const stay2 = await repo.createReservationTx(
    {
      roomId: rooms[0].id,
      guestName: 'Back To Back',
      guestEmail: 'btb@example.com',
      guestPhone: '',
      checkInDate: '2026-06-12',
      checkOutDate: '2026-06-14',
      adults: 1,
      children: 0,
      notes: '',
    },
    'desk@hotel.test'
  );
  assert.equal(stay2.reservation.roomId, rooms[0].id);

  // Check-In generates 6-char accessCode
  const checkedIn = await repo.checkInReservationTx(stay1.reservation.id, 'desk@hotel.test');
  assert.equal(checkedIn.reservation.accessCode?.length, 6);

  // Checkout fails while balance > 0
  await assert.rejects(
    () => repo.checkOutReservationTx(stay1.reservation.id, 'desk@hotel.test'),
    /outstanding folio balance/i
  );

  // Record payment attempt + settle idempotently twice via webhook
  await repo.createPaymentAttempt({
    id: 'att-1',
    provider: 'STRIPE' as never,
    providerSessionId: 'cs_live_1',
    requestId: 'req-uuid-1',
    reservationId: stay1.reservation.id,
    amountCents: 44800,
    currency: 'USD',
    description: 'Stay Balance',
  });

  const firstWebhook = await repo.markPaymentAttemptPaidAndRecordFolioTx({
    provider: 'STRIPE' as never,
    providerSessionId: 'cs_live_1',
    paymentMethod: 'STRIPE_ONLINE' as never,
    actorLabel: 'stripe-webhook',
  });
  assert.equal(firstWebhook.alreadyProcessed, false);

  const secondWebhook = await repo.markPaymentAttemptPaidAndRecordFolioTx({
    provider: 'STRIPE' as never,
    providerSessionId: 'cs_live_1',
    paymentMethod: 'STRIPE_ONLINE' as never,
    actorLabel: 'stripe-webhook',
  });
  assert.equal(secondWebhook.alreadyProcessed, true);

  // Checkout now succeeds, awards loyalty points, issues INV-YYYY-0001, expires accessCode
  const checkedOut = await repo.checkOutReservationTx(stay1.reservation.id, 'desk@hotel.test');
  assert.equal(checkedOut.reservation.accessCode, null);
  assert.ok(checkedOut.reservation.accessCodeExpiredAt);
  assert.match(checkedOut.reservation.finalInvoiceNumber ?? '', /^INV-\d{4}-0001$/);
  assert.equal(checkedOut.reservation.loyaltyPointsAwarded, 4480);

  const guest = await repo.findGuestByEmail('alice@example.com');
  assert.equal(guest?.loyaltyPoints, 4480);

  await repo.close();
});

test('SqlPmsRepository handles public availability, 20-minute PENDING_PAYMENT hold expiry, and permanent AUDIT_LOG_PURGE retention', async () => {
  const executor = createSqliteExecutor(':memory:');
  const repo = new SqlPmsRepository(executor);
  await repo.initSchema();

  const rt = await repo.createRoomType({
    name: 'Courtyard King',
    code: 'CYK',
    description: 'Quiet courtyard room',
    baseRateCents: 22000,
    maxOccupancy: 2,
  });
  await repo.createRoom({
    roomNumber: '101',
    floor: '1',
    roomTypeId: rt.id,
    housekeepingStatus: 'CLEAN' as never,
    notes: '',
  });
  await repo.createRoom({
    roomNumber: '102',
    floor: '1',
    roomTypeId: rt.id,
    housekeepingStatus: 'OUT_OF_ORDER' as never,
    notes: 'Plumbing maintenance',
  });

  // Only room 101 is sellable (102 is OUT_OF_ORDER)
  const avail1 = await repo.getPublicRoomAvailability({
    checkInDate: '2026-11-10',
    checkOutDate: '2026-11-12',
    adults: 2,
    children: 0,
    nowIso: '2026-11-01T10:00:00.000Z',
  });
  assert.equal(avail1.roomTypes.length, 1);
  assert.equal(avail1.roomTypes[0].availableCount, 1);

  // Create a 20-minute PENDING_PAYMENT hold expiring at 10:20Z -> accessCode must remain null
  const { stay: heldStay } = await repo.createPublicBookingTx({
    input: {
      roomTypeId: rt.id,
      checkInDate: '2026-11-10',
      checkOutDate: '2026-11-12',
      adults: 2,
      children: 0,
      guestName: 'Hold Guest',
      guestEmail: 'hold@example.com',
      guestPhone: '',
      notes: '',
    },
    holdExpiresAtIso: '2026-11-01T10:20:00.000Z',
    legalConsentAcceptedAt: null,
    nowIso: '2026-11-01T10:00:00.000Z',
  });
  assert.equal(heldStay.reservation.accessCode, null);
  assert.equal(heldStay.reservation.status, 'PENDING_PAYMENT');

  // While hold is active at 10:15Z, no rooms are left -> availability 0 and second booking throws 409
  const availDuringHold = await repo.getPublicRoomAvailability({
    checkInDate: '2026-11-10',
    checkOutDate: '2026-11-12',
    adults: 2,
    children: 0,
    nowIso: '2026-11-01T10:15:00.000Z',
  });
  assert.equal(availDuringHold.roomTypes.length, 0);

  await assert.rejects(
    () =>
      repo.createPublicBookingTx({
        input: {
          roomTypeId: rt.id,
          checkInDate: '2026-11-10',
          checkOutDate: '2026-11-12',
          adults: 2,
          children: 0,
          guestName: 'Second Guest',
          guestEmail: 'second@example.com',
          guestPhone: '',
          notes: '',
        },
        holdExpiresAtIso: null,
        legalConsentAcceptedAt: null,
        nowIso: '2026-11-01T10:15:00.000Z',
      }),
    /remain available/i
  );

  // At 10:25Z the stale hold expires automatically and inventory returns
  const availAfterExpiry = await repo.getPublicRoomAvailability({
    checkInDate: '2026-11-10',
    checkOutDate: '2026-11-12',
    adults: 2,
    children: 0,
    nowIso: '2026-11-01T10:25:00.000Z',
  });
  assert.equal(availAfterExpiry.roomTypes.length, 1);
  assert.equal(availAfterExpiry.roomTypes[0].availableCount, 1);

  // Audit retention purge: deletes records older than cutoff, keeps recent logs and ALL AUDIT_LOG_PURGE records
  const oldIso = '2025-01-01T00:00:00.000Z';
  const recentIso = '2026-11-01T00:00:00.000Z';
  const cutoffIso = '2026-10-02T00:00:00.000Z';

  await executor.execute(
    `INSERT INTO audit_logs (id, actor_email, actor_role, action, target, details, created_at)
     VALUES (?, 'old@hotel.test', 'ADMIN', 'OLD_ACTION', 't1', 'Should purge', ?),
            (?, 'oldpurge@hotel.test', 'MASTER_ADMIN', 'AUDIT_LOG_PURGE', 'audit_logs', 'Prior permanent purge record', ?),
            (?, 'new@hotel.test', 'ADMIN', 'RECENT_ACTION', 't2', 'Should remain', ?)`,
    ['old-1', oldIso, 'old-purge-1', oldIso, 'new-1', recentIso]
  );

  const purgeRes = await repo.purgeOldAuditLogsTx({
    actorEmail: 'owner@hotel.test',
    actorRole: 'MASTER_ADMIN',
    cutoffIso,
    nowIso: '2026-11-01T12:00:00.000Z',
    reason: 'MANUAL',
  });
  assert.equal(purgeRes.deletedCount, 1);

  const remainingLogs = await repo.listAuditLogs({ limit: 50 });
  const ids = remainingLogs.map((l) => l.id);
  assert.equal(ids.includes('old-1'), false);
  assert.equal(ids.includes('old-purge-1'), true);
  assert.equal(ids.includes('new-1'), true);
  assert.equal(ids.includes(purgeRes.permanentLogId), true);

  const afterSettings = await repo.getHotelSettings();
  assert.equal(afterSettings.lastAuditCleanupAt, '2026-11-01T12:00:00.000Z');

  await repo.close();
});

