import * as archiver from 'archiver';
import { createHash } from 'node:crypto';
import { PassThrough } from 'node:stream';
import {
  qboExportEntities, readQuickBooksExportEntity, type QuickBooksExportEntity,
} from './quickbooks';

const maxRecordArchiveBytes = 32 * 1024 * 1024;

function withoutAttachmentCapabilities(record: Record<string, unknown>) {
  return Object.fromEntries(Object.entries(record).filter(([key]) =>
    !['TempDownloadUrl', 'TempDownloadUri', 'FileAccessUri'].includes(key)));
}

/** Prepare an export of the selected records and attachment metadata for a caller that has verified company access. */
export async function buildQuickBooksRecordsZip(
  realmId: string,
  entities: readonly QuickBooksExportEntity[],
  readEntity: typeof readQuickBooksExportEntity = readQuickBooksExportEntity,
) {
  if (!/^\d+$/.test(realmId) || !entities.length || new Set(entities).size !== entities.length ||
      entities.some(entity => !qboExportEntities.includes(entity))) {
    throw new Error('Invalid QuickBooks export scope');
  }

  const datasets: Array<{ entity: QuickBooksExportEntity; records: number; status: 'complete' | 'failed' }> = [];
  const entries: Array<{ path: string; data: Buffer }> = [];
  let bytes = 0;
  for (const entity of entities) {
    let records = 0;
    try {
      const pages: Array<{ path: string; data: Buffer }> = [];
      let datasetBytes = 0;
      for await (const page of readEntity(realmId, entity)) {
        const data = Buffer.from(page.map(row => JSON.stringify(entity === 'Attachable' ? withoutAttachmentCapabilities(row) : row)).join('\n') + '\n');
        datasetBytes += data.length;
        if (bytes + datasetBytes > maxRecordArchiveBytes) throw new RangeError('Records export exceeds its byte budget');
        pages.push({ path: `records/${entity}/${pages.length + 1}.ndjson`, data });
        records += page.length;
      }
      entries.push(...pages);
      bytes += datasetBytes;
      datasets.push({ entity, records, status: 'complete' });
    } catch (error) {
      if (error instanceof RangeError) throw error;
      // Discard incomplete pages for this entity. Successful entities and a visible failure remain.
      datasets.push({ entity, records: 0, status: 'failed' });
    }
  }
  if (datasets.every(dataset => dataset.status === 'failed')) throw new Error('No QuickBooks export dataset could be read');

  const manifest = {
    schemaVersion: 1,
    status: datasets.some(dataset => dataset.status === 'failed') ? 'partial' : 'complete',
    scope: 'selected_quickbooks_records',
    attachmentBytesIncluded: false,
    datasets,
    files: entries.map(({ path, data }) => ({
      path, size: data.length, sha256: createHash('sha256').update(data).digest('hex'),
    })),
  } as const;
  const archive = new archiver.ZipArchive({ zlib: { level: 6 } });
  const output = new PassThrough();
  const chunks: Buffer[] = [];
  const done = new Promise<Buffer>((resolve, reject) => {
    output.on('data', (chunk: Buffer) => chunks.push(chunk));
    output.on('end', () => resolve(Buffer.concat(chunks)));
    output.on('error', reject);
    archive.on('error', reject);
  });
  archive.pipe(output);
  for (const entry of entries) archive.append(entry.data, { name: entry.path });
  archive.append(JSON.stringify(manifest, null, 2), { name: 'quickbooks-export-manifest.json' });
  const [, zip] = await Promise.all([archive.finalize(), done]);
  return { zip, manifest };
}
