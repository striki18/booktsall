import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import { NextResponse } from 'next/server';
import type { supabaseAdmin } from './supabase-admin';
import { boundedEvidenceUploadBody, EvidenceUploadBodyTooLarge, MAX_EVIDENCE_UPLOAD_BYTES } from './upload-validation';

type Intent = { id: string; name: string; size: number; expires: number };

export async function stageDirectEvidenceUpload(request: Request, context: {
  binding: readonly string[];
  reserve: (id: string, path: string) => PromiseLike<{ data: unknown; error: unknown }>;
  folder: (id: string) => string;
  bucket: ReturnType<typeof supabaseAdmin.storage.from>;
  beforePrepare?: () => Promise<Response | undefined>;
}) {
  const key = process.env.ZEVIDT_DIRECT_UPLOAD_KEY;
  if (!key || !/^[a-f0-9]{64}$/i.test(key)) {
    return NextResponse.json({ error: 'Direct uploads are unavailable' }, { status: 503 });
  }

  const signature = (payload: string) => createHmac('sha256', Buffer.from(key, 'hex'))
    .update(JSON.stringify(['zevidt-direct-upload:v1', ...context.binding, payload])).digest();
  const pathFor = (intent: Intent) => {
    const extension = intent.name.slice(intent.name.lastIndexOf('.')).toLowerCase();
    return `${context.folder(intent.id)}/document${extension}`;
  };
  const payload = await Promise.resolve()
    .then(() => boundedEvidenceUploadBody(request, 8 * 1024).json())
    .catch((error: unknown) => error instanceof EvidenceUploadBodyTooLarge ? error : null);
  if (payload instanceof EvidenceUploadBodyTooLarge) {
    return NextResponse.json({ error: 'Upload request is too large' }, { status: 413 });
  }
  const body = payload;
  if (body?.action === 'prepare') {
    const { name, size } = body;
    if (typeof name !== 'string' || name.length > 255 || /[\u0000-\u001f]/.test(name) ||
        !/\.(pdf|jpe?g|png|webp)$/i.test(name) || !Number.isInteger(size) || size < 1 || size > MAX_EVIDENCE_UPLOAD_BYTES) {
      return NextResponse.json({ error: 'Choose a supported document up to 20 MB' }, { status: 400 });
    }
    const denied = await context.beforePrepare?.();
    if (denied) return denied;
    const intent: Intent = { id: randomUUID(), name, size, expires: Date.now() + 15 * 60_000 };
    const path = pathFor(intent);
    const reservation = await context.reserve(intent.id, path);
    if (reservation.error || typeof reservation.data !== 'boolean') {
      return NextResponse.json({ error: 'Unable to reserve an upload' }, { status: 503 });
    }
    if (!reservation.data) {
      return NextResponse.json({ error: 'Upload reservation limit reached' }, { status: 429, headers: { 'Retry-After': '600' } });
    }
    const { data, error } = await context.bucket.createSignedUploadUrl(path, { upsert: false });
    if (error || !data?.signedUrl) return NextResponse.json({ error: 'Unable to prepare upload' }, { status: 503 });
    const payload = Buffer.from(JSON.stringify(intent)).toString('base64url');
    return NextResponse.json({ uploadUrl: data.signedUrl, ticket: `${payload}.${signature(payload).toString('base64url')}` },
      { headers: { 'Cache-Control': 'private, no-store' } });
  }

  let intent: Intent | undefined;
  if (body?.action === 'finalize' && typeof body.ticket === 'string' && /^[A-Za-z0-9_-]{1,2048}\.[A-Za-z0-9_-]{43}$/.test(body.ticket)) {
    const [payload, mac] = body.ticket.split('.');
    const received = Buffer.from(mac, 'base64url');
    const expected = signature(payload);
    if (received.length === expected.length && timingSafeEqual(received, expected)) {
      try { intent = JSON.parse(Buffer.from(payload, 'base64url').toString()) as Intent; } catch { /* Invalid ticket */ }
    }
  }
  if (!intent || intent.expires <= Date.now()) {
    return NextResponse.json({ error: 'Upload authorization is invalid or expired' }, { status: 403 });
  }

  const { id, name, size } = intent;
  const path = pathFor(intent);
  return { id, path, async readFile() {
    const { data: info, error: infoError } = await context.bucket.info(path);
    if (infoError || !info) return NextResponse.json({ error: 'Stored upload could not be confirmed' }, { status: 409 });
    if (info.size !== size) return NextResponse.json({ error: 'Stored file size does not match the upload' }, { status: 400 });
    const { data: blob, error: downloadError } = await context.bucket.download(path);
    if (downloadError || !blob) return NextResponse.json({ error: 'Stored upload could not be confirmed' }, { status: 409 });
    if (blob.size !== size) return NextResponse.json({ error: 'Stored file size does not match the upload' }, { status: 400 });
    return new File([blob], name);
  } };
}
