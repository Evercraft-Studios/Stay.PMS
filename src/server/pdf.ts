import PDFDocument from 'pdfkit';
import fs from 'node:fs/promises';
import { formatCents } from '../shared/money.ts';
import {
  FolioEntryType,
  type FolioEntryRecord,
  type HotelSettingsRecord,
  type ReservationWithFolio,
} from '../shared/types.ts';
import { resolveSafeUploadPath } from './uploads.ts';

async function loadLogoBuffer(
  logoPath: string,
  uploadsDir: string
): Promise<Buffer | null> {
  if (!logoPath || !logoPath.startsWith('/uploads/')) {
    return null;
  }
  const filename = logoPath.slice('/uploads/'.length);
  const lower = filename.toLowerCase();
  // PDFKit natively embeds PNG and JPEG
  if (!lower.endsWith('.png') && !lower.endsWith('.jpg') && !lower.endsWith('.jpeg')) {
    return null;
  }
  const safePath = resolveSafeUploadPath(uploadsDir, filename);
  if (!safePath) return null;
  try {
    return await fs.readFile(safePath);
  } catch {
    return null;
  }
}

function collectPdfBuffer(doc: PDFKit.PDFDocument): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    doc.on('data', (chunk: Buffer) => chunks.push(chunk));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
  });
}

function drawHeader(
  doc: PDFKit.PDFDocument,
  settings: HotelSettingsRecord,
  logoBuffer: Buffer | null,
  documentTitle: string,
  documentNumber: string
) {
  const startY = 46;
  let textLeft = 48;

  if (logoBuffer) {
    try {
      doc.image(logoBuffer, 48, startY, { fit: [52, 52] });
      textLeft = 112;
    } catch {
      textLeft = 48;
    }
  }

  doc
    .fillColor('#1C1917')
    .font('Helvetica-Bold')
    .fontSize(16)
    .text(settings.hotelName || 'Hotel Property', textLeft, startY);

  const addressLine = [settings.address, settings.city, settings.country].filter(Boolean).join(', ');
  if (addressLine) {
    doc
      .fillColor('#57534E')
      .font('Helvetica')
      .fontSize(9)
      .text(addressLine, textLeft, startY + 20);
  }
  const contactLine = [
    settings.phone ? `Tel: ${settings.phone}` : '',
    settings.contactEmail || '',
    settings.taxId ? `Tax ID: ${settings.taxId}` : '',
  ]
    .filter(Boolean)
    .join('  |  ');
  if (contactLine) {
    doc
      .fillColor('#57534E')
      .font('Helvetica')
      .fontSize(9)
      .text(contactLine, textLeft, addressLine ? startY + 33 : startY + 20);
  }

  // Right document metadata
  doc
    .fillColor('#9A6B3E')
    .font('Helvetica-Bold')
    .fontSize(9)
    .text(documentTitle.toUpperCase(), 350, startY, { width: 200, align: 'right' });

  doc
    .fillColor('#1C1917')
    .font('Courier-Bold')
    .fontSize(12)
    .text(documentNumber, 350, startY + 14, { width: 200, align: 'right' });

  doc
    .fillColor('#57534E')
    .font('Helvetica')
    .fontSize(8.5)
    .text(`Issued: ${new Date().toISOString().slice(0, 10)}`, 350, startY + 31, {
      width: 200,
      align: 'right',
    });

  doc
    .strokeColor('#E7E5E4')
    .lineWidth(1)
    .moveTo(48, 114)
    .lineTo(548, 114)
    .stroke();
}

function drawEntryTable(
  doc: PDFKit.PDFDocument,
  entries: FolioEntryRecord[],
  currency: string,
  startY: number
): number {
  let y = startY;

  doc
    .fillColor('#78716C')
    .font('Helvetica-Bold')
    .fontSize(8)
    .text('DATE', 48, y)
    .text('CATEGORY', 120, y)
    .text('DESCRIPTION', 210, y)
    .text('AMOUNT', 450, y, { width: 98, align: 'right' });

  y += 14;
  doc
    .strokeColor('#D6D3D1')
    .lineWidth(0.75)
    .moveTo(48, y)
    .lineTo(548, y)
    .stroke();
  y += 8;

  for (const entry of entries) {
    if (y > 700) {
      doc.addPage();
      y = 50;
    }

    const typeLabel = entry.entryType.replace(/_/g, ' ');
    doc
      .fillColor('#57534E')
      .font('Courier')
      .fontSize(8.5)
      .text(entry.createdAt.slice(0, 10), 48, y, { width: 68 })
      .font('Helvetica-Bold')
      .fontSize(7.5)
      .text(typeLabel, 120, y, { width: 85 })
      .fillColor('#1C1917')
      .font('Helvetica')
      .fontSize(8.5)
      .text(entry.description, 210, y, { width: 235 });

    const amountStr =
      entry.amountCents < 0
        ? `-${formatCents(Math.abs(entry.amountCents), currency)}`
        : formatCents(entry.amountCents, currency);

    doc
      .fillColor(entry.amountCents < 0 ? '#1E3A2F' : '#1C1917')
      .font('Courier')
      .fontSize(8.5)
      .text(amountStr, 450, y, { width: 98, align: 'right' });

    y += 18;
    doc
      .strokeColor('#F5F5F4')
      .lineWidth(0.5)
      .moveTo(48, y - 4)
      .lineTo(548, y - 4)
      .stroke();
  }

  return y + 6;
}

export async function generateCheckInReceiptPdf(params: {
  settings: HotelSettingsRecord;
  stay: ReservationWithFolio;
  uploadsDir: string;
}): Promise<Buffer> {
  const { settings, stay, uploadsDir } = params;
  const r = stay.reservation;
  const logoBuffer = await loadLogoBuffer(settings.logoPath, uploadsDir);

  const doc = new PDFDocument({ size: 'A4', margin: 48 });
  const bufferPromise = collectPdfBuffer(doc);

  drawHeader(
    doc,
    settings,
    logoBuffer,
    'Check-In Payment Receipt',
    r.confirmationCode
  );

  // Guest & Stay Box
  doc
    .fillColor('#1C1917')
    .font('Helvetica-Bold')
    .fontSize(10)
    .text('Guest & Stay Summary', 48, 128);

  doc
    .fillColor('#44403C')
    .font('Helvetica')
    .fontSize(9)
    .text(`Guest: ${r.guestName}`, 48, 146)
    .text(`Email: ${r.guestEmail}`, 48, 160)
    .text(`Suite / Room: ${r.roomNumber ?? 'Assigned'} (${r.roomTypeName ?? 'Standard'})`, 48, 174)
    .text(`Check-In: ${r.checkInDate}   |   Check-Out: ${r.checkOutDate}`, 48, 188);

  // Portal Access Code Box
  doc
    .roundedRect(356, 130, 192, 68, 4)
    .fillAndStroke('#FAF9F6', '#D6D3D1');

  doc
    .fillColor('#9A6B3E')
    .font('Helvetica-Bold')
    .fontSize(8)
    .text('GUEST PORTAL ACCESS CODE', 368, 141);

  doc
    .fillColor('#1C1917')
    .font('Courier-Bold')
    .fontSize(18)
    .text(r.accessCode ?? 'ACTIVE', 368, 155);

  doc
    .fillColor('#57534E')
    .font('Helvetica')
    .fontSize(8)
    .text(`Room ${r.roomNumber ?? ''} · Valid during stay`, 368, 179);

  const afterTableY = drawEntryTable(doc, stay.folioEntries, settings.currency, 220);

  // Totals Summary
  const sum = stay.summary;
  const boxY = Math.min(afterTableY + 8, 690);
  doc
    .fillColor('#44403C')
    .font('Helvetica')
    .fontSize(9)
    .text('Room & Activity Charges:', 310, boxY, { width: 130, align: 'right' })
    .font('Courier')
    .text(formatCents(sum.chargesCents, settings.currency), 450, boxY, { width: 98, align: 'right' })
    .font('Helvetica')
    .text('Taxes:', 310, boxY + 16, { width: 130, align: 'right' })
    .font('Courier')
    .text(formatCents(sum.taxCents, settings.currency), 450, boxY + 16, { width: 98, align: 'right' })
    .font('Helvetica')
    .text('Payments / Credits Collected:', 310, boxY + 32, { width: 130, align: 'right' })
    .font('Courier')
    .text(`-${formatCents(sum.paymentsAndCreditsCents, settings.currency)}`, 450, boxY + 32, {
      width: 98,
      align: 'right',
    });

  doc
    .strokeColor('#1C1917')
    .lineWidth(1)
    .moveTo(310, boxY + 50)
    .lineTo(548, boxY + 50)
    .stroke();

  doc
    .fillColor('#1C1917')
    .font('Helvetica-Bold')
    .fontSize(10.5)
    .text('Remaining Balance Due:', 310, boxY + 58, { width: 130, align: 'right' })
    .font('Courier-Bold')
    .text(formatCents(sum.balanceDueCents, settings.currency), 450, boxY + 58, {
      width: 98,
      align: 'right',
    });

  doc
    .fillColor('#78716C')
    .font('Helvetica')
    .fontSize(8)
    .text(
      `Present this receipt or sign in with Room ${r.roomNumber ?? ''} and your 6-character code.`,
      48,
      770,
      { width: 500, align: 'center' }
    );

  doc.end();
  return bufferPromise;
}

export async function generateFinalTaxInvoicePdf(params: {
  settings: HotelSettingsRecord;
  stay: ReservationWithFolio;
  uploadsDir: string;
}): Promise<Buffer> {
  const { settings, stay, uploadsDir } = params;
  const r = stay.reservation;
  const invoiceNum = r.finalInvoiceNumber ?? `INV-DRAFT-${r.confirmationCode}`;
  const logoBuffer = await loadLogoBuffer(settings.logoPath, uploadsDir);

  const doc = new PDFDocument({ size: 'A4', margin: 48 });
  const bufferPromise = collectPdfBuffer(doc);

  drawHeader(doc, settings, logoBuffer, 'Final Tax Invoice', invoiceNum);

  doc
    .fillColor('#1C1917')
    .font('Helvetica-Bold')
    .fontSize(10)
    .text('Bill To & Stay Details', 48, 128);

  doc
    .fillColor('#44403C')
    .font('Helvetica')
    .fontSize(9)
    .text(`Guest Name: ${r.guestName}`, 48, 146)
    .text(`Email: ${r.guestEmail}`, 48, 160)
    .text(`Confirmation: ${r.confirmationCode}`, 48, 174)
    .text(`Room: ${r.roomNumber ?? 'Assigned'} (${r.roomTypeName ?? 'Standard'})`, 310, 146)
    .text(`Stay Dates: ${r.checkInDate} to ${r.checkOutDate}`, 310, 160)
    .text(`Property Tax ID: ${settings.taxId || 'N/A'}`, 310, 174);

  const afterTableY = drawEntryTable(doc, stay.folioEntries, settings.currency, 206);

  const sum = stay.summary;
  const loyaltyDiscountsCents = stay.folioEntries
    .filter((e) => e.entryType === FolioEntryType.LOYALTY_REDEMPTION)
    .reduce((acc, e) => acc + Math.abs(e.amountCents), 0);

  const boxY = Math.min(afterTableY + 8, 665);
  doc
    .fillColor('#44403C')
    .font('Helvetica')
    .fontSize(9)
    .text('Subtotal (Room Nights & Activities):', 280, boxY, { width: 160, align: 'right' })
    .font('Courier')
    .text(formatCents(sum.chargesCents, settings.currency), 450, boxY, { width: 98, align: 'right' })
    .font('Helvetica')
    .text('Taxes & Occupancy Levies:', 280, boxY + 16, { width: 160, align: 'right' })
    .font('Courier')
    .text(formatCents(sum.taxCents, settings.currency), 450, boxY + 16, { width: 98, align: 'right' })
    .font('Helvetica')
    .text('Loyalty Discounts Redeemed:', 280, boxY + 32, { width: 160, align: 'right' })
    .font('Courier')
    .text(`-${formatCents(loyaltyDiscountsCents, settings.currency)}`, 450, boxY + 32, {
      width: 98,
      align: 'right',
    })
    .font('Helvetica')
    .text('Total Payments & Credits Applied:', 280, boxY + 48, { width: 160, align: 'right' })
    .font('Courier')
    .text(`-${formatCents(sum.paymentsAndCreditsCents, settings.currency)}`, 450, boxY + 48, {
      width: 98,
      align: 'right',
    });

  doc
    .strokeColor('#1C1917')
    .lineWidth(1)
    .moveTo(280, boxY + 66)
    .lineTo(548, boxY + 66)
    .stroke();

  const settledStatus =
    sum.balanceDueCents <= 0 ? 'PAID IN FULL — ZERO BALANCE DUE' : 'BALANCE OUTSTANDING';

  doc
    .fillColor('#1E3A2F')
    .font('Helvetica-Bold')
    .fontSize(10.5)
    .text('Final Balance Due:', 280, boxY + 74, { width: 160, align: 'right' })
    .font('Courier-Bold')
    .text(formatCents(Math.max(0, sum.balanceDueCents), settings.currency), 450, boxY + 74, {
      width: 98,
      align: 'right',
    });

  doc
    .fillColor(sum.balanceDueCents <= 0 ? '#1E3A2F' : '#991B1B')
    .font('Helvetica-Bold')
    .fontSize(9)
    .text(settledStatus, 280, boxY + 94, { width: 268, align: 'right' });

  doc
    .fillColor('#78716C')
    .font('Helvetica')
    .fontSize(8)
    .text(
      `${settings.hotelName ? `${settings.hotelName} · ` : ''}Official Tax Invoice ${invoiceNum}.`,
      48,
      770,
      { width: 500, align: 'center' }
    );

  doc.end();
  return bufferPromise;
}
