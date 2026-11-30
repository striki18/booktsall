import { NextResponse } from 'next/server';
import { requireAuthContext } from '@/lib/auth';
import { packageVerificationKey, signPackageSeal } from '@/lib/package-verification';

export async function POST(request: Request) {
  let context: Awaited<ReturnType<typeof requireAuthContext>>;
  try {
    context = await requireAuthContext();
  } catch (error) {
    return NextResponse.json({ error: 'Company access required' }, { status: error instanceof Error && error.message === 'UNAUTHORIZED' ? 401 : 403 });
  }
  const body = await request.json().catch(() => null);
  if (typeof body?.id !== 'string' || !/^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i.test(body.id)) {
    return NextResponse.json({ error: 'Invalid package ID' }, { status: 400 });
  }
  const key = packageVerificationKey();
  if (!key) return NextResponse.json({ error: 'Package verification is not configured' }, { status: 503 });
  const { data, error } = await context.supabase.from('generated_evidence_packages')
    .select('status, created_at, package_version, manifest').eq('realm_id', context.realmId).eq('id', body.id).maybeSingle();
  if (error) return NextResponse.json({ error: 'Unable to read package' }, { status: 500 });
  const sha256 = data?.manifest?.zipSha256;
  if (!data || !['complete', 'partial'].includes(data.status) || typeof sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(sha256)) {
    return NextResponse.json({ error: 'This package has no verification seal' }, { status: 404 });
  }
  const token = signPackageSeal({ sha256, createdAt: data.created_at, version: data.package_version }, key);
  return NextResponse.json({ path: `/verify-package/${token}` }, { headers: { 'Cache-Control': 'no-store' } });
}
