import ExcelJS from 'exceljs';
import { Readable } from 'node:stream';
import {
  HousekeepingStatus,
  type BulkImportPreviewResult,
  type BulkImportPreviewRow,
} from '../shared/types.ts';

function cellToString(val: ExcelJS.CellValue): string {
  if (val == null) return '';
  if (typeof val === 'string') return val.trim();
  if (typeof val === 'number' || typeof val === 'boolean') return String(val).trim();
  if (typeof val === 'object') {
    if ('text' in val && typeof val.text === 'string') return val.text.trim();
    if ('richText' in val && Array.isArray(val.richText)) {
      return val.richText.map((r) => r.text).join('').trim();
    }
    if ('result' in val && val.result != null) return String(val.result).trim();
  }
  return String(val).trim();
}

function normalizeHeader(raw: string): string {
  return raw.toLowerCase().replace(/[^a-z0-9]/g, '');
}

function parseHousekeepingStatus(raw: string): {
  status: HousekeepingStatus;
  valid: boolean;
} {
  const clean = raw.trim().toUpperCase().replace(/[\s-]+/g, '_');
  if (!clean) {
    return { status: HousekeepingStatus.CLEAN, valid: true };
  }
  if (Object.values(HousekeepingStatus).includes(clean as HousekeepingStatus)) {
    return { status: clean as HousekeepingStatus, valid: true };
  }
  return { status: HousekeepingStatus.CLEAN, valid: false };
}

export async function parseAndValidateBulkRooms(params: {
  buffer: Buffer;
  filename: string;
  existingRoomNumbers: string[];
  validRoomTypeCodes: string[];
}): Promise<BulkImportPreviewResult> {
  const workbook = new ExcelJS.Workbook();
  const ext = params.filename.toLowerCase().split('.').pop() ?? '';

  if (ext === 'csv') {
    const stream = Readable.from(params.buffer);
    await workbook.csv.read(stream);
  } else if (ext === 'xlsx') {
    const ab = params.buffer.buffer.slice(
      params.buffer.byteOffset,
      params.buffer.byteOffset + params.buffer.byteLength
    ) as ArrayBuffer;
    await workbook.xlsx.load(ab);
  } else {
    throw new Error('Unsupported file format. Upload a .csv or .xlsx spreadsheet.');
  }

  const sheet = workbook.worksheets[0];
  if (!sheet) {
    return { rows: [], validCount: 0, errorCount: 0 };
  }

  const headerRow = sheet.getRow(1);
  const colMap = new Map<string, number>();
  headerRow.eachCell((cell, colNumber) => {
    const key = normalizeHeader(cellToString(cell.value));
    if (key) colMap.set(key, colNumber);
  });

  const findCol = (...aliases: string[]): number | undefined => {
    for (const alias of aliases) {
      const idx = colMap.get(alias);
      if (idx !== undefined) return idx;
    }
    return undefined;
  };

  const colRoomNumber = findCol('roomnumber', 'room', 'number', 'roomno');
  const colFloor = findCol('floor', 'level');
  const colTypeCode = findCol('roomtypecode', 'typecode', 'roomtype', 'type', 'code');
  const colStatus = findCol('housekeepingstatus', 'status', 'hkstatus');
  const colNotes = findCol('notes', 'note', 'remarks');

  if (colRoomNumber === undefined || colTypeCode === undefined) {
    throw new Error(
      'Spreadsheet must include "roomNumber" and "roomTypeCode" columns in the header row.'
    );
  }

  const existingSet = new Set(params.existingRoomNumbers.map((r) => r.trim().toLowerCase()));
  const validCodesSet = new Set(params.validRoomTypeCodes.map((c) => c.trim().toUpperCase()));
  const seenInFile = new Set<string>();

  const rows: BulkImportPreviewRow[] = [];
  let validCount = 0;
  let errorCount = 0;

  sheet.eachRow((row, rowNumber) => {
    if (rowNumber === 1) return;
    if (rows.length >= 1000) {
      throw new Error('Spreadsheet exceeds maximum 1,000 data rows per import.');
    }

    const roomNumber = cellToString(row.getCell(colRoomNumber).value);
    const floor = colFloor ? cellToString(row.getCell(colFloor).value) || '1' : '1';
    const roomTypeCode = cellToString(row.getCell(colTypeCode).value).toUpperCase();
    const rawStatus = colStatus ? cellToString(row.getCell(colStatus).value) : '';
    const notes = colNotes ? cellToString(row.getCell(colNotes).value) : '';

    // Skip completely empty trailing rows
    if (!roomNumber && !roomTypeCode && !notes) {
      return;
    }

    const errors: string[] = [];
    const normRoom = roomNumber.toLowerCase();

    if (!roomNumber) {
      errors.push('Missing room number');
    } else if (existingSet.has(normRoom)) {
      errors.push(`Room "${roomNumber}" already exists in property inventory`);
    } else if (seenInFile.has(normRoom)) {
      errors.push(`Duplicate room "${roomNumber}" in uploaded file`);
    }

    if (roomNumber) {
      seenInFile.add(normRoom);
    }

    if (!roomTypeCode) {
      errors.push('Missing room type code');
    } else if (!validCodesSet.has(roomTypeCode)) {
      errors.push(`Unknown room type code "${roomTypeCode}"`);
    }

    const statusParsed = parseHousekeepingStatus(rawStatus);
    if (!statusParsed.valid) {
      errors.push(
        `Invalid status "${rawStatus}" (use CLEAN, DIRTY, INSPECTED, or OUT_OF_ORDER)`
      );
    }

    const valid = errors.length === 0;
    if (valid) validCount += 1;
    else errorCount += 1;

    rows.push({
      rowNumber,
      roomNumber,
      floor,
      roomTypeCode,
      housekeepingStatus: statusParsed.status,
      notes,
      valid,
      errors,
    });
  });

  return { rows, validCount, errorCount };
}

export function generateSampleRoomsCsv(sampleTypeCode: string = 'DLX'): string {
  const code = sampleTypeCode.toUpperCase() || 'DLX';
  return [
    'roomNumber,floor,roomTypeCode,housekeepingStatus,notes',
    `101,1,${code},CLEAN,Courtyard terrace view`,
    `102,1,${code},INSPECTED,Corner king suite`,
    `201,2,${code},DIRTY,Deep clean scheduled`,
  ].join('\n');
}

export async function generateSampleRoomsXlsx(sampleTypeCode: string = 'DLX'): Promise<Buffer> {
  const code = sampleTypeCode.toUpperCase() || 'DLX';
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet('Rooms Import');
  sheet.columns = [
    { header: 'roomNumber', key: 'roomNumber', width: 16 },
    { header: 'floor', key: 'floor', width: 10 },
    { header: 'roomTypeCode', key: 'roomTypeCode', width: 16 },
    { header: 'housekeepingStatus', key: 'housekeepingStatus', width: 22 },
    { header: 'notes', key: 'notes', width: 32 },
  ];
  sheet.addRow({
    roomNumber: '101',
    floor: '1',
    roomTypeCode: code,
    housekeepingStatus: 'CLEAN',
    notes: 'Courtyard terrace view',
  });
  sheet.addRow({
    roomNumber: '102',
    floor: '1',
    roomTypeCode: code,
    housekeepingStatus: 'INSPECTED',
    notes: 'Corner king suite',
  });
  sheet.addRow({
    roomNumber: '201',
    floor: '2',
    roomTypeCode: code,
    housekeepingStatus: 'DIRTY',
    notes: 'Deep clean scheduled',
  });

  const out = await workbook.xlsx.writeBuffer();
  return Buffer.from(out);
}
