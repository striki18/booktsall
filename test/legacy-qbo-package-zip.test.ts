import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { generateZip, verifyZip } from '../lib/zip';
import { getCompanyOutputDir, ensureOutputDir } from '../lib/output';
import * as fs from 'fs';
import * as path from 'path';
import * as os from 'os';
import AdmZip from 'adm-zip';
import { createHash } from 'node:crypto';
import { PDFDocument } from 'pdf-lib';
import { buildPackageSummary } from '../lib/package-summary';

describe('QuickBooks date-range ZIP generation', () => {
  let tempDir: string;
  let outputDir: string;
  const testCompanyName = 'TestCompany';

  beforeEach(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'auditready-zip-test-'));
    outputDir = path.join(tempDir, 'output');
    fs.mkdirSync(outputDir, { recursive: true });
    
    // Create the actual output directory that generateZip uses
    ensureOutputDir(testCompanyName);
  });

  afterEach(() => {
    fs.rmSync(tempDir, { recursive: true, force: true });
    // Clean up the actual output directory
    const actualOutputDir = getCompanyOutputDir(testCompanyName);
    if (fs.existsSync(actualOutputDir)) {
      fs.rmSync(actualOutputDir, { recursive: true, force: true });
    }
  });

  it('should create a valid ZIP with evidence files and CSV files', async () => {
    // Create CSV files in the actual output directory that generateZip uses
    const actualOutputDir = getCompanyOutputDir(testCompanyName);
    fs.writeFileSync(path.join(actualOutputDir, 'evidence_register.csv'), 'id,name\n1,test');
    fs.writeFileSync(path.join(actualOutputDir, 'missing_documents.csv'), 'id,name\n2,missing');

    const evidenceFiles = [
      { fileName: 'test1.txt', matchedDocumentId: 'doc_1', buffer: Buffer.from('Hello World 1'), source: 'zevidt_inbox' as const, sourceRecordedAt: '2024-01-03T00:00:00Z' },
      { fileName: 'test2.txt', matchedDocumentId: 'doc_2', buffer: Buffer.from('Hello World 2') }
    ];

    const summary = await buildPackageSummary({
      companyId: testCompanyName, startDate: '2024-01-01', endDate: '2024-12-31', retrievedAt: '2025-01-01T00:00:00Z',
      transactions: [{ txnId: '1', txnType: 'Bill' }, { txnId: '1', txnType: 'Invoice' }],
      register: [{ qboTxnId: '1', txnType: 'Bill', registerState: 'MATCHED' }], failedDownloads: 0,
      clientExceptions: [
        { transaction_type: 'Invoice', transaction_id: '1', explanation: 'Waiting for the supplier', expected_date: '2025-02-08' },
        { transaction_type: 'Bill', transaction_id: '1', explanation: 'Already matched', expected_date: null },
        { transaction_type: 'Invoice', transaction_id: '2', explanation: 'Outside the report period', expected_date: null },
      ],
    });
    const result = await generateZip(
      'TestCompany',
      '2024-01-01',
      '2024-12-31',
      evidenceFiles, [], summary
    );

    expect(result).toBeTruthy();
    expect(fs.existsSync(result)).toBe(true);

    // Verify the zip
    const stats = fs.statSync(result);
    expect(stats.size).toBeGreaterThan(0);

    // List contents
    const zip = new AdmZip(result);
    const entries = zip.getEntries().map(e => e.entryName);
    console.log('ZIP contents:', entries);
    
    expect(entries).toContain('evidence_register.csv');
    expect(entries).toContain('missing_documents.csv');
    expect(entries.some(e => e.startsWith('attachments/'))).toBe(true);
    expect(entries).toContain('package_manifest.json');
    expect((await PDFDocument.load(zip.readFile('evidence_summary.pdf')!)).getPageCount()).toBe(1);
    const appendix = zip.readAsText('missing_evidence_appendix.txt');
    expect(appendix).toContain('MISSING  Invoice | QBO ID 1');
    expect(appendix).not.toContain('MISSING  Bill');
    expect(appendix).toContain('Client explanation: Waiting for the supplier | Expected date: 2025-02-08');
    expect(appendix).not.toContain('Already matched');
    expect(appendix).not.toContain('Outside the report period');
    expect(JSON.parse(zip.readAsText('package_manifest.json')).status).toBe('complete');
    expect(JSON.parse(zip.readAsText('package_manifest.json')).includedFiles).toEqual(expect.arrayContaining([
      expect.objectContaining({ evidenceRef: 'doc_1', source: 'zevidt_inbox', sourceRecordedAt: '2024-01-03T00:00:00Z' }),
      expect.objectContaining({ evidenceRef: 'doc_2', source: 'unknown', sourceRecordedAt: null }),
    ]));
    const verification = await verifyZip(result, testCompanyName, '2024-01-01', '2024-12-31');
    expect(verification).toMatchObject({ validArchive: true, packageManifestPresent: true, manifestReadable: true, manifestFilesPresent: true, manifestHashesValid: true, noUnexpectedFiles: true });
  });

  it('should handle missing CSV files gracefully', async () => {
    const evidenceFiles = [
      { fileName: 'test1.txt', matchedDocumentId: 'doc_1', buffer: Buffer.from('Hello World 1') }
    ];

    const result = await generateZip(
      'TestCompany',
      '2024-01-01',
      '2024-12-31',
      evidenceFiles
    );

    expect(result).toBeTruthy();
    expect(fs.existsSync(result)).toBe(true);

    const zip = new AdmZip(result);
    const entries = zip.getEntries().map(e => e.entryName);
    console.log('ZIP contents (no CSVs):', entries);
    
    expect(entries).not.toContain('evidence_register.csv');
    expect(entries).not.toContain('missing_documents.csv');
    expect(entries.some(e => e.startsWith('attachments/'))).toBe(true);
  });
  it('includes a per-file failure manifest for partial packages', async () => {
    const actualOutputDir = getCompanyOutputDir(testCompanyName);
    fs.writeFileSync(path.join(actualOutputDir, 'evidence_register.csv'), 'id,name\n1,test');
    fs.writeFileSync(path.join(actualOutputDir, 'missing_documents.csv'), 'id,name\n2,missing');

    const result = await generateZip(
      testCompanyName,
      '2024-01-01',
      '2024-12-31',
      [{ fileName: 'receipt.pdf', matchedDocumentId: 'doc-1', buffer: Buffer.from('%PDF') }],
      [{ source: 'quickbooks', referenceId: 'attach-2', fileName: 'invoice.pdf', reason: 'download_failed' }],
    );
    const zip = new AdmZip(result);
    const manifest = JSON.parse(zip.readAsText('package_manifest.json'));

    expect(manifest.status).toBe('partial');
    expect(manifest.expectedAttachmentCount).toBe(2);
    expect(manifest.includedFiles[0]).toMatchObject({ evidenceRef: 'doc-1', path: 'attachments/receipt.pdf', size: 4, sha256: createHash('sha256').update(Buffer.from('%PDF')).digest('hex') });
    expect(manifest.failedFiles).toEqual([{ source: 'quickbooks', referenceId: 'attach-2', fileName: 'invoice.pdf', reason: 'download_failed' }]);
    const verification = await verifyZip(result, testCompanyName, '2024-01-01', '2024-12-31');
    expect(verification.manifestHashesValid).toBe(true);
    expect(verification.manifestReadable).toBe(true);
  });
  it('detects changed evidence bytes through manifest hash verification', async () => {
    const actualOutputDir = getCompanyOutputDir(testCompanyName);
    fs.writeFileSync(path.join(actualOutputDir, 'evidence_register.csv'), 'id,name\n1,test');
    fs.writeFileSync(path.join(actualOutputDir, 'missing_documents.csv'), 'id,name\n2,missing');
    const result = await generateZip(testCompanyName, '2024-01-01', '2024-12-31', [
      { fileName: 'receipt.pdf', matchedDocumentId: 'doc-hash', buffer: Buffer.from('original-bytes') },
    ]);
    const zip = new AdmZip(result);
    zip.updateFile('attachments/receipt.pdf', Buffer.from('changed-bytes'));
    zip.writeZip(result);

    const verification = await verifyZip(result, testCompanyName, '2024-01-01', '2024-12-31');

    expect(verification.manifestHashesValid).toBe(false);
    expect(verification.errors.some(error => error.includes('hash or size mismatch'))).toBe(true);
  });
});
