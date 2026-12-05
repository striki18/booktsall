import { quickBooksApiOrigin } from '../lib/quickbooks-environment';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const database = vi.hoisted(() => ({ from: vi.fn(), rpc: vi.fn() }));
vi.mock('../lib/supabase-admin', () => ({ supabaseAdmin: database }));

import { getAttachables, getCompanyInfo, getTransactionReport, getAccessToken, getTransactionById, getTransactions, normalizeAttachables, readQuickBooksExportEntity, refreshAccessToken, storeToken } from '../lib/quickbooks';

beforeEach(() => {
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', '');
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_ANON_KEY', '');
  vi.stubEnv('NODE_ENV', 'test');
  vi.stubGlobal('fetch', vi.fn());
  database.rpc.mockReset();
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
  database.rpc.mockImplementation(async (method, params) => {
    if (method === 'claim_quickbooks_refresh') return { data: { status: 'claimed', lease: 'fixture-lease', refreshToken: 'fixture-original' }, error: null };
    if (params.p_outcome === 'saved') return write();
    return { data: true, error: null };
  });
  vi.mocked(fetch).mockImplementation(async () => Response.json({
    access_token: 'fixture-access', refresh_token: 'fixture-rotated', expires_in: 3600,
  }));
  try {
    const result = refreshAccessToken('fixture-original', 'refresh-realm').catch((error: unknown) => error);
    await vi.runAllTimersAsync();
    expect(await result).toBeInstanceOf(Error);
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(write).toHaveBeenCalledTimes(2);
    expect(database.rpc).toHaveBeenCalledWith('finish_quickbooks_refresh', {
      p_realm: 'refresh-realm', p_lease: 'fixture-lease', p_outcome: 'uncertain',
    });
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

describe('QuickBooks refresh across replicas', () => {
  beforeEach(() => {
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://fixture.invalid');
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_ANON_KEY', 'fixture-only');
    vi.stubEnv('ZEVIDT_QBO_TOKEN_KEY', '');
    database.from.mockReset();
  });

  it('lets a second caller read the winner without exchanging its stale token', async () => {
    let claimed = false;
    let saved = false;
    database.rpc.mockImplementation(async (method) => {
      if (method === 'finish_quickbooks_refresh') {
        saved = true;
        return { data: true, error: null };
      }
      if (saved) return { data: { status: 'fresh' }, error: null };
      if (claimed) return { data: { status: 'busy' }, error: null };
      claimed = true;
      return { data: { status: 'claimed', lease: 'winner', refreshToken: 'stored-value' }, error: null };
    });
    const query = {
      select: () => query, eq: () => query, order: () => query, limit: () => query,
      single: async () => ({ data: {
        realm_id: 'fixture-realm', access_token: 'updated-access', refresh_token: 'updated-refresh',
        expires_at: new Date(Date.now() + 3_600_000).toISOString(),
      }, error: null }),
    };
    database.from.mockReturnValue(query);
    vi.mocked(fetch).mockResolvedValue(Response.json({
      access_token: 'updated-access', refresh_token: 'updated-refresh', expires_in: 3600,
    }));
    await expect(Promise.all([
      refreshAccessToken('outdated-value', 'fixture-realm'),
      refreshAccessToken('outdated-value', 'fixture-realm'),
    ])).resolves.toEqual(['updated-access', 'updated-access']);
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(fetch).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({
      body: expect.stringContaining('refresh_token=stored-value'),
    }));
  });

  it('retries a transient save error with the same lease and response', async () => {
    database.rpc
      .mockResolvedValueOnce({ data: { status: 'claimed', lease: 'winner', refreshToken: 'stored-value' }, error: null })
      .mockResolvedValueOnce({ data: null, error: new Error('temporary') })
      .mockResolvedValueOnce({ data: true, error: null });
    vi.mocked(fetch).mockResolvedValue(Response.json({
      access_token: 'updated-access', refresh_token: 'updated-refresh', expires_in: 3600,
    }));
    await expect(refreshAccessToken('outdated-value', 'fixture-realm')).resolves.toBe('updated-access');
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(database.rpc.mock.calls[1]).toEqual(database.rpc.mock.calls[2]);
  });

  it('reads back a committed replacement if the save response was lost', async () => {
    const query = {
      select: () => query, eq: () => query, order: () => query, limit: () => query,
      single: async () => ({ data: {
        realm_id: 'fixture-realm', access_token: 'updated-access', refresh_token: 'updated-refresh',
        expires_at: new Date(Date.now() + 3_600_000).toISOString(),
      }, error: null }),
    };
    database.from.mockReturnValue(query);
    database.rpc
      .mockResolvedValueOnce({ data: { status: 'claimed', lease: 'winner', refreshToken: 'stored-value' }, error: null })
      .mockRejectedValueOnce(new Error('connection dropped after commit'))
      .mockResolvedValueOnce({ data: false, error: null });
    vi.mocked(fetch).mockResolvedValue(Response.json({
      access_token: 'updated-access', refresh_token: 'updated-refresh', expires_in: 3600,
    }));
    await expect(refreshAccessToken('outdated-value', 'fixture-realm')).resolves.toBe('updated-access');
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(database.rpc).toHaveBeenCalledTimes(3);
  });

  it('records a provider rate limit without repeating the exchange', async () => {
    database.rpc
      .mockResolvedValueOnce({ data: { status: 'claimed', lease: 'winner', refreshToken: 'stored-value' }, error: null })
      .mockResolvedValueOnce({ data: true, error: null })
      .mockResolvedValueOnce({ data: { status: 'backoff' }, error: null });
    vi.mocked(fetch).mockResolvedValue(new Response(null, { status: 429 }));
    await expect(refreshAccessToken('outdated-value', 'fixture-realm')).rejects.toThrow('rate limited');
    await expect(refreshAccessToken('outdated-value', 'fixture-realm')).rejects.toThrow('rate limited');
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(database.rpc).toHaveBeenCalledWith('finish_quickbooks_refresh', {
      p_realm: 'fixture-realm', p_lease: 'winner', p_outcome: 'rate_limited',
    });
  });

  it('fails before Intuit when coordination is unavailable', async () => {
    database.rpc.mockResolvedValue({ data: null, error: new Error('RPC missing') });
    await expect(refreshAccessToken('outdated-value', 'fixture-realm')).rejects.toThrow('coordination unavailable');
    expect(fetch).not.toHaveBeenCalled();
  });
});

describe('QuickBooks attachment export pagination', () => {
  const realm = 'fixture-attachment-pages';
  const batch = Array.from({ length: 1000 }, (_, index) => ({ Id: String(index + 1) }));
  beforeEach(async () => {
    vi.stubEnv('ZEVIDT_QBO_TOKEN_KEY', '');
    await storeToken({ access_token: 'fixture-access', refresh_token: 'fixture-refresh', expires_in: 3600 }, realm);
  });

  it('fails if Intuit repeats an attachment page instead of returning duplicate files', async () => {
    vi.mocked(fetch)
      .mockResolvedValueOnce(Response.json({ QueryResponse: { Attachable: batch } }))
      .mockResolvedValueOnce(Response.json({ QueryResponse: { Attachable: batch } }))
      .mockResolvedValueOnce(Response.json({ QueryResponse: {} }));
    await expect(getAttachables(realm)).rejects.toThrow('QuickBooks attachment pagination returned a repeated ID');
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it('keeps complete distinct pages and the existing result contract', async () => {
    vi.mocked(fetch)
      .mockResolvedValueOnce(Response.json({ QueryResponse: { Attachable: batch } }))
      .mockResolvedValueOnce(Response.json({ QueryResponse: { Attachable: [{ Id: '1001' }] } }));
    const result = await getAttachables(realm);
    expect(result).toEqual({ attachables: [...batch, { Id: '1001' }], httpStatus: 200 });
    const secondRequest = vi.mocked(fetch).mock.calls[1]?.[0];
    expect(typeof secondRequest === 'string' && new URL(secondRequest).searchParams.get('query'))
      .toBe('SELECT * FROM Attachable STARTPOSITION 1001 MAXRESULTS 1000');
  });
});

describe('company export entity reader', () => {
  const realm = '123456789';
  beforeEach(async () => {
    vi.stubEnv('ZEVIDT_QBO_TOKEN_KEY', '');
    await storeToken({ access_token: 'fixture-access', refresh_token: 'fixture-refresh', expires_in: 3600 }, realm);
  });

  it('streams separate pages and includes inactive customers', async () => {
    const customers = Array.from({ length: 1000 }, (_, index) => ({ Id: String(index + 1), Active: true }));
    vi.mocked(fetch)
      .mockResolvedValueOnce(Response.json({ QueryResponse: { Customer: customers } }))
      .mockResolvedValueOnce(Response.json({ QueryResponse: { Customer: [{ Id: '1001', Active: false }] } }));
    const reader = readQuickBooksExportEntity(realm, 'Customer');
    await expect(reader.next()).resolves.toEqual({ done: false, value: customers });
    expect(fetch).toHaveBeenCalledTimes(1);
    await expect(reader.next()).resolves.toEqual({ done: false, value: [{ Id: '1001', Active: false }] });
    await expect(reader.next()).resolves.toMatchObject({ done: true });
    const [request] = vi.mocked(fetch).mock.calls[1];
    expect(typeof request === 'string' && new URL(request).searchParams.get('query'))
      .toBe('SELECT * FROM Customer WHERE Active IN (true, false) STARTPOSITION 1001 MAXRESULTS 1000');
  });

  it('rejects repeated IDs before yielding corrupted export rows', async () => {
    vi.mocked(fetch).mockResolvedValueOnce(Response.json({ QueryResponse: { Invoice: [{ Id: '1' }, { Id: 1 }] } }));
    await expect(readQuickBooksExportEntity(realm, 'Invoice').next()).rejects.toThrow('missing or repeated ID');
  });

  it('distinguishes an empty entity from a malformed response', async () => {
    vi.mocked(fetch)
      .mockResolvedValueOnce(Response.json({ QueryResponse: {} }))
      .mockResolvedValueOnce(Response.json({ Fault: {} }));
    await expect(readQuickBooksExportEntity(realm, 'Invoice').next()).resolves.toMatchObject({ done: true });
    await expect(readQuickBooksExportEntity(realm, 'Invoice').next()).rejects.toThrow('Invalid QuickBooks export response');
  });

  it('rejects a malformed realm without making a provider request', async () => {
    await expect(readQuickBooksExportEntity('../foreign', 'Invoice').next()).rejects.toThrow('Invalid QuickBooks export scope');
    expect(fetch).not.toHaveBeenCalled();
  });
});
