import { createCipheriv, createDecipheriv, createHmac, randomBytes } from 'node:crypto';

export function qboOAuthState(userId: string, codeVerifier: string): string {
  return createHmac('sha256', codeVerifier)
    .update('booktsall:qbo-state:v1:')
    .update(userId)
    .digest('base64url');
}

const prefix = 'zevidt:v1:';
type TokenField = 'access_token' | 'refresh_token';

export function qboTokenEncryptionKey(): Buffer | null {
  const value = process.env.ZEVIDT_QBO_TOKEN_KEY;
  if (!value && process.env.NODE_ENV !== 'production') return null;
  if (!value || !/^[a-f0-9]{64}$/i.test(value)) throw new Error('QuickBooks token encryption key is missing or invalid');
  return Buffer.from(value, 'hex');
}

function binding(realm: string, field: TokenField) {
  return Buffer.from(JSON.stringify([prefix, realm, field]));
}

export function protectQboToken(value: string, realm: string, field: TokenField, key: Buffer | null) {
  if (!key) return value;
  const nonce = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, nonce);
  cipher.setAAD(binding(realm, field));
  const ciphertext = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()]);
  return prefix + Buffer.concat([nonce, cipher.getAuthTag(), ciphertext]).toString('base64url');
}

export function unprotectQboToken(value: string, realm: string, field: TokenField, key: Buffer | null) {
  if (!value.startsWith(prefix)) return value;
  if (!key) throw new Error('Encrypted QuickBooks tokens require a configured key');
  const bytes = Buffer.from(value.slice(prefix.length), 'base64url');
  if (bytes.length <= 28) throw new Error('Invalid encrypted QuickBooks token');
  const decipher = createDecipheriv('aes-256-gcm', key, bytes.subarray(0, 12));
  decipher.setAAD(binding(realm, field));
  decipher.setAuthTag(bytes.subarray(12, 28));
  return Buffer.concat([decipher.update(bytes.subarray(28)), decipher.final()]).toString('utf8');
}
