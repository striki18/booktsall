import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

const mocks = vi.hoisted(() => ({ from: vi.fn(), rpc: vi.fn(), storageFrom: vi.fn(), upload: vi.fn(), remove: vi.fn(), insert: vi.fn() }));
vi.mock('@supabase/supabase-js', () => ({ createClient: () => ({ from: mocks.from, rpc: mocks.rpc, storage: { from: mocks.storageFrom } }) }));

import { GET, POST } from '@/app/api/inbox/[token]/route';

beforeEach(() => {
  vi.clearAllMocks();
  mocks.rpc.mockResolvedValue({ data: true, error: null });
  const inboxQuery: Record<string, unknown> = {};
  inboxQuery.select = vi.fn(() => inboxQuery);
  inboxQuery.eq = vi.fn(() => inboxQuery);
  inboxQuery.single = vi.fn().mockResolvedValue({ data: { id: 'inbox-1', realm_id: 'realm-1' }, error: null });
  mocks.insert.mockImplementation(() => ({ select: () => ({ single: vi.fn().mockResolvedValue({ data: null, error: { message: 'metadata insert failed' } }) }) }));
  mocks.from.mockImplementation((table: string) => table === 'company_inboxes' ? inboxQuery : ({ insert: mocks.insert }));
  mocks.storageFrom.mockReturnValue({ upload: mocks.upload, remove: mocks.remove });
  mocks.upload.mockResolvedValue({ error: null });
  mocks.remove.mockResolvedValue({ error: null });
});

function postFiles(files: File[]) {
  const form = new FormData();
  for (const file of files) form.append('files', file);
  const request = new Request('http://localhost/api/inbox/token', { method: 'POST', body: form });
  return POST(request as never, { params: Promise.resolve({ token: 'token-1' }) });
}

describe('public inbox upload validation and storage cleanup', () => {
  it.each([[{ data: false, error: null }, 429], [{ data: null, error: {} }, 503]])('rejects uploads when the quota result is %j', async (quota, status) => {
    mocks.rpc.mockResolvedValue(quota);
    const response = await postFiles([]);
    expect(response.status).toBe(status);
    expect(mocks.rpc).toHaveBeenCalledWith('claim_public_inbox_upload', { p_realm_id: 'realm-1' });
    expect(mocks.upload).not.toHaveBeenCalled();
  });
  it('returns only link availability to the public page', async () => {
    const response = await GET(new NextRequest('http://localhost/api/inbox/token'), { params: Promise.resolve({ token: 'token-1' }) });
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(await response.json()).toEqual({ inbox: { available: true } });
  });
  it('rejects MIME spoofing before any Storage upload', async () => {
    const spoofed = new File(['%PDF-1.7 sample'], 'receipt.pdf', { type: 'image/png' });
    const response = await postFiles([spoofed]);
    expect(response.status).toBe(400);
    expect(mocks.upload).not.toHaveBeenCalled();
  });

  it('removes the uploaded object if metadata persistence fails', async () => {
    const validPdf = new File(['%PDF-1.7 sample'], 'receipt.pdf', { type: 'application/pdf' });
    const response = await postFiles([validPdf]);
    expect(response.status).toBe(500);
    expect(mocks.upload).toHaveBeenCalledTimes(1);
    expect(mocks.remove).toHaveBeenCalledWith([mocks.upload.mock.calls[0][0]]);
  });
});
