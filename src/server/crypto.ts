import crypto from 'node:crypto';
import os from 'node:os';

const ALGORITHM = 'aes-256-gcm';
const IV_BYTES = 12;
const KEY_BYTES = 32;
const FORMAT_PREFIX = 'v1';

export interface CryptoService {
  readonly isKeyConfigured: boolean;
  readonly warning: string | null;
  encrypt(plaintext: string): string;
  decrypt(ciphertext: string): string | null;
  maskTail(ciphertext: string | null): string | null;
}

function deriveKeyFromInput(raw: string): Buffer {
  const trimmed = raw.trim();
  if (/^[0-9a-fA-F]{64}$/.test(trimmed)) {
    return Buffer.from(trimmed, 'hex');
  }
  return crypto.createHash('sha256').update(trimmed, 'utf8').digest();
}

export function createCryptoService(masterEncryptionKey?: string): CryptoService {
  const configuredRaw = (masterEncryptionKey ?? '').trim();
  const isKeyConfigured = configuredRaw.length >= 16;

  const key: Buffer = isKeyConfigured
    ? deriveKeyFromInput(configuredRaw)
    : crypto.scryptSync(
        'pms-preview-ephemeral-fallback',
        `${os.hostname()}:${process.cwd()}`,
        KEY_BYTES
      );

  const warning = isKeyConfigured
    ? null
    : 'MASTER_ENCRYPTION_KEY is not set. Using a preview-only fallback key; configure a 64-character hex MASTER_ENCRYPTION_KEY before production deployment.';

  function encrypt(plaintext: string): string {
    const iv = crypto.randomBytes(IV_BYTES);
    const cipher = crypto.createCipheriv(ALGORITHM, key, iv);
    const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
    const authTag = cipher.getAuthTag();

    return [
      FORMAT_PREFIX,
      iv.toString('base64'),
      authTag.toString('base64'),
      encrypted.toString('base64'),
    ].join(':');
  }

  function decrypt(payload: string): string | null {
    try {
      const parts = payload.split(':');
      if (parts.length !== 4 || parts[0] !== FORMAT_PREFIX) {
        return null;
      }
      const iv = Buffer.from(parts[1], 'base64');
      const authTag = Buffer.from(parts[2], 'base64');
      const encrypted = Buffer.from(parts[3], 'base64');

      if (iv.length !== IV_BYTES || authTag.length !== 16) {
        return null;
      }

      const decipher = crypto.createDecipheriv(ALGORITHM, key, iv);
      decipher.setAuthTag(authTag);
      const decrypted = Buffer.concat([decipher.update(encrypted), decipher.final()]);
      return decrypted.toString('utf8');
    } catch {
      return null;
    }
  }

  function maskTail(payload: string | null): string | null {
    if (!payload) {
      return null;
    }
    const plain = decrypt(payload);
    if (!plain) {
      return '••••';
    }
    if (plain.length <= 4) {
      return '••••';
    }
    return `••••${plain.slice(-4)}`;
  }

  return {
    isKeyConfigured,
    warning,
    encrypt,
    decrypt,
    maskTail,
  };
}

export function hashSessionToken(rawToken: string): string {
  return crypto.createHash('sha256').update(rawToken, 'utf8').digest('hex');
}

export function generateSessionToken(): string {
  return crypto.randomBytes(32).toString('base64url');
}
