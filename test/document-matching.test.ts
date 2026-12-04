import { describe, expect, it, vi } from 'vitest';
const supabaseMocks = vi.hoisted(() => ({ from: vi.fn() }));
vi.mock('../lib/supabase-admin', () => ({ supabaseAdmin: { from: supabaseMocks.from } }));

import { extractFieldsFromText, getCollectionRequestWithTransactions, matchDocumentToTransactions, type ExtractedDocumentFields, type QBOTransaction } from '../lib/document-extraction';

const fields: ExtractedDocumentFields = {
  vendorName: 'Acme Supplies',
  documentDate: '2026-10-01',
  totalAmount: 125.5,
  documentNumber: 'INV-123',
  documentType: 'invoice',
  rawText: '',
};

it.each([
  ['RECEIPT\nThank you for shopping\nWalmart Supercenter', 'Walmart Supercenter'],
  ['SALE\nCard ****1111\n10/05/2026', null],
  ['Acme Supplies\nStatement of Account', 'Acme Supplies'],
])('extracts a single vendor line from %j', (text, vendor) => {
  expect(extractFieldsFromText(text).vendorName).toBe(vendor);
});

it.each([
  ['Subtotal 100.00\nTax 8.25\nTotal 108.25\nThank you', 108.25],
  ['Subtotal 40.00\nTotal 48.00\nBalance 0.00', 48],
  ['Gesamtbetrag 1.234,56 EUR', 1234.56],
  ['Total: USD 125.00', 125],
])('extracts the labeled total from %j', (text, total) => {
  expect(extractFieldsFromText(text).totalAmount).toBe(total);
});
const transaction: QBOTransaction = {
  txnId: 'txn-1', txnType: 'Bill', date: '2026-10-01', vendor: 'Acme Supplies', amount: 125.5, docNumber: 'INV-123',
};

describe('claimed transaction matching', () => {
  it.each(['Expense', 'Cash Expense', 'Credit Card Expense', 'Check', 'Purchase'])('matches the documented outgoing Purchase sign for %s without changing source values', async (txnType) => {
    const outgoing = { ...transaction, txnType, amount: -125.5 };
    const result = await matchDocumentToTransactions('receipt', fields, undefined, [outgoing], 'realm-1');
    expect(result.status).toBe('matched');
    expect(result.confidence).toBe(100);
    expect(outgoing.amount).toBe(-125.5);
    expect(result.candidateDetails?.[0]?.fieldComparisons.find(f => f.fieldName === 'totalAmount')).toMatchObject({ transactionValue: -125.5, normalizedTransactionValue: 125.5, normalization: 'qbo_purchase_report_sign', match: true });
  });

  it.each(['Invoice', 'CreditMemo', 'Unknown'])('does not erase the financial sign for %s', async (txnType) => {
    const result = await matchDocumentToTransactions('doc', fields, undefined, [{ ...transaction, txnType, amount: -125.5 }], 'realm-1');
    expect(result.matchSignals.amountMatch).toBe(false);
    expect(result.status).not.toBe('matched');
  });
  it('keeps a unique high-confidence match when the transaction is unclaimed', async () => {
    const result = await matchDocumentToTransactions('doc-1', fields, undefined, [transaction], 'realm-1');
    expect(result.status).toBe('matched');
    expect(result.transactionId).toBe('txn-1');
  });

  it('requires review when a second document scores 100% against a claimed transaction', async () => {
    const result = await matchDocumentToTransactions('doc-2', fields, undefined, [transaction], 'realm-1', new Set(['txn-1']));
    expect(result.status).toBe('multiple_candidates');
    expect(result.transactionId).toBeNull();
    expect(result.allCandidates?.map((candidate) => candidate.txnId)).toContain('txn-1');
  });

  it('returns a certain match for a claimed transaction when the caller is classifying additional evidence', async () => {
    const result = await matchDocumentToTransactions('doc-2', fields, undefined, [transaction], 'realm-1', new Set(['txn-1']), true);

    expect(result.status).toBe('matched');
    expect(result.transactionId).toBe('txn-1');
    expect(result.confidence).toBe(100);
  });

  it('can include matched register transactions for public inbox follow-up documents', async () => {
    let registerRows: typeof transaction[] = [];
    const queryFor = (table: string) => {
      let result: { data: unknown; error: null } = table === 'collection_requests'
        ? { data: { id: 'request-1', realm_id: 'realm-1', transaction_ids: ['txn-1'] }, error: null }
        : { data: [
          { qbo_txn_id: 'txn-1', qbo_txn_type: 'Bill', qbo_txn_date: '2026-10-01', qbo_txn_vendor: 'Acme Supplies', qbo_txn_amount: 125.5, qbo_txn_doc_number: 'INV-123', register_state: 'MATCHED' },
        ], error: null };
      const query = {
        select: vi.fn(() => query),
        eq: vi.fn(() => query),
        in: vi.fn(() => query),
        neq: vi.fn(() => { result = { data: [], error: null }; return query; }),
        single: vi.fn(async () => result),
        then: (resolve: (value: typeof result) => unknown) => Promise.resolve(result).then(resolve),
      };
      return query;
    };
    supabaseMocks.from.mockImplementation((table: string) => queryFor(table));

    const request = await getCollectionRequestWithTransactions('request-1', true);
    registerRows = request?.transactions ?? [];

    expect(registerRows).toHaveLength(1);
    expect(registerRows[0].txnId).toBe('txn-1');
  });

  it('returns at most four highest-ranked plausible candidates', async () => {
    const transactions = Array.from({ length: 8 }, (_, index) => ({
      ...transaction,
      txnId: `txn-${index + 1}`,
    }));

    const result = await matchDocumentToTransactions('doc-many', fields, undefined, transactions, 'realm-1');

    expect(result.status).toBe('multiple_candidates');
    expect(result.candidateDetails).toHaveLength(4);
    expect(result.allCandidates).toHaveLength(4);
    expect(result.candidateDetails?.[0].transactionId).toBe('txn-1');
    expect(result.candidateDetails?.every(candidate => candidate.confidence >= 60)).toBe(true);
  });

  it('normalizes typographic apostrophes before deciding a high-confidence vendor match', async () => {
    const invoiceFields = extractFieldsFromText([
      'INVOICE',
      'Bill to: Bill’s Windsurf Shop',
      'Invoice number: 1002',
      'Date: 2026-07-04',
      'Total: $175.00',
    ].join('\n'));
    const invoiceTransaction: QBOTransaction = {
      txnId: '10',
      txnType: 'Invoice',
      date: '2026-07-04',
      vendor: "Bill's Windsurf Shop",
      amount: 175,
      docNumber: '1002',
    };

    expect(invoiceFields.vendorName).toBe('Bill’s Windsurf Shop');
    expect(invoiceFields.documentDate).toBe('2026-07-04');
    expect(invoiceFields.totalAmount).toBe(175);
    expect(invoiceFields.documentNumber).toBe('1002');

    const result = await matchDocumentToTransactions('invoice-1002', invoiceFields, undefined, [invoiceTransaction], 'realm-1');

    expect(result.status).toBe('matched');
    expect(result.transactionId).toBe('10');
    expect(result.confidence).toBe(100);
    expect(result.matchSignals.vendorMatch).toBe(true);
  });

  it.each([125.23, null])('suggests the transaction without auto-matching when the amount is %s', async (totalAmount) => {
    const result = await matchDocumentToTransactions('amount-warning', {
      ...fields, vendorName: "Amy's Bird Sanctuary", documentDate: '2026-10-16', documentNumber: '1001', totalAmount,
    }, undefined, [{
      txnId: '9', txnType: 'Invoice', vendor: "Amy's Bird Sanctuary", date: '2026-10-16', docNumber: '1001', amount: 108,
    }], 'realm-1');

    expect(result.status).toBe('multiple_candidates');
    expect(result.transactionId).toBeNull();
    expect(result.allCandidates?.map(candidate => candidate.txnId)).toContain('9');
    expect(result.confidence).toBe(70);
    expect(result.matchSignals).toMatchObject({ vendorMatch: true, dateMatch: true, documentNumberMatch: true, amountMatch: false });
  });

  it('requires review when another transaction is a better candidate for an amount-mismatched document', async () => {
    const document = { ...fields, vendorName: "Amy's Bird Sanctuary", documentDate: '2026-10-16', documentNumber: '1001', totalAmount: 125.23 };
    const result = await matchDocumentToTransactions('amount-ambiguous', document, undefined, [
      { txnId: '9', txnType: 'Invoice', vendor: "Amy's Bird Sanctuary", date: '2026-10-16', docNumber: '1001', amount: 108 },
      { txnId: '10', txnType: 'Invoice', vendor: "Amy's Bird Sanctuary", date: '2026-10-16', docNumber: '1002', amount: 125.23 },
    ], 'realm-1');

    expect(result.status).toBe('multiple_candidates');
    expect(result.transactionId).toBeNull();
    expect(result.allCandidates?.map(candidate => candidate.txnId)).toEqual(expect.arrayContaining(['9', '10']));
  });

  it('requires review when more than one transaction shares the same identity fields', async () => {
    const document = { ...fields, vendorName: 'Acme Supplies', documentDate: '2026-10-01', documentNumber: 'INV-123', totalAmount: 150 };
    const result = await matchDocumentToTransactions('duplicate-identity', document, undefined, [
      { ...transaction, txnId: 'txn-1', amount: 125.5 },
      { ...transaction, txnId: 'txn-2', amount: 175 },
    ], 'realm-1');

    expect(result.status).toBe('multiple_candidates');
    expect(result.transactionId).toBeNull();
  });
});

describe('document reference extraction', () => {
  it('preserves the explicit reference read from the real scanned-invoice fixture', () => {
    const result = extractFieldsFromText('ZEVIDT TEST INVOICE\nInvoice: ZV-2026-001\nVendor: Example Supplies Ltd\nTotal: USD 125.00');
    expect(result.documentNumber).toBe('ZV-2026-001');
  });

  it('does not invent references from document headings or the next line', () => {
    expect(extractFieldsFromText('INVOICE\nVendor: Example Supplies Ltd').documentNumber).toBeNull();
    expect(extractFieldsFromText('BILL\nVendor: Example Supplies Ltd').documentNumber).toBeNull();
  });

  it('preserves a complete prefixed reference rather than returning its prefix', () => {
    expect(extractFieldsFromText('Reference INV-12345').documentNumber).toBe('INV-12345');
    expect(extractFieldsFromText('Reference INV12345').documentNumber).toBe('INV12345');
  });
});

describe('document date extraction', () => {
  it.each([
    ['Date: 05-10-2026', null],
    ['Date: 31-12-2026', '2026-12-31'],
    ['Date: 2026-02-31', null],
    ['Date: 2024-02-29', '2024-02-29'],
    ['Date: 2026-02-29', null],
    ['Due Date: 2026-03-01', null],
    ['Due Date: 2026-03-01\nInvoice Date: 2026-02-28', '2026-02-28'],
    ['Invoice Date: 2026-02-31\nDate: 2026-02-28', null],
  ])('extracts %s conservatively', (text, expected) => {
    expect(extractFieldsFromText(text).documentDate).toBe(expected);
  });
});

it.each(['05-10-2026', '2026-02-31'])('does not auto-match an invoice dated %s', async date => {
  const fields = extractFieldsFromText('Vendor: Example Supplies\nInvoice number: INV-100\nInvoice Date: ' + date + '\nTotal: 125.50');
  const match = await matchDocumentToTransactions('unsafe-date', fields, undefined, [{
    txnId: 'unsafe-date-candidate', txnType: 'Invoice', date: '2026-05-10',
    vendor: 'Example Supplies', amount: 125.50, docNumber: 'INV-100',
  }], 'realm-1');
  expect(fields.documentDate).toBeNull();
  expect(match.status).not.toBe('matched');
  expect(match.matchSignals.dateMatch).toBe(false);
});

it.each([
  'Previous balance $900.00\nTax $25.50\n12345',
  'Amount due: 125.50',
  'Total Due: 125.50',
  'Total Due: 125.50\nDeposit applied: 50.00',
  'Balance due: 125.50',
  'Total 125.50\nTotal 111.50',
])('leaves an unverified document total unset for %j', text => {
  expect(extractFieldsFromText(text).totalAmount).toBeNull();
});
describe('receipt references', () => {
  it.each(['Receipt No: RC-104', 'Receipt # RC-104', 'Receipt reference: RC-104'])('extracts %s', (line) => {
    expect(extractFieldsFromText('RECEIPT\n' + line).documentNumber).toBe('RC-104');
  });

  it('does not promote dates, arbitrary payment IDs or conflicting receipt references', () => {
    expect(extractFieldsFromText('Receipt date: 2026-12-01\nPayment ID: TX-44').documentNumber).toBeNull();
    expect(extractFieldsFromText('Receipt No: RC-104\nReceipt # RC-105').documentNumber).toBeNull();
    expect(extractFieldsFromText('Invoice number: INV-123').documentNumber).toBe('INV-123');
  });
});
describe('document counterparty direction', () => {
  it('uses the supplier on purchases and Bill To on sales, regardless of label order', async () => {
    const extracted = extractFieldsFromText('Invoice\nBill To: Local Business\nSupplier: Acme Supplies\nInvoice number: INV-123\nDate: 2026-10-01\nTotal: 125.50');
    expect(extracted.vendorName).toBe('Acme Supplies');
    const incoming = await matchDocumentToTransactions('direction-in', extracted, undefined, [transaction], 'realm-1');
    expect(incoming.status).toBe('matched');
    const outgoing = await matchDocumentToTransactions('direction-out', extracted, undefined, [{ ...transaction, txnType: 'Invoice', vendor: 'Local Business' }], 'realm-1');
    expect(outgoing.status).toBe('matched');
  });

  it('does not use Bill To as the supplier on a purchase', async () => {
    const extracted = extractFieldsFromText('INVOICE\nBill To: Acme Supplies\nInvoice number: INV-123\nDate: 2026-10-01\nTotal: 125.50');
    const incoming = await matchDocumentToTransactions('bill-to-only', extracted, undefined, [transaction], 'realm-1');
    expect(incoming.status).not.toBe('matched');
  });
});
describe('explicit signed financial totals', () => {
  it.each(['Credit Note\nTotal: -$125.50', 'Refund Receipt\nTotal: ($125.50)', 'Credit Memo\nTotal: USD -125.50'])('preserves the sign in %s', (text) => {
    expect(extractFieldsFromText(text).totalAmount).toBe(-125.5);
  });

  it('does not invent a negative sign, accept mismatched parentheses or net conflicting totals', () => {
    expect(extractFieldsFromText('Credit Note\nTotal: 125.50').totalAmount).toBe(125.5);
    expect(extractFieldsFromText('Refund Receipt\nTotal: (125.50').totalAmount).toBeNull();
    expect(extractFieldsFromText('Total: 125.50\nTotal: -125.50').totalAmount).toBeNull();
  });
});
describe('regional grouping for document totals', () => {
  it.each(['Total: INR 1,18,000.00', 'Total: Rs. 1,18,000.00', 'Total: ₹1,18,000.00', 'Total: 1,18,000.00 INR'])('parses %s', (text) => {
    expect(extractFieldsFromText(text).totalAmount).toBe(118000);
  });

  it('rejects malformed grouping and keeps US and European amounts intact', () => {
    expect(extractFieldsFromText('Total: INR 12,3,456.00').totalAmount).toBeNull();
    expect(extractFieldsFromText('Total: USD 1,18,000.00').totalAmount).toBeNull();
    expect(extractFieldsFromText('Total: USD 118,000.50').totalAmount).toBe(118000.5);
    expect(extractFieldsFromText('Gesamtbetrag 1.234,56 EUR').totalAmount).toBe(1234.56);
  });
});
describe('bank statement matching safety', () => {
  it('classifies a bank statement even when it contains invoice and receipt references', () => {
    const statement = extractFieldsFromText('Bank Statement\nAcme Supplies\nInvoice number: INV-123\nDate: 2026-10-01\nTotal: 125.50\nClosing Balance: 125.50');
    expect(statement.documentType).toBe('statement');
    expect(statement.totalAmount).toBeNull();
  });

  it('keeps a stored statement out of automatic matching even when all fields agree', async () => {
    const result = await matchDocumentToTransactions('bank-statement', { ...fields, documentType: 'statement' }, undefined, [transaction], 'realm-1');
    expect(result.status).not.toBe('matched');
    expect(result.transactionId).toBeNull();
  });

  it('keeps ordinary invoices matchable when they mention a statement in a footer', async () => {
    const invoice = extractFieldsFromText('Invoice\nVendor: Acme Supplies\nInvoice number: INV-123\nDate: 2026-10-01\nTotal: 125.50\nSee your bank statement for settlement');
    expect(invoice.documentType).toBe('invoice');
    expect((await matchDocumentToTransactions('invoice', invoice, undefined, [transaction], 'realm-1')).status).toBe('matched');
  });
});
describe('historical single-party extraction', () => {
  it('keeps an otherwise exact cached buyer name in review for a purchase', async () => {
    const cached = { ...fields, partyProvenance: 'legacy_cache' as const };
    const result = await matchDocumentToTransactions('cached-buyer', cached, undefined, [transaction], 'realm-1');
    expect(result.status).toBe('multiple_candidates');
    expect(result.transactionId).toBeNull();
    expect(result.candidateDetails?.[0].transactionId).toBe(transaction.txnId);
  });

  it('still matches a fresh document with an explicit supplier and four agreeing signals', async () => {
    const fresh = extractFieldsFromText('Invoice\nSupplier: Acme Supplies\nBill To: Local Business\nInvoice number: INV-123\nDate: 2026-10-01\nTotal: 125.50');
    expect((await matchDocumentToTransactions('fresh-supplier', fresh, undefined, [transaction], 'realm-1')).status).toBe('matched');
  });
});
describe('credit and refund transaction type safety', () => {
  it('does not auto-match a credit note to an ordinary bill with an identical signed total', async () => {
    const extracted = extractFieldsFromText('CREDIT NOTE\nVendor: Acme Supplies\nInvoice number: INV-123\nDate: 2026-10-01\nTotal: -125.50');
    const credit = { ...transaction, amount: -125.5 };
    expect((await matchDocumentToTransactions('credit-to-bill', extracted, undefined, [credit], 'realm-1')).status).toBe('multiple_candidates');
    expect((await matchDocumentToTransactions('credit-to-credit', extracted, undefined, [{...credit, txnType:'Vendor Credit'}], 'realm-1')).status).toBe('matched');
  });

  it('only auto-matches a refund receipt to a refund receipt transaction', async () => {
    const extracted = extractFieldsFromText('REFUND RECEIPT\nVendor: Acme Supplies\nReceipt No: INV-123\nDate: 2026-10-01\nTotal: -125.50');
    const refund = { ...transaction, amount: -125.5 };
    expect((await matchDocumentToTransactions('refund-to-bill', extracted, undefined, [refund], 'realm-1')).status).toBe('multiple_candidates');
    expect((await matchDocumentToTransactions('refund-to-refund', extracted, undefined, [{...refund, txnType:'Refund Receipt'}], 'realm-1')).status).toBe('matched');
  });
});

it('uses an explicitly labelled invoice total instead of an outstanding amount', () => {
  const fields = extractFieldsFromText('Invoice\nInvoice Total: 350.00\nTotal Due: 100.00\nDeposit applied: 250.00');
  expect(fields.totalAmount).toBe(350);
});
