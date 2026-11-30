import { createHash, createHmac, randomBytes } from 'node:crypto';

export function createInboxToken() {
  return randomBytes(32).toString('base64url');
}

const versionedToken = /^v1\.([A-Za-z0-9_-]{43})\.[A-Za-z0-9_-]{43}$/;

function inboxTokenKey(env: NodeJS.ProcessEnv) {
  const value = env.ZEVIDT_INBOX_TOKEN_KEY;
  if (!value && env.NODE_ENV !== 'production') return null;
  if (!value || !/^[a-fA-F0-9]{64}$/.test(value)) {
    throw new Error('ZEVIDT_INBOX_TOKEN_KEY must be a 32-byte hex key');
  }
  return Buffer.from(value, 'hex');
}

function deriveInboxToken(nonce: string, key: Buffer) {
  const mac = createHmac('sha256', key).update('zevidt:inbox-link:v1:').update(nonce).digest('base64url');
  return ['v1', nonce, mac].join('.');
}

export function inboxTokenLookup(token: string) {
  if (!token.startsWith('v1.')) return token;
  const nonce = versionedToken.exec(token)?.[1];
  const digest = createHash('sha256').update(token).digest('base64url');
  return ['v1', nonce ?? 'invalid', digest].join('.');
}

export function createStoredInboxToken(env = process.env) {
  const key = inboxTokenKey(env);
  const nonce = createInboxToken();
  return key ? inboxTokenLookup(deriveInboxToken(nonce, key)) : nonce;
}

export function resolveInboxToken(stored: string, env = process.env) {
  if (!stored.startsWith('v1.')) return stored;
  const nonce = versionedToken.exec(stored)?.[1];
  const key = inboxTokenKey(env);
  if (!nonce || !key) throw new Error('Cannot recover inbox link from its stored verifier');
  const token = deriveInboxToken(nonce, key);
  if (inboxTokenLookup(token) !== stored) throw new Error('Inbox link key does not match its stored verifier');
  return token;
}

export function inboxLinkBuilder(env = process.env) {
  const production = env.NODE_ENV === 'production';
  const configured = env.NEXT_PUBLIC_APP_URL?.trim() || (production ? '' : 'http://localhost:3000');
  let url: URL;
  try {
    url = new URL(configured);
  } catch {
    throw new Error('NEXT_PUBLIC_APP_URL must be a valid app origin');
  }
  const loopback = /^(?:localhost\.?|.*\.localhost\.?|127\.|\[|0\.0\.0\.0$)/i.test(url.hostname);
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password ||
      url.pathname !== '/' || url.search || url.hash || (production && (url.protocol !== 'https:' || loopback))) {
    throw new Error('NEXT_PUBLIC_APP_URL must be an HTTPS app origin in production');
  }
  return (token: string) => new URL(`/inbox/${encodeURIComponent(token)}`, url).href;
}
