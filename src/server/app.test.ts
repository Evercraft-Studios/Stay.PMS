import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import Stripe from 'stripe';
import { createCryptoService } from './crypto.ts';
import { createSqliteExecutor } from './db/sql-dialect.ts';
import { SqlPmsRepository } from './db/sql-repository.ts';
import { createApp } from './app.ts';
import { solveChallenge, type Challenge } from 'altcha-lib';
import { deriveKey as shaDeriveKey } from 'altcha-lib/algorithms/sha';
import {
  signLoyaltySessionCookie,
  verifyLoyaltySessionCookie,
  parseCookieHeader,
} from './workos.ts';
import {
  AirwallexEnvironment,
  CaptchaProvider,
  GuestAuthMode,
  LegalPolicyMode,
  ModifierConditionType,
  ModifierStackMode,
  ModifierTargetScope,
  OnlinePaymentLimitScope,
  PaymentGatewayProvider,
  PaymentMethod,
  UserRole,
} from '../shared/types.ts';

async function startTestServer() {
  const executor = createSqliteExecutor(':memory:');
  const repo = new SqlPmsRepository(executor);
  await repo.initSchema();
  const cryptoSvc = createCryptoService('0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef');
  const uploadsDir = await fs.mkdtemp(path.join(os.tmpdir(), 'pms-uploads-'));

  const app = createApp(
    repo,
    cryptoSvc,
    { envManagedMasterAdmin: false, masterAdminBootstrapped: false },
    uploadsDir
  );

  const server = app.listen(0, '127.0.0.1');
  await new Promise<void>((resolve) => server.once('listening', () => resolve()));
  const port = (server.address() as AddressInfo).port;
  const baseUrl = `http://127.0.0.1:${port}`;

  return {
    baseUrl,
    executor,
    repo,
    cryptoSvc,
    uploadsDir,
    async close() {
      server.close();
      await repo.close();
      await fs.rm(uploadsDir, { recursive: true, force: true });
    },
  };
}

test('API RBAC: MANAGER cannot access System Settings, Audit Logs, Admins, or Hard-Delete rooms/activities', async () => {
  const ctx = await startTestServer();
  try {
    // 1. Claim MASTER_ADMIN
    const bootRes = await fetch(`${ctx.baseUrl}/api/auth/bootstrap`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: 'owner@hotel.test',
        fullName: 'Owner',
        password: 'MasterPassword123',
        hotelName: 'Grand Harbor Hotel',
      }),
    });
    assert.equal(bootRes.status, 201);
    const masterToken = ((await bootRes.json()) as { token: string }).token;

    // 2. Create ADMIN and MANAGER
    const adminRes = await fetch(`${ctx.baseUrl}/api/admin/users`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${masterToken}`,
      },
      body: JSON.stringify({
        email: 'sysadmin@hotel.test',
        fullName: 'Sys Admin',
        password: 'AdminPassword123',
        role: UserRole.ADMIN,
      }),
    });
    assert.equal(adminRes.status, 201);
    const adminCreated = (await adminRes.json()) as { user: { id: string } };

    const mgrRes = await fetch(`${ctx.baseUrl}/api/admin/users`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${masterToken}`,
      },
      body: JSON.stringify({
        email: 'manager@hotel.test',
        fullName: 'Ops Manager',
        password: 'ManagerPassword123',
        role: UserRole.MANAGER,
      }),
    });
    assert.equal(mgrRes.status, 201);

    // 3. Login as MANAGER
    const loginRes = await fetch(`${ctx.baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: 'manager@hotel.test',
        password: 'ManagerPassword123',
      }),
    });
    assert.equal(loginRes.status, 200);
    const mgrToken = ((await loginRes.json()) as { token: string }).token;

    // 4. MANAGER blocked from System Settings & Audit Logs
    const settingsGet = await fetch(`${ctx.baseUrl}/api/admin/settings`, {
      headers: { Authorization: `Bearer ${mgrToken}` },
    });
    assert.equal(settingsGet.status, 403);

    const brandingPut = await fetch(`${ctx.baseUrl}/api/admin/settings/branding`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${mgrToken}`,
      },
      body: JSON.stringify({ hotelName: 'Hacked' }),
    });
    assert.equal(brandingPut.status, 403);

    const auditGet = await fetch(`${ctx.baseUrl}/api/admin/audit-logs`, {
      headers: { Authorization: `Bearer ${mgrToken}` },
    });
    assert.equal(auditGet.status, 403);

    // 5. MANAGER CAN create FRONT_DESK, CANNOT create ADMIN, CANNOT delete ADMIN
    const deskCreate = await fetch(`${ctx.baseUrl}/api/admin/users`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${mgrToken}`,
      },
      body: JSON.stringify({
        email: 'desk@hotel.test',
        fullName: 'Desk Agent',
        password: 'DeskPassword123',
        role: UserRole.FRONT_DESK,
      }),
    });
    assert.equal(deskCreate.status, 201);

    const adminCreateAttempt = await fetch(`${ctx.baseUrl}/api/admin/users`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${mgrToken}`,
      },
      body: JSON.stringify({
        email: 'rogueadmin@hotel.test',
        fullName: 'Rogue',
        password: 'Password123',
        role: UserRole.ADMIN,
      }),
    });
    assert.equal(adminCreateAttempt.status, 403);

    const deleteAdminAttempt = await fetch(
      `${ctx.baseUrl}/api/admin/users/${adminCreated.user.id}`,
      {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${mgrToken}` },
      }
    );
    assert.equal(deleteAdminAttempt.status, 403);

    // 6. MANAGER can create Room Type + Room and soft-archive Room, CANNOT hard-delete Room
    const rtRes = await fetch(`${ctx.baseUrl}/api/admin/room-types`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${mgrToken}`,
      },
      body: JSON.stringify({
        name: 'Garden King',
        code: 'GDK',
        description: 'Ground courtyard king',
        baseRateCents: 25000,
        maxOccupancy: 2,
      }),
    });
    assert.equal(rtRes.status, 201);
    const rtData = (await rtRes.json()) as { roomType: { id: string } };

    const rmRes = await fetch(`${ctx.baseUrl}/api/admin/rooms`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${mgrToken}`,
      },
      body: JSON.stringify({
        roomNumber: '101',
        floor: '1',
        roomTypeId: rtData.roomType.id,
      }),
    });
    assert.equal(rmRes.status, 201);
    const rmData = (await rmRes.json()) as { room: { id: string } };

    const hardDeleteRoomAttempt = await fetch(
      `${ctx.baseUrl}/api/admin/rooms/${rmData.room.id}`,
      {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${mgrToken}` },
      }
    );
    assert.equal(hardDeleteRoomAttempt.status, 403);

    const archiveRoomRes = await fetch(
      `${ctx.baseUrl}/api/admin/rooms/${rmData.room.id}/archive`,
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${mgrToken}` },
      }
    );
    assert.equal(archiveRoomRes.status, 200);

    // 7. MASTER_ADMIN can inspect immutable AuditLog and see RBAC_DENIED entries + cannot DELETE audit log
    const logsRes = await fetch(`${ctx.baseUrl}/api/admin/audit-logs?action=RBAC_DENIED`, {
      headers: { Authorization: `Bearer ${masterToken}` },
    });
    assert.equal(logsRes.status, 200);
    const logsData = (await logsRes.json()) as { logs: Array<{ action: string }> };
    assert.ok(logsData.logs.length >= 4);

    const deleteLogsAttempt = await fetch(`${ctx.baseUrl}/api/admin/audit-logs`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${masterToken}` },
    });
    assert.equal(deleteLogsAttempt.status, 403);
  } finally {
    await ctx.close();
  }
});

test('End-to-End PMS Flow: Booking Overlap, Check-In Code, Guest Activity Capacity, Threshold Routing, Webhooks & PDFs', async () => {
  const ctx = await startTestServer();
  try {
    // Bootstrap Master Admin
    const bootRes = await fetch(`${ctx.baseUrl}/api/auth/bootstrap`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: 'owner@hotel.test',
        fullName: 'Owner',
        password: 'MasterPassword123',
        hotelName: 'Grand Harbor Hotel',
      }),
    });
    const masterToken = ((await bootRes.json()) as { token: string }).token;

    // Configure Stripe webhook + onlinePaymentLimitCents = 25000 ($250.00)
    const payPut = await fetch(`${ctx.baseUrl}/api/admin/settings/payments`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${masterToken}`,
      },
      body: JSON.stringify({
        paymentProvider: PaymentGatewayProvider.STRIPE,
        onlinePaymentLimitCents: 25000,
        onlinePaymentLimitScope: OnlinePaymentLimitScope.PER_TRANSACTION,
        stripePublishableKey: 'pk_test_123',
        stripeSecretKey: 'sk_test_dummy',
        stripeWebhookSecret: 'whsec_test_12345',
        airwallexEnvironment: AirwallexEnvironment.SANDBOX,
        airwallexClientId: '',
      }),
    });
    assert.equal(payPut.status, 200);

    // Create Room Type + 2 Rooms + Activity (capacity 2, $150 = 15000 cents)
    const rt = await ctx.repo.createRoomType({
      name: 'Terrace Suite',
      code: 'TRS',
      description: 'Private terrace',
      baseRateCents: 30000,
      maxOccupancy: 2,
    });
    const r1 = await ctx.repo.createRoom({
      roomNumber: '201',
      floor: '2',
      roomTypeId: rt.id,
      housekeepingStatus: 'CLEAN' as never,
      notes: '',
    });
    const initialCatsRes = await fetch(`${ctx.baseUrl}/api/admin/activity-categories`, {
      headers: { Authorization: `Bearer ${masterToken}` },
    });
    assert.equal(initialCatsRes.status, 200);
    const initialCats = (await initialCatsRes.json()) as { categories: Array<{ id: string; name: string }> };
    assert.equal(initialCats.categories.length, 0);

    const createCatRes = await fetch(`${ctx.baseUrl}/api/admin/activity-categories`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${masterToken}`,
      },
      body: JSON.stringify({ name: 'Thermal Spa' }),
    });
    assert.equal(createCatRes.status, 201);
    const spaCategory = ((await createCatRes.json()) as { category: { id: string; name: string } }).category;

    const actRes = await fetch(`${ctx.baseUrl}/api/admin/activities`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${masterToken}`,
      },
      body: JSON.stringify({
        name: 'Private Onsen Ritual',
        category: spaCategory.name,
        description: '90-minute cedar mineral soak',
        priceCents: 15000,
        durationMinutes: 90,
        maxCapacityPerSlot: 2,
        isActive: true,
      }),
    });
    assert.equal(actRes.status, 201);
    const activityId = ((await actRes.json()) as { activity: { id: string } }).activity.id;

    // Deleting an in-use category is blocked with 409 Conflict
    const delInUseRes = await fetch(`${ctx.baseUrl}/api/admin/activity-categories/${spaCategory.id}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${masterToken}` },
    });
    assert.equal(delInUseRes.status, 409);

    // Renaming a category cascades cleanly to existing activities
    const renameCatRes = await fetch(`${ctx.baseUrl}/api/admin/activity-categories/${spaCategory.id}`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${masterToken}`,
      },
      body: JSON.stringify({ name: 'Onsen & Spa' }),
    });
    assert.equal(renameCatRes.status, 200);
    const afterRenameActsRes = await fetch(`${ctx.baseUrl}/api/admin/activities`, {
      headers: { Authorization: `Bearer ${masterToken}` },
    });
    const afterRenameActs = (await afterRenameActsRes.json()) as {
      activities: Array<{ id: string; category: string }>;
    };
    assert.equal(afterRenameActs.activities.find((a) => a.id === activityId)?.category, 'Onsen & Spa');

    // Unused custom category can be created and deleted cleanly
    const tempCatRes = await fetch(`${ctx.baseUrl}/api/admin/activity-categories`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${masterToken}`,
      },
      body: JSON.stringify({ name: 'Temporary Category' }),
    });
    assert.equal(tempCatRes.status, 201);
    const tempCatId = ((await tempCatRes.json()) as { category: { id: string } }).category.id;
    const delTempRes = await fetch(`${ctx.baseUrl}/api/admin/activity-categories/${tempCatId}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${masterToken}` },
    });
    assert.equal(delTempRes.status, 200);

    // Create Reservation (1 night = $300 + 12% tax $36 = $336 = 33600 cents)
    const resCreate = await fetch(`${ctx.baseUrl}/api/reservations`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${masterToken}`,
      },
      body: JSON.stringify({
        roomId: r1.id,
        guestName: 'Julian Vance',
        guestEmail: 'julian@example.com',
        guestPhone: '+15550199',
        checkInDate: '2026-07-01',
        checkOutDate: '2026-07-02',
        adults: 2,
        children: 0,
      }),
    });
    assert.equal(resCreate.status, 201);
    const stay = (await resCreate.json()) as { reservation: { id: string } };

    // Overlapping booking returns 409 Conflict
    const overlapRes = await fetch(`${ctx.baseUrl}/api/reservations`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${masterToken}`,
      },
      body: JSON.stringify({
        roomId: r1.id,
        guestName: 'Conflict Guest',
        guestEmail: 'conflict@example.com',
        checkInDate: '2026-07-01',
        checkOutDate: '2026-07-03',
      }),
    });
    assert.equal(overlapRes.status, 409);

    // Check-In generates 6-char accessCode
    const checkInRes = await fetch(`${ctx.baseUrl}/api/reservations/${stay.reservation.id}/check-in`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${masterToken}` },
    });
    assert.equal(checkInRes.status, 200);
    const checkedIn = (await checkInRes.json()) as { reservation: { accessCode: string } };
    assert.equal(checkedIn.reservation.accessCode.length, 6);

    // Guest logs in via Room Number + 6-char Check-In Code
    const guestLoginRes = await fetch(`${ctx.baseUrl}/api/guest/auth/checkin-code`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        roomNumber: '201',
        accessCode: checkedIn.reservation.accessCode,
      }),
    });
    assert.equal(guestLoginRes.status, 200);
    const guestSession = (await guestLoginRes.json()) as { token: string };

    // Guest books 2 spots of Onsen Ritual ($150 * 2 + 12% tax = $336 > $250 limit) -> server routes to PAY_AT_COUNTER
    const bookActRes = await fetch(`${ctx.baseUrl}/api/guest/activities/book`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${guestSession.token}`,
      },
      body: JSON.stringify({
        activityId,
        slotDate: '2026-07-01',
        slotTime: '14:00',
        quantity: 2,
        payNowOnline: true,
      }),
    });
    assert.equal(bookActRes.status, 201);
    const bookActJson = (await bookActRes.json()) as { routing: string; stay: { summary: { balanceDueCents: number } } };
    assert.equal(bookActJson.routing, 'PAY_AT_COUNTER');
    assert.equal(bookActJson.stay.summary.balanceDueCents, 67200);

    // Slot capacity is now full (2/2); attempting 1 more booking returns 409 Conflict
    const overCapRes = await fetch(`${ctx.baseUrl}/api/guest/activities/book`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${guestSession.token}`,
      },
      body: JSON.stringify({
        activityId,
        slotDate: '2026-07-01',
        slotTime: '14:00',
        quantity: 1,
        payNowOnline: false,
      }),
    });
    assert.equal(overCapRes.status, 409);

    // Server pay-balance sees 67200 > 25000 limit and returns PAY_AT_COUNTER
    const payBalRes = await fetch(`${ctx.baseUrl}/api/guest/pay-balance`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${guestSession.token}`,
      },
      body: JSON.stringify({ mode: 'FOLIO_BALANCE' }),
    });
    assert.equal(payBalRes.status, 200);
    const payBalJson = (await payBalRes.json()) as { routing: string };
    assert.equal(payBalJson.routing, 'PAY_AT_COUNTER');

    // Download Check-In Receipt PDF
    const receiptRes = await fetch(`${ctx.baseUrl}/api/reservations/${stay.reservation.id}/pdf/receipt`, {
      headers: { Authorization: `Bearer ${masterToken}` },
    });
    assert.equal(receiptRes.status, 200);
    const receiptBuf = Buffer.from(await receiptRes.arrayBuffer());
    assert.equal(receiptBuf.subarray(0, 5).toString('utf8'), '%PDF-');

    // Settle remaining 67200 via Front Desk EFTPOS counter payment
    const payCounter = await fetch(`${ctx.baseUrl}/api/reservations/${stay.reservation.id}/folio/payment`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${masterToken}`,
      },
      body: JSON.stringify({
        amountCents: 67200,
        paymentMethod: PaymentMethod.EFTPOS,
        referenceNote: 'Front Desk Terminal',
      }),
    });
    assert.equal(payCounter.status, 200);

    // Check-Out issues INV-YYYY-0001 and expires accessCode
    const checkOutRes = await fetch(`${ctx.baseUrl}/api/reservations/${stay.reservation.id}/check-out`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${masterToken}` },
    });
    assert.equal(checkOutRes.status, 200);
    const checkedOut = (await checkOutRes.json()) as { reservation: { finalInvoiceNumber: string } };
    assert.match(checkedOut.reservation.finalInvoiceNumber, /^INV-\d{4}-0001$/);

    // Guest Check-In Code is now blocked after check-out
    const expiredLogin = await fetch(`${ctx.baseUrl}/api/guest/auth/checkin-code`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        roomNumber: '201',
        accessCode: checkedIn.reservation.accessCode,
      }),
    });
    assert.equal(expiredLogin.status, 401);

    // Final Tax Invoice PDF streams cleanly
    const invPdfRes = await fetch(`${ctx.baseUrl}/api/reservations/${stay.reservation.id}/pdf/invoice`, {
      headers: { Authorization: `Bearer ${masterToken}` },
    });
    assert.equal(invPdfRes.status, 200);
    const invPdfBuf = Buffer.from(await invPdfRes.arrayBuffer());
    assert.equal(invPdfBuf.subarray(0, 5).toString('utf8'), '%PDF-');

    // Also test Stripe webhook HTTP raw-body verification directly
    await ctx.repo.createPaymentAttempt({
      id: 'att-http-1',
      provider: PaymentGatewayProvider.STRIPE,
      providerSessionId: 'cs_http_99',
      requestId: crypto.randomUUID(),
      reservationId: stay.reservation.id,
      amountCents: 1000,
      currency: 'USD',
      description: 'Extra Mini Bar',
    });

    const stripe = new Stripe('sk_test_dummy');
    const webhookBody = JSON.stringify({
      id: 'evt_http_1',
      object: 'event',
      type: 'checkout.session.completed',
      data: { object: { id: 'cs_http_99', payment_status: 'paid' } },
    });
    const stripeSig = stripe.webhooks.generateTestHeaderString({
      payload: webhookBody,
      secret: 'whsec_test_12345',
    });

    const whRes = await fetch(`${ctx.baseUrl}/api/webhooks/stripe`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'stripe-signature': stripeSig,
      },
      body: webhookBody,
    });
    assert.equal(whRes.status, 200);
    const whJson = (await whRes.json()) as { received: boolean; alreadyProcessed: boolean };
    assert.equal(whJson.received, true);
    assert.equal(whJson.alreadyProcessed, false);

    // Replay same webhook -> idempotent alreadyProcessed: true
    const whReplay = await fetch(`${ctx.baseUrl}/api/webhooks/stripe`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'stripe-signature': stripeSig,
      },
      body: webhookBody,
    });
    assert.equal(whReplay.status, 200);
    const whReplayJson = (await whReplay.json()) as { alreadyProcessed: boolean };
    assert.equal(whReplayJson.alreadyProcessed, true);
  } finally {
    await ctx.close();
  }
});

test('Route Isolation & Fresh DB: unconfigured branding is empty, /loyalty blocks when disabled, /staff SSO returns unconfigured', async () => {
  const ctx = await startTestServer();
  try {
    const brandingRes = await fetch(`${ctx.baseUrl}/api/guest/branding`);
    assert.equal(brandingRes.status, 200);
    const branding = (await brandingRes.json()) as {
      propertyConfigured: boolean;
      hotelName: string;
      address: string;
      loyaltyEnabled: boolean;
      workosConfigured: boolean;
    };
    assert.equal(branding.propertyConfigured, false);
    assert.equal(branding.hotelName, '');
    assert.equal(branding.address, '');
    assert.equal(branding.loyaltyEnabled, false);
    assert.equal(branding.workosConfigured, false);

    const loyaltyRes = await fetch(`${ctx.baseUrl}/api/loyalty/auth/workos/start`);
    assert.equal(loyaltyRes.status, 403);

    const staffSsoRes = await fetch(`${ctx.baseUrl}/api/staff/auth/oidc/start`);
    assert.equal(staffSsoRes.status, 400);
    const ssoBody = (await staffSsoRes.json()) as { error: string };
    assert.equal(ssoBody.error, 'SSO not configured by Administrator');
  } finally {
    await ctx.close();
  }
});

test('Staff Auth: OIDC Domain/Whitelist auto-provisioning, email_verified check, Local Testing Login & Temp Password flow', async () => {
  const ctx = await startTestServer();

  // Mock OIDC Identity Provider HTTP server
  let currentOidcIdentity = {
    email: 'newagent@hotel.test',
    email_verified: true,
    name: 'New Agent',
  };
  let idpBaseUrl = '';
  const idpServer = http.createServer((req, res) => {
    const urlPath = (req.url ?? '').split('?')[0];
    if (urlPath === '/.well-known/openid-configuration') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          issuer: idpBaseUrl,
          authorization_endpoint: `${idpBaseUrl}/authorize`,
          token_endpoint: `${idpBaseUrl}/token`,
          userinfo_endpoint: `${idpBaseUrl}/userinfo`,
        })
      );
      return;
    }
    if (urlPath === '/token' && req.method === 'POST') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ access_token: 'mock-access-tok', token_type: 'Bearer' }));
      return;
    }
    if (urlPath === '/userinfo') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(currentOidcIdentity));
      return;
    }
    res.writeHead(404).end();
  });

  await new Promise<void>((resolve) => idpServer.listen(0, '127.0.0.1', () => resolve()));
  const idpPort = (idpServer.address() as AddressInfo).port;
  idpBaseUrl = `http://127.0.0.1:${idpPort}`;

  try {
    // 1. Bootstrap Master Admin
    const bootRes = await fetch(`${ctx.baseUrl}/api/auth/bootstrap`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: 'owner@hotel.test',
        fullName: 'Owner',
        password: 'MasterPassword123',
        hotelName: 'Grand Harbor Hotel',
      }),
    });
    assert.equal(bootRes.status, 201);
    const masterToken = ((await bootRes.json()) as { token: string }).token;

    // 2. Local staff login disabled initially -> 403
    const blockedLocal = await fetch(`${ctx.baseUrl}/api/staff/auth/local-login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'owner@hotel.test', password: 'MasterPassword123' }),
    });
    assert.equal(blockedLocal.status, 403);

    // 3. Configure OIDC with ALLOWED_DOMAINS + custom redirect URI (local login still disabled)
    const redirectUri = `${ctx.baseUrl}/api/auth/staff/oidc/callback`;
    const oidcSave = await fetch(`${ctx.baseUrl}/api/admin/settings/oidc`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${masterToken}`,
      },
      body: JSON.stringify({
        oidcEnabled: true,
        oidcIssuerUrl: idpBaseUrl,
        oidcClientId: 'pms-staff-client',
        oidcClientSecret: 'secret-123',
        oidcRedirectUri: redirectUri,
        oidcAccessPolicy: 'ALLOWED_DOMAINS',
        oidcAllowedDomains: 'hotel.test, sister.test',
        oidcDefaultRole: UserRole.HOUSEKEEPING,
        allowLocalStaffLogin: false,
      }),
    });
    assert.equal(oidcSave.status, 200);

    // Helper to get fresh signed OIDC state via /start
    async function obtainOidcState(): Promise<{ state: string; authorizeRedirectUri: string | null }> {
      const startRes = await fetch(`${ctx.baseUrl}/api/staff/auth/oidc/start`);
      assert.equal(startRes.status, 200);
      const startJson = (await startRes.json()) as { authorizationUrl: string };
      const authUrl = new URL(startJson.authorizationUrl);
      return {
        state: authUrl.searchParams.get('state') ?? '',
        authorizeRedirectUri: authUrl.searchParams.get('redirect_uri'),
      };
    }

    // 4. Domain match auto-provisions user without pre-creating in Staff Directory
    const { state: s1, authorizeRedirectUri } = await obtainOidcState();
    assert.equal(authorizeRedirectUri, redirectUri);

    currentOidcIdentity = {
      email: '  NewAgent@HOTEL.TEST ',
      email_verified: true,
      name: 'New Agent',
    };
    const ex1 = await fetch(`${ctx.baseUrl}/api/staff/auth/oidc/exchange`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code: 'auth-code-1', state: s1 }),
    });
    assert.equal(ex1.status, 200);
    const ex1Data = (await ex1.json()) as { user: { id: string; email: string; role: string } };
    assert.equal(ex1Data.user.email, 'newagent@hotel.test');
    assert.equal(ex1Data.user.role, UserRole.HOUSEKEEPING);

    // 5. Unauthorized domain rejected (403)
    const { state: s2 } = await obtainOidcState();
    currentOidcIdentity = {
      email: 'outsider@gmail.com',
      email_verified: true,
      name: 'Outsider',
    };
    const ex2 = await fetch(`${ctx.baseUrl}/api/staff/auth/oidc/exchange`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code: 'auth-code-2', state: s2 }),
    });
    assert.equal(ex2.status, 403);

    // 6. Unverified email rejected (401)
    const { state: s3 } = await obtainOidcState();
    currentOidcIdentity = {
      email: 'unverified@hotel.test',
      email_verified: false,
      name: 'Unverified',
    };
    const ex3 = await fetch(`${ctx.baseUrl}/api/staff/auth/oidc/exchange`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code: 'auth-code-3', state: s3 }),
    });
    assert.equal(ex3.status, 401);

    // 7. Switch to EMAIL_WHITELIST policy + add vipmgr@partner.org as MANAGER
    const wlAdd = await fetch(`${ctx.baseUrl}/api/admin/settings/oidc/whitelist`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${masterToken}`,
      },
      body: JSON.stringify({ email: 'vipmgr@partner.org', role: UserRole.MANAGER }),
    });
    assert.equal(wlAdd.status, 201);

    await fetch(`${ctx.baseUrl}/api/admin/settings/oidc`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${masterToken}`,
      },
      body: JSON.stringify({
        oidcEnabled: true,
        oidcIssuerUrl: idpBaseUrl,
        oidcClientId: 'pms-staff-client',
        oidcRedirectUri: redirectUri,
        oidcAccessPolicy: 'EMAIL_WHITELIST',
        oidcAllowedDomains: '',
        oidcDefaultRole: UserRole.FRONT_DESK,
        allowLocalStaffLogin: true,
      }),
    });

    const { state: s4 } = await obtainOidcState();
    currentOidcIdentity = {
      email: 'vipmgr@partner.org',
      email_verified: true,
      name: 'VIP Manager',
    };
    const ex4 = await fetch(`${ctx.baseUrl}/api/staff/auth/oidc/exchange`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code: 'auth-code-4', state: s4 }),
    });
    assert.equal(ex4.status, 200);
    const ex4Data = (await ex4.json()) as { user: { role: string } };
    assert.equal(ex4Data.user.role, UserRole.MANAGER);

    // Non-whitelisted email blocked (403)
    const { state: s5 } = await obtainOidcState();
    currentOidcIdentity = {
      email: 'notlisted@partner.org',
      email_verified: true,
      name: 'Not Listed',
    };
    const ex5 = await fetch(`${ctx.baseUrl}/api/staff/auth/oidc/exchange`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code: 'auth-code-5', state: s5 }),
    });
    assert.equal(ex5.status, 403);

    // 8. Admin updates auto-provisioned user role -> FRONT_DESK
    const rolePatch = await fetch(`${ctx.baseUrl}/api/admin/users/${ex1Data.user.id}/role`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${masterToken}`,
      },
      body: JSON.stringify({ role: UserRole.FRONT_DESK }),
    });
    assert.equal(rolePatch.status, 200);
    const rolePatchData = (await rolePatch.json()) as { user: { role: string } };
    assert.equal(rolePatchData.user.role, UserRole.FRONT_DESK);

    // 9. OIDC-only user cannot log in via local testing password
    const oidcLocalAttempt = await fetch(`${ctx.baseUrl}/api/staff/auth/local-login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'newagent@hotel.test', password: 'AnyPassword123' }),
    });
    assert.equal(oidcLocalAttempt.status, 401);

    // 10. Local Testing Mode with temp password + mustChangePassword enforcement
    const createTempUser = await fetch(`${ctx.baseUrl}/api/admin/users`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${masterToken}`,
      },
      body: JSON.stringify({
        email: 'tester@hotel.test',
        fullName: 'Local Tester',
        password: 'TempPassword123',
        role: UserRole.FRONT_DESK,
        mustChangePassword: true,
      }),
    });
    assert.equal(createTempUser.status, 201);

    const localLogin1 = await fetch(`${ctx.baseUrl}/api/staff/auth/local-login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'tester@hotel.test', password: 'TempPassword123' }),
    });
    assert.equal(localLogin1.status, 200);
    const testerSession = (await localLogin1.json()) as {
      token: string;
      user: { mustChangePassword: boolean };
    };
    assert.equal(testerSession.user.mustChangePassword, true);

    const chgPwd = await fetch(`${ctx.baseUrl}/api/staff/auth/change-password`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${testerSession.token}`,
      },
      body: JSON.stringify({
        currentPassword: 'TempPassword123',
        newPassword: 'PermanentPassword999',
      }),
    });
    assert.equal(chgPwd.status, 200);
    const chgData = (await chgPwd.json()) as { user: { mustChangePassword: boolean } };
    assert.equal(chgData.user.mustChangePassword, false);

    // Old temp password fails; new password works
    const oldPwdTry = await fetch(`${ctx.baseUrl}/api/staff/auth/local-login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'tester@hotel.test', password: 'TempPassword123' }),
    });
    assert.equal(oldPwdTry.status, 401);

    const newPwdTry = await fetch(`${ctx.baseUrl}/api/staff/auth/local-login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'tester@hotel.test', password: 'PermanentPassword999' }),
    });
    assert.equal(newPwdTry.status, 200);
  } finally {
    idpServer.close();
    await ctx.close();
  }
});

test('Dynamic Yield Pricing Modifiers RBAC, Rate Override, and Immutable Reservation Pricing Snapshot', async () => {
  const ctx = await startTestServer();
  try {
    const bootRes = await fetch(`${ctx.baseUrl}/api/auth/bootstrap`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: 'owner@hotel.test',
        fullName: 'Owner',
        password: 'MasterPassword123',
        hotelName: 'Yield Test Hotel',
      }),
    });
    const masterToken = ((await bootRes.json()) as { token: string }).token;

    // Create MANAGER and FRONT_DESK accounts
    await fetch(`${ctx.baseUrl}/api/admin/users`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${masterToken}`,
      },
      body: JSON.stringify({
        email: 'mgr@hotel.test',
        fullName: 'Manager',
        password: 'ManagerPassword123',
        role: UserRole.MANAGER,
      }),
    });
    await fetch(`${ctx.baseUrl}/api/admin/users`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${masterToken}`,
      },
      body: JSON.stringify({
        email: 'fd@hotel.test',
        fullName: 'Front Desk',
        password: 'DeskPassword123',
        role: UserRole.FRONT_DESK,
      }),
    });

    const mgrToken = (
      (await (
        await fetch(`${ctx.baseUrl}/api/auth/login`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email: 'mgr@hotel.test', password: 'ManagerPassword123' }),
        })
      ).json()) as { token: string }
    ).token;

    const fdToken = (
      (await (
        await fetch(`${ctx.baseUrl}/api/auth/login`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email: 'fd@hotel.test', password: 'DeskPassword123' }),
        })
      ).json()) as { token: string }
    ).token;

    // Create Room Type ($200 base) + Rooms on Floor 2 and Floor 1
    const rt = await ctx.repo.createRoomType({
      name: 'Deluxe King',
      code: 'DLX',
      description: 'Deluxe',
      baseRateCents: 20000,
      maxOccupancy: 2,
    });
    const rm201 = await ctx.repo.createRoom({
      roomNumber: '201',
      floor: '2',
      roomTypeId: rt.id,
      housekeepingStatus: 'CLEAN' as never,
      notes: '',
    });
    const rm101 = await ctx.repo.createRoom({
      roomNumber: '101',
      floor: '1',
      roomTypeId: rt.id,
      housekeepingStatus: 'CLEAN' as never,
      notes: '',
    });

    // MANAGER can read pricing modifiers (200), but cannot create/mutate (403)
    const mgrGetMods = await fetch(`${ctx.baseUrl}/api/admin/pricing-modifiers`, {
      headers: { Authorization: `Bearer ${mgrToken}` },
    });
    assert.equal(mgrGetMods.status, 200);

    const mgrCreateAttempt = await fetch(`${ctx.baseUrl}/api/admin/pricing-modifiers`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${mgrToken}`,
      },
      body: JSON.stringify({
        name: 'Rogue Rule',
        isActive: true,
        priority: 1,
        stackMode: ModifierStackMode.STACKABLE,
        percentageBps: 1000,
        targetScope: ModifierTargetScope.ENTIRE_HOTEL,
        conditionType: ModifierConditionType.SEASONAL,
        startDate: '2026-09-01',
        endDate: '2026-09-30',
      }),
    });
    assert.equal(mgrCreateAttempt.status, 403);

    // MASTER_ADMIN creates Floor 2 +25% (+2500 bps) Seasonal modifier
    const createMod = await fetch(`${ctx.baseUrl}/api/admin/pricing-modifiers`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${masterToken}`,
      },
      body: JSON.stringify({
        name: 'Floor 2 Peak Uplift',
        isActive: true,
        priority: 1,
        stackMode: ModifierStackMode.STACKABLE,
        percentageBps: 2500,
        targetScope: ModifierTargetScope.FLOOR,
        targetFloor: '2',
        conditionType: ModifierConditionType.SEASONAL,
        startDate: '2026-09-01',
        endDate: '2026-09-30',
      }),
    });
    assert.equal(createMod.status, 201);
    const modId = ((await createMod.json()) as { modifier: { id: string } }).modifier.id;

    // FRONT_DESK quote for Floor 2 shows $250/nt (25000) for 2 nights -> 50000 + 12% tax (6000) = 56000
    const quoteRes = await fetch(`${ctx.baseUrl}/api/desk/pricing-quote`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${fdToken}`,
      },
      body: JSON.stringify({
        roomId: rm201.id,
        checkInDate: '2026-09-10',
        checkOutDate: '2026-09-12',
      }),
    });
    assert.equal(quoteRes.status, 200);
    const quoteJson = (await quoteRes.json()) as {
      quote: { roomSubtotalCents: number; totalWithTaxCents: number };
    };
    assert.equal(quoteJson.quote.roomSubtotalCents, 50000);
    assert.equal(quoteJson.quote.totalWithTaxCents, 56000);

    // FRONT_DESK CANNOT pass overrideNightlyRateCents (403)
    const fdOverrideAttempt = await fetch(`${ctx.baseUrl}/api/reservations`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${fdToken}`,
      },
      body: JSON.stringify({
        roomId: rm201.id,
        guestName: 'Blocked Override',
        guestEmail: 'blocked@example.com',
        checkInDate: '2026-09-10',
        checkOutDate: '2026-09-12',
        overrideNightlyRateCents: 15000,
      }),
    });
    assert.equal(fdOverrideAttempt.status, 403);

    // FRONT_DESK creates reservation without override -> locks 50000 + 6000 = 56000 snapshot
    const fdBooking = await fetch(`${ctx.baseUrl}/api/reservations`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${fdToken}`,
      },
      body: JSON.stringify({
        roomId: rm201.id,
        guestName: 'Yield Snapshot Guest',
        guestEmail: 'snapshot@example.com',
        checkInDate: '2026-09-10',
        checkOutDate: '2026-09-12',
      }),
    });
    assert.equal(fdBooking.status, 201);
    const fdStay = (await fdBooking.json()) as {
      reservation: { id: string; nightlyPricing: { roomSubtotalCents: number } };
      summary: { balanceDueCents: number };
    };
    assert.equal(fdStay.summary.balanceDueCents, 56000);
    assert.equal(fdStay.reservation.nightlyPricing.roomSubtotalCents, 50000);

    // MANAGER CAN book with rate override (18000/nt -> 36000 + 12% tax 4320 = 40320)
    const mgrBooking = await fetch(`${ctx.baseUrl}/api/reservations`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${mgrToken}`,
      },
      body: JSON.stringify({
        roomId: rm101.id,
        guestName: 'VIP Override Guest',
        guestEmail: 'vip@example.com',
        checkInDate: '2026-09-10',
        checkOutDate: '2026-09-12',
        overrideNightlyRateCents: 18000,
        overrideReason: 'Corporate partner agreement',
      }),
    });
    assert.equal(mgrBooking.status, 201);
    const mgrStay = (await mgrBooking.json()) as {
      reservation: { rateOverrideCents: number | null };
      summary: { balanceDueCents: number };
    };
    assert.equal(mgrStay.reservation.rateOverrideCents, 18000);
    assert.equal(mgrStay.summary.balanceDueCents, 40320);

    // Delete the modifier rule -> original reservation folio & nightlyPricing snapshot remain untouched!
    const delMod = await fetch(`${ctx.baseUrl}/api/admin/pricing-modifiers/${modId}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${masterToken}` },
    });
    assert.equal(delMod.status, 200);

    const refetched = await fetch(`${ctx.baseUrl}/api/reservations/${fdStay.reservation.id}`, {
      headers: { Authorization: `Bearer ${fdToken}` },
    });
    assert.equal(refetched.status, 200);
    const refetchedJson = (await refetched.json()) as {
      reservation: { nightlyPricing: { roomSubtotalCents: number } };
      summary: { balanceDueCents: number };
    };
    assert.equal(refetchedJson.summary.balanceDueCents, 56000);
    assert.equal(refetchedJson.reservation.nightlyPricing.roomSubtotalCents, 50000);
  } finally {
    await ctx.close();
  }
});

test('Pluggable Bot Protection (ALTCHA): Admin Test, Guest/Loyalty Action Enforcement, Replay Protection & Staff/Admin Exemption', async () => {
  const ctx = await startTestServer();
  try {
    // 1. Fresh install defaults CAPTCHA to NONE with all toggles disabled
    const initPublicCfg = await fetch(
      `${ctx.baseUrl}/api/public/captcha/config?action=guestStayLogin`
    );
    assert.equal(initPublicCfg.status, 200);
    const initCfgJson = (await initPublicCfg.json()) as { required: boolean; provider: string };
    assert.equal(initCfgJson.required, false);
    assert.equal(initCfgJson.provider, CaptchaProvider.NONE);

    // Bootstrap Master Admin
    const bootRes = await fetch(`${ctx.baseUrl}/api/auth/bootstrap`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: 'owner@hotel.test',
        fullName: 'Owner',
        password: 'MasterPassword123',
        hotelName: 'Bot Protected Property',
      }),
    });
    assert.equal(bootRes.status, 201);
    const masterToken = ((await bootRes.json()) as { token: string }).token;

    // Enable Loyalty + WorkOS settings for /loyalty & local testing login for /staff
    await fetch(`${ctx.baseUrl}/api/admin/loyalty`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${masterToken}`,
      },
      body: JSON.stringify({
        loyaltyEnabled: true,
        loyaltyPointsPerDollar: 10,
        loyaltyRedemptionCentsPerPoint: 1,
        tiers: [],
      }),
    });

    await fetch(`${ctx.baseUrl}/api/admin/settings/guest-auth`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${masterToken}`,
      },
      body: JSON.stringify({
        guestAuthMode: GuestAuthMode.BOTH,
        workosClientId: 'client_workos_test',
        workosApiKey: 'sk_test_workos',
        workosRedirectUri: `${ctx.baseUrl}/loyalty`,
      }),
    });

    await fetch(`${ctx.baseUrl}/api/admin/settings/oidc`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${masterToken}`,
      },
      body: JSON.stringify({
        oidcEnabled: false,
        oidcIssuerUrl: '',
        oidcClientId: '',
        oidcRedirectUri: '',
        oidcAccessPolicy: 'ALLOWED_DOMAINS',
        oidcAllowedDomains: '',
        oidcDefaultRole: UserRole.FRONT_DESK,
        allowLocalStaffLogin: true,
      }),
    });

    await fetch(`${ctx.baseUrl}/api/admin/users`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${masterToken}`,
      },
      body: JSON.stringify({
        email: 'desk@hotel.test',
        fullName: 'Front Desk Staff',
        password: 'DeskPassword123',
        role: UserRole.FRONT_DESK,
      }),
    });

    // Seed Room, Checked-in Reservation, and Activity
    const rt = await ctx.repo.createRoomType({
      name: 'King Studio',
      code: 'KS',
      description: 'Studio',
      baseRateCents: 15000,
      maxOccupancy: 2,
    });
    const rm = await ctx.repo.createRoom({
      roomNumber: '401',
      floor: '4',
      roomTypeId: rt.id,
      housekeepingStatus: 'CLEAN' as never,
      notes: '',
    });
    const spaCat = await ctx.repo.createActivityCategory('Wellness');
    const act = await ctx.repo.createActivity({
      name: 'Private Sauna',
      category: spaCat.name,
      description: 'Sauna session',
      priceCents: 4000,
      durationMinutes: 60,
      maxCapacityPerSlot: 4,
      isActive: true,
      imageUrl: null,
    });
    const stay = await ctx.repo.createReservationTx(
      {
        roomId: rm.id,
        guestName: 'Elena Vance',
        guestEmail: 'elena@example.com',
        guestPhone: '',
        checkInDate: '2026-08-01',
        checkOutDate: '2026-08-03',
        adults: 1,
        children: 0,
        notes: '',
      },
      'owner@hotel.test'
    );
    const checkedIn = await ctx.repo.checkInReservationTx(
      stay.reservation.id,
      'owner@hotel.test'
    );
    const accessCode = checkedIn.reservation.accessCode!;

    // 2. Enable Self-Hosted ALTCHA + all 4 Guest/Loyalty toggles
    const saveCapRes = await fetch(`${ctx.baseUrl}/api/admin/settings/captcha`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${masterToken}`,
      },
      body: JSON.stringify({
        captchaProvider: CaptchaProvider.ALTCHA,
        captchaSiteKey: '',
        captchaRecaptchaMinScore: 0.5,
        captchaActions: {
          guestStayLogin: true,
          loyaltyStayLink: true,
          activityBooking: true,
          guestPayment: true,
        },
      }),
    });
    assert.equal(saveCapRes.status, 200);
    const savedCapJson = (await saveCapRes.json()) as {
      captchaProvider: string;
      captchaActions: Record<string, boolean>;
    };
    assert.equal(savedCapJson.captchaProvider, CaptchaProvider.ALTCHA);
    assert.equal(savedCapJson.captchaActions.guestStayLogin, true);

    async function solveServerAltcha(): Promise<string> {
      const chRes = await fetch(`${ctx.baseUrl}/api/public/captcha/altcha-challenge`);
      assert.equal(chRes.status, 200);
      const challenge = (await chRes.json()) as Challenge;
      const solution = await solveChallenge({ challenge, deriveKey: shaDeriveKey });
      assert.ok(solution);
      return Buffer.from(JSON.stringify({ challenge, solution }), 'utf8').toString('base64');
    }

    // 3. Admin Live Test Widget endpoint passes once and rejects replay
    const testToken = await solveServerAltcha();
    const liveTestOk = await fetch(`${ctx.baseUrl}/api/admin/settings/captcha/test`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${masterToken}`,
      },
      body: JSON.stringify({ token: testToken }),
    });
    assert.equal(liveTestOk.status, 200);

    const liveTestReplay = await fetch(`${ctx.baseUrl}/api/admin/settings/captcha/test`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${masterToken}`,
      },
      body: JSON.stringify({ token: testToken }),
    });
    assert.equal(liveTestReplay.status, 403);

    // 4. Guest Stay Login requires CAPTCHA token and rejects replay
    const guestNoCap = await fetch(`${ctx.baseUrl}/api/guest/auth/checkin-code`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ roomNumber: '401', accessCode }),
    });
    assert.equal(guestNoCap.status, 403);

    const loginCapToken = await solveServerAltcha();
    const guestOk = await fetch(`${ctx.baseUrl}/api/guest/auth/checkin-code`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        roomNumber: '401',
        accessCode,
        captchaToken: loginCapToken,
      }),
    });
    assert.equal(guestOk.status, 200);
    const guestSession = (await guestOk.json()) as { token: string };

    // Replay same login token -> 403
    const guestReplay = await fetch(`${ctx.baseUrl}/api/guest/auth/checkin-code`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        roomNumber: '401',
        accessCode,
        captchaToken: loginCapToken,
      }),
    });
    assert.equal(guestReplay.status, 403);

    // 5. Activity booking requires CAPTCHA token
    const actNoCap = await fetch(`${ctx.baseUrl}/api/guest/activities/book`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${guestSession.token}`,
      },
      body: JSON.stringify({
        activityId: act.id,
        slotDate: '2026-08-02',
        slotTime: '11:00',
        quantity: 1,
        payNowOnline: false,
      }),
    });
    assert.equal(actNoCap.status, 403);

    const actCapToken = await solveServerAltcha();
    const actOk = await fetch(`${ctx.baseUrl}/api/guest/activities/book`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${guestSession.token}`,
      },
      body: JSON.stringify({
        activityId: act.id,
        slotDate: '2026-08-02',
        slotTime: '11:00',
        quantity: 1,
        payNowOnline: false,
        captchaToken: actCapToken,
      }),
    });
    assert.equal(actOk.status, 201);

    // 6. Guest payment initiation requires CAPTCHA token
    const payNoCap = await fetch(`${ctx.baseUrl}/api/guest/pay-balance`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${guestSession.token}`,
      },
      body: JSON.stringify({ mode: 'FOLIO_BALANCE' }),
    });
    assert.equal(payNoCap.status, 403);

    const payCapToken = await solveServerAltcha();
    const payOk = await fetch(`${ctx.baseUrl}/api/guest/pay-balance`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${guestSession.token}`,
      },
      body: JSON.stringify({ mode: 'FOLIO_BALANCE', captchaToken: payCapToken }),
    });
    assert.equal(payOk.status, 200);

    // 7. Loyalty AuthKit start requires CAPTCHA token
    const loyNoCap = await fetch(`${ctx.baseUrl}/api/loyalty/auth/workos/start`);
    assert.equal(loyNoCap.status, 403);

    const loyCapToken = await solveServerAltcha();
    const loyOk = await fetch(`${ctx.baseUrl}/api/loyalty/auth/workos/start`, {
      headers: { 'x-captcha-token': loyCapToken },
    });
    assert.equal(loyOk.status, 200);

    // 8. Admin and Staff logins remain 100% EXEMPT from CAPTCHA
    const adminLoginRes = await fetch(`${ctx.baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'owner@hotel.test', password: 'MasterPassword123' }),
    });
    assert.equal(adminLoginRes.status, 200);

    const staffLoginRes = await fetch(`${ctx.baseUrl}/api/staff/auth/local-login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'desk@hotel.test', password: 'DeskPassword123' }),
    });
    assert.equal(staffLoginRes.status, 200);
  } finally {
    await ctx.close();
  }
});

test('WorkOS & OIDC Callbacks: Auto-generated Redirect URI, strict CSRF state enforcement, and signed HTTP-only loyalty_session cookie', async () => {
  // 1. Cookie signing & verification unit checks
  const signedCookie = signLoyaltySessionCookie('tok_loyalty_123');
  assert.equal(verifyLoyaltySessionCookie(signedCookie), 'tok_loyalty_123');
  assert.equal(verifyLoyaltySessionCookie(`${signedCookie}tamper`), null);
  assert.equal(verifyLoyaltySessionCookie(undefined), null);
  const parsedCookies = parseCookieHeader(`other=1; loyalty_session=${encodeURIComponent(signedCookie)}`);
  assert.equal(verifyLoyaltySessionCookie(parsedCookies.loyalty_session), 'tok_loyalty_123');

  const ctx = await startTestServer();
  try {
    const bootRes = await fetch(`${ctx.baseUrl}/api/auth/bootstrap`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: 'owner@hotel.test',
        fullName: 'Owner',
        password: 'MasterPassword123',
        hotelName: 'Grand Harbor Hotel',
      }),
    });
    assert.equal(bootRes.status, 201);
    const masterToken = ((await bootRes.json()) as { token: string }).token;

    // 2. Staff OIDC callback must reject missing/invalid CSRF state
    const badOidcCb = await fetch(`${ctx.baseUrl}/api/auth/staff/oidc/callback?code=evil_code&state=forged`, {
      redirect: 'manual',
    });
    assert.equal(badOidcCb.status, 302);
    const oidcLoc = badOidcCb.headers.get('location') ?? '';
    assert.match(oidcLoc, /^\/staff\?/);
    assert.match(oidcLoc, /error=invalid_state/);
    assert.ok(!oidcLoc.includes('evil_code'), 'Invalid state callback must not forward authorization code');

    // 3. Configure WorkOS with blank workosRedirectUri -> defaults to /api/auth/loyalty/workos/callback
    const saveWorkosRes = await fetch(`${ctx.baseUrl}/api/admin/settings/guest-auth`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${masterToken}`,
      },
      body: JSON.stringify({
        guestAuthMode: GuestAuthMode.CHECKIN_CODE_ONLY,
        workosClientId: 'client_test_redirect_123',
        workosApiKey: 'sk_test_mock_key_123',
        workosRedirectUri: '',
      }),
    });
    assert.equal(saveWorkosRes.status, 200);

    const saveLoyaltyRes = await fetch(`${ctx.baseUrl}/api/admin/loyalty`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${masterToken}`,
      },
      body: JSON.stringify({
        loyaltyEnabled: true,
        loyaltyPointsPerDollar: 10,
        loyaltyRedemptionCentsPerPoint: 1,
        tiers: [],
      }),
    });
    assert.equal(saveLoyaltyRes.status, 200);

    // 3b. Secret non-exposure audit: GET settings & public endpoints never return decrypted secrets
    const getSettingsRes = await fetch(`${ctx.baseUrl}/api/admin/settings`, {
      headers: { Authorization: `Bearer ${masterToken}` },
    });
    assert.equal(getSettingsRes.status, 200);
    const settingsText = await getSettingsRes.text();
    assert.ok(!settingsText.includes('sk_test_mock_key_123'), 'GET /api/admin/settings must never leak WorkOS API key');
    const brandingPublicText = await (await fetch(`${ctx.baseUrl}/api/guest/branding`)).text();
    assert.ok(!brandingPublicText.includes('sk_test_mock_key_123'), 'GET /api/guest/branding must never leak secrets');

    const startRes = await fetch(`${ctx.baseUrl}/api/loyalty/auth/workos/start`);
    assert.equal(startRes.status, 200);
    const { authorizationUrl } = (await startRes.json()) as { authorizationUrl: string };
    const authUrl = new URL(authorizationUrl);
    const expectedOrigin = (process.env.APP_URL?.trim() || ctx.baseUrl).replace(/\/+$/, '');
    assert.equal(
      authUrl.searchParams.get('redirect_uri'),
      `${expectedOrigin}/api/auth/loyalty/workos/callback`
    );
    assert.ok(authUrl.searchParams.get('state'), 'Authorization URL must include signed state');

    // 4. WorkOS callback must reject invalid CSRF state without issuing a cookie
    const badWorkosCb = await fetch(
      `${ctx.baseUrl}/api/auth/loyalty/workos/callback?code=mock_code&state=bad.state`,
      { redirect: 'manual' }
    );
    assert.equal(badWorkosCb.status, 302);
    const cbLoc = badWorkosCb.headers.get('location') ?? '';
    assert.match(cbLoc, /^\/loyalty\?authError=/);
    assert.equal(badWorkosCb.headers.get('set-cookie'), null);

    // 5. WorkOS POST exchange must reject empty/forged state
    const badExchange = await fetch(`${ctx.baseUrl}/api/loyalty/auth/workos/exchange`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code: 'mock_code', state: '' }),
    });
    assert.equal(badExchange.status, 400);

    // 6. Signed loyalty_session HTTP-only cookie authenticates /api/loyalty/me without Bearer token
    //    AND guest/loyalty tokens are strictly rejected from /api/staff/* and /api/admin/*
    const rawSessionToken = crypto.randomBytes(24).toString('hex');
    const hash = crypto.createHash('sha256').update(rawSessionToken).digest('hex');
    await ctx.repo.createGuestSession({
      tokenHash: hash,
      authMethod: 'WORKOS_AUTHKIT',
      guestEmail: 'member@hotel.test',
      guestName: 'Ada Member',
      reservationId: null,
      expiresAt: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
    });
    const cookieHeader = `loyalty_session=${encodeURIComponent(signLoyaltySessionCookie(rawSessionToken))}`;
    const meRes = await fetch(`${ctx.baseUrl}/api/loyalty/me`, {
      headers: { Cookie: cookieHeader },
    });
    assert.equal(meRes.status, 200);
    const meData = (await meRes.json()) as { guestEmail: string; guestName: string };
    assert.equal(meData.guestEmail, 'member@hotel.test');
    assert.equal(meData.guestName, 'Ada Member');

    const guestTryAdmin = await fetch(`${ctx.baseUrl}/api/admin/settings`, {
      headers: { Authorization: `Bearer ${rawSessionToken}` },
    });
    assert.equal(guestTryAdmin.status, 401);
    const guestTryDesk = await fetch(`${ctx.baseUrl}/api/desk/tape-chart`, {
      headers: { Authorization: `Bearer ${rawSessionToken}` },
    });
    assert.equal(guestTryDesk.status, 401);
  } finally {
    await ctx.close();
  }
});

test('Legal & Compliance: Defaults Disabled, RBAC, Unsafe URL Rejection, Hosted Text Docs, and Consent Enforcement', async () => {
  const ctx = await startTestServer();
  try {
    // 1. Fresh DB defaults: all 3 policies disabled, consentRequired=false, /legal/* 404
    const initPublic = await fetch(`${ctx.baseUrl}/api/public/legal-config`);
    assert.equal(initPublic.status, 200);
    const initPublicJson = (await initPublic.json()) as {
      consentRequired: boolean;
      terms: { enabled: boolean };
      privacy: { enabled: boolean };
      cookies: { enabled: boolean };
    };
    assert.equal(initPublicJson.consentRequired, false);
    assert.equal(initPublicJson.terms.enabled, false);
    assert.equal(initPublicJson.privacy.enabled, false);
    assert.equal(initPublicJson.cookies.enabled, false);

    assert.equal((await fetch(`${ctx.baseUrl}/api/public/legal/terms`)).status, 404);
    assert.equal((await fetch(`${ctx.baseUrl}/api/public/legal/privacy`)).status, 404);
    assert.equal((await fetch(`${ctx.baseUrl}/api/public/legal/cookies`)).status, 404);

    // 2. Bootstrap MASTER_ADMIN + create MANAGER, Room, Activity, Checked-In Stay, and Loyalty session
    const bootRes = await fetch(`${ctx.baseUrl}/api/auth/bootstrap`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: 'owner@hotel.test',
        fullName: 'Owner',
        password: 'MasterPassword123',
        hotelName: 'Harbor Inn',
      }),
    });
    assert.equal(bootRes.status, 201);
    const masterToken = ((await bootRes.json()) as { token: string }).token;

    await fetch(`${ctx.baseUrl}/api/admin/users`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${masterToken}`,
      },
      body: JSON.stringify({
        email: 'mgr@hotel.test',
        fullName: 'Ops Manager',
        password: 'ManagerPassword123',
        role: UserRole.MANAGER,
      }),
    });
    const mgrToken = (
      (await (
        await fetch(`${ctx.baseUrl}/api/auth/login`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email: 'mgr@hotel.test', password: 'ManagerPassword123' }),
        })
      ).json()) as { token: string }
    ).token;

    // Enable Loyalty + WorkOS for /loyalty start & link-stay checks
    await fetch(`${ctx.baseUrl}/api/admin/loyalty`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${masterToken}`,
      },
      body: JSON.stringify({
        loyaltyEnabled: true,
        loyaltyPointsPerDollar: 10,
        loyaltyRedemptionCentsPerPoint: 1,
        tiers: [],
      }),
    });
    await fetch(`${ctx.baseUrl}/api/admin/settings/guest-auth`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${masterToken}`,
      },
      body: JSON.stringify({
        guestAuthMode: GuestAuthMode.BOTH,
        workosClientId: 'client_workos_legal',
        workosApiKey: 'sk_test_workos_legal',
        workosRedirectUri: '',
      }),
    });

    const rt = await ctx.repo.createRoomType({
      name: 'Standard Queen',
      code: 'STDQ',
      description: 'Queen room',
      baseRateCents: 18000,
      maxOccupancy: 2,
    });
    const rm = await ctx.repo.createRoom({
      roomNumber: '105',
      floor: '1',
      roomTypeId: rt.id,
      housekeepingStatus: 'CLEAN' as never,
      notes: '',
    });
    const actCat = await ctx.repo.createActivityCategory('Dining');
    const act = await ctx.repo.createActivity({
      name: 'Breakfast Tray',
      category: actCat.name,
      description: 'Morning service',
      priceCents: 3500,
      durationMinutes: 45,
      maxCapacityPerSlot: 5,
      isActive: true,
      imageUrl: null,
    });
    const stay = await ctx.repo.createReservationTx(
      {
        roomId: rm.id,
        guestName: 'Nadia Cole',
        guestEmail: 'nadia@example.com',
        guestPhone: '',
        checkInDate: '2026-10-01',
        checkOutDate: '2026-10-03',
        adults: 1,
        children: 0,
        notes: '',
      },
      'owner@hotel.test'
    );
    const checkedIn = await ctx.repo.checkInReservationTx(
      stay.reservation.id,
      'owner@hotel.test'
    );
    const accessCode = checkedIn.reservation.accessCode!;

    // 3. When policies are DISABLED, guest flows succeed without legalConsentAccepted
    const noPolicyLogin = await fetch(`${ctx.baseUrl}/api/guest/auth/checkin-code`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ roomNumber: '105', accessCode }),
    });
    assert.equal(noPolicyLogin.status, 200);

    const noPolicyWorkosStart = await fetch(`${ctx.baseUrl}/api/loyalty/auth/workos/start`);
    assert.equal(noPolicyWorkosStart.status, 200);

    // 4. RBAC: MANAGER cannot modify legal settings (403)
    const mgrLegalPut = await fetch(`${ctx.baseUrl}/api/admin/settings/legal`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${mgrToken}`,
      },
      body: JSON.stringify({
        termsMode: LegalPolicyMode.HOSTED_TEXT,
        termsExternalUrl: '',
        termsContent: 'Unauthorized edit',
        privacyMode: LegalPolicyMode.DISABLED,
        privacyExternalUrl: '',
        privacyContent: '',
        cookiePolicyMode: LegalPolicyMode.DISABLED,
        cookiePolicyExternalUrl: '',
        cookiePolicyContent: '',
      }),
    });
    assert.equal(mgrLegalPut.status, 403);

    // 5. Validation rejects javascript: external URLs and empty HOSTED_TEXT
    const unsafeUrlPut = await fetch(`${ctx.baseUrl}/api/admin/settings/legal`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${masterToken}`,
      },
      body: JSON.stringify({
        termsMode: LegalPolicyMode.EXTERNAL_URL,
        termsExternalUrl: 'javascript:alert(1)',
        termsContent: '',
        privacyMode: LegalPolicyMode.DISABLED,
        privacyExternalUrl: '',
        privacyContent: '',
        cookiePolicyMode: LegalPolicyMode.DISABLED,
        cookiePolicyExternalUrl: '',
        cookiePolicyContent: '',
      }),
    });
    assert.equal(unsafeUrlPut.status, 400);

    // 6. Save HOSTED_TEXT for Terms & EXTERNAL_URL for Privacy (Cookies stays DISABLED)
    const legalSave = await fetch(`${ctx.baseUrl}/api/admin/settings/legal`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${masterToken}`,
      },
      body: JSON.stringify({
        termsMode: LegalPolicyMode.HOSTED_TEXT,
        termsExternalUrl: '',
        termsContent: '<script>alert(1)</script>\nAll quiet hours begin at 22:00.',
        privacyMode: LegalPolicyMode.EXTERNAL_URL,
        privacyExternalUrl: 'https://harbor.example/privacy',
        privacyContent: '',
        cookiePolicyMode: LegalPolicyMode.DISABLED,
        cookiePolicyExternalUrl: '',
        cookiePolicyContent: '',
      }),
    });
    assert.equal(legalSave.status, 200);

    const enabledCfgRes = await fetch(`${ctx.baseUrl}/api/public/legal-config`);
    assert.equal(enabledCfgRes.status, 200);
    const enabledCfg = (await enabledCfgRes.json()) as {
      consentRequired: boolean;
      terms: { enabled: boolean; mode: string; url: string };
      privacy: { enabled: boolean; mode: string; url: string };
      cookies: { enabled: boolean };
    };
    assert.equal(enabledCfg.consentRequired, true);
    assert.equal(enabledCfg.terms.enabled, true);
    assert.equal(enabledCfg.terms.url, '/legal/terms');
    assert.equal(enabledCfg.privacy.enabled, true);
    assert.equal(enabledCfg.privacy.url, 'https://harbor.example/privacy');
    assert.equal(enabledCfg.cookies.enabled, false);

    // Hosted endpoint serves plain text when HOSTED_TEXT, 404 when EXTERNAL_URL or DISABLED
    const hostedTermsRes = await fetch(`${ctx.baseUrl}/api/public/legal/terms`);
    assert.equal(hostedTermsRes.status, 200);
    const hostedTermsJson = (await hostedTermsRes.json()) as {
      title: string;
      content: string;
      hotelName: string;
      updatedAt: string;
    };
    assert.equal(hostedTermsJson.title, 'Terms of Service');
    assert.equal(hostedTermsJson.hotelName, 'Harbor Inn');
    assert.ok(hostedTermsJson.content.includes('<script>alert(1)</script>'));
    assert.ok(hostedTermsJson.updatedAt.length > 0);
    assert.equal((await fetch(`${ctx.baseUrl}/api/public/legal/privacy`)).status, 404);
    assert.equal((await fetch(`${ctx.baseUrl}/api/public/legal/cookies`)).status, 404);

    // 7. Backend enforces legalConsentAccepted across all Guest/Loyalty action routes
    const unconsentedLogin = await fetch(`${ctx.baseUrl}/api/guest/auth/checkin-code`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ roomNumber: '105', accessCode }),
    });
    assert.equal(unconsentedLogin.status, 400);

    const consentedLogin = await fetch(`${ctx.baseUrl}/api/guest/auth/checkin-code`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        roomNumber: '105',
        accessCode,
        legalConsentAccepted: true,
      }),
    });
    assert.equal(consentedLogin.status, 200);
    const guestSession = (await consentedLogin.json()) as { token: string };

    // Verify reservation recorded legalConsentAcceptedAt
    const stayAfterLogin = await ctx.repo.findReservationWithFolio(stay.reservation.id);
    assert.ok(stayAfterLogin?.reservation.legalConsentAcceptedAt);

    // Loyalty WorkOS start rejects without x-legal-consent: true, passes with it
    const unconsentedWorkos = await fetch(`${ctx.baseUrl}/api/loyalty/auth/workos/start`);
    assert.equal(unconsentedWorkos.status, 400);
    const consentedWorkos = await fetch(`${ctx.baseUrl}/api/loyalty/auth/workos/start`, {
      headers: { 'x-legal-consent': 'true' },
    });
    assert.equal(consentedWorkos.status, 200);

    // Loyalty Link Stay rejects without legalConsentAccepted, passes with it
    const rawLoyTok = crypto.randomBytes(24).toString('hex');
    await ctx.repo.createGuestSession({
      tokenHash: crypto.createHash('sha256').update(rawLoyTok).digest('hex'),
      authMethod: 'WORKOS_AUTHKIT',
      guestEmail: 'nadia@example.com',
      guestName: 'Nadia Cole',
      reservationId: null,
      expiresAt: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
    });
    const unconsentedLink = await fetch(`${ctx.baseUrl}/api/loyalty/link-stay`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${rawLoyTok}`,
      },
      body: JSON.stringify({ lastName: 'Cole', accessCode }),
    });
    assert.equal(unconsentedLink.status, 400);

    const consentedLink = await fetch(`${ctx.baseUrl}/api/loyalty/link-stay`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${rawLoyTok}`,
      },
      body: JSON.stringify({
        lastName: 'Cole',
        accessCode,
        legalConsentAccepted: true,
      }),
    });
    assert.equal(consentedLink.status, 200);

    // Activity Booking rejects without legalConsentAccepted, passes with it & stamps booking
    const unconsentedAct = await fetch(`${ctx.baseUrl}/api/guest/activities/book`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${guestSession.token}`,
      },
      body: JSON.stringify({
        activityId: act.id,
        slotDate: '2026-10-02',
        slotTime: '09:00',
        quantity: 1,
        payNowOnline: false,
      }),
    });
    assert.equal(unconsentedAct.status, 400);

    const consentedAct = await fetch(`${ctx.baseUrl}/api/guest/activities/book`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${guestSession.token}`,
      },
      body: JSON.stringify({
        activityId: act.id,
        slotDate: '2026-10-02',
        slotTime: '09:00',
        quantity: 1,
        payNowOnline: false,
        legalConsentAccepted: true,
      }),
    });
    assert.equal(consentedAct.status, 201);
    const consentedActJson = (await consentedAct.json()) as {
      booking: { legalConsentAcceptedAt: string | null };
    };
    assert.ok(consentedActJson.booking.legalConsentAcceptedAt);

    // Guest Pay Balance rejects without legalConsentAccepted, passes with it
    const unconsentedPay = await fetch(`${ctx.baseUrl}/api/guest/pay-balance`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${guestSession.token}`,
      },
      body: JSON.stringify({ mode: 'FOLIO_BALANCE' }),
    });
    assert.equal(unconsentedPay.status, 400);

    const consentedPay = await fetch(`${ctx.baseUrl}/api/guest/pay-balance`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${guestSession.token}`,
      },
      body: JSON.stringify({
        mode: 'FOLIO_BALANCE',
        legalConsentAccepted: true,
      }),
    });
    assert.equal(consentedPay.status, 200);

    // 8. AuditLog recorded LEGAL_CONSENT_ACCEPTED entries
    const auditConsentRes = await fetch(
      `${ctx.baseUrl}/api/admin/audit-logs?action=LEGAL_CONSENT_ACCEPTED`,
      { headers: { Authorization: `Bearer ${masterToken}` } }
    );
    assert.equal(auditConsentRes.status, 200);
    const auditConsentJson = (await auditConsentRes.json()) as {
      logs: Array<{ action: string }>;
    };
    assert.ok(auditConsentJson.logs.length >= 4);
  } finally {
    await ctx.close();
  }
});

test('Public Online Room Booking (/book): Dynamic Yield Pricing, CAPTCHA & Legal Consent, Counter vs Stripe Webhook Hold Promotion, Privacy, and Admin Disable Toggle', async () => {
  const ctx = await startTestServer();
  try {
    const dayMs = 24 * 60 * 60 * 1000;
    const checkInDate = new Date(Date.now() + 14 * dayMs).toISOString().slice(0, 10);
    const checkOutDate = new Date(Date.now() + 16 * dayMs).toISOString().slice(0, 10);

    // 1. Bootstrap MASTER_ADMIN + create Room Type ($100/nt) + 2 Rooms + Seasonal +20% Modifier
    const bootRes = await fetch(`${ctx.baseUrl}/api/auth/bootstrap`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: 'owner@hotel.test',
        fullName: 'Owner',
        password: 'MasterPassword123',
        hotelName: 'Seaside Lodge',
      }),
    });
    assert.equal(bootRes.status, 201);
    const masterToken = ((await bootRes.json()) as { token: string }).token;

    const rt = await ctx.repo.createRoomType({
      name: 'Ocean Balcony Suite',
      code: 'OBS',
      description: 'Private balcony suite',
      baseRateCents: 10000,
      maxOccupancy: 3,
    });
    const r1 = await ctx.repo.createRoom({
      roomNumber: '301',
      floor: '3',
      roomTypeId: rt.id,
      housekeepingStatus: 'CLEAN' as never,
      notes: '',
    });
    await ctx.repo.createRoom({
      roomNumber: '302',
      floor: '3',
      roomTypeId: rt.id,
      housekeepingStatus: 'CLEAN' as never,
      notes: '',
    });

    await ctx.repo.createPriceModifier({
      name: 'Peak Demand +20%',
      isActive: true,
      priority: 1,
      stackMode: ModifierStackMode.STACKABLE,
      percentageBps: 2000,
      targetScope: ModifierTargetScope.ROOM_TYPE,
      targetRoomTypeId: rt.id,
      targetFloor: null,
      targetRoomId: null,
      conditionType: ModifierConditionType.SEASONAL,
      startDate: checkInDate,
      endDate: checkOutDate,
      daysOfWeek: [],
      evaluationScope: null,
      thresholdOperator: null,
      thresholdValue: null,
    });

    // Enable Terms Policy + ALTCHA on onlineRoomSearch and onlineRoomBooking
    await fetch(`${ctx.baseUrl}/api/admin/settings/legal`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${masterToken}`,
      },
      body: JSON.stringify({
        termsMode: LegalPolicyMode.HOSTED_TEXT,
        termsExternalUrl: '',
        termsContent: 'Check-in after 15:00.',
        privacyMode: LegalPolicyMode.DISABLED,
        privacyExternalUrl: '',
        privacyContent: '',
        cookiePolicyMode: LegalPolicyMode.DISABLED,
        cookiePolicyExternalUrl: '',
        cookiePolicyContent: '',
      }),
    });

    await fetch(`${ctx.baseUrl}/api/admin/settings/captcha`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${masterToken}`,
      },
      body: JSON.stringify({
        captchaProvider: CaptchaProvider.ALTCHA,
        captchaSiteKey: '',
        captchaRecaptchaMinScore: 0.5,
        captchaActions: {
          guestStayLogin: false,
          loyaltyStayLink: false,
          activityBooking: false,
          guestPayment: false,
          onlineRoomBooking: true,
          onlineRoomSearch: true,
        },
      }),
    });

    async function solveServerAltcha(): Promise<string> {
      const chRes = await fetch(`${ctx.baseUrl}/api/public/captcha/altcha-challenge`);
      assert.equal(chRes.status, 200);
      const challenge = (await chRes.json()) as Challenge;
      const solution = await solveChallenge({ challenge, deriveKey: shaDeriveKey });
      assert.ok(solution);
      return Buffer.from(JSON.stringify({ challenge, solution }), 'utf8').toString('base64');
    }

    // 2. Availability search requires onlineRoomSearch CAPTCHA and omits internal room numbers
    const searchNoCap = await fetch(`${ctx.baseUrl}/api/public/book/availability`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ checkInDate, checkOutDate, adults: 2, children: 0 }),
    });
    assert.equal(searchNoCap.status, 403);

    const searchRes = await fetch(`${ctx.baseUrl}/api/public/book/availability`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        checkInDate,
        checkOutDate,
        adults: 2,
        children: 0,
        captchaToken: await solveServerAltcha(),
      }),
    });
    assert.equal(searchRes.status, 200);
    const searchRaw = await searchRes.text();
    assert.ok(!searchRaw.includes('301') && !searchRaw.includes('302'), 'Availability must never leak room numbers');
    assert.ok(!searchRaw.includes(r1.id), 'Availability must never leak internal room IDs');
    const searchData = JSON.parse(searchRaw) as {
      roomTypes: Array<{
        roomTypeId: string;
        availableCount: number;
        roomSubtotalCents: number;
        taxCents: number;
        totalWithTaxCents: number;
      }>;
    };
    assert.equal(searchData.roomTypes.length, 1);
    assert.equal(searchData.roomTypes[0].availableCount, 2);
    // 2 nights * ($100 + 20% = $120) = $240 (24000) + 12% tax (2880) = 26880
    assert.equal(searchData.roomTypes[0].roomSubtotalCents, 24000);
    assert.equal(searchData.roomTypes[0].taxCents, 2880);
    assert.equal(searchData.roomTypes[0].totalWithTaxCents, 26880);

    // 3. Booking requires onlineRoomBooking CAPTCHA (403) and legalConsentAccepted (400)
    const bookNoCap = await fetch(`${ctx.baseUrl}/api/public/book`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        roomTypeId: rt.id,
        checkInDate,
        checkOutDate,
        adults: 2,
        children: 0,
        guestName: 'Clara Guest',
        guestEmail: 'clara@example.com',
        legalConsentAccepted: true,
      }),
    });
    assert.equal(bookNoCap.status, 403);

    const bookNoConsent = await fetch(`${ctx.baseUrl}/api/public/book`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        roomTypeId: rt.id,
        checkInDate,
        checkOutDate,
        adults: 2,
        children: 0,
        guestName: 'Clara Guest',
        guestEmail: 'clara@example.com',
        captchaToken: await solveServerAltcha(),
      }),
    });
    assert.equal(bookNoConsent.status, 400);

    // 4. With no gateway configured, valid booking routes to CONFIRMED_COUNTER, hides roomNumber/accessCode
    const bookOkRes = await fetch(`${ctx.baseUrl}/api/public/book`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        roomTypeId: rt.id,
        checkInDate,
        checkOutDate,
        adults: 2,
        children: 0,
        guestName: 'Clara Guest',
        guestEmail: 'clara@example.com',
        guestPhone: '+1 555 2345',
        legalConsentAccepted: true,
        captchaToken: await solveServerAltcha(),
      }),
    });
    assert.equal(bookOkRes.status, 201);
    const bookOkRaw = await bookOkRes.text();
    assert.ok(!bookOkRaw.includes('roomNumber'));
    assert.ok(!bookOkRaw.includes('accessCode'));
    const bookOk = JSON.parse(bookOkRaw) as {
      routing: string;
      booking: { confirmationCode: string; status: string; totalWithTaxCents: number };
    };
    assert.equal(bookOk.routing, 'CONFIRMED_COUNTER');
    assert.equal(bookOk.booking.status, 'CONFIRMED');
    assert.equal(bookOk.booking.totalWithTaxCents, 26880);

    // Verify stored reservation has legalConsentAcceptedAt and null accessCode before front-desk check-in
    const storedCounterStay = await ctx.repo.findReservationByConfirmationCode(
      bookOk.booking.confirmationCode
    );
    assert.ok(storedCounterStay);
    assert.equal(storedCounterStay.reservation.accessCode, null);
    assert.ok(storedCounterStay.reservation.legalConsentAcceptedAt);

    // Status lookup returns sanitized reservation summary without roomNumber or accessCode
    const statusRes = await fetch(
      `${ctx.baseUrl}/api/public/book/status?ref=${encodeURIComponent(bookOk.booking.confirmationCode)}`
    );
    assert.equal(statusRes.status, 200);
    const statusRaw = await statusRes.text();
    assert.ok(!statusRaw.includes('roomNumber'));
    assert.ok(!statusRaw.includes('accessCode'));

    // 5. Simulate PENDING_PAYMENT 20-minute hold + Stripe webhook promotion -> CONFIRMED
    const { stay: holdStay } = await ctx.repo.createPublicBookingTx({
      input: {
        roomTypeId: rt.id,
        checkInDate,
        checkOutDate,
        adults: 2,
        children: 0,
        guestName: 'Online Payer',
        guestEmail: 'payer@example.com',
        guestPhone: '',
        notes: '',
      },
      holdExpiresAtIso: new Date(Date.now() + 20 * 60 * 1000).toISOString(),
      legalConsentAcceptedAt: new Date().toISOString(),
    });
    assert.equal(holdStay.reservation.status, 'PENDING_PAYMENT');
    assert.equal(holdStay.reservation.accessCode, null);

    await fetch(`${ctx.baseUrl}/api/admin/settings/payments`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${masterToken}`,
      },
      body: JSON.stringify({
        paymentProvider: PaymentGatewayProvider.STRIPE,
        onlinePaymentLimitCents: 50000,
        onlinePaymentLimitScope: OnlinePaymentLimitScope.PER_TRANSACTION,
        stripePublishableKey: 'pk_test_123',
        stripeSecretKey: 'sk_test_dummy',
        stripeWebhookSecret: 'whsec_book_test_123',
        airwallexEnvironment: AirwallexEnvironment.SANDBOX,
        airwallexClientId: '',
      }),
    });

    await ctx.repo.createPaymentAttempt({
      id: 'att-book-hold-1',
      provider: PaymentGatewayProvider.STRIPE,
      providerSessionId: 'cs_book_hold_1',
      requestId: crypto.randomUUID(),
      reservationId: holdStay.reservation.id,
      amountCents: 26880,
      currency: 'USD',
      description: 'Online Booking Hold',
    });

    const stripe = new Stripe('sk_test_dummy');
    const webhookBody = JSON.stringify({
      id: 'evt_book_hold_1',
      object: 'event',
      type: 'checkout.session.completed',
      data: { object: { id: 'cs_book_hold_1', payment_status: 'paid' } },
    });
    const sig = stripe.webhooks.generateTestHeaderString({
      payload: webhookBody,
      secret: 'whsec_book_test_123',
    });
    const whRes = await fetch(`${ctx.baseUrl}/api/webhooks/stripe`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'stripe-signature': sig,
      },
      body: webhookBody,
    });
    assert.equal(whRes.status, 200);

    const promoted = await ctx.repo.findReservationWithFolio(holdStay.reservation.id);
    assert.equal(promoted?.reservation.status, 'CONFIRMED');
    assert.equal(promoted?.reservation.paymentExpiresAt ?? null, null);
    assert.equal(promoted?.reservation.accessCode, null);
    assert.equal(promoted?.summary.balanceDueCents, 0);

    // 6. Disabling publicBookingEnabled hides /api/public/book* with 404
    const disableRes = await fetch(`${ctx.baseUrl}/api/admin/settings/branding`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${masterToken}`,
      },
      body: JSON.stringify({
        hotelName: 'Seaside Lodge',
        hotelTagline: '',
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
        taxRateBasisPoints: 1200,
        loyaltyEnabled: false,
        loyaltyPointsPerDollar: 10,
        publicBookingEnabled: false,
      }),
    });
    assert.equal(disableRes.status, 200);

    const disabledBrandRes = await fetch(`${ctx.baseUrl}/api/guest/branding`);
    const disabledBrand = (await disabledBrandRes.json()) as { publicBookingEnabled: boolean };
    assert.equal(disabledBrand.publicBookingEnabled, false);

    const disabledAvailRes = await fetch(`${ctx.baseUrl}/api/public/book/availability`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ checkInDate, checkOutDate, adults: 2, children: 0 }),
    });
    assert.equal(disabledAvailRes.status, 404);
    assert.equal(
      (await fetch(`${ctx.baseUrl}/api/public/book/status?ref=${bookOk.booking.confirmationCode}`))
        .status,
      404
    );
  } finally {
    await ctx.close();
  }
});

test('Audit Log 30-Day Retention RBAC: MASTER_ADMIN Only, Denies ADMIN & MANAGER (403), Preserves AUDIT_LOG_PURGE Permanently', async () => {
  const ctx = await startTestServer();
  try {
    const bootRes = await fetch(`${ctx.baseUrl}/api/auth/bootstrap`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: 'owner@hotel.test',
        fullName: 'Owner',
        password: 'MasterPassword123',
        hotelName: 'Audit Test Inn',
      }),
    });
    assert.equal(bootRes.status, 201);
    const masterToken = ((await bootRes.json()) as { token: string }).token;

    await fetch(`${ctx.baseUrl}/api/admin/users`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${masterToken}`,
      },
      body: JSON.stringify({
        email: 'admin@hotel.test',
        fullName: 'Regular Admin',
        password: 'AdminPassword123',
        role: UserRole.ADMIN,
      }),
    });
    await fetch(`${ctx.baseUrl}/api/admin/users`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${masterToken}`,
      },
      body: JSON.stringify({
        email: 'manager@hotel.test',
        fullName: 'Ops Manager',
        password: 'ManagerPassword123',
        role: UserRole.MANAGER,
      }),
    });

    const adminToken = (
      (await (
        await fetch(`${ctx.baseUrl}/api/auth/login`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email: 'admin@hotel.test', password: 'AdminPassword123' }),
        })
      ).json()) as { token: string }
    ).token;

    const mgrToken = (
      (await (
        await fetch(`${ctx.baseUrl}/api/auth/login`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email: 'manager@hotel.test', password: 'ManagerPassword123' }),
        })
      ).json()) as { token: string }
    ).token;

    // 1. Both ADMIN and MANAGER must be blocked with 403 on GET, PUT, and POST retention endpoints
    for (const token of [adminToken, mgrToken]) {
      assert.equal(
        (
          await fetch(`${ctx.baseUrl}/api/admin/audit-logs/retention`, {
            headers: { Authorization: `Bearer ${token}` },
          })
        ).status,
        403
      );
      assert.equal(
        (
          await fetch(`${ctx.baseUrl}/api/admin/audit-logs/retention`, {
            method: 'PUT',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${token}`,
            },
            body: JSON.stringify({ auditAutoClearEnabled: true }),
          })
        ).status,
        403
      );
      assert.equal(
        (
          await fetch(`${ctx.baseUrl}/api/admin/audit-logs/purge`, {
            method: 'POST',
            headers: { Authorization: `Bearer ${token}` },
          })
        ).status,
        403
      );
    }

    // Verify RBAC_DENIED was logged for these attempts
    const deniedLogsRes = await fetch(
      `${ctx.baseUrl}/api/admin/audit-logs?action=RBAC_DENIED`,
      { headers: { Authorization: `Bearer ${masterToken}` } }
    );
    const deniedLogs = (await deniedLogsRes.json()) as { logs: Array<{ action: string }> };
    assert.ok(deniedLogs.logs.length >= 6);

    // 2. MASTER_ADMIN enables auto-clear and inserts old (>30d) non-purge + old AUDIT_LOG_PURGE rows
    const enableRes = await fetch(`${ctx.baseUrl}/api/admin/audit-logs/retention`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${masterToken}`,
      },
      body: JSON.stringify({ auditAutoClearEnabled: true }),
    });
    assert.equal(enableRes.status, 200);
    const enabledJson = (await enableRes.json()) as { auditAutoClearEnabled: boolean };
    assert.equal(enabledJson.auditAutoClearEnabled, true);

    const fortyDaysAgo = new Date(Date.now() - 40 * 24 * 60 * 60 * 1000).toISOString();
    await ctx.executor.execute(
      `INSERT INTO audit_logs (id, actor_email, actor_role, action, target, details, created_at)
       VALUES (?, 'oldstaff@hotel.test', 'ADMIN', 'STALE_SETTINGS_EDIT', 'old', 'Older than 30 days', ?),
              (?, 'owner@hotel.test', 'MASTER_ADMIN', 'AUDIT_LOG_PURGE', 'audit_logs', 'Prior permanent purge record', ?)`,
      ['stale-log-40d', fortyDaysAgo, 'old-purge-40d', fortyDaysAgo]
    );

    // 3. MASTER_ADMIN triggers manual purge -> deletes stale non-purge log, preserves both AUDIT_LOG_PURGE records
    const purgeRes = await fetch(`${ctx.baseUrl}/api/admin/audit-logs/purge`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${masterToken}` },
    });
    assert.equal(purgeRes.status, 200);
    const purgeJson = (await purgeRes.json()) as {
      result: { deletedCount: number; permanentLogId: string; lastAuditCleanupAt: string };
      retention: { lastAuditCleanupAt: string };
    };
    assert.equal(purgeJson.result.deletedCount, 1);
    assert.ok(purgeJson.retention.lastAuditCleanupAt.length > 0);

    const allRemainingRes = await fetch(`${ctx.baseUrl}/api/admin/audit-logs?limit=200`, {
      headers: { Authorization: `Bearer ${masterToken}` },
    });
    const allRemaining = (await allRemainingRes.json()) as {
      logs: Array<{ id: string; action: string }>;
    };
    assert.equal(
      allRemaining.logs.some((l) => l.id === 'stale-log-40d'),
      false,
      'Logs older than 30 days must be removed'
    );
    assert.equal(
      allRemaining.logs.some((l) => l.id === 'old-purge-40d'),
      true,
      'Old AUDIT_LOG_PURGE records must remain forever'
    );
    assert.equal(
      allRemaining.logs.some((l) => l.id === purgeJson.result.permanentLogId),
      true,
      'New AUDIT_LOG_PURGE entry must be recorded'
    );
  } finally {
    await ctx.close();
  }
});

test('Security Hardening: rate-limits Guest Check-In Code and Staff Local Login and rejects spoofed image uploads', async () => {
  const ctx = await startTestServer();
  try {
    const bootRes = await fetch(`${ctx.baseUrl}/api/auth/bootstrap`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: 'owner@hotel.test',
        fullName: 'Owner',
        password: 'MasterPassword123',
        hotelName: 'Security Test Property',
      }),
    });
    assert.equal(bootRes.status, 201);
    const masterToken = ((await bootRes.json()) as { token: string }).token;

    // Enable local staff login for rate-limit check
    await fetch(`${ctx.baseUrl}/api/admin/settings/oidc`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${masterToken}`,
      },
      body: JSON.stringify({
        oidcEnabled: false,
        oidcIssuerUrl: '',
        oidcClientId: '',
        oidcRedirectUri: '',
        oidcAccessPolicy: 'ALLOWED_DOMAINS',
        oidcAllowedDomains: '',
        oidcDefaultRole: UserRole.FRONT_DESK,
        allowLocalStaffLogin: true,
      }),
    });

    // 1. Upload spoofing check: HTML payload labeled image/png must be rejected with 400
    const spoofForm = new FormData();
    spoofForm.append(
      'logo',
      new Blob(['<!DOCTYPE html><script>alert(1)</script>'], { type: 'image/png' }),
      'evil.png'
    );
    const badUploadRes = await fetch(`${ctx.baseUrl}/api/admin/settings/logo`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${masterToken}` },
      body: spoofForm,
    });
    assert.equal(badUploadRes.status, 400);

    // Valid PNG magic bytes upload succeeds and serves with CSP sandbox headers
    const pngBytes = new Uint8Array([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d,
    ]);
    const validForm = new FormData();
    validForm.append('logo', new Blob([pngBytes], { type: 'image/png' }), 'logo.png');
    const okUploadRes = await fetch(`${ctx.baseUrl}/api/admin/settings/logo`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${masterToken}` },
      body: validForm,
    });
    assert.equal(okUploadRes.status, 200);
    const okUploadJson = (await okUploadRes.json()) as { logoUrl: string };
    const fetchImg = await fetch(`${ctx.baseUrl}${okUploadJson.logoUrl}`);
    assert.equal(fetchImg.status, 200);
    assert.ok(fetchImg.headers.get('content-security-policy')?.includes('sandbox'));

    // 2. Guest Check-In Code rate limit triggers 429 after 10 failures
    for (let i = 0; i < 10; i += 1) {
      const failGuest = await fetch(`${ctx.baseUrl}/api/guest/auth/checkin-code`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ roomNumber: '999', accessCode: 'WRONG1' }),
      });
      assert.equal(failGuest.status, 401);
    }
    const throttledGuest = await fetch(`${ctx.baseUrl}/api/guest/auth/checkin-code`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ roomNumber: '999', accessCode: 'WRONG1' }),
    });
    assert.equal(throttledGuest.status, 429);
    assert.ok(Number(throttledGuest.headers.get('retry-after')) >= 1);

    // 3. Staff Local Login rate limit triggers 429 after 10 failures
    for (let i = 0; i < 10; i += 1) {
      const failStaff = await fetch(`${ctx.baseUrl}/api/staff/auth/local-login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: 'owner@hotel.test', password: 'BadPassword999' }),
      });
      assert.equal(failStaff.status, 401);
    }
    const throttledStaff = await fetch(`${ctx.baseUrl}/api/staff/auth/local-login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'owner@hotel.test', password: 'BadPassword999' }),
    });
    assert.equal(throttledStaff.status, 429);
    assert.ok(Number(throttledStaff.headers.get('retry-after')) >= 1);
  } finally {
    await ctx.close();
  }
});

test('Cap (trycap.dev) HTTP Integration: Embedded challenge/redeem/WASM, Standalone secret masking & route gates', async () => {
  const ctx = await startTestServer();
  try {
    const bootRes = await fetch(`${ctx.baseUrl}/api/auth/bootstrap`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: 'owner@hotel.test',
        fullName: 'Owner',
        password: 'MasterPassword123',
        hotelName: 'Cap Test Hotel',
      }),
    });
    assert.equal(bootRes.status, 201);
    const masterToken = ((await bootRes.json()) as { token: string }).token;

    // 1. Before enabling CAP_EMBEDDED, /cap/challenge and /cap/redeem return 403
    const disabledCh = await fetch(`${ctx.baseUrl}/api/public/captcha/cap/challenge`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{}',
    });
    assert.equal(disabledCh.status, 403);

    // 2. WASM asset route serves valid application/wasm binary starting with \0asm
    const wasmRes = await fetch(`${ctx.baseUrl}/api/public/captcha/cap/hashwx.wasm`);
    assert.equal(wasmRes.status, 200);
    assert.equal(wasmRes.headers.get('content-type'), 'application/wasm');
    const wasmBytes = new Uint8Array(await wasmRes.arrayBuffer());
    assert.ok(wasmBytes.byteLength > 10000);
    assert.deepEqual(Array.from(wasmBytes.slice(0, 4)), [0x00, 0x61, 0x73, 0x6d]);

    // 3. Admin enables CAP_EMBEDDED with zero external keys
    const saveCapRes = await fetch(`${ctx.baseUrl}/api/admin/settings/captcha`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${masterToken}`,
      },
      body: JSON.stringify({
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
      }),
    });
    assert.equal(saveCapRes.status, 200);

    const pubCfgRes = await fetch(
      `${ctx.baseUrl}/api/public/captcha/config?action=guestStayLogin`
    );
    assert.equal(pubCfgRes.status, 200);
    const pubCfg = (await pubCfgRes.json()) as {
      required: boolean;
      provider: string;
      capEndpoint: string;
    };
    assert.equal(pubCfg.required, true);
    assert.equal(pubCfg.provider, CaptchaProvider.CAP_EMBEDDED);
    assert.equal(pubCfg.capEndpoint, '/api/public/captcha/cap/');

    // 4. POST /api/public/captcha/cap/challenge issues format-2 challenge
    const chRes = await fetch(`${ctx.baseUrl}/api/public/captcha/cap/challenge`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{}',
    });
    assert.equal(chRes.status, 200);
    const chJson = (await chRes.json()) as {
      token: string;
      format: number;
      challenges: Array<{ protocol: string }>;
    };
    assert.equal(chJson.format, 2);
    assert.ok(chJson.token.length > 20);
    assert.ok(chJson.challenges.some((c) => c.protocol === 'hashwx'));

    // 5. Invalid redeem payload is rejected cleanly without returning a token
    const badRedeem = await fetch(`${ctx.baseUrl}/api/public/captcha/cap/redeem`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token: chJson.token, solutions: [] }),
    });
    assert.equal(badRedeem.status, 400);
    const badRedeemJson = (await badRedeem.json()) as { success: boolean };
    assert.equal(badRedeemJson.success, false);

    // 6. Save CAP_STANDALONE and verify secret is encrypted and never exposed on GET
    const standaloneSave = await fetch(`${ctx.baseUrl}/api/admin/settings/captcha`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${masterToken}`,
      },
      body: JSON.stringify({
        captchaProvider: CaptchaProvider.CAP_STANDALONE,
        captchaSiteKey: 'cap_site_public_01',
        captchaSecretKey: 'cap_secret_private_999',
        captchaCapEndpoint: 'https://cap.hotel.example/cap_site_public_01',
        captchaRecaptchaMinScore: 0.5,
        captchaActions: {
          guestStayLogin: true,
          loyaltyStayLink: false,
          activityBooking: false,
          guestPayment: false,
          onlineRoomBooking: false,
          onlineRoomSearch: false,
        },
      }),
    });
    assert.equal(standaloneSave.status, 200);

    const adminSettingsText = await (
      await fetch(`${ctx.baseUrl}/api/admin/settings`, {
        headers: { Authorization: `Bearer ${masterToken}` },
      })
    ).text();
    assert.ok(!adminSettingsText.includes('cap_secret_private_999'));
    assert.ok(adminSettingsText.includes('https://cap.hotel.example/cap_site_public_01'));
  } finally {
    await ctx.close();
  }
});





