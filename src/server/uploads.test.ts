import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import {
  detectImageSignatureExtension,
  getAllowedLogoExtension,
  resolveSafeUploadPath,
  resolveUploadsDirectory,
} from './uploads.ts';

test('getAllowedLogoExtension allows only safe raster formats and rejects SVG/executables', () => {
  assert.equal(getAllowedLogoExtension('image/png'), '.png');
  assert.equal(getAllowedLogoExtension('image/jpeg'), '.jpg');
  assert.equal(getAllowedLogoExtension('image/webp'), '.webp');
  assert.equal(getAllowedLogoExtension('image/svg+xml'), null);
  assert.equal(getAllowedLogoExtension('application/javascript'), null);
});

test('detectImageSignatureExtension validates real PNG, JPEG, and WebP magic bytes and rejects spoofed files', () => {
  const pngHeader = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d]);
  const jpgHeader = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01]);
  const webpHeader = Buffer.from('RIFF\x24\x00\x00\x00WEBPVP8 ', 'latin1');
  const spoofedSvg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>');
  const spoofedHtml = Buffer.from('<!DOCTYPE html><html><script>alert(1)</script></html>');

  assert.equal(detectImageSignatureExtension(pngHeader), '.png');
  assert.equal(detectImageSignatureExtension(jpgHeader), '.jpg');
  assert.equal(detectImageSignatureExtension(webpHeader), '.webp');
  assert.equal(detectImageSignatureExtension(spoofedSvg), null);
  assert.equal(detectImageSignatureExtension(spoofedHtml), null);
  assert.equal(detectImageSignatureExtension(Buffer.from('short')), null);
});

test('resolveSafeUploadPath blocks path traversal and unexpected characters', () => {
  const base = path.resolve('/tmp/test-uploads');
  assert.equal(resolveSafeUploadPath(base, '../etc/passwd'), null);
  assert.equal(resolveSafeUploadPath(base, '../../secret.png'), null);
  assert.equal(resolveSafeUploadPath(base, 'logo.svg'), null);
  assert.equal(
    resolveSafeUploadPath(base, 'hotel-logo-1234.png'),
    path.join(base, 'hotel-logo-1234.png')
  );
});

test('resolveUploadsDirectory falls back to local uploads directory in preview', () => {
  const dir = resolveUploadsDirectory(process.cwd());
  assert.ok(dir.endsWith('uploads'));
});
