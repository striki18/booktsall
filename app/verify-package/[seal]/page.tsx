import { notFound } from 'next/navigation';
import { packageVerificationKey, readPackageSeal } from '@/lib/package-verification';
import { ZipCheck } from './zip-check';

export const metadata = { title: 'Verify an evidence package | Zevidt', robots: { index: false, follow: false } };

export default async function VerifyPackage({ params }: { params: Promise<{ seal: string }> }) {
  const { seal } = await params;
  const key = packageVerificationKey();
  const record = key && readPackageSeal(seal, key);
  if (!record) notFound();
  return <main className="mx-auto max-w-2xl p-8">
    <h1 className="text-3xl font-semibold">Verify a Zevidt evidence package</h1>
    <p className="mt-4">Version {record.version} · Created {new Date(record.createdAt).toISOString()}</p>
    <p className="mt-4 break-all font-mono text-sm">SHA-256 {record.sha256}</p>
    <ZipCheck expectedHash={record.sha256} />
    <p className="mt-6 text-sm">A match confirms the ZIP bytes match Zevidt’s seal. Evidence quality and accounting accuracy still require your review.</p>
  </main>;
}
