import { beforeEach, describe, expect, it, vi } from 'vitest';

const fixture = vi.hoisted(() => ({
  getUser: vi.fn(),
  from: vi.fn(),
  select: vi.fn(),
  eq: vi.fn(),
  maybeSingle: vi.fn(),
}));

vi.mock('next/headers', () => ({ cookies: async () => ({ getAll: () => [], set: vi.fn() }) }));
vi.mock('@supabase/ssr', () => ({
  createServerClient: () => ({ auth: { getUser: fixture.getUser }, from: fixture.from }),
}));

import { requireAuth, requireAuthContext } from '../lib/auth';

describe('authoritative current company membership', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    fixture.getUser.mockResolvedValue({
      data: { user: { id: 'tester', app_metadata: { realm_id: 'company-a' } } }, error: null,
    });
    fixture.from.mockReturnValue({ select: fixture.select });
    fixture.select.mockReturnValue({ eq: fixture.eq });
    fixture.eq.mockReturnValue({ eq: fixture.eq, maybeSingle: fixture.maybeSingle });
    fixture.maybeSingle.mockResolvedValue({ data: { realm_id: 'company-a' }, error: null });
  });

  it('rejects an active stale session after its membership is removed', async () => {
    fixture.maybeSingle.mockResolvedValue({ data: null, error: null });
    await expect(requireAuth()).rejects.toThrow('FORBIDDEN');
  });

  it('checks current membership bound to both the signed-in account and active realm', async () => {
    await expect(requireAuthContext({ realmId: 'company-a' })).resolves.toMatchObject({ realmId: 'company-a' });
    expect(fixture.from).toHaveBeenCalledWith('qbo_company_memberships');
    expect(fixture.eq.mock.calls).toEqual([['user_id', 'tester'], ['realm_id', 'company-a']]);
  });

  it('fails closed if the membership lookup fails', async () => {
    fixture.maybeSingle.mockResolvedValue({ data: null, error: { code: 'db-unavailable' } });
    await expect(requireAuth()).rejects.toThrow('OWNERSHIP_LOOKUP_FAILED');
  });

  it('rejects a foreign realm before querying the membership table', async () => {
    await expect(requireAuth({ realmId: 'company-b' })).rejects.toThrow('FORBIDDEN');
    expect(fixture.from).not.toHaveBeenCalled();
  });
});
