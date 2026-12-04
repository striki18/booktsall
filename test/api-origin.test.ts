import { NextRequest } from 'next/server';
import { describe, expect, it } from 'vitest';
import { proxy } from '../proxy';

describe('API request origin boundary', () => {
  const url = 'https://pilot.example.test/api/evidence/request';

  it.each(['POST', 'PUT', 'PATCH', 'DELETE'])('rejects cross-origin %s before routing', (method) => {
    const response = proxy(new NextRequest(url, { method, headers: { origin: 'https://other.example.test' } }));
    expect(response.status).toBe(403);
  });

  it.each([
    { origin: 'null' },
    { 'sec-fetch-site': 'cross-site' },
    { 'sec-fetch-site': 'same-site' },
    { origin: 'https://pilot.example.test', 'sec-fetch-site': 'cross-site' },
  ])('rejects untrusted browser metadata %j', (headers) => {
    expect(proxy(new NextRequest(url, { method: 'POST', headers: new Headers(Object.entries(headers)) })).status).toBe(403);
  });

  it('recognizes the actual loopback authority when Next normalizes the URL hostname', () => {
    const request = new NextRequest('http://localhost:3044/api/evidence/request', {
      method: 'POST', headers: { host: '127.0.0.1:3044', origin: 'http://127.0.0.1:3044' },
    });
    expect(proxy(request).headers.get('x-middleware-next')).toBe('1');
  });

  it('allows same-origin browser writes, server clients, and the OAuth callback redirect', () => {
    for (const request of [
      new NextRequest(url, { method: 'POST', headers: { origin: 'https://pilot.example.test', 'sec-fetch-site': 'same-origin' } }),
      new NextRequest(url, { method: 'POST' }),
      new NextRequest('https://pilot.example.test/api/auth/intuit/callback', { headers: { 'sec-fetch-site': 'cross-site' } }),
    ]) {
      expect(proxy(request).headers.get('x-middleware-next')).toBe('1');
    }
  });
});
