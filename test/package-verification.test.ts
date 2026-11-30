import { expect, it } from 'vitest';
import { readPackageSeal, signPackageSeal } from '@/lib/package-verification';

const key = Buffer.alloc(32, 1);
const seal = { sha256: 'a'.repeat(64), createdAt: '2026-11-30T12:00:00Z', version: 3 };

it('publishes only the signed package verification fields', () => {
  const token = signPackageSeal(seal, key);
  expect(readPackageSeal(token, key)).toEqual(seal);
  expect(readPackageSeal(token, Buffer.alloc(32, 2))).toBeNull();
});

it('rejects a token whose hash was changed', () => {
  const [, signature] = signPackageSeal(seal, key).split('.');
  const changed = Buffer.from(JSON.stringify({ ...seal, sha256: 'b'.repeat(64) })).toString('base64url');
  expect(readPackageSeal(`${changed}.${signature}`, key)).toBeNull();
});
