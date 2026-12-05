import { stageDirectEvidenceUpload } from '@/lib/direct-evidence-upload';
import { inboxTokenLookup } from '@/lib/inbox-link';
import { createClient } from '@supabase/supabase-js';
import { NextRequest, NextResponse } from 'next/server';
import { processInboxDocument, type ProcessedDocumentResult } from '../../../../../lib/document-extraction';
import { updateRegisterForDocument } from '../../../../../lib/qbo-evidence-register';
import { recordProcessedEvidence, type EvidenceIngestionResult } from '../../../../../lib/qbo-evidence-ingestion';
import { EvidenceUploadBodyTooLarge, MAX_EVIDENCE_UPLOAD_FILES, readEvidenceUploadForm, validateEvidenceFile } from '../../../../../lib/upload-validation';

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const supabaseServiceKey = process.env.SUPABASE_SERVICE_ROLE_KEY!;

const supabaseAdmin = createClient(supabaseUrl, supabaseServiceKey);

/**
 * Find the most recent collection request for a realm so uploaded documents
 * can be routed through the existing document-processing pipeline.
 * Returns null when no collection request exists for the realm.
 */
async function findLatestCollectionRequest(realmId: string): Promise<string | null> {
  const { data, error } = await supabaseAdmin
    .from('collection_requests')
    .select('id')
    .eq('realm_id', realmId)
    .order('created_at', { ascending: false })
    .limit(1)
    .single();

  if (error || !data) {
    return null;
  }

  return data.id;
}

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ token: string }> }
) {
  try {
    const { token } = await params;

    // Find the inbox by token
    const { data: inbox, error: inboxError } = await supabaseAdmin
      .from('company_inboxes')
      .select('realm_id')
      .eq('token', inboxTokenLookup(token))
      .single();

    if (inboxError || !inbox) {
      return NextResponse.json({ error: 'Invalid inbox link' }, { status: 404 });
    }

    const realmId = inbox.realm_id;
    const claimQuota = async () => {
      const quota = await supabaseAdmin.rpc('claim_public_inbox_upload', { p_realm_id: realmId });
      if (quota.error || typeof quota.data !== 'boolean') return NextResponse.json({ error: 'Upload temporarily unavailable' }, { status: 503 });
      if (!quota.data) return NextResponse.json({ error: 'Upload limit reached. Try again later.' }, { status: 429, headers: { 'Retry-After': '600' } });
    };

    let staged: { id: string; path: string } | undefined;
    let files: File[];
    if (request.headers?.get('content-type')?.split(';')[0].trim() === 'application/json') {
      const result = await stageDirectEvidenceUpload(request, {
        binding: ['public-inbox', realmId, token],
        folder: (id) => `inbox/${realmId}/${id}`,
        reserve: (id, storage_path) => supabaseAdmin.rpc('reserve_direct_evidence_upload', { p_id: id, p_realm: realmId, p_storage_path: storage_path }),
        bucket: supabaseAdmin.storage.from('evidence'),
        beforePrepare: claimQuota,
      });
      if (result instanceof Response) return result;
      staged = result;
      const { data: existing, error } = await supabaseAdmin.from('inbox_documents')
        .select('id,filename,content_type,file_size,uploaded_at,processing_status,processing_error,storage_path')
        .eq('realm_id', realmId).eq('id', staged.id).maybeSingle();
      if (error) return NextResponse.json({ error: 'Unable to reconcile upload' }, { status: 503 });
      if (existing) {
        const { storage_path, ...document } = existing;
        if (storage_path !== staged.path) return NextResponse.json({ error: 'Upload identity conflict' }, { status: 409 });
        return NextResponse.json({ uploaded: 1, documents: [document] });
      }
      const stored = await result.readFile();
      if (stored instanceof Response) return stored;
      files = [stored];
    } else {
      const denied = await claimQuota();
      if (denied) return denied;
      const formData = await readEvidenceUploadForm(request);
      const values = formData.getAll('files');
      if (values.length === 0) return NextResponse.json({ error: 'No files provided' }, { status: 400 });
      if (values.length > MAX_EVIDENCE_UPLOAD_FILES) {
        return NextResponse.json({ error: `A maximum of ${MAX_EVIDENCE_UPLOAD_FILES} files can be uploaded at once` }, { status: 400 });
      }
      if (values.some((file) => !(file instanceof File))) return NextResponse.json({ error: 'Only file uploads are allowed' }, { status: 400 });
      files = values as File[];
    }

    const validatedFiles = await Promise.all((files as File[]).map(async (file) => ({
      file,
      validation: await validateEvidenceFile(file),
    })));
    const invalidFile = validatedFiles.find(({ validation }) => !validation.valid);
    if (invalidFile && !invalidFile.validation.valid) {
      return NextResponse.json({ error: invalidFile.validation.error }, { status: 400 });
    }

    const uploadedDocuments = [];

    for (const { file, validation } of validatedFiles) {
      if (!validation.valid) continue;
      const fileExt = file.name.split('.').pop() || '';
      const documentId = staged?.id ?? crypto.randomUUID();
      const fileName = `document.${fileExt}`;
      const storagePath = staged?.path ?? `inbox/${realmId}/${documentId}/${fileName}`;

      if (!staged) {
        // Upload to Supabase storage
        const { error: uploadError } = await supabaseAdmin.storage
          .from('evidence')
          .upload(storagePath, file, {
            contentType: validation.contentType,
            upsert: false,
          });

        if (uploadError) {
          console.error('Inbox Storage upload failed');
          return NextResponse.json({ error: 'Failed to upload file' }, { status: 500 });
        }
      }

      // Store document metadata
      const { data: document, error: docError } = await supabaseAdmin
        .from('inbox_documents')
        .insert({
          ...(staged ? { id: documentId } : {}),
          realm_id: realmId,
          storage_path: storagePath,
          filename: file.name,
          content_type: validation.contentType,
          file_size: file.size,
        })
        .select()
        .single();

      if (docError || !document) {
        if (staged) {
          const { data: recovered, error } = await supabaseAdmin.from('inbox_documents')
            .select('id,filename,content_type,file_size,uploaded_at,processing_status,processing_error,storage_path')
            .eq('realm_id', realmId).eq('id', documentId).maybeSingle();
          if (!error && recovered?.storage_path === storagePath) {
            const saved = { ...recovered };
            delete saved.storage_path;
            return NextResponse.json({ uploaded: 1, documents: [saved] });
          }
        }
        console.error('Inbox document metadata insert failed');
        return NextResponse.json({ error: 'Failed to save document metadata' }, { status: 500 });
      }

      // Keep upload success distinct from extraction and matching state. A failed
      // processing attempt is persisted and returned so it can be retried visibly.
      let processingStatus: 'pending' | 'processed' | 'failed' = 'pending';
      let processingError: string | null = null;
      let evidenceResult: EvidenceIngestionResult | null = null;
      try {
        const collectionRequestId = staged ? null : await findLatestCollectionRequest(realmId);
        if (collectionRequestId) {
          const { error: startedError } = await supabaseAdmin
            .from('inbox_documents')
            .update({ processing_status: 'processing', processing_error: null })
            .eq('id', document.id)
            .eq('realm_id', realmId);
          if (startedError) throw startedError;

          const result: ProcessedDocumentResult = await processInboxDocument(document.id, collectionRequestId);
          await updateRegisterForDocument(
            document.id,
            realmId,
            collectionRequestId,
            result.matchResult,
            result.extractedFields,
            result.isDuplicate,
            result.duplicateOfDocumentId
          );
          evidenceResult = await recordProcessedEvidence({ realmId, documentId: document.id, result, actorUserId: null });

          const { error: completedError } = await supabaseAdmin
            .from('inbox_documents')
            .update({ processing_status: 'processed', processing_error: null })
            .eq('id', document.id)
            .eq('realm_id', realmId);
          if (completedError) throw completedError;
          processingStatus = 'processed';
        }
      } catch {
        processingStatus = 'failed';
        processingError = 'Evidence processing failed; retry required';
        const { error: statusError } = await supabaseAdmin
          .from('inbox_documents')
          .update({ processing_status: 'failed', processing_error: processingError })
          .eq('id', document.id)
          .eq('realm_id', realmId);
        console.error('Document processing failed; retry state stored', statusError ? 'failed' : 'updated');
      }

      uploadedDocuments.push({
        ...document,
        processing_status: processingStatus,
        processing_error: processingError,
        evidence: evidenceResult,
      });
    }

    return NextResponse.json({ documents: uploadedDocuments }, { status: 201 });
  } catch (error) {
    if (error instanceof EvidenceUploadBodyTooLarge) {
      return NextResponse.json({ error: 'Upload request is too large' }, { status: 413 });
    }
    console.error('Inbox document upload failed');
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}

export async function GET() {
  return NextResponse.json(
    { error: 'Document listing and downloads are not available through public upload links' },
    { status: 405 }
  );
}
