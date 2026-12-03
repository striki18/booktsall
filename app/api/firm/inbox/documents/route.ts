import { NextResponse } from 'next/server';
import { randomUUID } from 'node:crypto';
import { requireAuth } from '@/lib/auth';
import { supabaseAdmin } from '@/lib/supabase-admin';
import { MAX_EVIDENCE_UPLOAD_FILES, safeEvidenceStorageFilename, validateEvidenceFile } from '@/lib/upload-validation';
import { stageDirectEvidenceUpload } from '@/lib/direct-evidence-upload';
import { processInboxDocument } from '@/lib/document-extraction';
import { updateRegisterForDocument } from '@/lib/qbo-evidence-register';
import { recordProcessedEvidence } from '@/lib/qbo-evidence-ingestion';

export async function POST(request: Request) {
  let realmId: string;
  let userId: string;
  try {
    const auth = await requireAuth();
    realmId = auth.realmId;
    userId = auth.user.id;
  } catch (error) {
    const code = error instanceof Error ? error.message : '';
    return NextResponse.json({ error: code === 'UNAUTHORIZED' ? 'Authentication required' : 'No authorized QuickBooks company is connected' }, { status: code === 'UNAUTHORIZED' ? 401 : 403 });
  }

  let staged: { id: string; path: string } | undefined;
  let fileList: File[];
  if (request.headers.get('content-type')?.split(';')[0].trim() === 'application/json') {
    const result = await stageDirectEvidenceUpload(request, {
      binding: ['firm-inbox', realmId, userId],
      folder: (id) => `inbox/${realmId}/${id}`,
      reserve: (id, storage_path) => supabaseAdmin.rpc('reserve_direct_evidence_upload', { p_id: id, p_realm: realmId, p_storage_path: storage_path, p_actor_user_id: userId }),
      bucket: supabaseAdmin.storage.from('evidence'),
    });
    if (result instanceof Response) return result;
    staged = result;
    const { data: existing, error: lookupError } = await supabaseAdmin.from('inbox_documents')
      .select('id, realm_id, storage_path, filename, content_type, file_size, uploaded_at, processing_status, processing_error')
      .eq('id', staged.id).eq('realm_id', realmId).maybeSingle();
    if (lookupError) return NextResponse.json({ error: 'Unable to reconcile upload' }, { status: 503 });
    if (existing) {
      if (existing.storage_path !== staged.path) return NextResponse.json({ error: 'Upload identity conflict' }, { status: 409 });
      return NextResponse.json({ uploaded: 1, documents: [existing] });
    }
    const stored = await result.readFile();
    if (stored instanceof Response) return stored;
    fileList = [stored];
  } else {
    let formData: FormData;
    try {
      formData = await request.formData();
    } catch {
      return NextResponse.json({ error: 'Invalid upload form' }, { status: 400 });
    }
    const files = formData.getAll('files');
    if (files.length === 0) return NextResponse.json({ error: 'No files provided' }, { status: 400 });
    if (files.length > MAX_EVIDENCE_UPLOAD_FILES) return NextResponse.json({ error: 'Too many files; maximum is 10' }, { status: 400 });
    if (files.some((file) => !(file instanceof File))) return NextResponse.json({ error: 'Only file uploads are allowed' }, { status: 400 });
    fileList = files as File[];
  }
  const validations = await Promise.all(fileList.map(validateEvidenceFile));
  const invalidIndex = validations.findIndex((result) => !result.valid);
  if (invalidIndex >= 0) {
    const validation = validations[invalidIndex];
    if (!validation.valid) return NextResponse.json({ error: `File ${invalidIndex + 1}: ${validation.error}` }, { status: 400 });
  }

  const { data: requestRow, error: requestError } = await supabaseAdmin
    .from('collection_requests')
    .select('id')
    .eq('realm_id', realmId)
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle();
  if (requestError) return NextResponse.json({ error: 'Unable to load the company evidence request' }, { status: 500 });

  const documents: Array<Record<string, unknown>> = [];
  for (let index = 0; index < fileList.length; index++) {
    const file = fileList[index];
    const validation = validations[index];
    if (!validation.valid) continue;
    const id = staged?.id ?? randomUUID();
    const storagePath = staged ? staged.path : `inbox/${realmId}/${id}/${safeEvidenceStorageFilename(file.name)}`;
    if (!staged) {
      const { error: uploadError } = await supabaseAdmin.storage.from('evidence').upload(storagePath, file, {
        contentType: validation.contentType,
        upsert: false,
      });
      if (uploadError) {
        return NextResponse.json({ error: 'Unable to upload one or more evidence files' }, { status: 500 });
      }
    }

    const { data: insertedDocument, error: insertError } = await supabaseAdmin.from('inbox_documents').insert({
      id,
      realm_id: realmId,
      storage_path: storagePath,
      filename: file.name,
      content_type: validation.contentType,
      file_size: file.size,
    }).select('id, realm_id, filename, content_type, file_size, uploaded_at, processing_status, processing_error').single();
    let document = insertedDocument;
    if (insertError || !document) {
      const { data: recovered, error: recoveryError } = await supabaseAdmin.from('inbox_documents')
        .select('id, realm_id, storage_path, filename, content_type, file_size, uploaded_at, processing_status, processing_error')
        .eq('id', id).eq('realm_id', realmId).maybeSingle();
      if (recoveryError || !recovered || recovered.realm_id !== realmId || recovered.storage_path !== storagePath) {
        return NextResponse.json({ error: 'Evidence was stored but its database record could not be confirmed', documentId: id, retained: true }, { status: 503 });
      }
      if (staged) return NextResponse.json({ uploaded: 1, documents: [recovered] });
      document = recovered;
    }

    let processingStatus: 'pending' | 'processed' | 'failed' = 'pending';
    let processingError: string | null = null;
    let evidenceResult: Awaited<ReturnType<typeof recordProcessedEvidence>> | null = null;
    if (!staged && requestRow?.id) {
      try {
        const { error: startError } = await supabaseAdmin.from('inbox_documents')
          .update({ processing_status: 'processing', processing_error: null }).eq('id', id).eq('realm_id', realmId);
        if (startError) throw startError;
        const processed = await processInboxDocument(id, requestRow.id);
        await updateRegisterForDocument(id, realmId, requestRow.id, processed.matchResult, processed.extractedFields, processed.isDuplicate, processed.duplicateOfDocumentId);
        evidenceResult = await recordProcessedEvidence({ realmId, documentId: id, result: processed, actorUserId: userId });
        const { error: finishError } = await supabaseAdmin.from('inbox_documents')
          .update({ processing_status: 'processed', processing_error: null }).eq('id', id).eq('realm_id', realmId);
        if (finishError) throw finishError;
        processingStatus = 'processed';
      } catch {
        processingStatus = 'failed';
        processingError = 'Evidence processing failed; retry required';
        await supabaseAdmin.from('inbox_documents').update({ processing_status: 'failed', processing_error: processingError }).eq('id', id).eq('realm_id', realmId);
      }
    }
    documents.push({ ...document, processing_status: processingStatus, processing_error: processingError, evidence: evidenceResult });
  }

  return NextResponse.json({ uploaded: documents.length, documents }, { status: 201 });
}
