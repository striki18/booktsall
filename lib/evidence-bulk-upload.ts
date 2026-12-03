export interface UploadedEvidenceDocument { id: string; filename: string }
export interface BulkUploadResult {
  uploaded: number;
  rejected: Array<{ filename: string; message: string }>;
  uncertain: string | null;
  notSent: number;
}

/** One selection, sequential requests; never blindly replay an ambiguous upload. */
export async function uploadEvidenceFiles<T extends UploadedEvidenceDocument>(
  files: File[],
  submit: (body: FormData) => Promise<Response>,
  onDocument: (document: T) => void,
  onProgress: (attempted: number, total: number) => void,
): Promise<BulkUploadResult> {
  const result: BulkUploadResult = { uploaded: 0, rejected: [], uncertain: null, notSent: 0 };
  for (let index = 0; index < files.length; index++) {
    const file = files[index];
    onProgress(index + 1, files.length);
    const body = new FormData();
    body.append('files', file);
    try {
      const response = await submit(body);
      if ([400, 404, 413, 415].includes(response.status)) {
        result.rejected.push({ filename: file.name, message: 'Not accepted. Check the file type, size, and upload link.' });
        continue;
      }
      if (!response.ok) throw new Error('Upload outcome requires reconciliation');
      const payload = await response.json();
      if (!Array.isArray(payload.documents) || payload.documents.length !== 1 ||
          typeof payload.documents[0]?.id !== 'string' || payload.documents[0]?.filename !== file.name) {
        throw new Error('Upload response could not be verified');
      }
      onDocument(payload.documents[0] as T);
      result.uploaded++;
    } catch {
      result.uncertain = file.name;
      result.notSent = files.length - index - 1;
      break;
    }
  }
  return result;
}


/** Resume only the same reserved object. A retry must never mint an object for a lost response. */
export async function submitDirectEvidenceFile(endpoint: string, file: File): Promise<Response> {
  const send = (body: Record<string, unknown>) => fetch(endpoint, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
  const contentHash = await crypto.subtle.digest('SHA-256', await file.arrayBuffer());
  const scope = new TextEncoder().encode(JSON.stringify([endpoint, file.name, [...new Uint8Array(contentHash)]]));
  const scopeHash = await crypto.subtle.digest('SHA-256', scope);
  const cacheKey = 'booktsall:upload:' + Array.from(new Uint8Array(scopeHash), byte => byte.toString(16).padStart(2, '0')).join('');
  function remember(value: { uploadUrl: string; ticket: string } | null) {
    try {
      if (value) sessionStorage.setItem(cacheKey, JSON.stringify(value));
      else sessionStorage.removeItem(cacheKey);
    } catch { /* Storage may be disabled. The current page can still complete the upload. */ }
  }

  let saved: { uploadUrl: string; ticket: string } | null = null;
  try {
    const raw = sessionStorage.getItem(cacheKey);
    if (raw) {
      const value = JSON.parse(raw);
      if (typeof value.uploadUrl === 'string' && typeof value.ticket === 'string') saved = value;
    }
  } catch { /* Invalid or unavailable cache does not authorize an upload. */ }

  if (saved) {
    const status = await send({ action: 'finalize', ticket: saved.ticket });
    if (status.ok) {
      remember(null);
      return status;
    }
    // An incomplete transfer can safely retry the same non-upserting Storage path.
    if (status.status !== 409 && status.status !== 403) return status;
    if (status.status === 403) {
      remember(null);
      saved = null;
    }
  }

  if (!saved) {
    const preparation = await send({ action: 'prepare', name: file.name, size: file.size });
    if (!preparation.ok) return preparation;
    const { uploadUrl, ticket } = await preparation.json();
    if (typeof uploadUrl !== 'string' || typeof ticket !== 'string') throw new Error('Invalid upload authorization');
    saved = { uploadUrl, ticket };
  }

  const target = new URL(saved.uploadUrl);
  if (target.protocol !== 'https:' || target.origin !== new URL(process.env.NEXT_PUBLIC_SUPABASE_URL!).origin ||
      !target.pathname.startsWith('/storage/v1/object/upload/sign/evidence/')) {
    throw new Error('Invalid upload destination');
  }
  remember(saved);
  const transfer = await fetch(target, {
    method: 'PUT', body: file, credentials: 'omit', redirect: 'error',
    headers: { 'Content-Type': file.type || 'application/octet-stream' },
  });
  if (!transfer.ok && ![400, 409].includes(transfer.status)) throw new Error('Storage could not confirm the upload');
  // Storage can report that the object already exists after a successful but lost PUT response.
  const finalized = await send({ action: 'finalize', ticket: saved.ticket });
  if (finalized.ok) remember(null);
  return finalized;
}
