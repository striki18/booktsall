import { quickBooksApiOrigin } from '../lib/quickbooks-environment';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const database = vi.hoisted(() => ({ from: vi.fn() }));
vi.mock('../lib/supabase-admin', () => ({ supabaseAdmin: database }));

import { getCompanyInfo, getTransactionReport, getAccessToken, getTransactionById, getTransactions, normalizeAttachables, refreshAccessToken, storeToken } from '../lib/quickbooks';

beforeEach(() => {
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', '');
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_ANON_KEY', '');
  vi.stubEnv('NODE_ENV', 'test');
  vi.stubGlobal('fetch', vi.fn());
  vi.spyOn(console, 'log').mockImplementation(() => undefined);
});

it('does not repeat a successful Intuit exchange when token persistence fails', async () => {
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://fixture.invalid');
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_ANON_KEY', 'fixture-only');
  vi.stubEnv('ZEVIDT_QBO_TOKEN_KEY', '');
  vi.useFakeTimers();
  const writeError = Object.assign(new Error('Storage unavailable'), { code: 'ECONNRESET' });
  const write = vi.fn().mockResolvedValue({ error: writeError });
  database.from.mockReturnValue({ upsert: write });
  vi.mocked(fetch).mockImplementation(async () => Response.json({
    access_token: 'fixture-access', refresh_token: 'fixture-rotated', expires_in: 3600,
  }));
  try {
    const result = refreshAccessToken('fixture-original', 'refresh-realm').catch((error: unknown) => error);
    await vi.runAllTimersAsync();
    expect(await result).toBeInstanceOf(Error);
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(write).toHaveBeenCalledTimes(1);
  } finally {
    database.from.mockReset();
    vi.useRealTimers();
  }
});

it('reuses the same refresh for concurrent requests within one worker', async () => {
  vi.stubEnv('ZEVIDT_QBO_TOKEN_KEY', '');
  const realm = 'fixture-concurrent-refresh';
  await storeToken({
    access_token: 'fixture-expired',
    refresh_token: 'fixture-original',
    expires_at: new Date(Date.now() - 60_000).toISOString(),
  }, realm);
  vi.mocked(fetch).mockImplementation(async () => Response.json({
    access_token: 'fixture-new', refresh_token: 'fixture-rotated', expires_in: 3600,
  }));
  await expect(Promise.all([getAccessToken(realm), getAccessToken(realm)]))
    .resolves.toEqual(['fixture-new', 'fixture-new']);
  await expect(getAccessToken(realm)).resolves.toBe('fixture-new');
  expect(fetch).toHaveBeenCalledTimes(1);
});

it('rejects incomplete refresh data and leaves the existing token state intact', async () => {
  vi.stubEnv('ZEVIDT_QBO_TOKEN_KEY', '');
  const realm = 'fixture-malformed-refresh';
  await storeToken({ access_token: 'fixture-existing', refresh_token: 'fixture-original', expires_in: 3600 }, realm);
  vi.mocked(fetch).mockResolvedValueOnce(Response.json({ access_token: 'fixture-invalid', expires_in: 3600 }));
  await expect(refreshAccessToken('fixture-original', realm)).rejects.toThrow('Invalid QuickBooks token refresh response');
  await expect(getAccessToken(realm)).resolves.toBe('fixture-existing');
  expect(fetch).toHaveBeenCalledTimes(1);
});

describe('QuickBooks transaction log privacy', () => {
  it.each([
    ['CompanyInfo', (realmId: string) => getCompanyInfo(realmId)],
    ['Invoice query', (realmId: string) => getTransactionReport('2026-11-01', '2026-11-30', realmId)],
  ] as const)('reports %s errors without logging the upstream body', async (operation, run) => {
    const realmId = 'privacy-failure-realm';
    await storeToken({ access_token: 'fixture-access', refresh_token: 'fixture-refresh', expires_at: new Date(Date.now() + 3600000).toISOString() }, realmId);
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    vi.mocked(fetch).mockResolvedValue(new Response('PRIVATE_UPSTREAM_SENTINEL', { status: 400 }));
    try {
      await expect(run(realmId)).rejects.toThrow(operation);
      expect(log).toHaveBeenCalled();
      expect(log.mock.calls.flat().join(' ')).not.toContain('PRIVATE_UPSTREAM_SENTINEL');
      expect(log.mock.calls.flat()).toContain(400);
    } finally {
      log.mockRestore();
    }
  });

  it('does not log raw vendor or transaction values', async () => {
    const realmId = 'realm-test';
    const sentinel = 'PRIVATE_VENDOR_SENTINEL';
    await storeToken({ access_token: 'test-access', refresh_token: 'test-refresh', expires_at: new Date(Date.now() + 3600000).toISOString() }, realmId);
    const report = {
      Columns: { Column: [
        { ColTitle: 'Transaction Type' }, { ColTitle: 'Date' }, { ColTitle: 'Name' }, { ColTitle: 'Amount' }, { ColTitle: 'Num' },
      ] },
      Rows: { Row: [{ ColData: [
        { value: 'Bill', id: 'txn-private' }, { value: '2026-11-01' }, { value: sentinel }, { value: '81.25' }, { value: 'INV-private' },
      ] }] },
    };
    vi.mocked(fetch).mockResolvedValue(Response.json(report));

    await getTransactions('2026-11-01', '2026-11-30', realmId);

    const logged = vi.mocked(console.log).mock.calls.flat().join(' ');
    expect(logged).not.toContain(sentinel);
    expect(logged).not.toContain('txn-private');
    expect(logged).not.toContain('INV-private');
    expect(logged).toContain('1 transactions');
  });

  it('does not reuse a cached token for a different company realm', async () => {
    await storeToken({ access_token: 'token-for-realm-a', refresh_token: 'refresh-a', expires_at: new Date(Date.now() + 3600000).toISOString() }, 'realm-a');

    await expect(getAccessToken('realm-b')).rejects.toThrow('No QuickBooks token found');
    expect(fetch).not.toHaveBeenCalled();
  });

  it('checks exact transaction identity in an authenticated QuickBooks response', async () => {
    const realmId = 'transaction-verification-realm';
    await storeToken({ access_token: 'fixture-access', refresh_token: 'fixture-refresh', expires_at: new Date(Date.now() + 3600000).toISOString() }, realmId);
    const invoice = { Id: '10', TotalAmt: 175 };
    vi.mocked(fetch)
      .mockResolvedValueOnce(Response.json({ QueryResponse: { Invoice: [null, 10, { Id: '11' }, invoice] } }))
      .mockResolvedValueOnce(Response.json({ QueryResponse: { Invoice: { Id: '11' } } }));

    await expect(getTransactionById('Invoice', '10', realmId)).resolves.toEqual({ transaction: invoice, httpStatus: 200 });
    await expect(getTransactionById('Invoice', '10', realmId)).resolves.toEqual({ transaction: null, httpStatus: 200 });
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it('normalizes QuickBooks attachment references without losing distinct transactions', () => {
    const attachment = { Id: '43', FileName: 'receipt.pdf', Size: 18, AttachableRef: [
      { EntityRef: { type: 'Bill', value: '1' } },
      { EntityRef: { type: 'Invoice', value: '10' } },
    ] };
    const expected = [
      expect.objectContaining({ attachableId: '43', fileSize: 18, entityType: 'Bill', entityId: '1' }),
      expect.objectContaining({ attachableId: '43', fileSize: 18, entityType: 'Invoice', entityId: '10' }),
    ];
    expect(normalizeAttachables({ QueryResponse: { Attachable: attachment } })).toEqual(expected);
    expect(normalizeAttachables({ attachables: [attachment] })).toEqual(expected);
    expect(normalizeAttachables([attachment])).toEqual(expected);
  });

  it('rejects a TransactionList Fault body even when HTTP status is 200', async () => {
    const realmId = 'realm-report-fault';
    await storeToken({ access_token: 'test-access', refresh_token: 'test-refresh', expires_at: new Date(Date.now() + 3600000).toISOString() }, realmId);
    vi.mocked(fetch).mockResolvedValue(Response.json(({ Fault: { Error: [{ code: '6000' }] } })));

    await expect(getTransactions('2026-11-01', '2026-11-30', realmId)).rejects.toThrow('TransactionList fault response');
  });

  it('rejects a successful HTTP response with no report structure', async () => {
    const realmId = 'realm-report-malformed';
    await storeToken({ access_token: 'test-access', refresh_token: 'test-refresh', expires_at: new Date(Date.now() + 3600000).toISOString() }, realmId);
    vi.mocked(fetch).mockResolvedValue(Response.json(({})));

    await expect(getTransactions('2026-11-01', '2026-11-30', realmId)).rejects.toThrow('invalid TransactionList report');
  });

  it('accepts a structurally valid empty report', async () => {
    const realmId = 'realm-empty-report';
    const emptyReport = { Columns: { Column: [] }, Rows: { Row: [] } };
    await storeToken({ access_token: 'test-access', refresh_token: 'test-refresh', expires_at: new Date(Date.now() + 3600000).toISOString() }, realmId);
    vi.mocked(fetch).mockResolvedValue(Response.json(emptyReport));

    await expect(getTransactions('2026-11-01', '2026-11-30', realmId)).resolves.toEqual(emptyReport);
  });
});

it('only accepts the two Intuit Accounting API environments', () => {
  expect(quickBooksApiOrigin('sandbox')).toBe('https://sandbox-quickbooks.api.intuit.com');
  expect(quickBooksApiOrigin('production')).toBe('https://quickbooks.api.intuit.com');
  expect(() => quickBooksApiOrigin('https://example.invalid')).toThrow('INTUIT_ENVIRONMENT');
});
