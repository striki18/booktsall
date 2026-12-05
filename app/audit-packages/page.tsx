import Link from 'next/link';
import { WorkspaceHeader } from '@/app/quickbooks/icons';
import { requireAuthContext } from '@/lib/auth';

function catalogName(relation: unknown): string {
  const item: unknown = Array.isArray(relation) ? relation[0] : relation;
  return item && typeof item === 'object' && 'evidence_name' in item && typeof item.evidence_name === 'string'
    ? item.evidence_name
    : 'Evidence item';
}

async function loadAuditPackages() {
  const { supabase, realmId } = await requireAuthContext();
  const { data, error } = await supabase
    .from('audit_engagements')
    .select('id, audit_type, start_date, end_date, status, audit_evidence_plan(id, status, audit_evidence_catalog(evidence_name))')
    .eq('realm_id', realmId)
    .order('start_date', { ascending: false })
    .limit(50);
  if (error) throw new Error('Audit checklist load failed');
  return data ?? [];
}

export default async function AuditPackagesPage() {
  let engagements: Awaited<ReturnType<typeof loadAuditPackages>> = [];
  let message = '';
  try {
    engagements = await loadAuditPackages();
  } catch (error) {
    switch (error instanceof Error ? error.message : '') {
      case 'UNAUTHORIZED':
        message = 'Sign in to view your audit checklists.';
        break;
      case 'NO_REALM_ID':
      case 'FORBIDDEN':
        message = 'Connect or select an authorized QuickBooks company to view its audit checklists.';
        break;
      default:
        message = 'Could not load audit checklists. Reload the page to try again.';
    }
  }

  return (
    <div className="workspacePage">
      <WorkspaceHeader />
      <main className="workspaceContent">
        <section className="mx-auto max-w-6xl">
          <header className="mb-8 border-b border-[#e4e7ec] pb-7">
            <h1 className="text-3xl font-semibold">Audit packages</h1>
            <p className="mt-3 text-[#667085]">Review the evidence checklist saved for each audit.</p>
            <Link className="mt-4 inline-block text-[#3159c9] underline" href="/packages">Open package library</Link>
          </header>
          {message && <p role="status">{message}</p>}
          {!message && engagements.length === 0 && <p>No audit checklists are available for this company yet.</p>}
          {engagements.map((engagement) => (
            <section key={engagement.id} className="mb-4 rounded-2xl border border-[#e4e7ec] bg-white p-6">
              <h2 className="text-lg font-semibold">{engagement.audit_type}</h2>
              <a href={`/api/evidence/plan?engagement_id=${encodeURIComponent(engagement.id)}&format=csv`} className="mt-2 inline-block text-sm text-[#3159c9] underline">
                Download checklist CSV
              </a>
              <p className="mt-1 text-sm text-[#667085]">{engagement.start_date} to {engagement.end_date} · {engagement.status}</p>
              {engagement.audit_evidence_plan.length === 0 ? <p className="mt-4">This audit has no checklist items yet.</p> : (
                <ul className="mt-4 divide-y divide-[#e4e7ec]">
                  {engagement.audit_evidence_plan.map((item) => (
                    <li key={item.id} className="flex justify-between gap-4 py-2">
                      <span>{catalogName(item.audit_evidence_catalog)}</span>
                      <span className="text-[#667085]">{item.status}</span>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          ))}
        </section>
      </main>
    </div>
  );
}
