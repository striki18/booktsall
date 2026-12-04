import { describe, expect, it } from 'vitest';
import { readMissingTransactions } from '../lib/missing-transactions';

describe('legacy missing-documents panel contract', () => {
  const missing = {
    realmId: 'company-1', qboTxnId: '010', qboTxnType: 'Bill', qboTxnDocNumber: 'B-12',
    qboTxnDate: '2026-12-01', qboTxnVendor: 'Example Vendor', qboTxnAmount: -108.35, registerState: 'MISSING',
  };

  it('maps canonical missing rows without changing transaction IDs, dates or signed amounts', () => {
    expect(readMissingTransactions([missing, missing, { ...missing, qboTxnId: '011', qboTxnAmount: 0 }], 'company-1'))
      .toEqual([
        { txnId: '010', txnType: 'Bill', docNumber: 'B-12', date: '2026-12-01', vendor: 'Example Vendor', amount: -108.35 },
        { txnId: '011', txnType: 'Bill', docNumber: 'B-12', date: '2026-12-01', vendor: 'Example Vendor', amount: 0 },
      ]);
  });

  it('excludes other states, other companies, and rows without a usable transaction ID', () => {
    expect(readMissingTransactions([
      ...['MATCHED', 'REVIEW_REQUIRED', 'WRONG_MATCHED'].map(registerState => ({ ...missing, registerState })),
      { ...missing, qboTxnId: null }, { ...missing, qboTxnId: ' ' },
      { ...missing, realmId: 'other-company' }, { txnId: 'old', hasAttachment: false },
    ], 'company-1')).toEqual([]);
  });

  it('distinguishes a valid empty response from a malformed response', () => {
    expect(readMissingTransactions([], 'company-1')).toEqual([]);
    expect(() => readMissingTransactions({ register: [] }, 'company-1')).toThrow('invalid');
  });
});
