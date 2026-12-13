import nodemailer from 'nodemailer';
import crypto from 'node:crypto';
import type { CryptoService } from './crypto.ts';
import type { IPmsRepository } from './db/interface.ts';
import type { HotelSettingsRecord, ReservationWithFolio } from '../shared/types.ts';
import { formatCents } from '../shared/money.ts';

export type EmailEventKind =
  | 'STAFF_VERIFICATION'
  | 'BOOKING_CONFIRMATION'
  | 'ACTIVITY_NOTIFICATION'
  | 'CHECKOUT_INVOICE';

export interface SendEmailResult {
  sent: boolean;
  skippedReason?: string;
  messageId?: string;
  error?: string;
}

function isToggleEnabled(settings: HotelSettingsRecord, kind: EmailEventKind): boolean {
  if (!settings.emailNotificationsEnabled) return false;
  switch (kind) {
    case 'STAFF_VERIFICATION':
      return settings.emailStaffVerification;
    case 'BOOKING_CONFIRMATION':
      return settings.emailBookingConfirmations;
    case 'ACTIVITY_NOTIFICATION':
      return settings.emailActivityNotifications;
    case 'CHECKOUT_INVOICE':
      return settings.emailCheckoutInvoices;
  }
}

export async function dispatchDynamicEmail(params: {
  repo: IPmsRepository;
  cryptoSvc: CryptoService;
  settings: HotelSettingsRecord;
  kind: EmailEventKind;
  to: string;
  subject: string;
  text: string;
  attachments?: Array<{ filename: string; content: Buffer; contentType: string }>;
}): Promise<SendEmailResult> {
  const { repo, cryptoSvc, settings, kind, to, subject, text, attachments } = params;

  if (!isToggleEnabled(settings, kind)) {
    return { sent: false, skippedReason: `Email toggle disabled for ${kind}` };
  }
  if (!settings.smtpHost) {
    return { sent: false, skippedReason: 'SMTP host not configured' };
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
    connectionTimeout: 5000,
    greetingTimeout: 5000,
    socketTimeout: 7000,
  });

  try {
    const info = await transporter.sendMail({
      from: settings.smtpFromEmail || settings.contactEmail || 'noreply@pms.local',
      to,
      subject,
      text,
      attachments: attachments?.map((a) => ({
        filename: a.filename,
        content: a.content,
        contentType: a.contentType,
      })),
    });

    await repo.appendAuditLog({
      id: crypto.randomUUID(),
      actorEmail: 'system-mailer',
      actorRole: 'SYSTEM',
      action: 'EMAIL_DISPATCHED',
      target: to,
      details: `Sent ${kind} ("${subject}") via ${settings.smtpHost}:${settings.smtpPort} (${info.messageId}).`,
    });

    return { sent: true, messageId: info.messageId };
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'SMTP delivery error';
    await repo.appendAuditLog({
      id: crypto.randomUUID(),
      actorEmail: 'system-mailer',
      actorRole: 'SYSTEM',
      action: 'EMAIL_DISPATCH_FAILED',
      target: to,
      details: `Failed ${kind} ("${subject}"): ${msg}`,
    });
    return { sent: false, error: msg };
  }
}

export async function sendBookingConfirmationEmail(params: {
  repo: IPmsRepository;
  cryptoSvc: CryptoService;
  stay: ReservationWithFolio;
}): Promise<SendEmailResult> {
  const settings = await params.repo.getHotelSettings();
  const r = params.stay.reservation;
  const total = formatCents(
    params.stay.summary.chargesCents + params.stay.summary.taxCents,
    settings.currency
  );
  const propLabel = settings.hotelName || 'Hotel Property';
  return dispatchDynamicEmail({
    repo: params.repo,
    cryptoSvc: params.cryptoSvc,
    settings,
    kind: 'BOOKING_CONFIRMATION',
    to: r.guestEmail,
    subject: `${propLabel} — Reservation Confirmed (${r.confirmationCode})`,
    text: [
      `Dear ${r.guestName},`,
      '',
      `Your reservation${settings.hotelName ? ` at ${settings.hotelName}` : ''} is confirmed.`,
      `Confirmation Code: ${r.confirmationCode}`,
      `Room: ${r.roomNumber ?? 'Assigned'} (${r.roomTypeName ?? 'Standard'})`,
      `Check-In: ${r.checkInDate}${settings.checkInTime ? ` (from ${settings.checkInTime})` : ''}`,
      `Check-Out: ${r.checkOutDate}${settings.checkOutTime ? ` (by ${settings.checkOutTime})` : ''}`,
      `Estimated Stay Total (incl. tax): ${total}`,
      '',
      propLabel,
    ].join('\n'),
  });
}

export async function sendActivityBookingEmail(params: {
  repo: IPmsRepository;
  cryptoSvc: CryptoService;
  stay: ReservationWithFolio;
  activityName: string;
  slotDate: string;
  slotTime: string;
  quantity: number;
  totalCents: number;
}): Promise<SendEmailResult> {
  const settings = await params.repo.getHotelSettings();
  const r = params.stay.reservation;
  const propLabel = settings.hotelName || 'Hotel Property';
  return dispatchDynamicEmail({
    repo: params.repo,
    cryptoSvc: params.cryptoSvc,
    settings,
    kind: 'ACTIVITY_NOTIFICATION',
    to: r.guestEmail,
    subject: `${propLabel} — Activity Reserved: ${params.activityName}`,
    text: [
      `Dear ${r.guestName},`,
      '',
      `Your activity booking has been added to Room ${r.roomNumber ?? ''}:`,
      `Activity: ${params.activityName}`,
      `Date & Time: ${params.slotDate} at ${params.slotTime}`,
      `Guests: ${params.quantity}`,
      `Charge: ${formatCents(params.totalCents, settings.currency)}`,
      '',
      propLabel,
    ].join('\n'),
  });
}

export async function sendCheckoutInvoiceEmail(params: {
  repo: IPmsRepository;
  cryptoSvc: CryptoService;
  stay: ReservationWithFolio;
  invoicePdf: Buffer;
}): Promise<SendEmailResult> {
  const settings = await params.repo.getHotelSettings();
  const r = params.stay.reservation;
  const invNumber = r.finalInvoiceNumber ?? r.confirmationCode;
  const propLabel = settings.hotelName || 'Hotel Property';
  return dispatchDynamicEmail({
    repo: params.repo,
    cryptoSvc: params.cryptoSvc,
    settings,
    kind: 'CHECKOUT_INVOICE',
    to: r.guestEmail,
    subject: `${propLabel} — Final Tax Invoice ${invNumber}`,
    text: [
      `Dear ${r.guestName},`,
      '',
      `Thank you for staying with us${settings.hotelName ? ` at ${settings.hotelName}` : ''}.`,
      `Attached is your Final Tax Invoice (${invNumber}) for Room ${r.roomNumber ?? ''} (${r.checkInDate} to ${r.checkOutDate}).`,
      r.loyaltyPointsAwarded > 0
        ? `You earned ${r.loyaltyPointsAwarded} Loyalty Points on this stay.`
        : '',
      '',
      propLabel,
    ]
      .filter(Boolean)
      .join('\n'),
    attachments: [
      {
        filename: `${invNumber}.pdf`,
        content: params.invoicePdf,
        contentType: 'application/pdf',
      },
    ],
  });
}
