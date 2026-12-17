import express, { type NextFunction, type Request, type Response } from 'express';
import bcrypt from 'bcryptjs';
import multer from 'multer';
import nodemailer from 'nodemailer';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import {
  calculateTaxCents,
  countNights,
  evaluatePaymentThreshold,
  getLoyaltyTierName,
  matchLoyaltyTier,
  sumOnlinePaymentsCents,
} from '../shared/money.ts';
import { calculateStayPricing } from '../shared/pricing.ts';
import {
  canAccessAuditLogs,
  canAccessDesk,
  canAccessStaffManagement,
  canAccessSystemSettings,
  canHardDeleteOperational,
  canManageOperations,
  canManageTargetUser,
  canModifyFolioBilling,
  canMutatePricingModifiers,
  canOverrideRoomRates,
  getCreatableRoles,
} from '../shared/rbac.ts';
import {
  CaptchaProvider,
  HousekeepingStatus,
  LegalPolicyMode,
  PaymentGatewayProvider,
  PaymentMethod,
  ReservationStatus,
  UserRole,
  type CaptchaActionKey,
  type GuestPortalBranding,
  type GuestSessionInfo,
  type HostedLegalDocument,
  type HotelSettingsPublic,
  type HotelSettingsRecord,
  type LegalPolicyKey,
  type LoyaltyConfig,
  type LoyaltySessionInfo,
  type PublicBookingConfirmation,
  type PublicBookingResponse,
  type PublicLegalConfig,
  type RoomRecord,
  type SystemStatus,
  type UserPublic,
  type UserRecord,
} from '../shared/types.ts';
import {
  activityCategorySchema,
  activitySchema,
  addCounterPaymentSchema,
  addFolioActivitySchema,
  changePasswordSchema,
  commitBulkRoomsSchema,
  createMaintenanceIssueSchema,
  createReservationSchema,
  createUserSchema,
  deskPricingQuoteSchema,
  firstRunBootstrapSchema,
  guestBookActivitySchema,
  guestCheckInCodeLoginSchema,
  guestCheckoutPaySchema,
  guestLinkStaySchema,
  loginSchema,
  moveRoomSchema,
  oidcWhitelistEntrySchema,
  priceModifierSchema,
  publicBookingAvailabilitySchema,
  publicCreateBookingSchema,
  redeemLoyaltySchema,
  roomSchema,
  roomTypeSchema,
  simulatePricingSchema,
  smtpTestEmailSchema,
  testCaptchaSchema,
  updateAuditRetentionSchema,
  updateBrandingSettingsSchema,
  updateCaptchaSettingsSchema,
  updateGuestAuthSettingsSchema,
  updateHousekeepingSchema,
  updateLegalSettingsSchema,
  updateLoyaltySettingsSchema,
  updateMaintenanceStatusSchema,
  updateOidcSettingsSchema,
  updatePaymentSettingsSchema,
  updateSmtpSettingsSchema,
  updateUserRoleSchema,
  voidOrCreditSchema,
} from '../shared/validation.ts';
import { runAuditRetentionPurge } from './audit-retention.ts';
import {
  generateSessionToken,
  hashSessionToken,
  type CryptoService,
} from './crypto.ts';
import {
  type GuestSessionRecord,
  type IPmsRepository,
  type UpdateCaptchaPersistence,
  type UpdateGuestAuthPersistence,
  type UpdateOidcPersistence,
  type UpdatePaymentPersistence,
  type UpdateSmtpPersistence,
} from './db/interface.ts';
import { DomainConflictError } from './db/sql-repository.ts';
import type { BootstrapState } from './bootstrap.ts';
import {
  createEmbeddedCapChallenge,
  createSelfHostedAltchaChallenge,
  getOrCreateAltchaHmacKey,
  getOrCreateCapHmacKey,
  getPublicCaptchaConfigForAction,
  isValidCaptchaAction,
  redeemEmbeddedCapChallenge,
  verifyCaptchaToken,
} from './captcha.ts';
import {
  sendActivityBookingEmail,
  sendBookingConfirmationEmail,
  sendCheckoutInvoiceEmail,
} from './email.ts';
import {
  generateSampleRoomsCsv,
  generateSampleRoomsXlsx,
  parseAndValidateBulkRooms,
} from './importer.ts';
import {
  createHostedCheckoutSession,
  verifyAirwallexWebhook,
  verifyStripeWebhook,
} from './payments.ts';
import { generateCheckInReceiptPdf, generateFinalTaxInvoicePdf } from './pdf.ts';
import { AuthRateLimiter } from './rate-limit.ts';
import {
  detectImageSignatureExtension,
  getAllowedLogoExtension,
  resolveSafeUploadPath,
} from './uploads.ts';
import {
  authenticateWorkosCode,
  buildWorkosAuthKitUrl,
  parseCookieHeader,
  signLoyaltySessionCookie,
  testWorkosConnection,
  verifyLoyaltySessionCookie,
  verifyWorkosState,
} from './workos.ts';
import {
  buildOidcAuthorizeUrl,
  exchangeOidcCodeForUser,
  verifyAndDecodeOidcState,
} from './oidc.ts';

const BCRYPT_COST = 12;
const SESSION_TTL_MS = 24 * 60 * 60 * 1000;
const GUEST_SESSION_TTL_MS = 12 * 60 * 60 * 1000;
const LOYALTY_COOKIE_NAME = 'loyalty_session';
const ACTIVITY_SLOT_TIMES = ['09:00', '11:00', '14:00', '16:00', '18:00'];

function isHttpsRequest(req: Request): boolean {
  const forwarded = req.header('x-forwarded-proto')?.split(',')[0]?.trim().toLowerCase();
  return req.secure || forwarded === 'https';
}

function setLoyaltySessionCookie(req: Request, res: Response, rawToken: string) {
  const signed = signLoyaltySessionCookie(rawToken);
  const maxAgeSec = Math.floor(GUEST_SESSION_TTL_MS / 1000);
  const https = isHttpsRequest(req);
  const isProd = process.env.NODE_ENV === 'production';
  const parts = [
    `${LOYALTY_COOKIE_NAME}=${encodeURIComponent(signed)}`,
    'Path=/',
    'HttpOnly',
    `Max-Age=${maxAgeSec}`,
  ];
  if (https && isProd) {
    parts.push('SameSite=Lax', 'Secure');
  } else if (https) {
    parts.push('SameSite=None', 'Secure', 'Partitioned');
  } else {
    parts.push('SameSite=Lax');
  }
  res.append('Set-Cookie', parts.join('; '));
}

function clearLoyaltySessionCookie(req: Request, res: Response) {
  const https = isHttpsRequest(req);
  const isProd = process.env.NODE_ENV === 'production';
  const parts = [`${LOYALTY_COOKIE_NAME}=`, 'Path=/', 'HttpOnly', 'Max-Age=0'];
  if (https && isProd) {
    parts.push('SameSite=Lax', 'Secure');
  } else if (https) {
    parts.push('SameSite=None', 'Secure', 'Partitioned');
  } else {
    parts.push('SameSite=Lax');
  }
  res.append('Set-Cookie', parts.join('; '));
}

interface AuthenticatedRequest extends Request {
  authUser?: UserPublic;
  authTokenHash?: string;
}

interface GuestAuthenticatedRequest extends Request {
  guestSession?: GuestSessionRecord;
  guestRawToken?: string;
}

function toUserPublic(user: UserRecord): UserPublic {
  return {
    id: user.id,
    email: user.email,
    fullName: user.fullName,
    role: user.role,
    isImmutable: user.isImmutable,
    isActive: user.isActive,
    mustChangePassword: user.mustChangePassword,
    createdAt: user.createdAt,
    updatedAt: user.updatedAt,
  };
}

function toLoyaltyConfig(record: HotelSettingsRecord): LoyaltyConfig {
  return {
    loyaltyEnabled: record.loyaltyEnabled,
    loyaltyPointsPerDollar: record.loyaltyPointsPerDollar,
    loyaltyRedemptionCentsPerPoint: record.loyaltyRedemptionCentsPerPoint,
    tiers: record.tiers,
  };
}

function toSettingsPublic(
  record: HotelSettingsRecord,
  cryptoSvc: CryptoService
): HotelSettingsPublic {
  return {
    hotelName: record.hotelName,
    hotelTagline: record.hotelTagline,
    logoUrl: record.logoPath || null,
    address: record.address,
    city: record.city,
    country: record.country,
    phone: record.phone,
    contactEmail: record.contactEmail,
    taxId: record.taxId,
    timezone: record.timezone,
    currency: record.currency,
    checkInTime: record.checkInTime,
    checkOutTime: record.checkOutTime,
    taxRateBasisPoints: record.taxRateBasisPoints,
    ...toLoyaltyConfig(record),
    emailNotificationsEnabled: record.emailNotificationsEnabled,
    emailStaffVerification: record.emailStaffVerification,
    emailBookingConfirmations: record.emailBookingConfirmations,
    emailActivityNotifications: record.emailActivityNotifications,
    emailCheckoutInvoices: record.emailCheckoutInvoices,
    smtpHost: record.smtpHost,
    smtpPort: record.smtpPort,
    smtpUser: record.smtpUser,
    smtpFromEmail: record.smtpFromEmail,
    oidcEnabled: record.oidcEnabled,
    oidcIssuerUrl: record.oidcIssuerUrl,
    oidcClientId: record.oidcClientId,
    oidcRedirectUri: record.oidcRedirectUri,
    oidcAccessPolicy: record.oidcAccessPolicy,
    oidcAllowedDomains: record.oidcAllowedDomains,
    oidcDefaultRole: record.oidcDefaultRole,
    allowLocalStaffLogin: record.allowLocalStaffLogin,
    guestAuthMode: record.guestAuthMode,
    workosClientId: record.workosClientId,
    workosRedirectUri: record.workosRedirectUri,
    paymentProvider: record.paymentProvider,
    onlinePaymentLimitCents: record.onlinePaymentLimitCents,
    onlinePaymentLimitScope: record.onlinePaymentLimitScope,
    stripePublishableKey: record.stripePublishableKey,
    airwallexEnvironment: record.airwallexEnvironment,
    airwallexClientId: record.airwallexClientId,
    captchaProvider: record.captchaProvider,
    captchaSiteKey: record.captchaSiteKey,
    captchaCapEndpoint: record.captchaCapEndpoint,
    captchaRecaptchaMinScore: record.captchaRecaptchaMinScore,
    captchaActions: record.captchaActions,
    termsMode: record.termsMode,
    termsExternalUrl: record.termsExternalUrl,
    termsContent: record.termsContent,
    privacyMode: record.privacyMode,
    privacyExternalUrl: record.privacyExternalUrl,
    privacyContent: record.privacyContent,
    cookiePolicyMode: record.cookiePolicyMode,
    cookiePolicyExternalUrl: record.cookiePolicyExternalUrl,
    cookiePolicyContent: record.cookiePolicyContent,
    legalUpdatedAt: record.legalUpdatedAt,
    publicBookingEnabled: record.publicBookingEnabled,
    auditAutoClearEnabled: record.auditAutoClearEnabled,
    lastAuditCleanupAt: record.lastAuditCleanupAt,
    secrets: {
      smtpPassword: {
        configured: Boolean(record.smtpPasswordEnc),
        maskedTail: cryptoSvc.maskTail(record.smtpPasswordEnc),
      },
      oidcClientSecret: {
        configured: Boolean(record.oidcClientSecretEnc),
        maskedTail: cryptoSvc.maskTail(record.oidcClientSecretEnc),
      },
      workosApiKey: {
        configured: Boolean(record.workosApiKeyEnc),
        maskedTail: cryptoSvc.maskTail(record.workosApiKeyEnc),
      },
      stripeSecretKey: {
        configured: Boolean(record.stripeSecretKeyEnc),
        maskedTail: cryptoSvc.maskTail(record.stripeSecretKeyEnc),
      },
      stripeWebhookSecret: {
        configured: Boolean(record.stripeWebhookSecretEnc),
        maskedTail: cryptoSvc.maskTail(record.stripeWebhookSecretEnc),
      },
      airwallexApiKey: {
        configured: Boolean(record.airwallexApiKeyEnc),
        maskedTail: cryptoSvc.maskTail(record.airwallexApiKeyEnc),
      },
      airwallexWebhookSecret: {
        configured: Boolean(record.airwallexWebhookSecretEnc),
        maskedTail: cryptoSvc.maskTail(record.airwallexWebhookSecretEnc),
      },
      captchaSecretKey: {
        configured: Boolean(record.captchaSecretKeyEnc),
        maskedTail: cryptoSvc.maskTail(record.captchaSecretKeyEnc),
      },
    },
    updatedAt: record.updatedAt,
  };
}

function toGuestBranding(record: HotelSettingsRecord): GuestPortalBranding {
  return {
    propertyConfigured: Boolean(record.hotelName.trim()),
    publicBookingEnabled: record.publicBookingEnabled,
    hotelName: record.hotelName,
    hotelTagline: record.hotelTagline,
    logoUrl: record.logoPath || null,
    address: record.address,
    city: record.city,
    country: record.country,
    phone: record.phone,
    contactEmail: record.contactEmail,
    currency: record.currency,
    checkInTime: record.checkInTime,
    checkOutTime: record.checkOutTime,
    loyaltyEnabled: record.loyaltyEnabled,
    loyalty: toLoyaltyConfig(record),
    workosConfigured: Boolean(record.workosClientId && record.workosApiKeyEnc),
    paymentProvider: record.paymentProvider,
    onlinePaymentLimitCents: record.onlinePaymentLimitCents,
    onlinePaymentLimitScope: record.onlinePaymentLimitScope,
  };
}

function buildPublicPolicyItem(
  mode: LegalPolicyMode,
  externalUrl: string,
  title: string,
  hostedRoute: string
) {
  if (mode === LegalPolicyMode.EXTERNAL_URL && externalUrl.trim()) {
    return {
      enabled: true,
      mode,
      title,
      url: externalUrl.trim(),
    };
  }
  if (mode === LegalPolicyMode.HOSTED_TEXT) {
    return {
      enabled: true,
      mode,
      title,
      url: hostedRoute,
    };
  }
  return {
    enabled: false,
    mode: LegalPolicyMode.DISABLED,
    title,
    url: null,
  };
}

function buildPublicLegalConfig(record: HotelSettingsRecord): PublicLegalConfig {
  const terms = buildPublicPolicyItem(
    record.termsMode,
    record.termsExternalUrl,
    'Terms of Service',
    '/legal/terms'
  );
  const privacy = buildPublicPolicyItem(
    record.privacyMode,
    record.privacyExternalUrl,
    'Privacy Policy',
    '/legal/privacy'
  );
  const cookies = buildPublicPolicyItem(
    record.cookiePolicyMode,
    record.cookiePolicyExternalUrl,
    'Cookie Policy',
    '/legal/cookies'
  );
  return {
    terms,
    privacy,
    cookies,
    consentRequired: terms.enabled || privacy.enabled,
    updatedAt: record.legalUpdatedAt || record.updatedAt,
  };
}

function isLegalConsentRequired(record: HotelSettingsRecord): boolean {
  const cfg = buildPublicLegalConfig(record);
  return cfg.consentRequired;
}

function getRequestOrigin(req: Request): string {
  const envUrl = process.env.APP_URL?.trim();
  if (envUrl) return envUrl.replace(/\/+$/, '');
  const proto = req.header('x-forwarded-proto') || req.protocol || 'http';
  const host = req.header('x-forwarded-host') || req.get('host') || 'localhost:3000';
  return `${proto}://${host}`;
}

function resolveStaffOidcRedirectUri(settings: HotelSettingsRecord, req: Request): string {
  const configured = settings.oidcRedirectUri.trim();
  if (configured) return configured;
  return `${getRequestOrigin(req)}/api/auth/staff/oidc/callback`;
}

function parseAllowedDomains(raw: string): string[] {
  return raw
    .split(/[\s,;]+/)
    .map((d) => d.trim().toLowerCase().replace(/^@+/, ''))
    .filter((d) => d.length > 0 && d.includes('.'));
}

export function createApp(
  repo: IPmsRepository,
  cryptoSvc: CryptoService,
  bootstrapState: BootstrapState,
  uploadsDir: string
) {
  const app = express();
  app.set('trust proxy', 1);

  // Security headers across all routes
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    next();
  });
  
app.use(
    new AuthRateLimiter({
      windowMs: 15 * 60 * 1000,
      max: Number(process.env.RATE_LIMIT_MAX) || 500,
      maxEntries: 50_000,
    }).middleware()
  );
  
  // =========================================================================
  // PAYMENT GATEWAY WEBHOOKS (Raw body required BEFORE express.json)
  // =========================================================================
  app.post(
    '/api/webhooks/stripe',
    express.raw({ type: 'application/json' }),
    async (req, res, next) => {
      try {
        const sig = req.header('stripe-signature') ?? '';
        const settings = await repo.getHotelSettings();
        if (!settings.stripeWebhookSecretEnc) {
          res.status(400).json({ error: 'Stripe webhook secret is not configured.' });
          return;
        }
        const secret = cryptoSvc.decrypt(settings.stripeWebhookSecretEnc);
        if (!secret) {
          res.status(400).json({ error: 'Stripe webhook secret could not be decrypted.' });
          return;
        }
        const rawBody = Buffer.isBuffer(req.body) ? req.body : Buffer.from(String(req.body ?? ''));

        let verified;
        try {
          verified = verifyStripeWebhook({
            rawBody,
            signatureHeader: sig,
            webhookSecret: secret,
          });
        } catch (err) {
          res.status(400).json({
            error: err instanceof Error ? err.message : 'Invalid Stripe signature',
          });
          return;
        }

        if (verified.paid && verified.providerSessionId) {
          const settled = await repo.markPaymentAttemptPaidAndRecordFolioTx({
            provider: PaymentGatewayProvider.STRIPE,
            providerSessionId: verified.providerSessionId,
            paymentMethod: PaymentMethod.STRIPE_ONLINE,
            actorLabel: 'stripe-webhook',
          });
          if (settled.newlyConfirmedBooking && settled.confirmedReservationId) {
            const confirmedStay = await repo.findReservationWithFolio(
              settled.confirmedReservationId
            );
            if (confirmedStay) {
              void sendBookingConfirmationEmail({ repo, cryptoSvc, stay: confirmedStay });
            }
          }
          res.json({ received: true, alreadyProcessed: settled.alreadyProcessed });
          return;
        }

        res.json({ received: true, ignored: verified.eventType });
      } catch (err) {
        next(err);
      }
    }
  );

  app.post(
    '/api/webhooks/airwallex',
    express.raw({ type: 'application/json' }),
    async (req, res, next) => {
      try {
        const sig = req.header('x-signature') ?? '';
        const ts = req.header('x-timestamp') ?? '';
        const settings = await repo.getHotelSettings();
        if (!settings.airwallexWebhookSecretEnc) {
          res.status(400).json({ error: 'Airwallex webhook secret is not configured.' });
          return;
        }
        const secret = cryptoSvc.decrypt(settings.airwallexWebhookSecretEnc);
        if (!secret) {
          res.status(400).json({ error: 'Airwallex webhook secret could not be decrypted.' });
          return;
        }
        const rawBody = Buffer.isBuffer(req.body) ? req.body : Buffer.from(String(req.body ?? ''));

        let verified;
        try {
          verified = verifyAirwallexWebhook({
            rawBody,
            signatureHeader: sig,
            timestampHeader: ts,
            webhookSecret: secret,
          });
        } catch (err) {
          res.status(400).json({
            error: err instanceof Error ? err.message : 'Invalid Airwallex signature',
          });
          return;
        }

        if (verified.paid && verified.providerSessionId) {
          const settled = await repo.markPaymentAttemptPaidAndRecordFolioTx({
            provider: PaymentGatewayProvider.AIRWALLEX,
            providerSessionId: verified.providerSessionId,
            paymentMethod: PaymentMethod.AIRWALLEX_ONLINE,
            actorLabel: 'airwallex-webhook',
          });
          if (settled.newlyConfirmedBooking && settled.confirmedReservationId) {
            const confirmedStay = await repo.findReservationWithFolio(
              settled.confirmedReservationId
            );
            if (confirmedStay) {
              void sendBookingConfirmationEmail({ repo, cryptoSvc, stay: confirmedStay });
            }
          }
          res.json({ received: true, alreadyProcessed: settled.alreadyProcessed });
          return;
        }

        res.json({ received: true, ignored: verified.eventType });
      } catch (err) {
        next(err);
      }
    }
  );

  // Standard JSON parser for all remaining routes
  app.use(express.json({ limit: '1mb' }));

  const upload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: 4 * 1024 * 1024 },
  });

  // Safe uploaded asset route confined to uploadsDir
  app.get('/uploads/:filename', (req, res) => {
    const requested = String(req.params.filename ?? '');
    const safePath = resolveSafeUploadPath(uploadsDir, requested);
    if (!safePath) {
      res.status(404).json({ error: 'Asset not found' });
      return;
    }
    res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'public, max-age=86400');
    res.sendFile(safePath, (err) => {
      if (err && !res.headersSent) {
        res.status(404).json({ error: 'Asset not found' });
      }
    });
  });

  // Bounded rate limiters for Guest Check-In Code, Staff Local Login, and Admin Login
  const guestLoginLimiter = new AuthRateLimiter({ maxAttempts: 10, windowMs: 10 * 60 * 1000 });
  const staffAccountLimiter = new AuthRateLimiter({ maxAttempts: 10, windowMs: 15 * 60 * 1000 });
  const staffIpLimiter = new AuthRateLimiter({ maxAttempts: 30, windowMs: 15 * 60 * 1000 });

  async function logDenied(
    user: UserPublic,
    action: string,
    target: string,
    details: string
  ) {
    await repo.appendAuditLog({
      id: crypto.randomUUID(),
      actorEmail: user.email,
      actorRole: user.role,
      action,
      target,
      details,
    });
  }

  async function requireAuth(req: AuthenticatedRequest, res: Response, next: NextFunction) {
    try {
      const authHeader = req.header('authorization') ?? '';
      if (!authHeader.startsWith('Bearer ')) {
        res.status(401).json({ error: 'Authentication required' });
        return;
      }
      const rawToken = authHeader.slice(7).trim();
      if (!rawToken) {
        res.status(401).json({ error: 'Invalid session token' });
        return;
      }
      const tokenHash = hashSessionToken(rawToken);
      const session = await repo.findValidSession(tokenHash, new Date().toISOString());
      if (!session) {
        res.status(401).json({ error: 'Session expired or invalid' });
        return;
      }
      const user = await repo.findUserById(session.userId);
      if (!user || !user.isActive) {
        res.status(401).json({ error: 'Account is disabled or unavailable' });
        return;
      }
      req.authUser = toUserPublic(user);
      req.authTokenHash = tokenHash;
      next();
    } catch (err) {
      next(err);
    }
  }

  async function requireGuestAuth(
    req: GuestAuthenticatedRequest,
    res: Response,
    next: NextFunction
  ) {
    try {
      const authHeader = req.header('authorization') ?? '';
      let rawToken = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
      let authViaCookie = false;
      if (!rawToken) {
        const cookies = parseCookieHeader(req.header('cookie'));
        const verifiedFromCookie = verifyLoyaltySessionCookie(cookies[LOYALTY_COOKIE_NAME]);
        if (verifiedFromCookie) {
          rawToken = verifiedFromCookie;
          authViaCookie = true;
        }
      }
      if (!rawToken) {
        res.status(401).json({ error: 'Guest authentication required' });
        return;
      }
      if (authViaCookie && ['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method.toUpperCase())) {
        const originHeader = req.header('origin');
        if (originHeader) {
          try {
            const originHost = new URL(originHeader).host.toLowerCase();
            const expectedHost = (
              req.header('x-forwarded-host') ||
              req.get('host') ||
              ''
            ).toLowerCase();
            const appUrlHost = process.env.APP_URL
              ? new URL(process.env.APP_URL).host.toLowerCase()
              : '';
            if (originHost !== expectedHost && (!appUrlHost || originHost !== appUrlHost)) {
              res.status(403).json({ error: 'Cross-site cookie request blocked.' });
              return;
            }
          } catch {
            res.status(403).json({ error: 'Invalid request origin.' });
            return;
          }
        }
      }
      const tokenHash = hashSessionToken(rawToken);
      const session = await repo.findValidGuestSession(tokenHash, new Date().toISOString());
      if (!session) {
        res.status(401).json({ error: 'Guest session expired. Please sign in again.' });
        return;
      }
      if (session.authMethod === 'CHECKIN_CODE' && session.reservationId) {
        const stay = await repo.findReservationWithFolio(session.reservationId);
        if (
          !stay ||
          stay.reservation.status !== ReservationStatus.CHECKED_IN ||
          stay.reservation.accessCodeExpiredAt !== null
        ) {
          await repo.deleteGuestSession(tokenHash);
          res.status(401).json({
            error: 'Check-In code expired upon check-out. Thank you for staying with us.',
          });
          return;
        }
      }
      req.guestSession = session;
      req.guestRawToken = rawToken;
      next();
    } catch (err) {
      next(err);
    }
  }

  function requireMasterAdmin(req: AuthenticatedRequest, res: Response, next: NextFunction) {
    const user = req.authUser!;
    if (user.role !== UserRole.MASTER_ADMIN) {
      void logDenied(
        user,
        'RBAC_DENIED',
        req.originalUrl,
        `Role ${user.role} blocked from Master Administrator retention endpoint.`
      );
      res.status(403).json({
        error: 'Audit log retention controls require MASTER_ADMIN privileges.',
      });
      return;
    }
    next();
  }

  function requireSystemAdmin(req: AuthenticatedRequest, res: Response, next: NextFunction) {
    const user = req.authUser!;
    if (!canAccessSystemSettings(user.role)) {
      void logDenied(
        user,
        'RBAC_DENIED',
        req.originalUrl,
        `Role ${user.role} blocked from System Settings.`
      );
      res.status(403).json({
        error: 'System Settings require Administrator or Master Administrator privileges.',
      });
      return;
    }
    next();
  }

  function requireAuditViewer(req: AuthenticatedRequest, res: Response, next: NextFunction) {
    const user = req.authUser!;
    if (!canAccessAuditLogs(user.role)) {
      void logDenied(
        user,
        'RBAC_DENIED',
        req.originalUrl,
        `Role ${user.role} blocked from Audit Log viewer.`
      );
      res.status(403).json({
        error: 'Audit Logs require Administrator or Master Administrator privileges.',
      });
      return;
    }
    next();
  }

  function requireStaffManager(req: AuthenticatedRequest, res: Response, next: NextFunction) {
    const user = req.authUser!;
    if (!canAccessStaffManagement(user.role)) {
      void logDenied(
        user,
        'RBAC_DENIED',
        req.originalUrl,
        `Role ${user.role} blocked from Staff Management.`
      );
      res.status(403).json({ error: 'Staff management privileges required.' });
      return;
    }
    next();
  }

  function requireOperationsRole(req: AuthenticatedRequest, res: Response, next: NextFunction) {
    const user = req.authUser!;
    if (!canManageOperations(user.role)) {
      void logDenied(
        user,
        'RBAC_DENIED',
        req.originalUrl,
        `Role ${user.role} blocked from Operations route.`
      );
      res.status(403).json({ error: 'Manager or Administrator privileges required.' });
      return;
    }
    next();
  }

  function requireBillingRole(req: AuthenticatedRequest, res: Response, next: NextFunction) {
    const user = req.authUser!;
    if (!canModifyFolioBilling(user.role)) {
      void logDenied(
        user,
        'RBAC_DENIED',
        req.originalUrl,
        `Role ${user.role} blocked from Front Desk reservation/billing route.`
      );
      res.status(403).json({ error: 'Front Desk or Manager privileges required.' });
      return;
    }
    next();
  }

  function requireDeskRole(req: AuthenticatedRequest, res: Response, next: NextFunction) {
    const user = req.authUser!;
    if (!canAccessDesk(user.role)) {
      res.status(403).json({ error: 'Staff access required.' });
      return;
    }
    next();
  }

  async function buildLoyaltySessionInfo(
    session: GuestSessionRecord,
    rawToken: string
  ): Promise<LoyaltySessionInfo> {
    const settings = await repo.getHotelSettings();
    const loyaltyConfig = toLoyaltyConfig(settings);
    const email = (session.guestEmail ?? '').trim().toLowerCase();
    const profile = email ? await repo.findGuestByEmail(email) : null;
    const stay = session.reservationId
      ? await repo.findReservationWithFolio(session.reservationId)
      : null;

    const loyaltyPoints = Math.max(
      profile?.loyaltyPoints ?? 0,
      stay?.reservation.guestLoyaltyPoints ?? 0
    );
    const matchedTier = matchLoyaltyTier(loyaltyPoints, loyaltyConfig.tiers);
    const tierName = getLoyaltyTierName(loyaltyPoints, loyaltyConfig.tiers);

    return {
      token: rawToken,
      guestEmail: email,
      guestName: session.guestName || profile?.fullName || email,
      loyaltyPoints,
      tierName,
      tierColor: matchedTier?.badgeColor ?? null,
      tierPerks: matchedTier?.benefits ?? '',
      tierEarnMultiplierBps: matchedTier?.earnMultiplierBps ?? 100,
      loyaltyConfig,
      currency: settings.currency,
      activeStay: stay,
      needsStayLink: !stay,
    };
  }

  async function buildGuestSessionInfo(
    session: GuestSessionRecord,
    rawToken: string
  ): Promise<GuestSessionInfo> {
    const settings = await repo.getHotelSettings();
    const stay = session.reservationId
      ? await repo.findReservationWithFolio(session.reservationId)
      : null;

    return {
      token: rawToken,
      authMethod: session.authMethod,
      guestEmail: session.guestEmail,
      guestName: session.guestName,
      needsStayLink: !stay,
      stay,
      loyaltyConfig: toLoyaltyConfig(settings),
      currency: settings.currency,
      taxRateBasisPoints: settings.taxRateBasisPoints,
      paymentProvider: settings.paymentProvider,
      onlinePaymentLimitCents: settings.onlinePaymentLimitCents,
      onlinePaymentLimitScope: settings.onlinePaymentLimitScope,
    };
  }

  // =========================================================================
  // PUBLIC & AUTHENTICATION
  // =========================================================================
  app.get('/api/health', async (_req, res, next) => {
    try {
      const dbConnected = await repo.ping();
      res.json({
        ok: dbConnected,
        dbType: repo.getDialect(),
        dbConnected,
      });
    } catch (err) {
      next(err);
    }
  });

  app.get('/api/system/status', async (_req, res, next) => {
    try {
      const [dbConnected, hasMaster, settings] = await Promise.all([
        repo.ping(),
        repo.hasMasterAdmin(),
        repo.getHotelSettings(),
      ]);
      const status: SystemStatus = {
        dbType: repo.getDialect(),
        dbConnected,
        encryptionKeyConfigured: cryptoSvc.isKeyConfigured,
        encryptionWarning: cryptoSvc.warning,
        masterAdminBootstrapped: hasMaster,
        firstRunRequired: !bootstrapState.envManagedMasterAdmin && !hasMaster,
        envManagedMasterAdmin: bootstrapState.envManagedMasterAdmin,
        oidcEnabled: settings.oidcEnabled,
        oidcIssuerUrl: settings.oidcIssuerUrl,
        allowLocalStaffLogin: settings.allowLocalStaffLogin,
      };
      res.json(status);
    } catch (err) {
      next(err);
    }
  });

  app.get('/api/guest/branding', async (_req, res, next) => {
    try {
      const settings = await repo.getHotelSettings();
      res.json(toGuestBranding(settings));
    } catch (err) {
      next(err);
    }
  });

  app.get('/api/public/legal-config', async (_req, res, next) => {
    try {
      const settings = await repo.getHotelSettings();
      res.json(buildPublicLegalConfig(settings));
    } catch (err) {
      next(err);
    }
  });

  app.get('/api/public/legal/:slug', async (req, res, next) => {
    try {
      const slug = String(req.params.slug ?? '').trim().toLowerCase();
      const settings = await repo.getHotelSettings();
      const map: Record<
        LegalPolicyKey,
        { mode: LegalPolicyMode; title: string; content: string }
      > = {
        terms: {
          mode: settings.termsMode,
          title: 'Terms of Service',
          content: settings.termsContent,
        },
        privacy: {
          mode: settings.privacyMode,
          title: 'Privacy Policy',
          content: settings.privacyContent,
        },
        cookies: {
          mode: settings.cookiePolicyMode,
          title: 'Cookie Policy',
          content: settings.cookiePolicyContent,
        },
      };
      if (!(slug === 'terms' || slug === 'privacy' || slug === 'cookies')) {
        res.status(404).json({ error: 'Legal document not found.' });
        return;
      }
      const doc = map[slug];
      if (doc.mode !== LegalPolicyMode.HOSTED_TEXT || !doc.content.trim()) {
        res.status(404).json({ error: 'This legal document is not hosted on this property.' });
        return;
      }
      const payload: HostedLegalDocument = {
        key: slug,
        title: doc.title,
        content: doc.content,
        hotelName: settings.hotelName.trim(),
        updatedAt: settings.legalUpdatedAt || settings.updatedAt,
      };
      res.json(payload);
    } catch (err) {
      next(err);
    }
  });

  app.get('/api/public/captcha/config', async (req, res, next) => {
    try {
      const rawAction = String(req.query.action ?? 'guestStayLogin').trim();
      if (!isValidCaptchaAction(rawAction)) {
        res.status(400).json({ error: 'Invalid CAPTCHA action parameter.' });
        return;
      }
      const settings = await repo.getHotelSettings();
      res.json(getPublicCaptchaConfigForAction(settings, rawAction));
    } catch (err) {
      next(err);
    }
  });

  app.get('/api/public/captcha/altcha-challenge', async (_req, res, next) => {
    try {
      res.setHeader('Cache-Control', 'no-store, max-age=0');
      const hmacKey = await getOrCreateAltchaHmacKey(repo, cryptoSvc);
      const challenge = await createSelfHostedAltchaChallenge({ hmacKey });
      res.json(challenge);
    } catch (err) {
      next(err);
    }
  });

  let cachedHashwxWasm: Buffer | null = null;
  app.get('/api/public/captcha/cap/hashwx.wasm', async (_req, res, next) => {
    try {
      if (!cachedHashwxWasm) {
        const wasmPath = path.resolve(
          process.cwd(),
          'node_modules',
          'capjs-core',
          'src',
          'hashwx.wasm'
        );
        cachedHashwxWasm = await fs.readFile(wasmPath);
      }
      res.setHeader('Content-Type', 'application/wasm');
      res.setHeader('Cache-Control', 'public, max-age=86400');
      res.send(cachedHashwxWasm);
    } catch (err) {
      next(err);
    }
  });

  app.post('/api/public/captcha/cap/challenge', async (_req, res, next) => {
    try {
      const settings = await repo.getHotelSettings();
      if (settings.captchaProvider !== CaptchaProvider.CAP_EMBEDDED) {
        res.status(403).json({ error: 'Embedded Cap bot protection is not currently active.' });
        return;
      }
      res.setHeader('Cache-Control', 'no-store, max-age=0');
      const secret = await getOrCreateCapHmacKey(repo, cryptoSvc);
      const challenge = await createEmbeddedCapChallenge(secret);
      res.json(challenge);
    } catch (err) {
      next(err);
    }
  });

  app.post('/api/public/captcha/cap/redeem', async (req, res, next) => {
    try {
      const settings = await repo.getHotelSettings();
      if (settings.captchaProvider !== CaptchaProvider.CAP_EMBEDDED) {
        res.status(403).json({ error: 'Embedded Cap bot protection is not currently active.' });
        return;
      }
      if (
        !req.body ||
        typeof req.body !== 'object' ||
        typeof req.body.token !== 'string' ||
        !Array.isArray(req.body.solutions)
      ) {
        res.status(400).json({
          success: false,
          reason: 'invalid_body',
          error: 'Invalid Cap challenge redemption payload.',
        });
        return;
      }
      res.setHeader('Cache-Control', 'no-store, max-age=0');
      const secret = await getOrCreateCapHmacKey(repo, cryptoSvc);
      const redeemed = await redeemEmbeddedCapChallenge({
        secret,
        body: req.body,
        replayStore: repo,
      });
      if (!redeemed.success) {
        res.status(400).json(redeemed);
        return;
      }
      res.json(redeemed);
    } catch (err) {
      next(err);
    }
  });

  async function enforceGuestCaptcha(
    req: Request,
    res: Response,
    action: CaptchaActionKey,
    token: string | undefined
  ): Promise<boolean> {
    const settings = await repo.getHotelSettings();
    if (settings.captchaProvider === CaptchaProvider.NONE || !settings.captchaActions?.[action]) {
      return true;
    }
    const hmacKey =
      settings.captchaProvider === CaptchaProvider.ALTCHA
        ? await getOrCreateAltchaHmacKey(repo, cryptoSvc)
        : undefined;
    const verification = await verifyCaptchaToken({
      settings,
      cryptoSvc,
      replayStore: repo,
      action,
      token,
      remoteIp: req.ip,
      altchaHmacKeyOverride: hmacKey,
    });
    if (!verification.ok) {
      res.status(403).json({
        error: verification.error ?? 'Human verification failed. Please complete the CAPTCHA.',
      });
      return false;
    }
    return true;
  }

  app.post('/api/auth/bootstrap', async (req, res, next) => {
    try {
      if (bootstrapState.envManagedMasterAdmin || (await repo.hasMasterAdmin())) {
        res.status(409).json({
          error: 'Master Administrator is already initialized. Sign in with your credentials.',
        });
        return;
      }

      const parsed = firstRunBootstrapSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid input' });
        return;
      }

      const passwordHash = await bcrypt.hash(parsed.data.password, BCRYPT_COST);
      const master = await repo.upsertMasterAdmin({
        id: crypto.randomUUID(),
        email: parsed.data.email,
        fullName: parsed.data.fullName,
        passwordHash,
      });

      if (parsed.data.hotelName.trim().length > 0) {
        const currentSettings = await repo.getHotelSettings();
        await repo.updateBrandingSettings({
          hotelName: parsed.data.hotelName.trim(),
          hotelTagline: currentSettings.hotelTagline,
          address: currentSettings.address,
          city: currentSettings.city,
          country: currentSettings.country,
          phone: currentSettings.phone,
          contactEmail: currentSettings.contactEmail,
          taxId: currentSettings.taxId,
          timezone: currentSettings.timezone,
          currency: currentSettings.currency,
          checkInTime: currentSettings.checkInTime,
          checkOutTime: currentSettings.checkOutTime,
          taxRateBasisPoints: currentSettings.taxRateBasisPoints,
          loyaltyEnabled: currentSettings.loyaltyEnabled,
          loyaltyPointsPerDollar: currentSettings.loyaltyPointsPerDollar,
          publicBookingEnabled: currentSettings.publicBookingEnabled,
        });
      }

      const rawToken = generateSessionToken();
      await repo.createSession({
        tokenHash: hashSessionToken(rawToken),
        userId: master.id,
        expiresAt: new Date(Date.now() + SESSION_TTL_MS).toISOString(),
      });

      await repo.appendAuditLog({
        id: crypto.randomUUID(),
        actorEmail: master.email,
        actorRole: master.role,
        action: 'FIRST_RUN_CLAIM',
        target: master.email,
        details: 'Claimed immutable MASTER_ADMIN account.',
      });

      res.status(201).json({
        token: rawToken,
        user: toUserPublic(master),
      });
    } catch (err) {
      next(err);
    }
  });

  app.post('/api/auth/login', async (req, res, next) => {
    try {
      const ipKey = req.ip || 'unknown';
      const ipStatus = staffIpLimiter.check(`admin-ip:${ipKey}`);
      if (!ipStatus.allowed) {
        res.setHeader('Retry-After', String(ipStatus.retryAfterSeconds));
        res.status(429).json({
          error: 'Too many sign-in attempts from this network. Please wait before trying again.',
        });
        return;
      }

      const parsed = loginSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid credentials' });
        return;
      }

      const acctKey = `admin:${ipKey}:${parsed.data.email.trim().toLowerCase()}`;
      const acctStatus = staffAccountLimiter.check(acctKey);
      if (!acctStatus.allowed) {
        res.setHeader('Retry-After', String(acctStatus.retryAfterSeconds));
        res.status(429).json({
          error: 'Too many failed sign-in attempts. Please wait before trying again.',
        });
        return;
      }

      const user = await repo.findUserByEmail(parsed.data.email);
      if (!user) {
        staffIpLimiter.recordFailure(`admin-ip:${ipKey}`);
        staffAccountLimiter.recordFailure(acctKey);
        res.status(401).json({ error: 'Invalid email or password' });
        return;
      }

      if (!user.isActive) {
        res.status(403).json({ error: 'This account has been deactivated by an administrator' });
        return;
      }

      if (!user.passwordHash.startsWith('$2')) {
        res.status(401).json({ error: 'This account signs in via Single Sign-On.' });
        return;
      }

      const validPassword = await bcrypt.compare(parsed.data.password, user.passwordHash);
      if (!validPassword) {
        staffIpLimiter.recordFailure(`admin-ip:${ipKey}`);
        staffAccountLimiter.recordFailure(acctKey);
        res.status(401).json({ error: 'Invalid email or password' });
        return;
      }

      staffAccountLimiter.reset(acctKey);
      await repo.pruneExpiredSessions(new Date().toISOString());
      const rawToken = generateSessionToken();
      await repo.createSession({
        tokenHash: hashSessionToken(rawToken),
        userId: user.id,
        expiresAt: new Date(Date.now() + SESSION_TTL_MS).toISOString(),
      });

      await repo.appendAuditLog({
        id: crypto.randomUUID(),
        actorEmail: user.email,
        actorRole: user.role,
        action: 'USER_LOGIN',
        target: user.role,
        details: 'Authenticated via local password sign-in.',
      });

      res.json({
        token: rawToken,
        user: toUserPublic(user),
      });
    } catch (err) {
      next(err);
    }
  });

  app.post('/api/auth/logout', requireAuth, async (req: AuthenticatedRequest, res, next) => {
    try {
      if (req.authTokenHash) {
        await repo.deleteSession(req.authTokenHash);
      }
      res.json({ ok: true });
    } catch (err) {
      next(err);
    }
  });

  app.get('/api/auth/me', requireAuth, (req: AuthenticatedRequest, res) => {
    res.json({ user: req.authUser });
  });

  // Staff Local Password Login (Testing / No-SSO Mode)
  app.post('/api/staff/auth/local-login', async (req, res, next) => {
    try {
      const settings = await repo.getHotelSettings();
      if (!settings.allowLocalStaffLogin) {
        res.status(403).json({
          error:
            'Local Staff Sign-On is disabled by Administrator. Use Staff OIDC SSO instead.',
        });
        return;
      }

      const ipKey = req.ip || 'unknown';
      const ipStatus = staffIpLimiter.check(`staff-ip:${ipKey}`);
      if (!ipStatus.allowed) {
        res.setHeader('Retry-After', String(ipStatus.retryAfterSeconds));
        res.status(429).json({
          error: 'Too many staff login attempts. Wait a few minutes before retrying.',
        });
        return;
      }

      const parsed = loginSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid credentials' });
        return;
      }

      const acctKey = `staff:${ipKey}:${parsed.data.email.trim().toLowerCase()}`;
      const acctStatus = staffAccountLimiter.check(acctKey);
      if (!acctStatus.allowed) {
        res.setHeader('Retry-After', String(acctStatus.retryAfterSeconds));
        res.status(429).json({
          error: 'Too many failed staff login attempts. Wait a few minutes before retrying.',
        });
        return;
      }

      const user = await repo.findUserByEmail(parsed.data.email);
      if (!user) {
        staffIpLimiter.recordFailure(`staff-ip:${ipKey}`);
        staffAccountLimiter.recordFailure(acctKey);
        res.status(401).json({ error: 'Invalid email or password' });
        return;
      }

      if (!user.isActive) {
        res.status(403).json({ error: 'This account has been deactivated by an administrator' });
        return;
      }

      if (!user.passwordHash.startsWith('$2')) {
        res.status(401).json({
          error: 'This staff account does not have a local password configured. Sign in via OIDC SSO.',
        });
        return;
      }

      const validPassword = await bcrypt.compare(parsed.data.password, user.passwordHash);
      if (!validPassword) {
        staffIpLimiter.recordFailure(`staff-ip:${ipKey}`);
        staffAccountLimiter.recordFailure(acctKey);
        res.status(401).json({ error: 'Invalid email or password' });
        return;
      }

      staffAccountLimiter.reset(acctKey);
      await repo.pruneExpiredSessions(new Date().toISOString());
      const rawToken = generateSessionToken();
      await repo.createSession({
        tokenHash: hashSessionToken(rawToken),
        userId: user.id,
        expiresAt: new Date(Date.now() + SESSION_TTL_MS).toISOString(),
      });

      await repo.appendAuditLog({
        id: crypto.randomUUID(),
        actorEmail: user.email,
        actorRole: user.role,
        action: 'STAFF_LOCAL_LOGIN',
        target: user.role,
        details: 'Authenticated via Staff Local Testing Mode login.',
      });

      res.json({
        token: rawToken,
        user: toUserPublic(user),
      });
    } catch (err) {
      next(err);
    }
  });

  app.post('/api/staff/auth/change-password', requireAuth, async (req: AuthenticatedRequest, res, next) => {
    try {
      const parsed = changePasswordSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid password change' });
        return;
      }
      const user = await repo.findUserById(req.authUser!.id);
      if (!user || !user.passwordHash.startsWith('$2')) {
        res.status(400).json({ error: 'Local password change is not supported for SSO-only accounts.' });
        return;
      }
      const validCurrent = await bcrypt.compare(parsed.data.currentPassword, user.passwordHash);
      if (!validCurrent) {
        res.status(401).json({ error: 'Current temporary password is incorrect.' });
        return;
      }
      const newHash = await bcrypt.hash(parsed.data.newPassword, BCRYPT_COST);
      const updated = await repo.updateUserPassword(user.id, newHash, false);

      await repo.appendAuditLog({
        id: crypto.randomUUID(),
        actorEmail: updated.email,
        actorRole: updated.role,
        action: 'USER_PASSWORD_CHANGED',
        target: updated.email,
        details: 'Updated staff account password and cleared temporary password flag.',
      });

      res.json({ user: toUserPublic(updated) });
    } catch (err) {
      next(err);
    }
  });

  // Staff OIDC SSO Authentication (/staff only)
  app.get('/api/staff/auth/oidc/start', async (req, res, next) => {
    try {
      const settings = await repo.getHotelSettings();
      if (!settings.oidcEnabled || !settings.oidcIssuerUrl.trim() || !settings.oidcClientId.trim()) {
        res.status(400).json({ error: 'SSO not configured by Administrator' });
        return;
      }
      const redirectUri = resolveStaffOidcRedirectUri(settings, req);
      try {
        const result = await buildOidcAuthorizeUrl({ settings, redirectUri });
        res.json(result);
      } catch (err) {
        res.status(400).json({
          error: err instanceof Error ? err.message : 'Unable to start OIDC SSO login.',
        });
      }
    } catch (err) {
      next(err);
    }
  });

  app.get('/api/auth/staff/oidc/callback', (req, res) => {
    const params = new URLSearchParams();
    if (typeof req.query.error === 'string' && req.query.error.trim()) {
      params.set('error', req.query.error);
      if (typeof req.query.error_description === 'string') {
        params.set('error_description', req.query.error_description);
      }
      res.redirect(302, `/staff?${params.toString()}`);
      return;
    }

    const code = typeof req.query.code === 'string' ? req.query.code.trim() : '';
    const state = typeof req.query.state === 'string' ? req.query.state.trim() : '';
    if (!code || !state || !verifyAndDecodeOidcState(state)) {
      params.set('error', 'invalid_state');
      params.set('error_description', 'Invalid or expired OIDC CSRF state parameter.');
      res.redirect(302, `/staff?${params.toString()}`);
      return;
    }

    params.set('code', code);
    params.set('state', state);
    res.redirect(302, `/staff?${params.toString()}`);
  });

  app.post('/api/staff/auth/oidc/exchange', async (req, res, next) => {
    try {
      const settings = await repo.getHotelSettings();
      if (!settings.oidcEnabled || !settings.oidcIssuerUrl.trim() || !settings.oidcClientId.trim()) {
        res.status(400).json({ error: 'SSO not configured by Administrator' });
        return;
      }
      const code = typeof req.body?.code === 'string' ? req.body.code.trim() : '';
      const state = typeof req.body?.state === 'string' ? req.body.state.trim() : '';
      if (!code || !state) {
        res.status(400).json({ error: 'Missing OIDC authorization code or state parameter.' });
        return;
      }
      const redirectUri = resolveStaffOidcRedirectUri(settings, req);
      let oidcUser: { email: string; fullName: string };
      try {
        oidcUser = await exchangeOidcCodeForUser({
          settings,
          cryptoSvc,
          code,
          state,
          redirectUri,
        });
      } catch (err) {
        res.status(401).json({
          error: err instanceof Error ? err.message : 'OIDC authentication failed.',
        });
        return;
      }

      const normEmail = oidcUser.email.trim().toLowerCase();
      let staffUser = await repo.findUserByEmail(normEmail);

      if (staffUser) {
        if (!staffUser.isActive) {
          res.status(403).json({
            error: 'Your staff account has been suspended by an Administrator.',
          });
          return;
        }
      } else {
        // Skip mandatory pre-creation: evaluate Admin SSO Access Policy
        let assignedRole: UserRole | null = null;
        if (settings.oidcAccessPolicy === 'EMAIL_WHITELIST') {
          const wlEntry = await repo.findOidcWhitelistByEmail(normEmail);
          if (!wlEntry) {
            await repo.appendAuditLog({
              id: crypto.randomUUID(),
              actorEmail: normEmail,
              actorRole: 'OIDC_GATE',
              action: 'OIDC_ACCESS_DENIED',
              target: normEmail,
              details: 'Email not present on OIDC SSO whitelist.',
            });
            res.status(403).json({
              error: 'Your email address is not on the Staff SSO Whitelist.',
            });
            return;
          }
          assignedRole = wlEntry.role;
        } else {
          const allowedDomains = parseAllowedDomains(settings.oidcAllowedDomains);
          const emailDomain = normEmail.split('@')[1] ?? '';
          if (allowedDomains.length === 0 || !allowedDomains.includes(emailDomain)) {
            await repo.appendAuditLog({
              id: crypto.randomUUID(),
              actorEmail: normEmail,
              actorRole: 'OIDC_GATE',
              action: 'OIDC_ACCESS_DENIED',
              target: normEmail,
              details: `Email domain "${emailDomain}" not in allowed OIDC domains (${allowedDomains.join(', ') || 'none'}).`,
            });
            res.status(403).json({
              error: 'Your email domain is not authorized for Staff SSO.',
            });
            return;
          }
          assignedRole =
            settings.oidcDefaultRole === UserRole.HOUSEKEEPING
              ? UserRole.HOUSEKEEPING
              : UserRole.FRONT_DESK;
        }

        staffUser = await repo.createUser({
          id: crypto.randomUUID(),
          email: normEmail,
          fullName: oidcUser.fullName || normEmail.split('@')[0] || 'Staff Member',
          role: assignedRole,
          passwordHash: '!OIDC_SSO_ONLY!',
          isImmutable: false,
          mustChangePassword: false,
        });

        await repo.appendAuditLog({
          id: crypto.randomUUID(),
          actorEmail: staffUser.email,
          actorRole: staffUser.role,
          action: 'USER_OIDC_PROVISIONED',
          target: staffUser.email,
          details: `Auto-provisioned via OIDC policy ${settings.oidcAccessPolicy} with role ${staffUser.role}.`,
        });
      }

      await repo.pruneExpiredSessions(new Date().toISOString());
      const rawToken = generateSessionToken();
      await repo.createSession({
        tokenHash: hashSessionToken(rawToken),
        userId: staffUser.id,
        expiresAt: new Date(Date.now() + SESSION_TTL_MS).toISOString(),
      });

      await repo.appendAuditLog({
        id: crypto.randomUUID(),
        actorEmail: staffUser.email,
        actorRole: staffUser.role,
        action: 'USER_OIDC_LOGIN',
        target: staffUser.role,
        details: `Authenticated via OIDC SSO (${settings.oidcIssuerUrl}).`,
      });

      res.json({
        token: rawToken,
        user: toUserPublic(staffUser),
      });
    } catch (err) {
      next(err);
    }
  });

  // =========================================================================
  // SYSTEM SETTINGS (/admin/settings & /admin/settings/payments) — ADMIN ONLY
  // =========================================================================
  app.get('/api/admin/settings', requireAuth, requireSystemAdmin, async (_req, res, next) => {
    try {
      const settings = await repo.getHotelSettings();
      res.json(toSettingsPublic(settings, cryptoSvc));
    } catch (err) {
      next(err);
    }
  });

  app.put(
    '/api/admin/settings/branding',
    requireAuth,
    requireSystemAdmin,
    async (req: AuthenticatedRequest, res, next) => {
      try {
        const parsed = updateBrandingSettingsSchema.safeParse(req.body);
        if (!parsed.success) {
          res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid branding' });
          return;
        }
        const updated = await repo.updateBrandingSettings(parsed.data);
        await repo.appendAuditLog({
          id: crypto.randomUUID(),
          actorEmail: req.authUser!.email,
          actorRole: req.authUser!.role,
          action: 'SETTINGS_BRANDING_UPDATED',
          target: updated.hotelName,
          details: `Updated branding, Tax ID (${updated.taxId || 'unset'}), currency (${updated.currency}), tax (${updated.taxRateBasisPoints} bps), onlineBooking=${updated.publicBookingEnabled}.`,
        });
        res.json(toSettingsPublic(updated, cryptoSvc));
      } catch (err) {
        next(err);
      }
    }
  );

  app.post(
    '/api/admin/settings/logo',
    requireAuth,
    requireSystemAdmin,
    upload.single('logo'),
    async (req: AuthenticatedRequest, res, next) => {
      try {
        const file = req.file;
        if (!file) {
          res.status(400).json({ error: 'Select a PNG, JPG, or WebP logo file to upload.' });
          return;
        }
        const mimeExt = getAllowedLogoExtension(file.mimetype);
        const signatureExt = detectImageSignatureExtension(file.buffer);
        if (!mimeExt || !signatureExt) {
          res.status(400).json({ error: 'Only valid PNG, JPG, and WebP images are permitted.' });
          return;
        }
        const safeFilename = `hotel-logo-${crypto.randomUUID()}${signatureExt}`;
        const destination = resolveSafeUploadPath(uploadsDir, safeFilename);
        if (!destination) {
          res.status(400).json({ error: 'Invalid upload destination' });
          return;
        }

        await fs.mkdir(path.dirname(destination), { recursive: true });
        await fs.writeFile(destination, file.buffer);

        const publicPath = `/uploads/${safeFilename}`;
        const updated = await repo.updateLogoPath(publicPath);

        await repo.appendAuditLog({
          id: crypto.randomUUID(),
          actorEmail: req.authUser!.email,
          actorRole: req.authUser!.role,
          action: 'LOGO_UPLOADED',
          target: publicPath,
          details: `Uploaded property logo (${file.size} bytes, ${file.mimetype}).`,
        });

        res.json(toSettingsPublic(updated, cryptoSvc));
      } catch (err) {
        next(err);
      }
    }
  );

  app.put(
    '/api/admin/settings/oidc',
    requireAuth,
    requireSystemAdmin,
    async (req: AuthenticatedRequest, res, next) => {
      try {
        const parsed = updateOidcSettingsSchema.safeParse(req.body);
        if (!parsed.success) {
          res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid OIDC settings' });
          return;
        }
        const d = parsed.data;
        if (d.oidcEnabled && (!d.oidcIssuerUrl || !d.oidcClientId)) {
          res.status(400).json({
            error: 'OIDC Issuer URL and Client ID are required when enabling OIDC SSO.',
          });
          return;
        }

        const payload: UpdateOidcPersistence = {
          oidcEnabled: d.oidcEnabled,
          oidcIssuerUrl: d.oidcIssuerUrl,
          oidcClientId: d.oidcClientId,
          oidcRedirectUri: d.oidcRedirectUri,
          oidcAccessPolicy: d.oidcAccessPolicy,
          oidcAllowedDomains: d.oidcAllowedDomains,
          oidcDefaultRole: d.oidcDefaultRole,
          allowLocalStaffLogin: d.allowLocalStaffLogin,
        };

        const changes: string[] = [
          d.oidcEnabled ? 'OIDC enabled' : 'OIDC disabled',
          `policy=${d.oidcAccessPolicy}`,
          `localTesting=${d.allowLocalStaffLogin}`,
        ];
        if (d.clearOidcClientSecret) {
          payload.oidcClientSecretEnc = null;
          changes.push('OIDC secret cleared');
        } else if (d.oidcClientSecret && d.oidcClientSecret.trim().length > 0) {
          payload.oidcClientSecretEnc = cryptoSvc.encrypt(d.oidcClientSecret.trim());
          changes.push('OIDC secret encrypted');
        }

        const updated = await repo.updateOidcSettings(payload);
        await repo.appendAuditLog({
          id: crypto.randomUUID(),
          actorEmail: req.authUser!.email,
          actorRole: req.authUser!.role,
          action: 'SETTINGS_OIDC_UPDATED',
          target: d.oidcIssuerUrl || 'oidc',
          details: changes.join(', '),
        });

        res.json(toSettingsPublic(updated, cryptoSvc));
      } catch (err) {
        next(err);
      }
    }
  );

  app.get(
    '/api/admin/settings/oidc/whitelist',
    requireAuth,
    requireSystemAdmin,
    async (_req, res, next) => {
      try {
        const entries = await repo.listOidcWhitelist();
        res.json({ entries });
      } catch (err) {
        next(err);
      }
    }
  );

  app.post(
    '/api/admin/settings/oidc/whitelist',
    requireAuth,
    requireSystemAdmin,
    async (req: AuthenticatedRequest, res, next) => {
      try {
        const parsed = oidcWhitelistEntrySchema.safeParse(req.body);
        if (!parsed.success) {
          res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid whitelist entry' });
          return;
        }
        const entry = await repo.upsertOidcWhitelistEntry(parsed.data.email, parsed.data.role);
        await repo.appendAuditLog({
          id: crypto.randomUUID(),
          actorEmail: req.authUser!.email,
          actorRole: req.authUser!.role,
          action: 'OIDC_WHITELIST_UPSERTED',
          target: entry.email,
          details: `Assigned OIDC whitelist role ${entry.role}.`,
        });
        res.status(201).json({ entry });
      } catch (err) {
        next(err);
      }
    }
  );

  app.delete(
    '/api/admin/settings/oidc/whitelist/:id',
    requireAuth,
    requireSystemAdmin,
    async (req: AuthenticatedRequest, res, next) => {
      try {
        const id = String(req.params.id ?? '');
        await repo.deleteOidcWhitelistEntry(id);
        await repo.appendAuditLog({
          id: crypto.randomUUID(),
          actorEmail: req.authUser!.email,
          actorRole: req.authUser!.role,
          action: 'OIDC_WHITELIST_REMOVED',
          target: id,
          details: 'Removed email from Staff OIDC SSO whitelist.',
        });
        res.json({ ok: true });
      } catch (err) {
        next(err);
      }
    }
  );

  app.put(
    '/api/admin/settings/guest-auth',
    requireAuth,
    requireSystemAdmin,
    async (req: AuthenticatedRequest, res, next) => {
      try {
        const parsed = updateGuestAuthSettingsSchema.safeParse(req.body);
        if (!parsed.success) {
          res.status(400).json({
            error: parsed.error.issues[0]?.message ?? 'Invalid guest authentication settings',
          });
          return;
        }
        const d = parsed.data;
        const payload: UpdateGuestAuthPersistence = {
          guestAuthMode: d.guestAuthMode,
          workosClientId: d.workosClientId,
          workosRedirectUri: d.workosRedirectUri,
        };
        const changes: string[] = [`mode=${d.guestAuthMode}`];
        if (d.clearWorkosApiKey) {
          payload.workosApiKeyEnc = null;
          changes.push('WorkOS API key cleared');
        } else if (d.workosApiKey && d.workosApiKey.trim().length > 0) {
          payload.workosApiKeyEnc = cryptoSvc.encrypt(d.workosApiKey.trim());
          changes.push('WorkOS API key encrypted');
        }

        const updated = await repo.updateGuestAuthSettings(payload);
        await repo.appendAuditLog({
          id: crypto.randomUUID(),
          actorEmail: req.authUser!.email,
          actorRole: req.authUser!.role,
          action: 'SETTINGS_GUEST_AUTH_UPDATED',
          target: d.guestAuthMode,
          details: changes.join(', '),
        });
        res.json(toSettingsPublic(updated, cryptoSvc));
      } catch (err) {
        next(err);
      }
    }
  );

  app.post(
    '/api/admin/settings/workos/test',
    requireAuth,
    requireSystemAdmin,
    async (req: AuthenticatedRequest, res, next) => {
      try {
        const settings = await repo.getHotelSettings();
        try {
          const result = await testWorkosConnection(settings, cryptoSvc);
          await repo.appendAuditLog({
            id: crypto.randomUUID(),
            actorEmail: req.authUser!.email,
            actorRole: req.authUser!.role,
            action: 'WORKOS_TEST_SUCCEEDED',
            target: settings.workosClientId,
            details: result.message,
          });
          res.json(result);
        } catch (err) {
          const msg = err instanceof Error ? err.message : 'WorkOS verification failed';
          await repo.appendAuditLog({
            id: crypto.randomUUID(),
            actorEmail: req.authUser!.email,
            actorRole: req.authUser!.role,
            action: 'WORKOS_TEST_FAILED',
            target: settings.workosClientId || 'workos',
            details: msg,
          });
          res.status(400).json({ error: msg });
        }
      } catch (err) {
        next(err);
      }
    }
  );

  app.put(
    '/api/admin/settings/smtp',
    requireAuth,
    requireSystemAdmin,
    async (req: AuthenticatedRequest, res, next) => {
      try {
        const parsed = updateSmtpSettingsSchema.safeParse(req.body);
        if (!parsed.success) {
          res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid SMTP settings' });
          return;
        }
        const d = parsed.data;
        const payload: UpdateSmtpPersistence = {
          smtpHost: d.smtpHost,
          smtpPort: d.smtpPort,
          smtpUser: d.smtpUser,
          smtpFromEmail: d.smtpFromEmail,
          emailNotificationsEnabled: d.emailNotificationsEnabled,
          emailStaffVerification: d.emailStaffVerification,
          emailBookingConfirmations: d.emailBookingConfirmations,
          emailActivityNotifications: d.emailActivityNotifications,
          emailCheckoutInvoices: d.emailCheckoutInvoices,
        };

        const changes: string[] = [];
        if (d.clearSmtpPassword) {
          payload.smtpPasswordEnc = null;
          changes.push('SMTP password cleared');
        } else if (d.smtpPassword && d.smtpPassword.trim().length > 0) {
          payload.smtpPasswordEnc = cryptoSvc.encrypt(d.smtpPassword.trim());
          changes.push('SMTP password encrypted');
        }

        const updated = await repo.updateSmtpSettings(payload);
        await repo.appendAuditLog({
          id: crypto.randomUUID(),
          actorEmail: req.authUser!.email,
          actorRole: req.authUser!.role,
          action: 'SETTINGS_SMTP_UPDATED',
          target: d.smtpHost || 'smtp',
          details: `Updated SMTP & email toggles (staffVerify=${d.emailStaffVerification}, booking=${d.emailBookingConfirmations}, activity=${d.emailActivityNotifications}, invoice=${d.emailCheckoutInvoices})${changes.length ? `; ${changes.join(', ')}` : ''}.`,
        });

        res.json(toSettingsPublic(updated, cryptoSvc));
      } catch (err) {
        next(err);
      }
    }
  );

  app.post(
    '/api/admin/settings/smtp/test',
    requireAuth,
    requireSystemAdmin,
    async (req: AuthenticatedRequest, res, next) => {
      try {
        const parsed = smtpTestEmailSchema.safeParse(req.body);
        if (!parsed.success) {
          res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid recipient email' });
          return;
        }

        const settings = await repo.getHotelSettings();
        if (!settings.smtpHost) {
          res.status(400).json({
            error: 'Configure and save an SMTP Host before sending a test email.',
          });
          return;
        }

        const decryptedPass = settings.smtpPasswordEnc
          ? cryptoSvc.decrypt(settings.smtpPasswordEnc)
          : null;

        const transporter = nodemailer.createTransport({
          host: settings.smtpHost,
          port: settings.smtpPort,
          secure: settings.smtpPort === 465,
          auth: settings.smtpUser
            ? {
                user: settings.smtpUser,
                pass: decryptedPass ?? '',
              }
            : undefined,
          connectionTimeout: 6000,
          greetingTimeout: 6000,
          socketTimeout: 8000,
        });

        try {
          const info = await transporter.sendMail({
            from: settings.smtpFromEmail || settings.contactEmail || 'noreply@pms.local',
            to: parsed.data.recipientEmail,
            subject: `${settings.hotelName} — SMTP Configuration Test`,
            text: `This is a live SMTP verification message from ${settings.hotelName} (${repo.getDialect().toUpperCase()}).`,
          });

          await repo.appendAuditLog({
            id: crypto.randomUUID(),
            actorEmail: req.authUser!.email,
            actorRole: req.authUser!.role,
            action: 'SMTP_TEST_SENT',
            target: parsed.data.recipientEmail,
            details: `Test email dispatched via ${settings.smtpHost}:${settings.smtpPort} (messageId=${info.messageId}).`,
          });

          res.json({
            ok: true,
            message: `Test email accepted by ${settings.smtpHost}:${settings.smtpPort} (ID: ${info.messageId}).`,
          });
        } catch (smtpErr) {
          const msg = smtpErr instanceof Error ? smtpErr.message : 'SMTP connection failed';
          await repo.appendAuditLog({
            id: crypto.randomUUID(),
            actorEmail: req.authUser!.email,
            actorRole: req.authUser!.role,
            action: 'SMTP_TEST_FAILED',
            target: parsed.data.recipientEmail,
            details: `SMTP test via ${settings.smtpHost}:${settings.smtpPort} failed: ${msg}`,
          });
          res.status(502).json({ error: `SMTP delivery failed: ${msg}` });
        }
      } catch (err) {
        next(err);
      }
    }
  );

  app.put(
    '/api/admin/settings/payments',
    requireAuth,
    requireSystemAdmin,
    async (req: AuthenticatedRequest, res, next) => {
      try {
        const parsed = updatePaymentSettingsSchema.safeParse(req.body);
        if (!parsed.success) {
          res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid payment config' });
          return;
        }
        const d = parsed.data;
        const payload: UpdatePaymentPersistence = {
          paymentProvider: d.paymentProvider,
          onlinePaymentLimitCents: d.onlinePaymentLimitCents,
          onlinePaymentLimitScope: d.onlinePaymentLimitScope,
          stripePublishableKey: d.stripePublishableKey,
          airwallexEnvironment: d.airwallexEnvironment,
          airwallexClientId: d.airwallexClientId,
        };
        const changes: string[] = [
          `provider=${d.paymentProvider}`,
          `limit=${d.onlinePaymentLimitCents}c (${d.onlinePaymentLimitScope})`,
        ];

        if (d.clearStripeSecretKey) {
          payload.stripeSecretKeyEnc = null;
          changes.push('Stripe secret cleared');
        } else if (d.stripeSecretKey && d.stripeSecretKey.trim().length > 0) {
          payload.stripeSecretKeyEnc = cryptoSvc.encrypt(d.stripeSecretKey.trim());
          changes.push('Stripe secret encrypted');
        }

        if (d.clearStripeWebhookSecret) {
          payload.stripeWebhookSecretEnc = null;
          changes.push('Stripe webhook secret cleared');
        } else if (d.stripeWebhookSecret && d.stripeWebhookSecret.trim().length > 0) {
          payload.stripeWebhookSecretEnc = cryptoSvc.encrypt(d.stripeWebhookSecret.trim());
          changes.push('Stripe webhook secret encrypted');
        }

        if (d.clearAirwallexApiKey) {
          payload.airwallexApiKeyEnc = null;
          changes.push('Airwallex key cleared');
        } else if (d.airwallexApiKey && d.airwallexApiKey.trim().length > 0) {
          payload.airwallexApiKeyEnc = cryptoSvc.encrypt(d.airwallexApiKey.trim());
          changes.push('Airwallex key encrypted');
        }

        if (d.clearAirwallexWebhookSecret) {
          payload.airwallexWebhookSecretEnc = null;
          changes.push('Airwallex webhook secret cleared');
        } else if (d.airwallexWebhookSecret && d.airwallexWebhookSecret.trim().length > 0) {
          payload.airwallexWebhookSecretEnc = cryptoSvc.encrypt(d.airwallexWebhookSecret.trim());
          changes.push('Airwallex webhook secret encrypted');
        }

        const updated = await repo.updatePaymentSettings(payload);
        await repo.appendAuditLog({
          id: crypto.randomUUID(),
          actorEmail: req.authUser!.email,
          actorRole: req.authUser!.role,
          action: 'SETTINGS_PAYMENTS_UPDATED',
          target: d.paymentProvider,
          details: changes.join(', '),
        });

        res.json(toSettingsPublic(updated, cryptoSvc));
      } catch (err) {
        next(err);
      }
    }
  );

  app.put(
    '/api/admin/settings/captcha',
    requireAuth,
    requireSystemAdmin,
    async (req: AuthenticatedRequest, res, next) => {
      try {
        const parsed = updateCaptchaSettingsSchema.safeParse(req.body);
        if (!parsed.success) {
          res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid CAPTCHA settings' });
          return;
        }
        const d = parsed.data;
        const current = await repo.getHotelSettings();
        const isZeroConfig =
          d.captchaProvider === CaptchaProvider.NONE ||
          d.captchaProvider === CaptchaProvider.ALTCHA ||
          d.captchaProvider === CaptchaProvider.CAP_EMBEDDED;

        if (!isZeroConfig) {
          if (
            d.captchaProvider === CaptchaProvider.CAP_STANDALONE &&
            !d.captchaCapEndpoint.trim()
          ) {
            res.status(400).json({
              error: 'Cap Instance Endpoint is required for External capd Server mode.',
            });
            return;
          }
          if (!d.captchaSiteKey.trim()) {
            res.status(400).json({ error: 'Site Key is required for the selected CAPTCHA provider.' });
            return;
          }
          const hasIncomingSecret = Boolean(d.captchaSecretKey && d.captchaSecretKey.trim().length > 0);
          const hasExistingSecret = Boolean(current.captchaSecretKeyEnc) && !d.clearCaptchaSecretKey;
          if (!hasIncomingSecret && !hasExistingSecret) {
            res.status(400).json({ error: 'Secret Key is required for the selected CAPTCHA provider.' });
            return;
          }
        }

        const payload: UpdateCaptchaPersistence = {
          captchaProvider: d.captchaProvider,
          captchaSiteKey: d.captchaSiteKey.trim(),
          captchaCapEndpoint: d.captchaCapEndpoint.trim(),
          captchaRecaptchaMinScore: d.captchaRecaptchaMinScore,
          captchaActions: d.captchaActions,
        };

        const changes: string[] = [
          `provider=${d.captchaProvider}`,
          `actions=${Object.entries(d.captchaActions)
            .filter(([, enabled]) => enabled)
            .map(([k]) => k)
            .join(',') || 'none'}`,
        ];

        if (d.clearCaptchaSecretKey) {
          payload.captchaSecretKeyEnc = null;
          changes.push('CAPTCHA secret cleared');
        } else if (d.captchaSecretKey && d.captchaSecretKey.trim().length > 0) {
          payload.captchaSecretKeyEnc = cryptoSvc.encrypt(d.captchaSecretKey.trim());
          changes.push('CAPTCHA secret encrypted');
        }

        if (d.captchaProvider === CaptchaProvider.ALTCHA) {
          await getOrCreateAltchaHmacKey(repo, cryptoSvc);
          changes.push('self-hosted ALTCHA HMAC ready');
        }
        if (d.captchaProvider === CaptchaProvider.CAP_EMBEDDED) {
          await getOrCreateCapHmacKey(repo, cryptoSvc);
          changes.push('self-hosted Cap HMAC ready');
        }
        if (d.captchaProvider === CaptchaProvider.CAP_STANDALONE) {
          changes.push(`capEndpoint=${d.captchaCapEndpoint.trim()}`);
        }
        if (d.captchaProvider === CaptchaProvider.GOOGLE_RECAPTCHA_V3) {
          changes.push(`minScore=${d.captchaRecaptchaMinScore}`);
        }

        const updated = await repo.updateCaptchaSettings(payload);
        await repo.appendAuditLog({
          id: crypto.randomUUID(),
          actorEmail: req.authUser!.email,
          actorRole: req.authUser!.role,
          action: 'SETTINGS_CAPTCHA_UPDATED',
          target: d.captchaProvider,
          details: changes.join(', '),
        });

        res.json(toSettingsPublic(updated, cryptoSvc));
      } catch (err) {
        next(err);
      }
    }
  );

  app.post(
    '/api/admin/settings/captcha/test',
    requireAuth,
    requireSystemAdmin,
    async (req: AuthenticatedRequest, res, next) => {
      try {
        const parsed = testCaptchaSchema.safeParse(req.body);
        if (!parsed.success) {
          res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid CAPTCHA test payload' });
          return;
        }
        const settings = await repo.getHotelSettings();
        const hmacKey =
          settings.captchaProvider === CaptchaProvider.ALTCHA
            ? await getOrCreateAltchaHmacKey(repo, cryptoSvc)
            : undefined;
        const result = await verifyCaptchaToken({
          settings,
          cryptoSvc,
          replayStore: repo,
          token: parsed.data.token,
          remoteIp: req.ip,
          bypassActionCheck: true,
          altchaHmacKeyOverride: hmacKey,
        });

        if (!result.ok) {
          await repo.appendAuditLog({
            id: crypto.randomUUID(),
            actorEmail: req.authUser!.email,
            actorRole: req.authUser!.role,
            action: 'CAPTCHA_TEST_FAILED',
            target: settings.captchaProvider,
            details: result.error ?? 'CAPTCHA live test failed.',
          });
          res.status(403).json({ error: result.error ?? 'CAPTCHA verification test failed.' });
          return;
        }

        await repo.appendAuditLog({
          id: crypto.randomUUID(),
          actorEmail: req.authUser!.email,
          actorRole: req.authUser!.role,
          action: 'CAPTCHA_TEST_SUCCEEDED',
          target: settings.captchaProvider,
          details:
            typeof result.score === 'number'
              ? `Verified live CAPTCHA test (score=${result.score}).`
              : 'Verified live CAPTCHA test successfully.',
        });

        res.json({
          ok: true,
          provider: settings.captchaProvider,
          score: result.score,
          message:
            typeof result.score === 'number'
              ? `Verification succeeded (${settings.captchaProvider}, score ${result.score}).`
              : `Verification succeeded (${settings.captchaProvider}).`,
        });
      } catch (err) {
        next(err);
      }
    }
  );

  app.put(
    '/api/admin/settings/legal',
    requireAuth,
    requireSystemAdmin,
    async (req: AuthenticatedRequest, res, next) => {
      try {
        const parsed = updateLegalSettingsSchema.safeParse(req.body);
        if (!parsed.success) {
          res
            .status(400)
            .json({ error: parsed.error.issues[0]?.message ?? 'Invalid legal policy settings' });
          return;
        }
        const updated = await repo.updateLegalSettings(parsed.data);
        await repo.appendAuditLog({
          id: crypto.randomUUID(),
          actorEmail: req.authUser!.email,
          actorRole: req.authUser!.role,
          action: 'SETTINGS_LEGAL_UPDATED',
          target: 'legal-compliance',
          details: `Terms=${updated.termsMode}, Privacy=${updated.privacyMode}, Cookie=${updated.cookiePolicyMode}`,
        });
        res.json(toSettingsPublic(updated, cryptoSvc));
      } catch (err) {
        next(err);
      }
    }
  );

  // =========================================================================
  // STAFF MANAGEMENT (/admin/staff) — MASTER_ADMIN, ADMIN, SCOPED MANAGER
  // =========================================================================
  app.get('/api/admin/users', requireAuth, requireStaffManager, async (req: AuthenticatedRequest, res, next) => {
    try {
      const actor = req.authUser!;
      const users = await repo.listUsers();
      const visible =
        actor.role === UserRole.MANAGER
          ? users.filter(
              (u) =>
                u.role === UserRole.MANAGER ||
                u.role === UserRole.FRONT_DESK ||
                u.role === UserRole.HOUSEKEEPING
            )
          : users;
      res.json({ users: visible.map(toUserPublic) });
    } catch (err) {
      next(err);
    }
  });

  app.post(
    '/api/admin/users',
    requireAuth,
    requireStaffManager,
    async (req: AuthenticatedRequest, res, next) => {
      try {
        const parsed = createUserSchema.safeParse(req.body);
        if (!parsed.success) {
          res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid user input' });
          return;
        }

        const actor = req.authUser!;
        const allowedRoles = getCreatableRoles(actor.role);
        if (!allowedRoles.includes(parsed.data.role)) {
          await logDenied(
            actor,
            'RBAC_DENIED',
            parsed.data.email,
            `Role ${actor.role} attempted to create disallowed role ${parsed.data.role}.`
          );
          res.status(403).json({
            error: `${actor.role} cannot create accounts with role ${parsed.data.role}.`,
          });
          return;
        }

        const existing = await repo.findUserByEmail(parsed.data.email);
        if (existing) {
          res.status(409).json({ error: 'A user with this email already exists' });
          return;
        }

        const passwordHash = await bcrypt.hash(parsed.data.password, BCRYPT_COST);
        const created = await repo.createUser({
          id: crypto.randomUUID(),
          email: parsed.data.email,
          fullName: parsed.data.fullName,
          role: parsed.data.role,
          passwordHash,
          isImmutable: false,
          mustChangePassword: Boolean(parsed.data.mustChangePassword),
        });

        await repo.appendAuditLog({
          id: crypto.randomUUID(),
          actorEmail: actor.email,
          actorRole: actor.role,
          action: 'USER_CREATED',
          target: created.email,
          details: `Created ${created.role} account for ${created.fullName}${created.mustChangePassword ? ' (temporary password)' : ''}.`,
        });

        res.status(201).json({ user: toUserPublic(created) });
      } catch (err) {
        next(err);
      }
    }
  );

  app.patch(
    '/api/admin/users/:id/role',
    requireAuth,
    requireStaffManager,
    async (req: AuthenticatedRequest, res, next) => {
      try {
        const userId = String(req.params.id ?? '');
        const parsed = updateUserRoleSchema.safeParse(req.body);
        if (!parsed.success) {
          res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid role' });
          return;
        }
        const target = await repo.findUserById(userId);
        if (!target) {
          res.status(404).json({ error: 'User not found' });
          return;
        }

        const actor = req.authUser!;
        const allowedRoles = getCreatableRoles(actor.role);
        if (!canManageTargetUser(actor, target) || !allowedRoles.includes(parsed.data.role)) {
          await logDenied(
            actor,
            'RBAC_DENIED',
            target.email,
            `Role ${actor.role} attempted to change ${target.email} role to ${parsed.data.role}.`
          );
          res.status(403).json({
            error: `Your role (${actor.role}) cannot assign role ${parsed.data.role} to this account.`,
          });
          return;
        }

        const updated = await repo.updateUserRole(userId, parsed.data.role);
        await repo.appendAuditLog({
          id: crypto.randomUUID(),
          actorEmail: actor.email,
          actorRole: actor.role,
          action: 'USER_ROLE_UPDATED',
          target: updated.email,
          details: `Changed role from ${target.role} to ${updated.role}.`,
        });

        res.json({ user: toUserPublic(updated) });
      } catch (err) {
        next(err);
      }
    }
  );

  app.patch(
    '/api/admin/users/:id/status',
    requireAuth,
    requireStaffManager,
    async (req: AuthenticatedRequest, res, next) => {
      try {
        const userId = String(req.params.id ?? '');
        const isActive = req.body?.isActive;
        if (typeof isActive !== 'boolean') {
          res.status(400).json({ error: 'isActive boolean is required' });
          return;
        }
        const target = await repo.findUserById(userId);
        if (!target) {
          res.status(404).json({ error: 'User not found' });
          return;
        }

        const actor = req.authUser!;
        if (!canManageTargetUser(actor, target)) {
          await logDenied(
            actor,
            'RBAC_DENIED',
            target.email,
            `Role ${actor.role} attempted to change status of ${target.role}.`
          );
          res.status(403).json({
            error: target.isImmutable
              ? 'MASTER_ADMIN account is immutable'
              : `Your role (${actor.role}) cannot modify ${target.role} accounts.`,
          });
          return;
        }

        const updated = await repo.updateUserActiveStatus(userId, isActive);
        await repo.appendAuditLog({
          id: crypto.randomUUID(),
          actorEmail: actor.email,
          actorRole: actor.role,
          action: isActive ? 'USER_ACTIVATED' : 'USER_DEACTIVATED',
          target: updated.email,
          details: `Account status set to ${isActive ? 'active' : 'suspended'}.`,
        });

        res.json({ user: toUserPublic(updated) });
      } catch (err) {
        next(err);
      }
    }
  );

  app.delete(
    '/api/admin/users/:id',
    requireAuth,
    requireStaffManager,
    async (req: AuthenticatedRequest, res, next) => {
      try {
        const userId = String(req.params.id ?? '');
        const target = await repo.findUserById(userId);
        if (!target) {
          res.status(404).json({ error: 'User not found' });
          return;
        }

        const actor = req.authUser!;
        if (!canManageTargetUser(actor, target)) {
          await logDenied(
            actor,
            'RBAC_DENIED',
            target.email,
            `Role ${actor.role} attempted to delete ${target.role}.`
          );
          res.status(403).json({
            error: target.isImmutable
              ? 'MASTER_ADMIN account is immutable and cannot be deleted'
              : `Your role (${actor.role}) cannot remove ${target.role} accounts.`,
          });
          return;
        }

        await repo.deleteUser(userId);
        await repo.appendAuditLog({
          id: crypto.randomUUID(),
          actorEmail: actor.email,
          actorRole: actor.role,
          action: 'USER_DELETED',
          target: target.email,
          details: `Removed ${target.role} user account.`,
        });

        res.json({ ok: true });
      } catch (err) {
        next(err);
      }
    }
  );

  // =========================================================================
  // IMMUTABLE AUDIT LOG VIEWER (/admin/audit)
  // =========================================================================
  app.get(
    '/api/admin/audit-logs',
    requireAuth,
    requireAuditViewer,
    async (req, res, next) => {
      try {
        const action = typeof req.query.action === 'string' ? req.query.action : undefined;
        const search = typeof req.query.search === 'string' ? req.query.search : undefined;
        const limitRaw = typeof req.query.limit === 'string' ? Number(req.query.limit) : 100;
        const logs = await repo.listAuditLogs({
          action,
          search,
          limit: Number.isFinite(limitRaw) ? limitRaw : 100,
        });
        res.json({ logs });
      } catch (err) {
        next(err);
      }
    }
  );

  // MASTER_ADMIN ONLY: 30-Day Audit Retention Controls & Manual Purge
  // Registered BEFORE the immutable catch-all /api/admin/audit-logs*
  app.get(
    '/api/admin/audit-logs/retention',
    requireAuth,
    requireMasterAdmin,
    async (_req, res, next) => {
      try {
        const settings = await repo.getHotelSettings();
        res.json({
          auditAutoClearEnabled: settings.auditAutoClearEnabled,
          lastAuditCleanupAt: settings.lastAuditCleanupAt,
          retentionDays: 30,
        });
      } catch (err) {
        next(err);
      }
    }
  );

  app.put(
    '/api/admin/audit-logs/retention',
    requireAuth,
    requireMasterAdmin,
    async (req: AuthenticatedRequest, res, next) => {
      try {
        const parsed = updateAuditRetentionSchema.safeParse(req.body);
        if (!parsed.success) {
          res
            .status(400)
            .json({ error: parsed.error.issues[0]?.message ?? 'Invalid retention setting' });
          return;
        }
        const updated = await repo.updateAuditRetentionSettings(parsed.data.auditAutoClearEnabled);
        await repo.appendAuditLog({
          id: crypto.randomUUID(),
          actorEmail: req.authUser!.email,
          actorRole: req.authUser!.role,
          action: 'SETTINGS_AUDIT_RETENTION_UPDATED',
          target: 'audit-retention',
          details: `30-day automatic audit log cleanup ${updated.auditAutoClearEnabled ? 'enabled' : 'disabled'}.`,
        });
        res.json({
          auditAutoClearEnabled: updated.auditAutoClearEnabled,
          lastAuditCleanupAt: updated.lastAuditCleanupAt,
          retentionDays: 30,
        });
      } catch (err) {
        next(err);
      }
    }
  );

  app.post(
    '/api/admin/audit-logs/purge',
    requireAuth,
    requireMasterAdmin,
    async (req: AuthenticatedRequest, res, next) => {
      try {
        const result = await runAuditRetentionPurge({
          repo,
          actorEmail: req.authUser!.email,
          actorRole: req.authUser!.role,
          force: true,
          reason: 'MANUAL',
        });
        const settings = await repo.getHotelSettings();
        res.json({
          result,
          retention: {
            auditAutoClearEnabled: settings.auditAutoClearEnabled,
            lastAuditCleanupAt: settings.lastAuditCleanupAt,
            retentionDays: 30,
          },
        });
      } catch (err) {
        next(err);
      }
    }
  );

  app.all('/api/admin/audit-logs*', requireAuth, (req: AuthenticatedRequest, res) => {
    void logDenied(
      req.authUser!,
      'AUDIT_MUTATION_BLOCKED',
      req.originalUrl,
      `Blocked ${req.method} attempt against immutable audit log.`
    );
    res.status(403).json({ error: 'Audit logs are immutable and append-only.' });
  });

  // =========================================================================
  // LOYALTY SETTINGS (/admin/loyalty) — MANAGER, ADMIN, MASTER_ADMIN
  // =========================================================================
  app.get('/api/admin/loyalty', requireAuth, requireOperationsRole, async (_req, res, next) => {
    try {
      const settings = await repo.getHotelSettings();
      res.json({ loyalty: toLoyaltyConfig(settings), currency: settings.currency });
    } catch (err) {
      next(err);
    }
  });

  app.put(
    '/api/admin/loyalty',
    requireAuth,
    requireOperationsRole,
    async (req: AuthenticatedRequest, res, next) => {
      try {
        const parsed = updateLoyaltySettingsSchema.safeParse(req.body);
        if (!parsed.success) {
          res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid loyalty settings' });
          return;
        }
        const updated = await repo.updateLoyaltySettings(parsed.data);
        await repo.appendAuditLog({
          id: crypto.randomUUID(),
          actorEmail: req.authUser!.email,
          actorRole: req.authUser!.role,
          action: 'SETTINGS_LOYALTY_UPDATED',
          target: 'loyalty-tiers',
          details: `Loyalty ${updated.loyaltyEnabled ? 'enabled' : 'disabled'}; earn=${updated.loyaltyPointsPerDollar}/unit; redeem=${updated.loyaltyRedemptionCentsPerPoint}c/pt.`,
        });
        res.json({ loyalty: toLoyaltyConfig(updated), currency: updated.currency });
      } catch (err) {
        next(err);
      }
    }
  );

  // =========================================================================
  // ROOM TYPES, ROOMS & BULK IMPORTER (/admin/rooms)
  // =========================================================================
  app.get('/api/admin/room-types', requireAuth, requireDeskRole, async (req, res, next) => {
    try {
      const includeArchived = req.query.includeArchived === 'true';
      const roomTypes = await repo.listRoomTypes(includeArchived);
      res.json({ roomTypes });
    } catch (err) {
      next(err);
    }
  });

  app.post(
    '/api/admin/room-types',
    requireAuth,
    requireOperationsRole,
    async (req: AuthenticatedRequest, res, next) => {
      try {
        const parsed = roomTypeSchema.safeParse(req.body);
        if (!parsed.success) {
          res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid room type' });
          return;
        }
        const created = await repo.createRoomType(parsed.data);
        await repo.appendAuditLog({
          id: crypto.randomUUID(),
          actorEmail: req.authUser!.email,
          actorRole: req.authUser!.role,
          action: 'ROOM_TYPE_CREATED',
          target: created.code,
          details: `Created room type "${created.name}" (${created.baseRateCents} cents/night).`,
        });
        res.status(201).json({ roomType: created });
      } catch (err) {
        next(err);
      }
    }
  );

  app.put(
    '/api/admin/room-types/:id',
    requireAuth,
    requireOperationsRole,
    async (req: AuthenticatedRequest, res, next) => {
      try {
        const parsed = roomTypeSchema.safeParse(req.body);
        if (!parsed.success) {
          res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid room type' });
          return;
        }
        const updated = await repo.updateRoomType(String(req.params.id), parsed.data);
        await repo.appendAuditLog({
          id: crypto.randomUUID(),
          actorEmail: req.authUser!.email,
          actorRole: req.authUser!.role,
          action: 'ROOM_TYPE_UPDATED',
          target: updated.code,
          details: `Updated room type "${updated.name}" (${updated.baseRateCents} cents/night).`,
        });
        res.json({ roomType: updated });
      } catch (err) {
        next(err);
      }
    }
  );

  app.post(
    '/api/admin/room-types/:id/archive',
    requireAuth,
    requireOperationsRole,
    async (req: AuthenticatedRequest, res, next) => {
      try {
        const archived = await repo.archiveRoomType(String(req.params.id));
        await repo.appendAuditLog({
          id: crypto.randomUUID(),
          actorEmail: req.authUser!.email,
          actorRole: req.authUser!.role,
          action: 'ROOM_TYPE_ARCHIVED',
          target: archived.code,
          details: `Soft-archived room type "${archived.name}".`,
        });
        res.json({ roomType: archived });
      } catch (err) {
        next(err);
      }
    }
  );

  app.delete(
    '/api/admin/room-types/:id',
    requireAuth,
    requireOperationsRole,
    async (req: AuthenticatedRequest, res, next) => {
      try {
        const actor = req.authUser!;
        if (!canHardDeleteOperational(actor.role)) {
          await logDenied(
            actor,
            'RBAC_DENIED',
            `roomType:${req.params.id}`,
            `Role ${actor.role} attempted hard delete of room type.`
          );
          res.status(403).json({
            error: 'Managers cannot hard-delete room types. Use soft archive instead.',
          });
          return;
        }
        await repo.hardDeleteRoomType(String(req.params.id));
        await repo.appendAuditLog({
          id: crypto.randomUUID(),
          actorEmail: actor.email,
          actorRole: actor.role,
          action: 'ROOM_TYPE_HARD_DELETED',
          target: String(req.params.id),
          details: 'Permanently deleted room type.',
        });
        res.json({ ok: true });
      } catch (err) {
        next(err);
      }
    }
  );

  app.get('/api/admin/rooms', requireAuth, requireDeskRole, async (req, res, next) => {
    try {
      const includeArchived = req.query.includeArchived === 'true';
      const rooms = await repo.listRooms(includeArchived);
      res.json({ rooms });
    } catch (err) {
      next(err);
    }
  });

  app.post(
    '/api/admin/rooms',
    requireAuth,
    requireOperationsRole,
    async (req: AuthenticatedRequest, res, next) => {
      try {
        const parsed = roomSchema.safeParse(req.body);
        if (!parsed.success) {
          res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid room' });
          return;
        }
        const created = await repo.createRoom(parsed.data);
        await repo.appendAuditLog({
          id: crypto.randomUUID(),
          actorEmail: req.authUser!.email,
          actorRole: req.authUser!.role,
          action: 'ROOM_CREATED',
          target: created.roomNumber,
          details: `Created Room ${created.roomNumber} (Floor ${created.floor}).`,
        });
        res.status(201).json({ room: created });
      } catch (err) {
        next(err);
      }
    }
  );

  app.put(
    '/api/admin/rooms/:id',
    requireAuth,
    requireOperationsRole,
    async (req: AuthenticatedRequest, res, next) => {
      try {
        const parsed = roomSchema.safeParse(req.body);
        if (!parsed.success) {
          res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid room' });
          return;
        }
        const updated = await repo.updateRoom(String(req.params.id), parsed.data);
        await repo.appendAuditLog({
          id: crypto.randomUUID(),
          actorEmail: req.authUser!.email,
          actorRole: req.authUser!.role,
          action: 'ROOM_UPDATED',
          target: updated.roomNumber,
          details: `Updated Room ${updated.roomNumber}.`,
        });
        res.json({ room: updated });
      } catch (err) {
        next(err);
      }
    }
  );

  app.post(
    '/api/admin/rooms/:id/archive',
    requireAuth,
    requireOperationsRole,
    async (req: AuthenticatedRequest, res, next) => {
      try {
        const archived = await repo.archiveRoom(String(req.params.id));
        await repo.appendAuditLog({
          id: crypto.randomUUID(),
          actorEmail: req.authUser!.email,
          actorRole: req.authUser!.role,
          action: 'ROOM_ARCHIVED',
          target: archived.roomNumber,
          details: `Soft-archived Room ${archived.roomNumber}.`,
        });
        res.json({ room: archived });
      } catch (err) {
        next(err);
      }
    }
  );

  app.delete(
    '/api/admin/rooms/:id',
    requireAuth,
    requireOperationsRole,
    async (req: AuthenticatedRequest, res, next) => {
      try {
        const actor = req.authUser!;
        if (!canHardDeleteOperational(actor.role)) {
          await logDenied(
            actor,
            'RBAC_DENIED',
            `room:${req.params.id}`,
            `Role ${actor.role} attempted hard delete of room.`
          );
          res.status(403).json({
            error: 'Managers cannot hard-delete rooms. Use soft archive instead.',
          });
          return;
        }
        await repo.hardDeleteRoom(String(req.params.id));
        await repo.appendAuditLog({
          id: crypto.randomUUID(),
          actorEmail: actor.email,
          actorRole: actor.role,
          action: 'ROOM_HARD_DELETED',
          target: String(req.params.id),
          details: 'Permanently deleted room.',
        });
        res.json({ ok: true });
      } catch (err) {
        next(err);
      }
    }
  );

  app.get(
    '/api/admin/rooms/import/sample',
    requireAuth,
    requireOperationsRole,
    async (req, res, next) => {
      try {
        const format = String(req.query.format ?? 'csv').toLowerCase();
        const types = await repo.listRoomTypes(false);
        const sampleCode = types[0]?.code ?? 'DLX';

        if (format === 'xlsx') {
          const buf = await generateSampleRoomsXlsx(sampleCode);
          res.setHeader(
            'Content-Type',
            'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
          );
          res.setHeader('Content-Disposition', 'attachment; filename="rooms-sample.xlsx"');
          res.send(buf);
          return;
        }

        const csv = generateSampleRoomsCsv(sampleCode);
        res.setHeader('Content-Type', 'text/csv; charset=utf-8');
        res.setHeader('Content-Disposition', 'attachment; filename="rooms-sample.csv"');
        res.send(csv);
      } catch (err) {
        next(err);
      }
    }
  );

  app.post(
    '/api/admin/rooms/import/preview',
    requireAuth,
    requireOperationsRole,
    upload.single('file'),
    async (req, res, next) => {
      try {
        const file = req.file;
        if (!file) {
          res.status(400).json({ error: 'Upload a .csv or .xlsx spreadsheet.' });
          return;
        }
        const [existingRooms, roomTypes] = await Promise.all([
          repo.listRooms(true),
          repo.listRoomTypes(false),
        ]);
        try {
          const preview = await parseAndValidateBulkRooms({
            buffer: file.buffer,
            filename: file.originalname,
            existingRoomNumbers: existingRooms.map((r) => r.roomNumber),
            validRoomTypeCodes: roomTypes.map((t) => t.code),
          });
          res.json(preview);
        } catch (parseErr) {
          res.status(400).json({
            error: parseErr instanceof Error ? parseErr.message : 'Unable to parse spreadsheet',
          });
        }
      } catch (err) {
        next(err);
      }
    }
  );

  app.post(
    '/api/admin/rooms/import/commit',
    requireAuth,
    requireOperationsRole,
    async (req: AuthenticatedRequest, res, next) => {
      try {
        const parsed = commitBulkRoomsSchema.safeParse(req.body);
        if (!parsed.success) {
          res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid import rows' });
          return;
        }
        const created = await repo.bulkCreateRoomsTx(parsed.data.rows);
        await repo.appendAuditLog({
          id: crypto.randomUUID(),
          actorEmail: req.authUser!.email,
          actorRole: req.authUser!.role,
          action: 'ROOMS_BULK_IMPORTED',
          target: `${created.length} rooms`,
          details: `Bulk imported rooms (${created.map((r) => r.roomNumber).join(', ')}) atomically.`,
        });
        res.status(201).json({ createdCount: created.length, rooms: created });
      } catch (err) {
        next(err);
      }
    }
  );

  // =========================================================================
  // ACTIVITIES CATALOG (/admin/activities)
  // =========================================================================
  app.get(
    '/api/admin/activity-categories',
    requireAuth,
    requireDeskRole,
    async (_req, res, next) => {
      try {
        const categories = await repo.listActivityCategories();
        res.json({ categories });
      } catch (err) {
        next(err);
      }
    }
  );

  app.post(
    '/api/admin/activity-categories',
    requireAuth,
    requireOperationsRole,
    async (req: AuthenticatedRequest, res, next) => {
      try {
        const parsed = activityCategorySchema.safeParse(req.body);
        if (!parsed.success) {
          res
            .status(400)
            .json({ error: parsed.error.issues[0]?.message ?? 'Invalid category name' });
          return;
        }
        const category = await repo.createActivityCategory(parsed.data.name);
        await repo.appendAuditLog({
          id: crypto.randomUUID(),
          actorEmail: req.authUser!.email,
          actorRole: req.authUser!.role,
          action: 'ACTIVITY_CATEGORY_CREATED',
          target: category.name,
          details: `Created custom activity category "${category.name}".`,
        });
        res.status(201).json({ category });
      } catch (err) {
        next(err);
      }
    }
  );

  app.patch(
    '/api/admin/activity-categories/:id',
    requireAuth,
    requireOperationsRole,
    async (req: AuthenticatedRequest, res, next) => {
      try {
        const parsed = activityCategorySchema.safeParse(req.body);
        if (!parsed.success) {
          res
            .status(400)
            .json({ error: parsed.error.issues[0]?.message ?? 'Invalid category name' });
          return;
        }
        const category = await repo.renameActivityCategory(
          String(req.params.id),
          parsed.data.name
        );
        await repo.appendAuditLog({
          id: crypto.randomUUID(),
          actorEmail: req.authUser!.email,
          actorRole: req.authUser!.role,
          action: 'ACTIVITY_CATEGORY_RENAMED',
          target: category.name,
          details: `Renamed custom activity category (${category.id}) to "${category.name}".`,
        });
        res.json({ category });
      } catch (err) {
        next(err);
      }
    }
  );

  app.delete(
    '/api/admin/activity-categories/:id',
    requireAuth,
    requireOperationsRole,
    async (req: AuthenticatedRequest, res, next) => {
      try {
        const id = String(req.params.id);
        const existing = await repo.findActivityCategoryById(id);
        await repo.deleteActivityCategory(id);
        await repo.appendAuditLog({
          id: crypto.randomUUID(),
          actorEmail: req.authUser!.email,
          actorRole: req.authUser!.role,
          action: 'ACTIVITY_CATEGORY_DELETED',
          target: existing?.name ?? id,
          details: `Deleted custom activity category "${existing?.name ?? id}".`,
        });
        res.json({ ok: true });
      } catch (err) {
        next(err);
      }
    }
  );

  app.get('/api/admin/activities', requireAuth, requireDeskRole, async (req, res, next) => {
    try {
      const includeArchived = req.query.includeArchived === 'true';
      const activities = await repo.listActivities({ includeArchived });
      res.json({ activities });
    } catch (err) {
      next(err);
    }
  });

  app.post(
    '/api/admin/activities/image',
    requireAuth,
    requireOperationsRole,
    upload.single('image'),
    async (req, res, next) => {
      try {
        const file = req.file;
        if (!file) {
          res.status(400).json({ error: 'Select a PNG, JPG, or WebP image.' });
          return;
        }
        const mimeExt = getAllowedLogoExtension(file.mimetype);
        const signatureExt = detectImageSignatureExtension(file.buffer);
        if (!mimeExt || !signatureExt) {
          res.status(400).json({ error: 'Only valid PNG, JPG, and WebP images are permitted.' });
          return;
        }
        const safeFilename = `activity-${crypto.randomUUID()}${signatureExt}`;
        const destination = resolveSafeUploadPath(uploadsDir, safeFilename);
        if (!destination) {
          res.status(400).json({ error: 'Invalid upload destination' });
          return;
        }
        await fs.mkdir(path.dirname(destination), { recursive: true });
        await fs.writeFile(destination, file.buffer);
        res.json({ imageUrl: `/uploads/${safeFilename}` });
      } catch (err) {
        next(err);
      }
    }
  );

  app.post(
    '/api/admin/activities',
    requireAuth,
    requireOperationsRole,
    async (req: AuthenticatedRequest, res, next) => {
      try {
        const parsed = activitySchema.safeParse(req.body);
        if (!parsed.success) {
          res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid activity' });
          return;
        }
        const categories = await repo.listActivityCategories();
        const matchedCat = categories.find(
          (c) => c.name.toLowerCase() === parsed.data.category.trim().toLowerCase()
        );
        if (!matchedCat) {
          res.status(400).json({
            error: 'Select an existing custom activity category or create one first.',
          });
          return;
        }
        const created = await repo.createActivity({
          ...parsed.data,
          category: matchedCat.name,
        });
        await repo.appendAuditLog({
          id: crypto.randomUUID(),
          actorEmail: req.authUser!.email,
          actorRole: req.authUser!.role,
          action: 'ACTIVITY_CREATED',
          target: created.name,
          details: `Created ${created.category} activity (${created.priceCents} cents, cap ${created.maxCapacityPerSlot}).`,
        });
        res.status(201).json({ activity: created });
      } catch (err) {
        next(err);
      }
    }
  );

  app.put(
    '/api/admin/activities/:id',
    requireAuth,
    requireOperationsRole,
    async (req: AuthenticatedRequest, res, next) => {
      try {
        const parsed = activitySchema.safeParse(req.body);
        if (!parsed.success) {
          res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid activity' });
          return;
        }
        const categories = await repo.listActivityCategories();
        const matchedCat = categories.find(
          (c) => c.name.toLowerCase() === parsed.data.category.trim().toLowerCase()
        );
        if (!matchedCat) {
          res.status(400).json({
            error: 'Select an existing custom activity category or create one first.',
          });
          return;
        }
        const updated = await repo.updateActivity(String(req.params.id), {
          ...parsed.data,
          category: matchedCat.name,
        });
        await repo.appendAuditLog({
          id: crypto.randomUUID(),
          actorEmail: req.authUser!.email,
          actorRole: req.authUser!.role,
          action: 'ACTIVITY_UPDATED',
          target: updated.name,
          details: `Updated ${updated.category} activity (${updated.priceCents} cents).`,
        });
        res.json({ activity: updated });
      } catch (err) {
        next(err);
      }
    }
  );

  app.post(
    '/api/admin/activities/:id/archive',
    requireAuth,
    requireOperationsRole,
    async (req: AuthenticatedRequest, res, next) => {
      try {
        const archived = await repo.archiveActivity(String(req.params.id));
        await repo.appendAuditLog({
          id: crypto.randomUUID(),
          actorEmail: req.authUser!.email,
          actorRole: req.authUser!.role,
          action: 'ACTIVITY_ARCHIVED',
          target: archived.name,
          details: `Archived activity "${archived.name}".`,
        });
        res.json({ activity: archived });
      } catch (err) {
        next(err);
      }
    }
  );

  app.delete(
    '/api/admin/activities/:id',
    requireAuth,
    requireOperationsRole,
    async (req: AuthenticatedRequest, res, next) => {
      try {
        const actor = req.authUser!;
        if (!canHardDeleteOperational(actor.role)) {
          await logDenied(
            actor,
            'RBAC_DENIED',
            `activity:${req.params.id}`,
            `Role ${actor.role} attempted hard delete of activity.`
          );
          res.status(403).json({
            error: 'Managers cannot hard-delete activities. Use soft archive instead.',
          });
          return;
        }
        await repo.hardDeleteActivity(String(req.params.id));
        await repo.appendAuditLog({
          id: crypto.randomUUID(),
          actorEmail: actor.email,
          actorRole: actor.role,
          action: 'ACTIVITY_HARD_DELETED',
          target: String(req.params.id),
          details: 'Permanently deleted activity.',
        });
        res.json({ ok: true });
      } catch (err) {
        next(err);
      }
    }
  );

  // =========================================================================
  // DYNAMIC PRICE MODIFIERS (/admin/pricing) — ADMIN/MASTER_ADMIN MUTATE, MANAGER VIEW
  // =========================================================================
  app.get(
    '/api/admin/pricing-modifiers',
    requireAuth,
    requireOperationsRole,
    async (_req, res, next) => {
      try {
        const modifiers = await repo.listPriceModifiers();
        res.json({ modifiers });
      } catch (err) {
        next(err);
      }
    }
  );

  app.post(
    '/api/admin/pricing-modifiers',
    requireAuth,
    requireOperationsRole,
    async (req: AuthenticatedRequest, res, next) => {
      try {
        const actor = req.authUser!;
        if (!canMutatePricingModifiers(actor.role)) {
          await logDenied(
            actor,
            'RBAC_DENIED',
            '/api/admin/pricing-modifiers',
            `Role ${actor.role} attempted to create a price modifier.`
          );
          res.status(403).json({
            error: 'Only Administrators can create or modify pricing rules.',
          });
          return;
        }

        const parsed = priceModifierSchema.safeParse(req.body);
        if (!parsed.success) {
          res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid modifier' });
          return;
        }
        const created = await repo.createPriceModifier(parsed.data);
        await repo.appendAuditLog({
          id: crypto.randomUUID(),
          actorEmail: actor.email,
          actorRole: actor.role,
          action: 'PRICE_MODIFIER_CREATED',
          target: created.name,
          details: `Created ${created.conditionType} modifier (${created.percentageBps} bps, ${created.stackMode}, scope=${created.targetScope}).`,
        });
        res.status(201).json({ modifier: created });
      } catch (err) {
        next(err);
      }
    }
  );

  app.put(
    '/api/admin/pricing-modifiers/:id',
    requireAuth,
    requireOperationsRole,
    async (req: AuthenticatedRequest, res, next) => {
      try {
        const actor = req.authUser!;
        if (!canMutatePricingModifiers(actor.role)) {
          await logDenied(
            actor,
            'RBAC_DENIED',
            `/api/admin/pricing-modifiers/${req.params.id}`,
            `Role ${actor.role} attempted to update a price modifier.`
          );
          res.status(403).json({
            error: 'Only Administrators can create or modify pricing rules.',
          });
          return;
        }

        const parsed = priceModifierSchema.safeParse(req.body);
        if (!parsed.success) {
          res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid modifier' });
          return;
        }
        const updated = await repo.updatePriceModifier(String(req.params.id), parsed.data);
        await repo.appendAuditLog({
          id: crypto.randomUUID(),
          actorEmail: actor.email,
          actorRole: actor.role,
          action: 'PRICE_MODIFIER_UPDATED',
          target: updated.name,
          details: `Updated modifier (${updated.percentageBps} bps, active=${updated.isActive}).`,
        });
        res.json({ modifier: updated });
      } catch (err) {
        next(err);
      }
    }
  );

  app.delete(
    '/api/admin/pricing-modifiers/:id',
    requireAuth,
    requireOperationsRole,
    async (req: AuthenticatedRequest, res, next) => {
      try {
        const actor = req.authUser!;
        if (!canMutatePricingModifiers(actor.role)) {
          await logDenied(
            actor,
            'RBAC_DENIED',
            `/api/admin/pricing-modifiers/${req.params.id}`,
            `Role ${actor.role} attempted to delete a price modifier.`
          );
          res.status(403).json({
            error: 'Only Administrators can delete pricing rules.',
          });
          return;
        }

        await repo.deletePriceModifier(String(req.params.id));
        await repo.appendAuditLog({
          id: crypto.randomUUID(),
          actorEmail: actor.email,
          actorRole: actor.role,
          action: 'PRICE_MODIFIER_DELETED',
          target: String(req.params.id),
          details: 'Deleted pricing modifier rule.',
        });
        res.json({ ok: true });
      } catch (err) {
        next(err);
      }
    }
  );

  app.post(
    '/api/admin/pricing-modifiers/simulate',
    requireAuth,
    requireOperationsRole,
    async (req, res, next) => {
      try {
        const parsed = simulatePricingSchema.safeParse(req.body);
        if (!parsed.success) {
          res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid simulation input' });
          return;
        }
        const [rooms, roomTypes, reservations, modifiers, settings] = await Promise.all([
          repo.listRooms(false),
          repo.listRoomTypes(false),
          repo.listReservations(),
          repo.listPriceModifiers(),
          repo.getHotelSettings(),
        ]);

        let targetRoom: RoomRecord | undefined;
        if (parsed.data.roomId) {
          targetRoom = rooms.find((r) => r.id === parsed.data.roomId);
        }
        if (!targetRoom && parsed.data.roomTypeId) {
          targetRoom = rooms.find((r) => r.roomTypeId === parsed.data.roomTypeId);
          if (!targetRoom) {
            const rt = roomTypes.find((t) => t.id === parsed.data.roomTypeId);
            if (rt) {
              targetRoom = {
                id: `sim-${rt.id}`,
                roomNumber: 'Preview',
                floor: '1',
                roomTypeId: rt.id,
                roomTypeName: rt.name,
                roomTypeCode: rt.code,
                baseRateCents: rt.baseRateCents,
                maxOccupancy: rt.maxOccupancy,
                housekeepingStatus: HousekeepingStatus.CLEAN,
                notes: '',
                archivedAt: null,
                createdAt: rt.createdAt,
                updatedAt: rt.updatedAt,
              };
            }
          }
        }

        if (!targetRoom) {
          res.status(404).json({ error: 'Selected room or room type not found.' });
          return;
        }

        const quote = calculateStayPricing({
          room: targetRoom,
          rooms,
          reservations,
          modifiers,
          checkInDate: parsed.data.checkInDate,
          checkOutDate: parsed.data.checkOutDate,
          taxRateBasisPoints: settings.taxRateBasisPoints,
        });
        res.json({ quote });
      } catch (err) {
        next(err);
      }
    }
  );

  app.post(
    '/api/desk/pricing-quote',
    requireAuth,
    requireDeskRole,
    async (req: AuthenticatedRequest, res, next) => {
      try {
        const parsed = deskPricingQuoteSchema.safeParse(req.body);
        if (!parsed.success) {
          res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid quote request' });
          return;
        }
        if (
          parsed.data.overrideNightlyRateCents != null &&
          !canOverrideRoomRates(req.authUser!.role)
        ) {
          res.status(403).json({
            error: 'Manager or Administrator privileges required to preview override rates.',
          });
          return;
        }

        const [rooms, reservations, modifiers, settings] = await Promise.all([
          repo.listRooms(false),
          repo.listReservations(),
          repo.listPriceModifiers(),
          repo.getHotelSettings(),
        ]);
        const room = rooms.find((r) => r.id === parsed.data.roomId);
        if (!room) {
          res.status(404).json({ error: 'Room not found' });
          return;
        }
        const quote = calculateStayPricing({
          room,
          rooms,
          reservations,
          modifiers,
          checkInDate: parsed.data.checkInDate,
          checkOutDate: parsed.data.checkOutDate,
          taxRateBasisPoints: settings.taxRateBasisPoints,
          overrideNightlyRateCents: parsed.data.overrideNightlyRateCents ?? null,
        });
        res.json({ quote });
      } catch (err) {
        next(err);
      }
    }
  );

  // =========================================================================
  // STAFF FRONT DESK PMS (/desk & /desk/housekeeping)
  // =========================================================================
  app.get('/api/desk/tape-chart', requireAuth, requireDeskRole, async (_req, res, next) => {
    try {
      const [settings, roomTypes, rooms, reservations, activities] = await Promise.all([
        repo.getHotelSettings(),
        repo.listRoomTypes(false),
        repo.listRooms(false),
        repo.listReservations(),
        repo.listActivities({ activeOnly: true }),
      ]);
      const todayIso = new Date().toISOString().slice(0, 10);
      const arrivalsToday = reservations.filter(
        (r) => r.checkInDate === todayIso && r.status === ReservationStatus.CONFIRMED
      ).length;
      const departuresToday = reservations.filter(
        (r) => r.checkOutDate === todayIso && r.status === ReservationStatus.CHECKED_IN
      ).length;
      const inHouseGuests = reservations.filter(
        (r) => r.status === ReservationStatus.CHECKED_IN
      ).length;

      res.json({
        property: toGuestBranding(settings),
        dbType: repo.getDialect(),
        loyaltyConfig: toLoyaltyConfig(settings),
        roomTypes,
        rooms,
        reservations,
        activities,
        stats: {
          arrivalsToday,
          departuresToday,
          inHouseGuests,
          totalRooms: rooms.length,
        },
      });
    } catch (err) {
      next(err);
    }
  });

  app.get('/api/desk/overview', requireAuth, requireDeskRole, async (_req, res, next) => {
    try {
      const [settings, rooms, reservations] = await Promise.all([
        repo.getHotelSettings(),
        repo.listRooms(false),
        repo.listReservations(),
      ]);
      const todayIso = new Date().toISOString().slice(0, 10);
      res.json({
        property: toGuestBranding(settings),
        dbType: repo.getDialect(),
        stats: {
          arrivalsToday: reservations.filter(
            (r) => r.checkInDate === todayIso && r.status === ReservationStatus.CONFIRMED
          ).length,
          departuresToday: reservations.filter(
            (r) => r.checkOutDate === todayIso && r.status === ReservationStatus.CHECKED_IN
          ).length,
          inHouseGuests: reservations.filter((r) => r.status === ReservationStatus.CHECKED_IN)
            .length,
          availableRooms: rooms.length,
        },
      });
    } catch (err) {
      next(err);
    }
  });

  app.get('/api/reservations/:id', requireAuth, requireDeskRole, async (req, res, next) => {
    try {
      const stay = await repo.findReservationWithFolio(String(req.params.id));
      if (!stay) {
        res.status(404).json({ error: 'Reservation not found' });
        return;
      }
      res.json(stay);
    } catch (err) {
      next(err);
    }
  });

  app.post(
    '/api/reservations',
    requireAuth,
    requireBillingRole,
    async (req: AuthenticatedRequest, res, next) => {
      try {
        const parsed = createReservationSchema.safeParse(req.body);
        if (!parsed.success) {
          res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid reservation' });
          return;
        }

        const actor = req.authUser!;
        if (
          parsed.data.overrideNightlyRateCents != null &&
          !canOverrideRoomRates(actor.role)
        ) {
          await logDenied(
            actor,
            'RBAC_DENIED',
            parsed.data.roomId,
            `Role ${actor.role} attempted unauthorized nightly rate override (${parsed.data.overrideNightlyRateCents} cents).`
          );
          res.status(403).json({
            error: 'Manager or Administrator privileges required to override nightly room rates.',
          });
          return;
        }

        const stay = await repo.createReservationTx(parsed.data, actor.email);
        const overrideDetail =
          parsed.data.overrideNightlyRateCents != null
            ? ` (Nightly rate override ${parsed.data.overrideNightlyRateCents}c${parsed.data.overrideReason ? `: ${parsed.data.overrideReason}` : ''})`
            : '';
        await repo.appendAuditLog({
          id: crypto.randomUUID(),
          actorEmail: actor.email,
          actorRole: actor.role,
          action: 'RESERVATION_CREATED',
          target: stay.reservation.confirmationCode,
          details: `Booked ${stay.reservation.guestName} in Room ${stay.reservation.roomNumber ?? ''} (${stay.reservation.checkInDate} to ${stay.reservation.checkOutDate})${overrideDetail}.`,
        });

        // Async booking confirmation email honoring Admin SMTP toggles
        void sendBookingConfirmationEmail({ repo, cryptoSvc, stay });

        res.status(201).json(stay);
      } catch (err) {
        next(err);
      }
    }
  );

  app.post(
    '/api/reservations/:id/check-in',
    requireAuth,
    requireBillingRole,
    async (req: AuthenticatedRequest, res, next) => {
      try {
        const stay = await repo.checkInReservationTx(String(req.params.id), req.authUser!.email);
        res.json(stay);
      } catch (err) {
        next(err);
      }
    }
  );

  app.post(
    '/api/reservations/:id/move',
    requireAuth,
    requireBillingRole,
    async (req: AuthenticatedRequest, res, next) => {
      try {
        const parsed = moveRoomSchema.safeParse(req.body);
        if (!parsed.success) {
          res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Target room required' });
          return;
        }
        const stay = await repo.moveReservationRoomTx(
          String(req.params.id),
          parsed.data.targetRoomId,
          req.authUser!.email
        );
        res.json(stay);
      } catch (err) {
        next(err);
      }
    }
  );

  app.post(
    '/api/reservations/:id/check-out',
    requireAuth,
    requireBillingRole,
    async (req: AuthenticatedRequest, res, next) => {
      try {
        const stay = await repo.checkOutReservationTx(String(req.params.id), req.authUser!.email);
        const settings = await repo.getHotelSettings();
        const invoicePdf = await generateFinalTaxInvoicePdf({ settings, stay, uploadsDir });
        void sendCheckoutInvoiceEmail({ repo, cryptoSvc, stay, invoicePdf });
        res.json(stay);
      } catch (err) {
        next(err);
      }
    }
  );

  app.post(
    '/api/reservations/:id/cancel',
    requireAuth,
    requireBillingRole,
    async (req: AuthenticatedRequest, res, next) => {
      try {
        const stay = await repo.cancelReservationTx(String(req.params.id), req.authUser!.email);
        res.json(stay);
      } catch (err) {
        next(err);
      }
    }
  );

  app.post(
    '/api/reservations/:id/folio/activity',
    requireAuth,
    requireBillingRole,
    async (req: AuthenticatedRequest, res, next) => {
      try {
        const parsed = addFolioActivitySchema.safeParse(req.body);
        if (!parsed.success) {
          res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid activity charge' });
          return;
        }
        const stay = await repo.addFolioActivityChargeTx({
          reservationId: String(req.params.id),
          activityId: parsed.data.activityId,
          quantity: parsed.data.quantity,
          actorEmail: req.authUser!.email,
        });
        res.json(stay);
      } catch (err) {
        next(err);
      }
    }
  );

  app.post(
    '/api/reservations/:id/folio/payment',
    requireAuth,
    requireBillingRole,
    async (req: AuthenticatedRequest, res, next) => {
      try {
        const parsed = addCounterPaymentSchema.safeParse(req.body);
        if (!parsed.success) {
          res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid payment' });
          return;
        }
        const stay = await repo.addCounterPaymentTx({
          reservationId: String(req.params.id),
          amountCents: parsed.data.amountCents,
          paymentMethod: parsed.data.paymentMethod,
          referenceNote: parsed.data.referenceNote,
          actorEmail: req.authUser!.email,
        });
        await repo.appendAuditLog({
          id: crypto.randomUUID(),
          actorEmail: req.authUser!.email,
          actorRole: req.authUser!.role,
          action: 'COUNTER_PAYMENT_RECORDED',
          target: stay.reservation.confirmationCode,
          details: `Collected ${parsed.data.amountCents} cents via ${parsed.data.paymentMethod}.`,
        });
        res.json(stay);
      } catch (err) {
        next(err);
      }
    }
  );

  app.post(
    '/api/reservations/:id/folio/redeem-loyalty',
    requireAuth,
    requireBillingRole,
    async (req: AuthenticatedRequest, res, next) => {
      try {
        const parsed = redeemLoyaltySchema.safeParse(req.body);
        if (!parsed.success) {
          res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid points' });
          return;
        }
        const stay = await repo.redeemLoyaltyPointsTx({
          reservationId: String(req.params.id),
          pointsToRedeem: parsed.data.pointsToRedeem,
          actorEmail: req.authUser!.email,
        });
        res.json(stay);
      } catch (err) {
        next(err);
      }
    }
  );

  app.post(
    '/api/reservations/:id/folio/void-credit',
    requireAuth,
    requireOperationsRole,
    async (req: AuthenticatedRequest, res, next) => {
      try {
        const parsed = voidOrCreditSchema.safeParse(req.body);
        if (!parsed.success) {
          res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid adjustment' });
          return;
        }
        const stay = await repo.addVoidOrCreditNoteTx({
          reservationId: String(req.params.id),
          mode: parsed.data.mode,
          amountCents: parsed.data.amountCents,
          reason: parsed.data.reason,
          referenceEntryId: parsed.data.referenceEntryId,
          actorEmail: req.authUser!.email,
        });
        res.json(stay);
      } catch (err) {
        next(err);
      }
    }
  );

  app.get(
    '/api/reservations/:id/pdf/receipt',
    requireAuth,
    requireDeskRole,
    async (req, res, next) => {
      try {
        const stay = await repo.findReservationWithFolio(String(req.params.id));
        if (!stay) {
          res.status(404).json({ error: 'Reservation not found' });
          return;
        }
        const settings = await repo.getHotelSettings();
        const pdf = await generateCheckInReceiptPdf({ settings, stay, uploadsDir });
        res.setHeader('Content-Type', 'application/pdf');
        res.setHeader(
          'Content-Disposition',
          `inline; filename="receipt-${stay.reservation.confirmationCode}.pdf"`
        );
        res.send(pdf);
      } catch (err) {
        next(err);
      }
    }
  );

  app.get(
    '/api/reservations/:id/pdf/invoice',
    requireAuth,
    requireDeskRole,
    async (req, res, next) => {
      try {
        const stay = await repo.findReservationWithFolio(String(req.params.id));
        if (!stay) {
          res.status(404).json({ error: 'Reservation not found' });
          return;
        }
        const settings = await repo.getHotelSettings();
        const pdf = await generateFinalTaxInvoicePdf({ settings, stay, uploadsDir });
        const inv = stay.reservation.finalInvoiceNumber ?? stay.reservation.confirmationCode;
        res.setHeader('Content-Type', 'application/pdf');
        res.setHeader('Content-Disposition', `inline; filename="invoice-${inv}.pdf"`);
        res.send(pdf);
      } catch (err) {
        next(err);
      }
    }
  );

  // Housekeeping & Maintenance Issues
  app.patch(
    '/api/housekeeping/rooms/:id',
    requireAuth,
    requireDeskRole,
    async (req: AuthenticatedRequest, res, next) => {
      try {
        const parsed = updateHousekeepingSchema.safeParse(req.body);
        if (!parsed.success) {
          res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid status' });
          return;
        }
        const updated = await repo.updateRoomHousekeepingStatus(
          String(req.params.id),
          parsed.data.housekeepingStatus
        );
        await repo.appendAuditLog({
          id: crypto.randomUUID(),
          actorEmail: req.authUser!.email,
          actorRole: req.authUser!.role,
          action: 'HOUSEKEEPING_STATUS_UPDATED',
          target: updated.roomNumber,
          details: `Room ${updated.roomNumber} marked ${updated.housekeepingStatus}.`,
        });
        res.json({ room: updated });
      } catch (err) {
        next(err);
      }
    }
  );

  app.get('/api/housekeeping/issues', requireAuth, requireDeskRole, async (_req, res, next) => {
    try {
      const issues = await repo.listMaintenanceIssues();
      res.json({ issues });
    } catch (err) {
      next(err);
    }
  });

  app.post(
    '/api/housekeeping/issues',
    requireAuth,
    requireDeskRole,
    async (req: AuthenticatedRequest, res, next) => {
      try {
        const parsed = createMaintenanceIssueSchema.safeParse(req.body);
        if (!parsed.success) {
          res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid issue' });
          return;
        }
        const issue = await repo.createMaintenanceIssue(parsed.data, req.authUser!.email);
        await repo.appendAuditLog({
          id: crypto.randomUUID(),
          actorEmail: req.authUser!.email,
          actorRole: req.authUser!.role,
          action: 'MAINTENANCE_ISSUE_REPORTED',
          target: issue.roomNumber ?? issue.roomId,
          details: `[${issue.severity}] ${issue.title}`,
        });
        res.status(201).json({ issue });
      } catch (err) {
        next(err);
      }
    }
  );

  app.patch(
    '/api/housekeeping/issues/:id',
    requireAuth,
    requireDeskRole,
    async (req: AuthenticatedRequest, res, next) => {
      try {
        const parsed = updateMaintenanceStatusSchema.safeParse(req.body);
        if (!parsed.success) {
          res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid status' });
          return;
        }
        const issue = await repo.updateMaintenanceStatus(
          String(req.params.id),
          parsed.data.status,
          req.authUser!.email
        );
        await repo.appendAuditLog({
          id: crypto.randomUUID(),
          actorEmail: req.authUser!.email,
          actorRole: req.authUser!.role,
          action: 'MAINTENANCE_ISSUE_UPDATED',
          target: issue.roomNumber ?? issue.roomId,
          details: `Issue "${issue.title}" marked ${issue.status}.`,
        });
        res.json({ issue });
      } catch (err) {
        next(err);
      }
    }
  );

  // =========================================================================
  // GUEST STAY API (/) — 100% LOCAL ROOM + CHECK-IN CODE ONLY
  // =========================================================================
  app.post('/api/guest/auth/checkin-code', async (req, res, next) => {
    try {
      const ipKey = req.ip || 'unknown';
      const limitStatus = guestLoginLimiter.check(ipKey);
      if (!limitStatus.allowed) {
        res.setHeader('Retry-After', String(limitStatus.retryAfterSeconds));
        res.status(429).json({
          error: 'Too many check-in code attempts. Wait a few minutes or contact Front Desk.',
        });
        return;
      }

      const rawCaptchaToken =
        typeof req.body?.captchaToken === 'string' ? req.body.captchaToken : undefined;
      if (!(await enforceGuestCaptcha(req, res, 'guestStayLogin', rawCaptchaToken))) {
        return;
      }

      const parsed = guestCheckInCodeLoginSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid code format' });
        return;
      }

      const settings = await repo.getHotelSettings();
      if (isLegalConsentRequired(settings) && parsed.data.legalConsentAccepted !== true) {
        res.status(400).json({
          error: 'Please accept the Terms of Service and Privacy Policy before continuing.',
        });
        return;
      }

      const stayRec = await repo.findActiveStayByRoomAndCode(
        parsed.data.roomNumber,
        parsed.data.accessCode
      );
      if (!stayRec) {
        guestLoginLimiter.recordFailure(ipKey);
        res.status(401).json({
          error:
            'No active checked-in stay matched that Room Number and 6-character code. Codes expire upon check-out.',
        });
        return;
      }

      guestLoginLimiter.reset(ipKey);

      if (isLegalConsentRequired(settings)) {
        const consentAt = new Date().toISOString();
        await repo.recordReservationLegalConsent(stayRec.id, consentAt);
        await repo.appendAuditLog({
          id: crypto.randomUUID(),
          actorEmail: stayRec.guestEmail,
          actorRole: 'GUEST',
          action: 'LEGAL_CONSENT_ACCEPTED',
          target: stayRec.confirmationCode,
          details: `Accepted property legal policies during Guest Stay login at ${consentAt}.`,
        });
      }

      const rawToken = generateSessionToken();
      const session = await repo.createGuestSession({
        tokenHash: hashSessionToken(rawToken),
        authMethod: 'CHECKIN_CODE',
        guestEmail: stayRec.guestEmail,
        guestName: stayRec.guestName,
        reservationId: stayRec.id,
        expiresAt: new Date(Date.now() + GUEST_SESSION_TTL_MS).toISOString(),
      });

      res.json(await buildGuestSessionInfo(session, rawToken));
    } catch (err) {
      next(err);
    }
  });

  // =========================================================================
  // LOYALTY MEMBERS API (/loyalty) — WORKOS AUTHKIT ONLY
  // =========================================================================
  app.get('/api/loyalty/auth/workos/start', async (req, res, next) => {
    try {
      const settings = await repo.getHotelSettings();
      if (!settings.loyaltyEnabled) {
        res.status(403).json({ error: 'Loyalty portal unavailable' });
        return;
      }
      const consentHeader = req.header('x-legal-consent')?.toLowerCase() === 'true';
      const consentQuery = String(req.query.legalConsentAccepted ?? '').toLowerCase() === 'true';
      if (isLegalConsentRequired(settings) && !consentHeader && !consentQuery) {
        res.status(400).json({
          error: 'Please accept the Terms of Service and Privacy Policy before signing in.',
        });
        return;
      }
      const headerToken = req.header('x-captcha-token');
      const queryToken =
        typeof req.query.captchaToken === 'string' ? req.query.captchaToken : undefined;
      if (!(await enforceGuestCaptcha(req, res, 'loyaltyStayLink', headerToken ?? queryToken))) {
        return;
      }
      const fallbackRedirectUri = `${getRequestOrigin(req)}/api/auth/loyalty/workos/callback`;
      try {
        const { authorizationUrl } = buildWorkosAuthKitUrl({
          settings,
          cryptoSvc,
          fallbackRedirectUri,
        });
        if (isLegalConsentRequired(settings)) {
          await repo.appendAuditLog({
            id: crypto.randomUUID(),
            actorEmail: 'loyalty-signin',
            actorRole: 'GUEST',
            action: 'LEGAL_CONSENT_ACCEPTED',
            target: 'loyalty-workos',
            details: `Accepted property legal policies before WorkOS Loyalty sign-in at ${new Date().toISOString()}.`,
          });
        }
        res.json({ authorizationUrl });
      } catch (err) {
        res.status(400).json({
          error: err instanceof Error ? err.message : 'Loyalty portal unavailable',
        });
      }
    } catch (err) {
      next(err);
    }
  });

  app.get('/api/auth/loyalty/workos/callback', async (req, res) => {
    try {
      const settings = await repo.getHotelSettings();
      if (!settings.loyaltyEnabled) {
        res.redirect(
          302,
          `/loyalty?authError=${encodeURIComponent('Loyalty portal unavailable')}`
        );
        return;
      }

      const authError = typeof req.query.error === 'string' ? req.query.error.trim() : '';
      const authErrorDesc =
        typeof req.query.error_description === 'string'
          ? req.query.error_description.trim()
          : '';
      if (authError) {
        res.redirect(
          302,
          `/loyalty?authError=${encodeURIComponent(authErrorDesc || authError)}`
        );
        return;
      }

      const code = typeof req.query.code === 'string' ? req.query.code.trim() : '';
      const state = typeof req.query.state === 'string' ? req.query.state.trim() : '';
      if (!code || !state || !verifyWorkosState(state)) {
        res.redirect(
          302,
          `/loyalty?authError=${encodeURIComponent(
            'Invalid or expired WorkOS CSRF state parameter.'
          )}`
        );
        return;
      }

      const workosUser = await authenticateWorkosCode({ settings, cryptoSvc, code });
      const activeStay = await repo.findActiveStayByGuestEmail(workosUser.email);

      const rawToken = generateSessionToken();
      await repo.createGuestSession({
        tokenHash: hashSessionToken(rawToken),
        authMethod: 'WORKOS_AUTHKIT',
        guestEmail: workosUser.email,
        guestName: workosUser.fullName,
        reservationId: activeStay?.id ?? null,
        expiresAt: new Date(Date.now() + GUEST_SESSION_TTL_MS).toISOString(),
      });

      setLoyaltySessionCookie(req, res, rawToken);
      res.redirect(302, '/loyalty');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to complete WorkOS AuthKit sign-in.';
      res.redirect(302, `/loyalty?authError=${encodeURIComponent(msg)}`);
    }
  });

  app.post('/api/loyalty/auth/workos/exchange', async (req, res, next) => {
    try {
      const settings = await repo.getHotelSettings();
      if (!settings.loyaltyEnabled) {
        res.status(403).json({ error: 'Loyalty portal unavailable' });
        return;
      }
      const code = typeof req.body?.code === 'string' ? req.body.code.trim() : '';
      const state = typeof req.body?.state === 'string' ? req.body.state.trim() : '';
      if (!code) {
        res.status(400).json({ error: 'Missing WorkOS authorization code' });
        return;
      }
      if (!state || !verifyWorkosState(state)) {
        res.status(400).json({ error: 'Invalid or expired WorkOS CSRF state parameter' });
        return;
      }

      const workosUser = await authenticateWorkosCode({ settings, cryptoSvc, code });
      const activeStay = await repo.findActiveStayByGuestEmail(workosUser.email);

      const rawToken = generateSessionToken();
      const session = await repo.createGuestSession({
        tokenHash: hashSessionToken(rawToken),
        authMethod: 'WORKOS_AUTHKIT',
        guestEmail: workosUser.email,
        guestName: workosUser.fullName,
        reservationId: activeStay?.id ?? null,
        expiresAt: new Date(Date.now() + GUEST_SESSION_TTL_MS).toISOString(),
      });

      setLoyaltySessionCookie(req, res, rawToken);
      res.json(await buildLoyaltySessionInfo(session, rawToken));
    } catch (err) {
      next(err);
    }
  });

  app.get(
    '/api/loyalty/me',
    requireGuestAuth,
    async (req: GuestAuthenticatedRequest, res, next) => {
      try {
        if (req.guestSession!.authMethod !== 'WORKOS_AUTHKIT') {
          res.status(403).json({ error: 'Loyalty member session required.' });
          return;
        }
        res.json(await buildLoyaltySessionInfo(req.guestSession!, req.guestRawToken!));
      } catch (err) {
        next(err);
      }
    }
  );

  app.post(
    '/api/loyalty/link-stay',
    requireGuestAuth,
    async (req: GuestAuthenticatedRequest, res, next) => {
      try {
        if (req.guestSession!.authMethod !== 'WORKOS_AUTHKIT') {
          res.status(403).json({ error: 'Loyalty member session required.' });
          return;
        }
        const rawCaptchaToken =
          typeof req.body?.captchaToken === 'string' ? req.body.captchaToken : undefined;
        if (!(await enforceGuestCaptcha(req, res, 'loyaltyStayLink', rawCaptchaToken))) {
          return;
        }
        const parsed = guestLinkStaySchema.safeParse(req.body);
        if (!parsed.success) {
          res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid stay lookup' });
          return;
        }
        const settings = await repo.getHotelSettings();
        if (isLegalConsentRequired(settings) && parsed.data.legalConsentAccepted !== true) {
          res.status(400).json({
            error: 'Please accept the Terms of Service and Privacy Policy before linking your stay.',
          });
          return;
        }
        const matched = await repo.findActiveStayByLastNameAndCode(
          parsed.data.lastName,
          parsed.data.accessCode
        );
        if (!matched) {
          res.status(404).json({
            error: 'No checked-in stay matched that Last Name and 6-character Check-In Code.',
          });
          return;
        }
        if (isLegalConsentRequired(settings)) {
          const consentAt = new Date().toISOString();
          await repo.recordReservationLegalConsent(matched.id, consentAt);
          await repo.appendAuditLog({
            id: crypto.randomUUID(),
            actorEmail: req.guestSession!.guestEmail || matched.guestEmail,
            actorRole: 'GUEST',
            action: 'LEGAL_CONSENT_ACCEPTED',
            target: matched.confirmationCode,
            details: `Accepted property legal policies while linking Loyalty stay at ${consentAt}.`,
          });
        }
        await repo.linkGuestSessionReservation(req.guestSession!.tokenHash, matched.id);
        const updatedSession: GuestSessionRecord = {
          ...req.guestSession!,
          reservationId: matched.id,
        };
        res.json(await buildLoyaltySessionInfo(updatedSession, req.guestRawToken!));
      } catch (err) {
        next(err);
      }
    }
  );

  app.get('/api/guest/me', requireGuestAuth, async (req: GuestAuthenticatedRequest, res, next) => {
    try {
      res.json(await buildGuestSessionInfo(req.guestSession!, req.guestRawToken!));
    } catch (err) {
      next(err);
    }
  });

  app.post(
    '/api/guest/logout',
    requireGuestAuth,
    async (req: GuestAuthenticatedRequest, res, next) => {
      try {
        await repo.deleteGuestSession(req.guestSession!.tokenHash);
        clearLoyaltySessionCookie(req, res);
        res.json({ ok: true });
      } catch (err) {
        next(err);
      }
    }
  );

  app.post(
    '/api/guest/link-stay',
    requireGuestAuth,
    async (req: GuestAuthenticatedRequest, res, next) => {
      try {
        const parsed = guestLinkStaySchema.safeParse(req.body);
        if (!parsed.success) {
          res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid stay lookup' });
          return;
        }
        const matched = await repo.findActiveStayByLastNameAndCode(
          parsed.data.lastName,
          parsed.data.accessCode
        );
        if (!matched) {
          res.status(404).json({
            error: 'No checked-in stay matched that Last Name and 6-character Check-In Code.',
          });
          return;
        }
        await repo.linkGuestSessionReservation(req.guestSession!.tokenHash, matched.id);
        const updatedSession: GuestSessionRecord = {
          ...req.guestSession!,
          reservationId: matched.id,
        };
        res.json(await buildGuestSessionInfo(updatedSession, req.guestRawToken!));
      } catch (err) {
        next(err);
      }
    }
  );

  app.get('/api/guest/activities', async (_req, res, next) => {
    try {
      const activities = await repo.listActivities({ activeOnly: true });
      res.json({ activities });
    } catch (err) {
      next(err);
    }
  });

  app.get('/api/guest/activities/:id/availability', async (req, res, next) => {
    try {
      const activityId = String(req.params.id ?? '');
      const slotDate = String(req.query.date ?? '').trim();
      if (!/^\d{4}-\d{2}-\d{2}$/.test(slotDate)) {
        res.status(400).json({ error: 'Provide ?date=YYYY-MM-DD' });
        return;
      }
      const act = await repo.findActivityById(activityId);
      if (!act || act.archivedAt || !act.isActive) {
        res.status(404).json({ error: 'Activity not found' });
        return;
      }
      const slots = await Promise.all(
        ACTIVITY_SLOT_TIMES.map(async (slotTime) => {
          const bookedCount = await repo.getActivityBookedCount(act.id, slotDate, slotTime);
          return {
            slotTime,
            bookedCount,
            maxCapacity: act.maxCapacityPerSlot,
            remaining: Math.max(0, act.maxCapacityPerSlot - bookedCount),
          };
        })
      );
      res.json({ activity: act, date: slotDate, slots });
    } catch (err) {
      next(err);
    }
  });

  app.post(
    '/api/guest/activities/book',
    requireGuestAuth,
    async (req: GuestAuthenticatedRequest, res, next) => {
      try {
        const session = req.guestSession!;
        if (!session.reservationId) {
          res.status(400).json({ error: 'Link an active stay before booking experiences.' });
          return;
        }
        const rawCaptchaToken =
          typeof req.body?.captchaToken === 'string' ? req.body.captchaToken : undefined;
        if (!(await enforceGuestCaptcha(req, res, 'activityBooking', rawCaptchaToken))) {
          return;
        }
        const parsed = guestBookActivitySchema.safeParse(req.body);
        if (!parsed.success) {
          res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid booking' });
          return;
        }

        const settings = await repo.getHotelSettings();
        const consentRequired = isLegalConsentRequired(settings);
        if (consentRequired && parsed.data.legalConsentAccepted !== true) {
          res.status(400).json({
            error: 'Please accept the Terms of Service and Privacy Policy before confirming your booking.',
          });
          return;
        }

        const currentStay = await repo.findReservationWithFolio(session.reservationId);
        if (
          !currentStay ||
          (currentStay.reservation.status !== ReservationStatus.CHECKED_IN &&
            currentStay.reservation.status !== ReservationStatus.CONFIRMED)
        ) {
          res.status(403).json({ error: 'Only active stays can book activities.' });
          return;
        }

        const consentTimestamp = consentRequired ? new Date().toISOString() : null;
        const booking = await repo.bookActivityForReservationTx({
          reservationId: session.reservationId,
          activityId: parsed.data.activityId,
          slotDate: parsed.data.slotDate,
          slotTime: parsed.data.slotTime,
          quantity: parsed.data.quantity,
          actorEmail: session.guestEmail || currentStay.reservation.guestEmail,
          postTax: true,
          legalConsentAcceptedAt: consentTimestamp,
        });

        if (consentTimestamp) {
          await repo.recordReservationLegalConsent(session.reservationId, consentTimestamp);
          await repo.appendAuditLog({
            id: crypto.randomUUID(),
            actorEmail: session.guestEmail || currentStay.reservation.guestEmail,
            actorRole: 'GUEST',
            action: 'LEGAL_CONSENT_ACCEPTED',
            target: currentStay.reservation.confirmationCode,
            details: `Accepted property legal policies for Activity Booking (${booking.activityName ?? booking.activityId}) at ${consentTimestamp}.`,
          });
        }

        const updatedStay = (await repo.findReservationWithFolio(session.reservationId))!;
        const taxCents = calculateTaxCents(booking.totalCents, settings.taxRateBasisPoints);
        const totalWithTaxCents = booking.totalCents + taxCents;

        void sendActivityBookingEmail({
          repo,
          cryptoSvc,
          stay: updatedStay,
          activityName: booking.activityName ?? 'Hotel Experience',
          slotDate: booking.slotDate,
          slotTime: booking.slotTime,
          quantity: booking.quantity,
          totalCents: totalWithTaxCents,
        });

        // Strict server-side threshold routing if guest requested immediate online checkout
        if (parsed.data.payNowOnline) {
          const alreadyPaidOnlineCents = sumOnlinePaymentsCents(currentStay.folioEntries);
          const decision = evaluatePaymentThreshold({
            provider: settings.paymentProvider,
            amountCents: totalWithTaxCents,
            alreadyPaidOnlineCents,
            onlinePaymentLimitCents: settings.onlinePaymentLimitCents,
            scope: settings.onlinePaymentLimitScope,
          });

          if (decision.route === 'PAY_AT_COUNTER') {
            res.status(201).json({
              booking,
              stay: updatedStay,
              routing: 'PAY_AT_COUNTER',
              routingReason: decision.reason,
              amountCents: totalWithTaxCents,
            });
            return;
          }

          const attemptId = crypto.randomUUID();
          const requestId = crypto.randomUUID();
          const origin = getRequestOrigin(req);
          try {
            const checkout = await createHostedCheckoutSession({
              settings,
              cryptoSvc,
              reservationId: updatedStay.reservation.id,
              attemptId,
              requestId,
              amountCents: totalWithTaxCents,
              currency: settings.currency,
              description: `${booking.activityName ?? 'Activity'} (${booking.quantity}x)`,
              guestEmail: updatedStay.reservation.guestEmail,
              successUrl: `${origin}/?payment=success`,
              cancelUrl: `${origin}/?payment=cancelled`,
            });

            await repo.createPaymentAttempt({
              id: attemptId,
              provider: checkout.provider,
              providerSessionId: checkout.providerSessionId,
              requestId,
              reservationId: updatedStay.reservation.id,
              amountCents: totalWithTaxCents,
              currency: settings.currency,
              description: `${booking.activityName ?? 'Activity'} (${booking.quantity}x)`,
            });

            res.status(201).json({
              booking,
              stay: updatedStay,
              routing: 'HOSTED_CHECKOUT',
              checkoutUrl: checkout.checkoutUrl,
              amountCents: totalWithTaxCents,
            });
            return;
          } catch (gatewayErr) {
            res.status(201).json({
              booking,
              stay: updatedStay,
              routing: 'PAY_AT_COUNTER',
              routingReason:
                gatewayErr instanceof Error
                  ? `Posted to Folio (${gatewayErr.message}). Settle at Front Desk.`
                  : 'Posted to Folio for Front Desk settlement.',
              amountCents: totalWithTaxCents,
            });
            return;
          }
        }

        res.status(201).json({
          booking,
          stay: updatedStay,
          routing: 'FOLIO_POSTED',
          routingReason: 'Charged directly to your suite Folio.',
          amountCents: totalWithTaxCents,
        });
      } catch (err) {
        next(err);
      }
    }
  );

  app.post(
    '/api/guest/pay-balance',
    requireGuestAuth,
    async (req: GuestAuthenticatedRequest, res, next) => {
      try {
        const session = req.guestSession!;
        if (!session.reservationId) {
          res.status(400).json({ error: 'Link an active stay before paying a folio balance.' });
          return;
        }
        const rawCaptchaToken =
          typeof req.body?.captchaToken === 'string' ? req.body.captchaToken : undefined;
        if (!(await enforceGuestCaptcha(req, res, 'guestPayment', rawCaptchaToken))) {
          return;
        }
        const parsed = guestCheckoutPaySchema.safeParse(req.body ?? { mode: 'FOLIO_BALANCE' });
        if (!parsed.success) {
          res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid payment request' });
          return;
        }
        const settings = await repo.getHotelSettings();
        if (isLegalConsentRequired(settings) && parsed.data.legalConsentAccepted !== true) {
          res.status(400).json({
            error: 'Please accept the Terms of Service and Privacy Policy before proceeding to payment.',
          });
          return;
        }
        const stay = await repo.findReservationWithFolio(session.reservationId);
        if (!stay) {
          res.status(404).json({ error: 'Reservation not found' });
          return;
        }

        if (isLegalConsentRequired(settings)) {
          const consentAt = new Date().toISOString();
          await repo.recordReservationLegalConsent(stay.reservation.id, consentAt);
          await repo.appendAuditLog({
            id: crypto.randomUUID(),
            actorEmail: session.guestEmail || stay.reservation.guestEmail,
            actorRole: 'GUEST',
            action: 'LEGAL_CONSENT_ACCEPTED',
            target: stay.reservation.confirmationCode,
            details: `Accepted property legal policies during online folio payment checkout at ${consentAt}.`,
          });
        }

        const amountCents = stay.summary.balanceDueCents;
        if (amountCents <= 0) {
          res.json({
            routing: 'SETTLED',
            routingReason: 'Your folio balance is already $0.00.',
            amountCents: 0,
          });
          return;
        }

        const alreadyPaidOnlineCents = sumOnlinePaymentsCents(stay.folioEntries);
        const decision = evaluatePaymentThreshold({
          provider: settings.paymentProvider,
          amountCents,
          alreadyPaidOnlineCents,
          onlinePaymentLimitCents: settings.onlinePaymentLimitCents,
          scope: settings.onlinePaymentLimitScope,
        });

        if (decision.route === 'PAY_AT_COUNTER') {
          res.json({
            routing: 'PAY_AT_COUNTER',
            routingReason: decision.reason,
            amountCents,
          });
          return;
        }

        const attemptId = crypto.randomUUID();
        const requestId = crypto.randomUUID();
        const origin = getRequestOrigin(req);
        const checkout = await createHostedCheckoutSession({
          settings,
          cryptoSvc,
          reservationId: stay.reservation.id,
          attemptId,
          requestId,
          amountCents,
          currency: settings.currency,
          description: `Folio Settlement · Room ${stay.reservation.roomNumber ?? ''} (${stay.reservation.confirmationCode})`,
          guestEmail: stay.reservation.guestEmail,
          successUrl: `${origin}/?payment=success`,
          cancelUrl: `${origin}/?payment=cancelled`,
        });

        await repo.createPaymentAttempt({
          id: attemptId,
          provider: checkout.provider,
          providerSessionId: checkout.providerSessionId,
          requestId,
          reservationId: stay.reservation.id,
          amountCents,
          currency: settings.currency,
          description: `Folio Settlement (${stay.reservation.confirmationCode})`,
        });

        res.json({
          routing: 'HOSTED_CHECKOUT',
          checkoutUrl: checkout.checkoutUrl,
          amountCents,
        });
      } catch (err) {
        next(err);
      }
    }
  );

  const guestPdfRateLimiter = new AuthRateLimiter({
    windowMs: 60 * 1000,
    max: 10,
  }).middleware();

  app.get(
    '/api/guest/pdf/receipt',
    guestPdfRateLimiter,
    requireGuestAuth,
    async (req: GuestAuthenticatedRequest, res, next) => {
      try {
        const resId = req.guestSession?.reservationId;
        if (!resId) {
          res.status(400).json({ error: 'No active stay linked to download receipt.' });
          return;
        }
        const stay = await repo.findReservationWithFolio(resId);
        if (!stay) {
          res.status(404).json({ error: 'Reservation not found' });
          return;
        }
        const settings = await repo.getHotelSettings();
        const pdf = await generateCheckInReceiptPdf({ settings, stay, uploadsDir });
        res.setHeader('Content-Type', 'application/pdf');
        res.setHeader(
          'Content-Disposition',
          `inline; filename="receipt-${stay.reservation.confirmationCode}.pdf"`
        );
        res.send(pdf);
      } catch (err) {
        next(err);
      }
    }
  );

  app.get(
    '/api/guest/pdf/invoice',
    guestPdfRateLimiter,
    requireGuestAuth,
    async (req: GuestAuthenticatedRequest, res, next) => {
      try {
        const resId = req.guestSession?.reservationId;
        if (!resId) {
          res.status(400).json({ error: 'No active stay linked.' });
          return;
        }
        const stay = await repo.findReservationWithFolio(resId);
        if (!stay) {
          res.status(404).json({ error: 'Reservation not found' });
          return;
        }
        const settings = await repo.getHotelSettings();
        const pdf = await generateFinalTaxInvoicePdf({ settings, stay, uploadsDir });
        const inv = stay.reservation.finalInvoiceNumber ?? stay.reservation.confirmationCode;
        res.setHeader('Content-Type', 'application/pdf');
        res.setHeader('Content-Disposition', `inline; filename="invoice-${inv}.pdf"`);
        res.send(pdf);
      } catch (err) {
        next(err);
      }
    }
  );

  // =========================================================================
  // PUBLIC SELF-SERVICE ROOM BOOKING (/book)
  // =========================================================================
  function toPublicBookingConfirmation(
    stay: NonNullable<Awaited<ReturnType<IPmsRepository['findReservationWithFolio']>>>,
    currency: string
  ): PublicBookingConfirmation {
    const r = stay.reservation;
    const nightsCount = countNights(r.checkInDate, r.checkOutDate);
    const roomSubtotalCents = r.nightlyPricing
      ? r.nightlyPricing.roomSubtotalCents
      : stay.summary.chargesCents;
    return {
      confirmationCode: r.confirmationCode,
      status: r.status,
      roomTypeName: r.roomTypeName ?? 'Guest Room',
      checkInDate: r.checkInDate,
      checkOutDate: r.checkOutDate,
      nightsCount,
      adults: r.adults,
      children: r.children,
      currency,
      roomSubtotalCents,
      taxCents: stay.summary.taxCents,
      totalWithTaxCents: stay.summary.chargesCents + stay.summary.taxCents,
      balanceDueCents: stay.summary.balanceDueCents,
      paymentExpiresAt: r.paymentExpiresAt ?? null,
    };
  }

  app.post('/api/public/book/availability', async (req, res, next) => {
    try {
      const settings = await repo.getHotelSettings();
      if (!settings.publicBookingEnabled) {
        res.status(404).json({ error: 'Online room booking is currently unavailable.' });
        return;
      }

      const rawCaptchaToken =
        typeof req.body?.captchaToken === 'string' ? req.body.captchaToken : undefined;
      if (!(await enforceGuestCaptcha(req, res, 'onlineRoomSearch', rawCaptchaToken))) {
        return;
      }

      const parsed = publicBookingAvailabilitySchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid stay search' });
        return;
      }

      const todayIso = new Date().toISOString().slice(0, 10);
      if (parsed.data.checkInDate < todayIso) {
        res.status(400).json({ error: 'Check-in date cannot be in the past.' });
        return;
      }

      const nightsCount = countNights(parsed.data.checkInDate, parsed.data.checkOutDate);
      if (nightsCount <= 0 || nightsCount > 90) {
        res.status(400).json({
          error:
            nightsCount <= 0
              ? 'Check-out date must be after check-in date.'
              : 'Online reservations are limited to 90 nights.',
        });
        return;
      }

      const availability = await repo.getPublicRoomAvailability({
        checkInDate: parsed.data.checkInDate,
        checkOutDate: parsed.data.checkOutDate,
        adults: parsed.data.adults,
        children: parsed.data.children,
      });
      res.json(availability);
    } catch (err) {
      next(err);
    }
  });

  app.post('/api/public/book', async (req, res, next) => {
    try {
      const settings = await repo.getHotelSettings();
      if (!settings.publicBookingEnabled) {
        res.status(404).json({ error: 'Online room booking is currently unavailable.' });
        return;
      }

      const rawCaptchaToken =
        typeof req.body?.captchaToken === 'string' ? req.body.captchaToken : undefined;
      if (!(await enforceGuestCaptcha(req, res, 'onlineRoomBooking', rawCaptchaToken))) {
        return;
      }

      const parsed = publicCreateBookingSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid booking details' });
        return;
      }

      const todayIso = new Date().toISOString().slice(0, 10);
      if (parsed.data.checkInDate < todayIso) {
        res.status(400).json({ error: 'Check-in date cannot be in the past.' });
        return;
      }

      const nightsCount = countNights(parsed.data.checkInDate, parsed.data.checkOutDate);
      if (nightsCount <= 0 || nightsCount > 90) {
        res.status(400).json({
          error:
            nightsCount <= 0
              ? 'Check-out date must be after check-in date.'
              : 'Online reservations are limited to 90 nights.',
        });
        return;
      }

      const consentRequired = isLegalConsentRequired(settings);
      if (consentRequired && parsed.data.legalConsentAccepted !== true) {
        res.status(400).json({
          error: 'Please accept the Terms of Service and Privacy Policy before booking.',
        });
        return;
      }

      const nowIso = new Date().toISOString();
      const previewAvailability = await repo.getPublicRoomAvailability({
        checkInDate: parsed.data.checkInDate,
        checkOutDate: parsed.data.checkOutDate,
        adults: parsed.data.adults,
        children: parsed.data.children,
        nowIso,
      });
      const selectedQuote = previewAvailability.roomTypes.find(
        (rt) => rt.roomTypeId === parsed.data.roomTypeId
      );
      if (!selectedQuote || selectedQuote.availableCount <= 0) {
        res.status(409).json({
          error:
            'No rooms in the selected category remain available for those dates. Please search again.',
        });
        return;
      }

      const preDecision = evaluatePaymentThreshold({
        provider: settings.paymentProvider,
        amountCents: selectedQuote.totalWithTaxCents,
        alreadyPaidOnlineCents: 0,
        onlinePaymentLimitCents: settings.onlinePaymentLimitCents,
        scope: settings.onlinePaymentLimitScope,
      });

      const holdExpiresAtIso =
        preDecision.route === 'HOSTED_CHECKOUT'
          ? new Date(Date.now() + 20 * 60 * 1000).toISOString()
          : null;
      const consentTimestamp = consentRequired ? nowIso : null;

      const { stay, quote } = await repo.createPublicBookingTx({
        input: parsed.data,
        holdExpiresAtIso,
        legalConsentAcceptedAt: consentTimestamp,
        nowIso,
      });

      const confirmation: PublicBookingConfirmation = toPublicBookingConfirmation(
        stay,
        settings.currency
      );

      if (consentTimestamp) {
        await repo.appendAuditLog({
          id: crypto.randomUUID(),
          actorEmail: parsed.data.guestEmail.trim().toLowerCase(),
          actorRole: 'GUEST',
          action: 'LEGAL_CONSENT_ACCEPTED',
          target: stay.reservation.confirmationCode,
          details: `Accepted property legal policies during online room booking at ${consentTimestamp}.`,
        });
      }

      const finalDecision = evaluatePaymentThreshold({
        provider: settings.paymentProvider,
        amountCents: quote.totalWithTaxCents,
        alreadyPaidOnlineCents: 0,
        onlinePaymentLimitCents: settings.onlinePaymentLimitCents,
        scope: settings.onlinePaymentLimitScope,
      });

      if (holdExpiresAtIso !== null && finalDecision.route === 'HOSTED_CHECKOUT') {
        const attemptId = crypto.randomUUID();
        const requestId = crypto.randomUUID();
        const origin = getRequestOrigin(req);
        try {
          const checkout = await createHostedCheckoutSession({
            settings,
            cryptoSvc,
            reservationId: stay.reservation.id,
            attemptId,
            requestId,
            amountCents: quote.totalWithTaxCents,
            currency: settings.currency,
            description: `${selectedQuote.name} (${parsed.data.checkInDate} to ${parsed.data.checkOutDate})`,
            guestEmail: stay.reservation.guestEmail,
            successUrl: `${origin}/book?payment=success&ref=${encodeURIComponent(
              stay.reservation.confirmationCode
            )}`,
            cancelUrl: `${origin}/book?payment=cancelled&ref=${encodeURIComponent(
              stay.reservation.confirmationCode
            )}`,
          });

          await repo.createPaymentAttempt({
            id: attemptId,
            provider: checkout.provider,
            providerSessionId: checkout.providerSessionId,
            requestId,
            reservationId: stay.reservation.id,
            amountCents: quote.totalWithTaxCents,
            currency: settings.currency,
            description: `Online Booking (${stay.reservation.confirmationCode})`,
          });

          const payload: PublicBookingResponse = {
            routing: 'HOSTED_CHECKOUT',
            checkoutUrl: checkout.checkoutUrl,
            booking: confirmation,
          };
          res.status(201).json(payload);
          return;
        } catch (gatewayErr) {
          await repo.cancelUnpaidBookingHoldTx(
            stay.reservation.id,
            `Released unpaid 20-minute hold after checkout gateway error: ${
              gatewayErr instanceof Error ? gatewayErr.message : 'gateway error'
            }`
          );
          res.status(502).json({
            error:
              gatewayErr instanceof Error
                ? `Unable to start online payment (${gatewayErr.message}). Your room hold was released; please try again.`
                : 'Unable to start online payment. Your room hold was released; please try again.',
          });
          return;
        }
      }

      // If dynamic rates rose above limit mid-booking while a hold was requested, release hold safely
      if (holdExpiresAtIso !== null && finalDecision.route === 'PAY_AT_COUNTER') {
        await repo.cancelUnpaidBookingHoldTx(
          stay.reservation.id,
          'Released hold because live dynamic rate exceeded online payment limit before confirmation.'
        );
        res.status(409).json({
          error: 'Room rates updated during booking. Please review the updated quote and submit again.',
        });
        return;
      }

      // Counter / Deferred payment reservation: already CONFIRMED
      void sendBookingConfirmationEmail({ repo, cryptoSvc, stay });

      const payload: PublicBookingResponse = {
        routing: 'CONFIRMED_COUNTER',
        routingReason: finalDecision.reason,
        booking: confirmation,
      };
      res.status(201).json(payload);
    } catch (err) {
      next(err);
    }
  });

  app.get('/api/public/book/status', async (req, res, next) => {
    try {
      const settings = await repo.getHotelSettings();
      if (!settings.publicBookingEnabled) {
        res.status(404).json({ error: 'Online room booking is currently unavailable.' });
        return;
      }

      const ref = String(req.query.ref ?? '').trim().toUpperCase();
      if (!ref || !/^RES-[A-Z0-9]{4,12}$/.test(ref)) {
        res.status(400).json({ error: 'Provide a valid booking reference (?ref=RES-XXXXXX).' });
        return;
      }

      await repo.expireStalePaymentHolds();
      const stay = await repo.findReservationByConfirmationCode(ref);
      if (!stay) {
        res.status(404).json({ error: 'Booking reference not found.' });
        return;
      }

      res.json({ booking: toPublicBookingConfirmation(stay, settings.currency) });
    } catch (err) {
      next(err);
    }
  });

  // JSON 404 for unknown API routes
  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'API route not found' });
  });

  // Safe error handler supporting DomainConflictError
  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    if (err instanceof DomainConflictError) {
      res.status(err.statusCode).json({ error: err.message });
      return;
    }
    console.error('[PMS API Error]', err);
    res.status(500).json({ error: 'Internal server error' });
  });

  // Reference countNights to ensure clean usage export if needed
  void countNights;

  return app;
}
