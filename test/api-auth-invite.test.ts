import { beforeEach, describe, expect, it, vi } from 'vitest';

const mock = vi.hoisted(() => ({ getServerAuth: vi.fn(), verifyOtp: vi.fn(), updateUser: vi.fn() }));
vi.mock('@/lib/auth', () => ({ getServerAuth: mock.getServerAuth }));

import { POST } from '@/app/api/auth/invite/route';

function invite(token = 'fixture-token-for-invite-test') {
  return POST(new Request('https://pilot.example.test/api/auth/invite', {
    method: 'POST', body: new URLSearchParams({ token_hash: token, password: 'fixture-password' }),
  }));
}

describe('invite-only account confirmation', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mock.getServerAuth.mockResolvedValue({ supabase: { auth: mock } });
    mock.updateUser.mockResolvedValue({ error: null });
  });

  it('exchanges only an invite proof and sets the invited account password', async () => {
    mock.verifyOtp.mockResolvedValue({ data: { session: {}, user: { id: 'fixture-user' } }, error: null });
    const result = await invite();
    expect(result.status).toBe(303);
    expect(result.headers.get('location')).toBe('https://pilot.example.test/quickbooks');
    expect(result.headers.get('cache-control')).toBe('no-store');
    expect(mock.verifyOtp).toHaveBeenCalledWith({ token_hash: 'fixture-token-for-invite-test', type: 'invite' });
    expect(mock.updateUser).toHaveBeenCalledWith({ password: 'fixture-password' });
  });

  it('rejects a malformed proof before contacting Auth', async () => {
    const result = await invite('bad');
    expect(result.headers.get('location')).toMatch(/\/join\?error=invalid$/);
    expect(mock.getServerAuth).not.toHaveBeenCalled();
  });

  it('rejects oversized submissions before contacting Auth', async () => {
    const result = await invite('a'.repeat(9_000));
    expect(result.headers.get('location')).toMatch(/\/join\?error=invalid$/);
    expect(mock.getServerAuth).not.toHaveBeenCalled();
  });

  it('leaves the password untouched when the invitation is expired or reused', async () => {
    mock.verifyOtp.mockResolvedValue({ data: { session: null, user: null }, error: new Error('expired') });
    const result = await invite();
    expect(result.headers.get('location')).toMatch(/\/join\?error=invalid$/);
    expect(mock.updateUser).not.toHaveBeenCalled();
  });

  it('provides password-recovery guidance when password setup fails after verification', async () => {
    mock.verifyOtp.mockResolvedValue({ data: { session: {}, user: { id: 'fixture-user' } }, error: null });
    mock.updateUser.mockResolvedValue({ error: new Error('password rejected') });
    expect((await invite()).headers.get('location')).toMatch(/\/join\?error=password$/);
  });
});
