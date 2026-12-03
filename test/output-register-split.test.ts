import { describe, expect, it } from 'vitest';
import { existsSync } from 'node:fs';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { ensureOutputDir, splitEvidenceRegister, withPackageWorkspace } from '../lib/output';

describe('evidence register CSV row selection', () => {
  it('keeps transaction rows and candidate-linked review rows but excludes unassigned uploads', () => {
    const rows = [
      { id: 'matched', registerState: 'MATCHED', qboTxnId: 'txn-1' },
      { id: 'candidate-review', registerState: 'REVIEW_REQUIRED', qboTxnId: null, reviewCandidateTxnIds: ['txn-1'] },
      { id: 'unassigned-review', registerState: 'REVIEW_REQUIRED', qboTxnId: null, reviewCandidateTxnIds: [] },
      { id: 'transaction-missing', registerState: 'MISSING', qboTxnId: 'txn-2' },
      { id: 'unassigned-missing', registerState: 'MISSING', qboTxnId: null },
    ];
    const result = splitEvidenceRegister(rows);
    expect(result.allEntries.map((row) => row.id)).toEqual(['matched', 'candidate-review']);
    expect(result.missingEntries.map((row) => row.id)).toEqual(['transaction-missing']);
  });
});


describe('package scratch workspace', () => {
  it('isolates concurrent same-company runs and cleans both directories', async () => {
    const paths = await Promise.all(['first', 'second'].map((contents) => withPackageWorkspace(async () => {
      const directory = ensureOutputDir('same-company');
      const file = join(directory, 'evidence_register.csv');
      await writeFile(file, contents);
      expect(await readFile(file, 'utf8')).toBe(contents);
      return directory;
    })));
    expect(paths[0]).not.toBe(paths[1]);
    expect(paths.some(existsSync)).toBe(false);
  });

  it('removes the workspace after a failed package run', async () => {
    let directory: string | undefined;
    await expect(withPackageWorkspace(async () => {
      directory = ensureOutputDir('same-company');
      throw new Error('Persistence failed');
    })).rejects.toThrow('Persistence failed');
    expect(directory).toBeDefined();
    expect(existsSync(directory!)).toBe(false);
  });
});
