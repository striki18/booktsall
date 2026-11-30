import { expect, it } from 'vitest';
import { createInboxToken, createStoredInboxToken, inboxLinkBuilder, inboxTokenLookup, resolveInboxToken } from '@/lib/inbox-link';

it.each([undefined, 'http://zevidt.example', 'https://localhost:3000', 'https://zevidt.example/path'])('rejects invalid production origin %s', (url) => {
  expect(() => inboxLinkBuilder({ NODE_ENV: 'production', NEXT_PUBLIC_APP_URL: url })).toThrow('NEXT_PUBLIC_APP_URL');
});

it('uses the configured origin and safely encodes a link token', () => {
  expect(inboxLinkBuilder({ NODE_ENV: 'production', NEXT_PUBLIC_APP_URL: 'https://zevidt.example/' })('a/b'))
    .toBe('https://zevidt.example/inbox/a%2Fb');
  expect(inboxLinkBuilder({ NODE_ENV: 'development' })('local')).toBe('http://localhost:3000/inbox/local');
  expect(createInboxToken()).toMatch(/^[A-Za-z0-9_-]{43}$/);
});

it('stores only a verifier and reconstructs a shareable inbox link with the configured key', () => {
  const env: NodeJS.ProcessEnv = { NODE_ENV: 'production', ZEVIDT_INBOX_TOKEN_KEY: 'ab'.repeat(32) };
  const stored = createStoredInboxToken(env);
  const token = resolveInboxToken(stored, env);
  expect(token).not.toBe(stored);
  expect(inboxTokenLookup(token)).toBe(stored);
  expect(inboxTokenLookup(stored)).not.toBe(stored);
  expect(createStoredInboxToken(env)).not.toBe(stored);
  expect(() => resolveInboxToken(stored, { ...env, ZEVIDT_INBOX_TOKEN_KEY: 'cd'.repeat(32) })).toThrow();
});

it('preserves existing links but rejects new production links without a valid key', () => {
  const env: NodeJS.ProcessEnv = { NODE_ENV: 'production' };
  expect(inboxTokenLookup('legacy-token')).toBe('legacy-token');
  expect(resolveInboxToken('legacy-token', env)).toBe('legacy-token');
  expect(() => createStoredInboxToken(env)).toThrow('ZEVIDT_INBOX_TOKEN_KEY');
  expect(() => createStoredInboxToken({ ...env, ZEVIDT_INBOX_TOKEN_KEY: 'invalid' })).toThrow('ZEVIDT_INBOX_TOKEN_KEY');
});
