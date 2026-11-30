import { expect, it, vi } from 'vitest';

const auth = vi.hoisted(() => vi.fn());
vi.mock('@/lib/auth', () => ({ requireAuthContext: auth }));

import { POST } from '@/app/api/admin/backfill-evidence-plan/route';

it('denies an authenticated member without the server-managed backfill permission', async () => {
  const from = vi.fn();
  auth.mockResolvedValue({ realmId: 'company', user: { app_metadata: {}, user_metadata: { zevidt_evidence_backfill_admin: true } }, supabase: { from } });
  expect((await POST()).status).toBe(403);
  expect(from).not.toHaveBeenCalled();
});

it('scopes authorized backfill to the current company', async () => {
  const order = vi.fn().mockResolvedValue({ data: [], error: null });
  const eq = vi.fn(() => ({ order }));
  const from = vi.fn(() => ({ select: () => ({ eq }) }));
  auth.mockResolvedValue({ realmId: 'company', user: { app_metadata: { zevidt_evidence_backfill_admin: true } }, supabase: { from } });
  expect((await POST()).status).toBe(200);
  expect(eq).toHaveBeenCalledWith('realm_id', 'company');
});
