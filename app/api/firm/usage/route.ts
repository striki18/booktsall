import { NextResponse } from 'next/server';
import { requireAuthContext } from '@/lib/auth';
import { ownershipErrorStatus } from '@/lib/resource-access';

const maxWindowMs = 366 * 24 * 60 * 60 * 1000;

function parseDate(input: string | null) {
  if (!input || !/^\d{4}-\d{2}-\d{2}$/.test(input)) return null;
  const date = new Date(input + 'T00:00:00.000Z');
  return Number.isNaN(date.getTime()) || !date.toISOString().startsWith(input + 'T') ? null : date;
}

export async function GET(request: Request) {
  const headers = { 'Cache-Control': 'private, no-store' };
  try {
    const { realmId, supabase } = await requireAuthContext();
    const params = new URL(request.url).searchParams;
    if (params.has('realmId') && params.get('realmId') !== realmId) {
      return NextResponse.json({ error: 'Company access denied' }, { status: 403, headers });
    }

    const from = parseDate(params.get('from'));
    const until = parseDate(params.get('until'));
    if (!from || !until || until <= from || until.getTime() - from.getTime() > maxWindowMs) {
      return NextResponse.json({ error: 'Provide a valid UTC date range of up to 366 days, with an exclusive end date.' }, { status: 400, headers });
    }

    const start = from.toISOString();
    const end = until.toISOString();
    const [inbox, packages] = await Promise.all([
      supabase.from('inbox_documents').select('id', { count: 'exact', head: true })
        .eq('realm_id', realmId).gte('uploaded_at', start).lt('uploaded_at', end),
      supabase.from('generated_evidence_packages').select('id', { count: 'exact', head: true })
        .eq('realm_id', realmId).gte('created_at', start).lt('created_at', end),
    ]);
    if (inbox.error || packages.error || inbox.count === null || packages.count === null) {
      return NextResponse.json({ error: 'Could not load company usage' }, { status: 503, headers });
    }

    return NextResponse.json({
      from: start, until: end,
      inboxDocumentsReceived: inbox.count, generatedPackages: packages.count,
    }, { headers });
  } catch (error) {
    const status = ownershipErrorStatus(error) ?? 500;
    return NextResponse.json({
      error: status === 401 ? 'Authentication required' : status === 403 ? 'Company access denied' : 'Could not load company usage',
    }, { status, headers });
  }
}
