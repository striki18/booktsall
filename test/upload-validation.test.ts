import { boundedEvidenceUploadBody, EvidenceUploadBodyTooLarge } from '../lib/upload-validation';
import { describe, expect, it } from 'vitest';
import { MAX_EVIDENCE_UPLOAD_BYTES, validateEvidenceFile } from '../lib/upload-validation';

describe('evidence upload validation', () => {
  it('accepts a PDF whose content, MIME type, and extension agree', async () => {
    const file = new File(['%PDF-1.7 sample'], 'invoice.pdf', { type: 'application/pdf' });
    await expect(validateEvidenceFile(file)).resolves.toEqual({ valid: true, contentType: 'application/pdf' });
  });

  it('rejects MIME spoofing and mismatched extensions', async () => {
    const spoofed = new File(['%PDF-1.7 sample'], 'invoice.pdf', { type: 'image/png' });
    const wrongExtension = new File(['%PDF-1.7 sample'], 'invoice.png', { type: 'application/pdf' });
    await expect(validateEvidenceFile(spoofed)).resolves.toMatchObject({ valid: false });
    await expect(validateEvidenceFile(wrongExtension)).resolves.toMatchObject({ valid: false });
  });

  it('rejects unsupported file contents and oversize files', async () => {
    const unsupported = new File(['not a supported document'], 'payload.pdf', { type: 'application/pdf' });
    const oversized = new File([new Uint8Array(MAX_EVIDENCE_UPLOAD_BYTES + 1)], 'large.pdf', { type: 'application/pdf' });
    await expect(validateEvidenceFile(unsupported)).resolves.toMatchObject({ valid: false });
    await expect(validateEvidenceFile(oversized)).resolves.toMatchObject({ valid: false, error: 'File exceeds the 20 MB limit' });
  });
});

it('rejects evidence upload bodies that exceed the limit with or without Content-Length', async () => {
  const announced = new Request('http://localhost', {
    method: 'POST', body: '12345', headers: { 'content-length': '5' },
  });
  expect(() => boundedEvidenceUploadBody(announced, 4)).toThrow(EvidenceUploadBodyTooLarge);
  const unannounced = new Request('http://localhost', { method: 'POST', body: '12345' });
  await expect(boundedEvidenceUploadBody(unannounced, 4).text()).rejects.toBeInstanceOf(EvidenceUploadBodyTooLarge);
  const allowed = new Request('http://localhost', { method: 'POST', body: '1234' });
  await expect(boundedEvidenceUploadBody(allowed, 4).text()).resolves.toBe('1234');
});
