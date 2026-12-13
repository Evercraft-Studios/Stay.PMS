import test from 'node:test';
import assert from 'node:assert/strict';
import {
  generateSampleRoomsCsv,
  generateSampleRoomsXlsx,
  parseAndValidateBulkRooms,
} from './importer.ts';
import { HousekeepingStatus } from '../shared/types.ts';

test('parseAndValidateBulkRooms validates CSV rows, flags duplicates & invalid type codes', async () => {
  const csv = [
    'roomNumber,floor,roomTypeCode,housekeepingStatus,notes',
    '101,1,STD,CLEAN,Existing DB room',
    '102,1,DLX,INSPECTED,Valid corner suite',
    '102,1,DLX,CLEAN,Duplicate in file',
    '103,1,NOPE,BAD_STATUS,Invalid code & status',
  ].join('\n');

  const result = await parseAndValidateBulkRooms({
    buffer: Buffer.from(csv, 'utf8'),
    filename: 'rooms.csv',
    existingRoomNumbers: ['101'],
    validRoomTypeCodes: ['STD', 'DLX'],
  });

  assert.equal(result.rows.length, 4);
  assert.equal(result.validCount, 1);
  assert.equal(result.errorCount, 3);

  assert.equal(result.rows[0].valid, false);
  assert.match(result.rows[0].errors[0], /already exists/i);

  assert.equal(result.rows[1].valid, true);
  assert.equal(result.rows[1].housekeepingStatus, HousekeepingStatus.INSPECTED);

  assert.equal(result.rows[2].valid, false);
  assert.match(result.rows[2].errors[0], /Duplicate room/i);

  assert.equal(result.rows[3].valid, false);
  assert.equal(result.rows[3].errors.length, 2);
});

test('generateSampleRoomsCsv and generateSampleRoomsXlsx produce valid round-trip spreadsheets', async () => {
  const csv = generateSampleRoomsCsv('SUIT');
  assert.match(csv, /101,1,SUIT,CLEAN/);

  const xlsxBuf = await generateSampleRoomsXlsx('SUIT');
  assert.ok(xlsxBuf.byteLength > 500);

  const parsed = await parseAndValidateBulkRooms({
    buffer: xlsxBuf,
    filename: 'sample.xlsx',
    existingRoomNumbers: [],
    validRoomTypeCodes: ['SUIT'],
  });

  assert.equal(parsed.validCount, 3);
  assert.equal(parsed.errorCount, 0);
  assert.equal(parsed.rows[0].roomNumber, '101');
  assert.equal(parsed.rows[0].roomTypeCode, 'SUIT');
});
