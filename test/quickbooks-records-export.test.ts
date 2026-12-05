import { createHash } from 'node:crypto';
import AdmZip from 'adm-zip';
import { describe, expect, it, vi } from 'vitest';
vi.mock('../lib/supabase-admin', () => ({ supabaseAdmin: {} }));
import { buildQuickBooksRecordsZip } from '../lib/quickbooks-records-export';
import type { QuickBooksExportEntity } from '../lib/quickbooks';

describe('QuickBooks records ZIP', () => {
  it('builds a real ZIP, hashes the entries, and excludes attachment URL capabilities', async () => {
    async function* readEntity(realm: string, entity: QuickBooksExportEntity) {
      expect(realm).toBe('123');
      if (entity === 'Attachable') {
        yield [{ Id: '7', FileName: 'file.pdf', AttachableRef: [{ EntityRef: { value: '12' } }], TempDownloadUrl: 'fixture-location' }];
        return;
      }
      yield [{ Id: '12', TotalAmt: 12.5 }];
    }
    const { zip, manifest } = await buildQuickBooksRecordsZip('123', ['Invoice', 'Attachable'], readEntity);
    const archive = new AdmZip(zip);
    expect(JSON.parse(archive.readAsText('quickbooks-export-manifest.json'))).toEqual(manifest);
    const metadata = archive.readAsText('records/Attachable/1.ndjson');
    expect(JSON.parse(metadata)).toEqual({ Id: '7', FileName: 'file.pdf', AttachableRef: [{ EntityRef: { value: '12' } }] });
    for (const file of manifest.files) {
      const content = archive.readFile(file.path);
      expect(content?.byteLength).toBe(file.size);
      expect(createHash('sha256').update(content ?? Buffer.alloc(0)).digest('hex')).toBe(file.sha256);
    }
    expect(manifest.attachmentBytesIncluded).toBe(false);
    expect(manifest.status).toBe('complete');
  });

  it('lists a failed entity and discards its incomplete pages', async () => {
    async function* readEntity(_realm: string, entity: QuickBooksExportEntity) {
      yield [{ Id: '1' }];
      if (entity === 'Invoice') throw new Error('Controlled provider error');
    }
    const { zip, manifest } = await buildQuickBooksRecordsZip('123', ['Invoice', 'Account'], readEntity);
    expect(manifest.status).toBe('partial');
    expect(manifest.datasets).toEqual([
      { entity: 'Invoice', records: 0, status: 'failed' },
      { entity: 'Account', records: 1, status: 'complete' },
    ]);
    expect(new AdmZip(zip).getEntry('records/Invoice/1.ndjson')).toBeNull();
  });

  it('refuses to return a ZIP when every dataset failed', async () => {
    async function* readEntity(_realm: string, entity: QuickBooksExportEntity) {
      if (entity === 'Invoice') throw new Error('Controlled provider error');
      yield [{ Id: '1' }];
    }
    await expect(buildQuickBooksRecordsZip('123', ['Invoice'], readEntity)).rejects.toThrow('No QuickBooks export dataset could be read');
  });
});
