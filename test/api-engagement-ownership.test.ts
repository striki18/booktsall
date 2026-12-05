import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  requireOwnedEngagement: vi.fn(),
  supabaseFrom: vi.fn(),
}));

vi.mock('@/lib/resource-access', () => ({
  requireOwnedEngagement: mocks.requireOwnedEngagement,
  ownershipErrorStatus: (error: Error) => error.message === 'UNAUTHORIZED' ? 401 : error.message === 'FORBIDDEN' ? 403 : null,
}));
vi.mock('@/lib/supabase', () => ({ supabase: { from: mocks.supabaseFrom } }));

import { GET as evidencePlan } from '@/app/api/evidence/plan/route';
import { GET as evidenceRequests, POST as createEvidenceRequest } from '@/app/api/evidence/request/route';
import { POST as createEvidencePackage } from '@/app/api/evidence/package/route';

beforeEach(() => {
  vi.clearAllMocks();
  mocks.requireOwnedEngagement.mockRejectedValue(new Error('FORBIDDEN'));
});

describe('engagement ownership gates', () => {
  it('denies foreign engagement reads before database queries', async () => {
    const validId = '123e4567-e89b-42d3-a456-426614174000';
    const responses = await Promise.all([
      evidencePlan(new Request(`http://localhost/api/evidence/plan?engagement_id=${validId}`)),
      evidenceRequests(new Request(`http://localhost/api/evidence/request?engagement_id=${validId}`)),
      createEvidencePackage(new Request('http://localhost/api/evidence/package', {
        method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ engagementId: validId }),
      }) as never),
      createEvidenceRequest(new Request('http://localhost/api/evidence/request', {
        method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ engagement_id: validId, plan_id: validId }),
      })),
    ]);

    expect(responses.map(response => response.status)).toEqual([403, 403, 403, 403]);
    expect(mocks.supabaseFrom).not.toHaveBeenCalled();
  });
});
describe('audit checklist CSV', () => {
  it('exports only the owned checklist with formula escaping and a private download', async () => {
    const id = '123e4567-e89b-42d3-a456-426614174000';
    const eq = vi.fn().mockResolvedValue({ data: [{
      id: 'plan', catalog_id: 'catalog', status: 'requested',
      audit_evidence_catalog: {
        evidence_name: '=1+1', category: 'Firm defined', description: 'Supporting receipt',
        owner_type: 'client', auto_collectable: false, display_order: 1,
      },
    }], error: null });
    const from = vi.fn(() => ({ select: () => ({ eq }) }));
    mocks.requireOwnedEngagement.mockResolvedValueOnce({ supabase: { from } });
    const response = await evidencePlan(new Request(`http://localhost/api/evidence/plan?format=csv&engagement_id=${id}`));
    expect(response.status).toBe(200);
    expect(mocks.requireOwnedEngagement).toHaveBeenCalledWith(id);
    expect(eq).toHaveBeenCalledWith('engagement_id', id);
    expect(response.headers.get('cache-control')).toBe('private, no-store');
    expect(response.headers.get('content-disposition')).toBe('attachment; filename="audit-checklist.csv"');
    expect(await response.text()).toBe("Evidence,Category,Description,Responsible party,Status\n'=1+1,Firm defined,Supporting receipt,client,requested");
  });

  it('denies an unauthorized CSV download', async () => {
    const response = await evidencePlan(new Request('http://localhost/api/evidence/plan?format=csv&engagement_id=foreign'));
    expect(response.status).toBe(403);
    expect(response.headers.get('content-disposition')).toBeNull();
  });
});
