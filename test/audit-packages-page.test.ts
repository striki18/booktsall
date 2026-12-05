import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

const auth = vi.hoisted(() => vi.fn());
vi.mock('@/lib/auth', () => ({ requireAuthContext: auth }));
vi.mock('@/app/quickbooks/icons', () => ({ WorkspaceHeader: () => null }));

import AuditPackagesPage from '@/app/audit-packages/page';

describe('audit packages workspace', () => {
  it('asks signed-out visitors to sign in', async () => {
    auth.mockRejectedValueOnce(new Error('UNAUTHORIZED'));
    expect(renderToStaticMarkup(await AuditPackagesPage())).toContain('Sign in to view your audit checklists.');
  });

  it('loads saved checklists only for the authorized company', async () => {
    const eq = vi.fn();
    const from = vi.fn(() => ({ select: () => ({ eq }) }));
    eq.mockReturnValue({ order: () => ({ limit: async () => ({
      data: [{
        id: 'audit-fixture', audit_type: 'Firm-defined template', start_date: '2026-01-01', end_date: '2026-03-31',
        status: 'draft', audit_evidence_plan: [
          { id: 'evidence-fixture', status: 'requested', audit_evidence_catalog: { evidence_name: 'Approved supporting record' } },
        ],
      }],
      error: null,
    }) }) });
    auth.mockResolvedValueOnce({ supabase: { from }, realmId: 'company-a' });

    const html = renderToStaticMarkup(await AuditPackagesPage());
    expect(from).toHaveBeenCalledWith('audit_engagements');
    expect(eq).toHaveBeenCalledWith('realm_id', 'company-a');
    expect(html).toContain('Firm-defined template');
    expect(html).toContain('Approved supporting record');
    expect(html).toContain('requested');
  });
});
