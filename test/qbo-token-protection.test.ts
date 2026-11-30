import { describe, expect, it } from 'vitest';
import { protectQboToken, unprotectQboToken } from '@/lib/qbo-token-protection';

describe('QuickBooks token protection', () => {
  const key = Buffer.alloc(32, 1);
  const value = 'synthetic-token';

  it('encrypts tokens with different nonces and retains legacy read compatibility', () => {
    const encrypted = protectQboToken(value, 'realm-1', 'access_token', key);
    expect(encrypted).not.toContain(value);
    expect(protectQboToken(value, 'realm-1', 'access_token', key)).not.toBe(encrypted);
    expect(unprotectQboToken(encrypted, 'realm-1', 'access_token', key)).toBe(value);
    expect(unprotectQboToken(value, 'realm-1', 'access_token', key)).toBe(value);
  });

  it('rejects decryption under another realm, token field, or key', () => {
    const encrypted = protectQboToken(value, 'realm-1', 'refresh_token', key);
    expect(() => unprotectQboToken(encrypted, 'realm-2', 'refresh_token', key)).toThrow();
    expect(() => unprotectQboToken(encrypted, 'realm-1', 'access_token', key)).toThrow();
    expect(() => unprotectQboToken(encrypted, 'realm-1', 'refresh_token', Buffer.alloc(32, 2))).toThrow();
  });
});
