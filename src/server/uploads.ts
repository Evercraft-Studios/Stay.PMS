import fs from 'node:fs';
import path from 'node:path';

const ALLOWED_IMAGE_MIME: Record<string, string> = {
  'image/png': '.png',
  'image/jpeg': '.jpg',
  'image/jpg': '.jpg',
  'image/webp': '.webp',
};

export function resolveUploadsDirectory(cwd: string = process.cwd()): string {
  const dockerUploads = '/app/uploads';
  if (cwd === '/app' || fs.existsSync('/app/uploads')) {
    try {
      fs.mkdirSync(dockerUploads, { recursive: true });
      fs.accessSync(dockerUploads, fs.constants.W_OK);
      return dockerUploads;
    } catch {
      // Fall through to local preview uploads directory
    }
  }
  const localUploads = path.resolve(cwd, 'uploads');
  fs.mkdirSync(localUploads, { recursive: true });
  return localUploads;
}

export type VerifiedImageExtension = '.png' | '.jpg' | '.webp';

export function getAllowedLogoExtension(mimeType: string): VerifiedImageExtension | null {
  return (ALLOWED_IMAGE_MIME[mimeType.toLowerCase()] as VerifiedImageExtension | undefined) ?? null;
}

/**
 * Verifies real binary magic bytes for PNG, JPEG, and WebP buffers so
 * browser-supplied Content-Type spoofing or SVG/HTML disguised uploads fail.
 */
export function detectImageSignatureExtension(buffer: Buffer): VerifiedImageExtension | null {
  if (!Buffer.isBuffer(buffer) || buffer.length < 12) {
    return null;
  }

  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47 &&
    buffer[4] === 0x0d &&
    buffer[5] === 0x0a &&
    buffer[6] === 0x1a &&
    buffer[7] === 0x0a
  ) {
    return '.png';
  }

  // JPEG: FF D8 FF
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return '.jpg';
  }

  // WebP: "RIFF" <4 bytes size> "WEBP"
  if (
    buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buffer.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return '.webp';
  }

  return null;
}

export function resolveSafeUploadPath(uploadsDir: string, requestedFilename: string): string | null {
  if (!/^[a-zA-Z0-9_-]+\.(png|jpg|jpeg|webp)$/.test(requestedFilename)) {
    return null;
  }
  const baseDir = path.resolve(uploadsDir);
  const resolved = path.resolve(baseDir, requestedFilename);
  if (!resolved.startsWith(baseDir + path.sep)) {
    return null;
  }
  return resolved;
}
