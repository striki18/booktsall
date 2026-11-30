import { NextResponse } from 'next/server';
import { requireAuthContext } from '@/lib/auth';
import { supabaseAdmin } from '@/lib/supabase-admin';

export async function POST(request: Request) {
  let context: Awaited<ReturnType<typeof requireAuthContext>>;
  try {
    context = await requireAuthContext();
  } catch (error) {
    return NextResponse.json({ error: 'Company access required' }, { status: error instanceof Error && error.message === 'UNAUTHORIZED' ? 401 : 403 });
  }
  const body = await request.json().catch(() => null);
  const name = typeof body?.name === 'string' ? body.name.trim() : '';
  const firm = typeof body?.firm === 'string' ? body.firm.trim() : '';
  if (body?.confirmed !== true || !name || name.length > 120 || !firm || firm.length > 120 ||
      typeof body.id !== 'string' || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(body.id) ||
      typeof body.sha256 !== 'string' || !/^[0-9a-f]{64}$/.test(body.sha256)) {
    return NextResponse.json({ error: 'A package hash, signer name, firm, and confirmation are required' }, { status: 400 });
  }
  const { data, error } = await supabaseAdmin.rpc('record_evidence_package_signoff', {
    p_package_id: body.id, p_realm_id: context.realmId, p_actor_user_id: context.user.id,
    p_signer_name: name, p_firm_name: firm, p_zip_sha256: body.sha256,
  });
  if (error) return NextResponse.json({ error: 'Unable to save sign-off' }, { status: 503 });
  if (!data) return NextResponse.json({ error: 'Package is unavailable, changed, or already signed' }, { status: 409 });
  return NextResponse.json({ signedAt: data }, { status: 201 });
}
