import { NextResponse, NextRequest } from 'next/server';
import { randomUUID } from 'node:crypto';
import { requireOwnedEvidenceRequest, ownershipErrorStatus } from '@/lib/resource-access';
import { supabaseAdmin } from '@/lib/supabase-admin';
import { stageDirectEvidenceUpload } from '@/lib/direct-evidence-upload';
import { validateEvidenceFile } from '@/lib/upload-validation';

/**
 * POST /api/evidence/request/[id]/upload
 *
 * Accepts a multipart/form-data request with a single field `file`.
 * Validates the presence and non‑emptiness of the file, looks up the
 * evidence request by the route param `id`, and returns the uploaded
 * file's metadata.
 *
 * Responses:
 *   200 – `{ filename, contentType, size }`
 *   400 – missing file or empty file
 *   404 – evidence request not found
 */
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    // Resolve route params (Next.js provides a Promise)
    const { id } = await params;

    // Validate id presence and format (UUID)
    if (!id) {
      return NextResponse.json({ error: 'id is required' }, { status: 400 });
    }
    const uuidRegex = /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/;
    if (!uuidRegex.test(id)) {
      return NextResponse.json({ error: 'Invalid id' }, { status: 400 });
    }

    const { supabase, user, realmId, engagementId } = await requireOwnedEvidenceRequest(id);

    let staged: { id: string; path: string } | undefined;
    let file: File;
    if (request.headers?.get('content-type')?.split(';')[0].trim() === 'application/json') {
      const result = await stageDirectEvidenceUpload(request, {
        binding: ['evidence-request', realmId, user.id, engagementId, id],
        folder: (documentId) => `${engagementId}/${id}/${documentId}`,
        reserve: (id, storage_path) => supabaseAdmin.rpc('reserve_direct_evidence_upload', { p_id: id, p_realm: realmId, p_storage_path: storage_path }),
        bucket: supabaseAdmin.storage.from('evidence'),
      });
      if (result instanceof Response) return result;
      staged = result;
      const { data: existing, error } = await supabaseAdmin.from('evidence_documents')
        .select('id,evidence_request_id,storage_path,filename,content_type,file_size,uploaded_at')
        .eq('id', staged.id).eq('evidence_request_id', id).maybeSingle();
      if (error) return NextResponse.json({ error: 'Unable to reconcile upload' }, { status: 503 });
      if (existing) {
        if (existing.storage_path !== staged.path) return NextResponse.json({ error: 'Upload identity conflict' }, { status: 409 });
        return NextResponse.json({ id: existing.id, bucket: 'evidence', path: existing.storage_path,
          filename: existing.filename, contentType: existing.content_type, size: existing.file_size, uploadedAt: existing.uploaded_at });
      }
      const stored = await result.readFile();
      if (stored instanceof Response) return stored;
      file = stored;
    } else {
      const formData = await request.formData().catch(() => null);
      const input = formData?.get('file');
      if (!(input instanceof File)) return NextResponse.json({ error: 'file is required' }, { status: 400 });
      file = input;
    }
    const validation = await validateEvidenceFile(file);
    if (!validation.valid) return NextResponse.json({ error: validation.error }, { status: 400 });

    // Verify evidence request exists
    // Verify evidence request exists and retrieve engagement_id
    const { data, error } = await supabase
      .from('evidence_requests')
      .select('id, engagement_id')
      .eq('id', id)
      .single();
    if (error || !data) {
      // If supabase returns a not‑found error, treat as 404
      return NextResponse.json({ error: 'Evidence request not found' }, { status: 404 });
    }

    // At this point, we have the evidence request and its engagement_id


    // Upload file to Supabase Storage bucket "evidence"
    const safeFilename = file.name.replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_');
    const documentId = staged?.id ?? randomUUID();
    const storagePath = staged?.path ?? `${data.engagement_id}/${data.id}/${documentId}_${safeFilename}`;
    if (!staged) {
      const { error: uploadError } = await supabaseAdmin
        .storage
        .from('evidence')
        .upload(storagePath, file, { upsert: false, contentType: validation.contentType });

      if (uploadError) {
        // Return the Supabase error message directly
        return NextResponse.json({ error: 'Unable to store evidence document' }, { status: 500 });
      }
    }
    // Persist metadata in the database
    const { data: insertData, error: insertError } = await supabaseAdmin
      .from('evidence_documents')
      .insert({
        id: documentId, uploaded_by: user.id,
        evidence_request_id: data.id,
        storage_path: storagePath,
        filename: file.name,
        content_type: validation.contentType,
        file_size: file.size,
      })
      .select();

    let record = insertData?.[0];
    if (insertError || !record) {
      // A lost response does not prove the insert failed. Keep bytes and reconcile by stable ID.
      const { data: recovered, error: recoveryError } = await supabaseAdmin.from('evidence_documents')
        .select('id, evidence_request_id, storage_path, uploaded_at').eq('id', documentId).maybeSingle();
      if (recoveryError || !recovered || recovered.evidence_request_id !== data.id || recovered.storage_path !== storagePath) {
        return NextResponse.json({ error: 'Evidence was stored but its database record could not be confirmed', documentId, retained: true }, { status: 503 });
      }
      record = recovered;
    }
    return NextResponse.json({
      id: record?.id,
      bucket: 'evidence',
      path: storagePath,
      filename: file.name,
      contentType: validation.contentType,
      size: file.size,
      uploadedAt: record?.uploaded_at,
    });
    } catch (e) {
      const status = ownershipErrorStatus(e);
      return NextResponse.json({ error: status === 401 ? 'Authentication required' : status === 403 ? 'Forbidden' : status ? 'Ownership check failed' : 'Upload failed' }, { status: status ?? 500 });
    }
}
