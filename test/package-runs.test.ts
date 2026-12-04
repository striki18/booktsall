import { createClient } from '@supabase/supabase-js';
import { describe, expect, it, vi } from 'vitest';
import { createPackageRun } from '@/lib/package-runs';

describe('shared package run versioning', () => {
  it('versions engagement package runs independently and links the previous version', async () => {
    const getRequests: URL[] = [];
    const inserts: unknown[] = [];
    const fetchFixture = vi.fn<typeof fetch>(async (input, init) => {
      const url = new URL(String(input));
      expect(url.origin + url.pathname).toBe('https://fixtures.supabase.invalid/rest/v1/generated_evidence_packages');
      if (init?.method === 'GET') {
        getRequests.push(url);
        return Response.json([{ id: 'older-run', package_version: 3 }]);
      }
      expect(init?.method).toBe('POST');
      expect(typeof init?.body).toBe('string');
      const inserted: unknown = JSON.parse(String(init?.body));
      inserts.push(inserted);
      return Response.json({ id: 'new-run' });
    });
    const database = createClient('https://fixtures.supabase.invalid', 'fixture-key', {
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
      global: { fetch: fetchFixture },
    });

    const run = await createPackageRun({
      database,
      realmId: 'realm-1',
      createdBy: 'user-1',
      sourceType: 'engagement',
      engagementId: 'engagement-1',
      filename: 'EvidencePackage.zip',
      stats: { expectedAttachmentCount: 2 },
    });

    expect(getRequests).toHaveLength(1);
    expect(Object.fromEntries(getRequests[0].searchParams)).toEqual({
      select: 'id,package_version',
      realm_id: 'eq.realm-1',
      source_type: 'eq.engagement',
      engagement_id: 'eq.engagement-1',
      order: 'created_at.desc',
      limit: '1',
    });
    expect(inserts).toHaveLength(1);
    expect(inserts[0]).toMatchObject({
      source_type: 'engagement', engagement_id: 'engagement-1', status: 'generating',
      package_version: 4, previous_package_id: 'older-run', zip_path: null,
      start_date: null, end_date: null,
    });
    expect(run.id).toBe('new-run');
  });
});
