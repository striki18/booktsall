import { beforeEach, describe, expect, it, vi } from 'vitest';

const requireContext = vi.hoisted(() => vi.fn());
vi.mock('@/lib/auth', () => ({ requireAuthContext: requireContext }));

import { GET } from '@/app/api/firm/usage/route';

const period = 'from=2026-02-01&until=2026-03-01';
function call(query = period) {
  return GET(new Request('https://fixture.invalid/api/firm/usage?' + query));
}

describe('company usage meter', () => {
  beforeEach(() => requireContext.mockReset());

  it('counts existing records with a company scope and exclusive UTC boundary', async () => {
    const lt = vi.fn().mockResolvedValueOnce({ count: 13, error: null }).mockResolvedValueOnce({ count: 2, error: null });
    const gte = vi.fn(() => ({ lt }));
    const eq = vi.fn(() => ({ gte }));
    const select = vi.fn(() => ({ eq }));
    const from = vi.fn(() => ({ select }));
    requireContext.mockResolvedValue({ realmId: 'company-a', supabase: { from } });

    const response = await call();
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('private, no-store');
    expect(await response.json()).toEqual({
      from: '2026-02-01T00:00:00.000Z', until: '2026-03-01T00:00:00.000Z',
      inboxDocumentsReceived: 13, generatedPackages: 2,
    });
    expect(from.mock.calls).toEqual([['inbox_documents'], ['generated_evidence_packages']]);
    expect(select.mock.calls).toEqual([['id', { count: 'exact', head: true }], ['id', { count: 'exact', head: true }]]);
    expect(eq.mock.calls).toEqual([['realm_id', 'company-a'], ['realm_id', 'company-a']]);
    expect(gte.mock.calls).toEqual([
      ['uploaded_at', '2026-02-01T00:00:00.000Z'], ['created_at', '2026-02-01T00:00:00.000Z'],
    ]);
    expect(lt.mock.calls).toEqual([
      ['uploaded_at', '2026-03-01T00:00:00.000Z'], ['created_at', '2026-03-01T00:00:00.000Z'],
    ]);
  });

  it('denies forged scopes and calendar dates before querying records', async () => {
    const from = vi.fn();
    requireContext.mockResolvedValue({ realmId: 'company-a', supabase: { from } });
    expect((await call(period + '&realmId=company-b')).status).toBe(403);
    expect((await call('from=2026-02-30&until=2026-03-01')).status).toBe(400);
    expect(from).not.toHaveBeenCalled();
  });

  it('rejects a signed-out request and does not expose a database error', async () => {
    requireContext.mockRejectedValueOnce(new Error('UNAUTHORIZED'));
    expect((await call()).status).toBe(401);
    requireContext.mockResolvedValue({ realmId: 'company-a', supabase: {
      from: () => ({ select: () => ({ eq: () => ({ gte: () => ({ lt: async () => ({ count: null, error: 'test detail' }) }) }) }) }),
    } });
    const response = await call();
    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({ error: 'Could not load company usage' });
  });
});
