import { createHmac, timingSafeEqual } from 'node:crypto';

type Seal = { sha256: string; createdAt: string; version: number };

export function packageVerificationKey() {
  const key = process.env.ZEVIDT_PACKAGE_VERIFY_KEY;
  return key && /^[a-f0-9]{64}$/i.test(key) ? Buffer.from(key, 'hex') : null;
}

function signature(payload: string, key: Buffer) {
  return createHmac('sha256', key).update('zevidt-package-v1:').update(payload).digest();
}

export function signPackageSeal(seal: Seal, key: Buffer) {
  const payload = Buffer.from(JSON.stringify(seal)).toString('base64url');
  return `${payload}.${signature(payload, key).toString('base64url')}`;
}

export function readPackageSeal(token: string, key: Buffer): Seal | null {
  if (!/^[A-Za-z0-9_-]{1,384}\.[A-Za-z0-9_-]{43}$/.test(token)) return null;
  const [payload, encodedSignature] = token.split('.');
  const actual = Buffer.from(encodedSignature, 'base64url');
  const expected = signature(payload, key);
  if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) return null;
  try {
    const { sha256, createdAt, version } = JSON.parse(Buffer.from(payload, 'base64url').toString());
    if (typeof sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(sha256) ||
        typeof createdAt !== 'string' || !Number.isFinite(Date.parse(createdAt)) ||
        !Number.isSafeInteger(version) || version < 1) return null;
    return { sha256, createdAt, version };
  } catch {
    return null;
  }
}
