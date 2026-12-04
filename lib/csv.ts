import { buildQboTransactionUrl } from './qbo-links';
import type { FieldComparisonDetail } from './document-extraction';
import type { EvidenceReviewDecision } from './evidence-review';
import type { RegisterEntry } from './qbo-evidence-register';

type RegisterCsvEntry = Partial<Omit<RegisterEntry, 'reviewDecision' | 'reviewHistory' | 'matchFieldDetails' | 'qboTxnId' | 'registerState' | 'reviewCandidateTxnIds'>> & {
  qboTxnId?: string | number | null;
  registerState?: string;
  date?: string | null;
  txnType?: string | null;
  docNumber?: string | null;
  vendor?: string | null;
  amount?: number | null;
  fileName?: string | null;
  reviewDecision?: Partial<EvidenceReviewDecision> | null;
  reviewHistory?: ReadonlyArray<Partial<EvidenceReviewDecision>> | null;
  matchFieldDetails?: ReadonlyArray<{
    transactionId: string | null;
    fieldComparisons?: ReadonlyArray<Pick<FieldComparisonDetail, 'fieldName' | 'match'> & Partial<FieldComparisonDetail>>;
  }> | null;
};

/**
 * CSV generation utilities for Phase 6.
 * Minimal implementation without external dependencies.
 */

/**
 * Escape a value for CSV output.
 * Wraps in double quotes if value contains comma, double quote, or newline.
 * Escapes existing double quotes by doubling them.
 */
export function escapeCsvValue(value: unknown): string {
  if (value === null || value === undefined) {
    return '';
  }
  const raw = String(value);
  // Prevent spreadsheet applications from evaluating untrusted cell values as formulas.
  const isNegativeNumber = /^-\d+(?:\.\d+)?$/.test(raw);
  const formulaRisk = /^[\u0000-\u0020]*[=+\-@]|^ *[\t\r\n]/.test(raw);
  const str = formulaRisk && !isNegativeNumber ? "'" + raw : raw;
  // Check if escaping is needed
  if (str.includes(',') || str.includes('"') || str.includes('\n') || str.includes('\r')) {
    // Escape double quotes by doubling them
    const escaped = str.replace(/"/g, '""');
    return `"${escaped}"`;
  }
  return str;
}

/**
 * Generate CSV string from array of objects with specified column order.
 */
export function generateCsv(
  records: ReadonlyArray<Record<string, unknown>>,
  columns: { key: string; header: string }[]
): string {
  // Build header row
  const headerRow = columns.map((c) => escapeCsvValue(c.header)).join(',');
  
  // Build data rows
  const dataRows = records.map((record) => {
    return columns.map((c) => escapeCsvValue(record[c.key])).join(',');
  });
  
  return [headerRow, ...dataRows].join('\n');
}

/**
 * Generate Evidence Register CSV from register entries.
 * Required columns: Date, Transaction Type, Doc Number, Vendor/Customer, Amount, Attachment Filename, Attachable ID, Status
 * Status uses the 4 canonical states: MATCHED, MISSING, REVIEW_REQUIRED, WRONG_MATCHED
 */
export function generateEvidenceRegisterCsv(registerEntries: readonly RegisterCsvEntry[]): string {
  const columns = [
    { key: 'date', header: 'Date' },
    { key: 'txnType', header: 'Transaction Type' },
    { key: 'docNumber', header: 'Doc Number' },
    { key: 'vendor', header: 'Vendor/Customer' },
    { key: 'amount', header: 'Amount' },
    { key: 'fileName', header: 'Attachment Filename' },
    { key: 'attachableId', header: 'Attachable ID' },
    { key: 'status', header: 'Status' },
    { key: 'humanApproved', header: 'Human Approved' },
    { key: 'reviewAction', header: 'Latest Review Decision' },
    { key: 'selectedQboTxnId', header: 'Reviewed Transaction ID' },
    { key: 'reviewerUserId', header: 'Reviewer User ID' },
    { key: 'reviewedAt', header: 'Decision Timestamp' },
    { key: 'reviewRationale', header: 'Decision Rationale' },
    { key: 'reviewHistory', header: 'Decision History' },
    { key: 'evidenceItemId', header: 'Evidence Item ID' },
    { key: 'evidenceRole', header: 'Evidence Role' },
    { key: 'evidenceReviewStatus', header: 'Evidence Review Status' },
    { key: 'qboAttachmentStatus', header: 'QBO Attachment Status' },
    { key: 'qboLink', header: 'QuickBooks Link' },
    { key: 'matchProof', header: 'Match Signals' },
    { key: 'transactionId', header: 'Transaction ID' },
    { key: 'correctTransactionId', header: 'Correct Transaction ID' },
  ];
  
  // Map register entries to CSV row format using registerState as the status
  const csvRecords = registerEntries.map((entry) => ({
    date: entry.qboTxnDate ?? entry.date ?? '',
    txnType: entry.qboTxnType ?? entry.txnType ?? '',
    docNumber: entry.qboTxnDocNumber ?? entry.docNumber ?? '',
    vendor: entry.qboTxnVendor ?? entry.vendor ?? '',
    amount: entry.qboTxnAmount ?? entry.amount ?? '',
    fileName: entry.attachmentFilename ?? entry.fileName ?? '',
    attachableId: entry.attachableId ?? '',
    status: entry.registerState ?? '',
    humanApproved: entry.humanApproved === true ? 'YES' : entry.humanApproved === false ? 'NO' : '',
    reviewAction: entry.reviewDecision?.action ?? '',
    selectedQboTxnId: entry.reviewDecision?.selected_qbo_txn_id ?? '',
    reviewerUserId: entry.reviewDecision?.reviewer_user_id ?? '',
    reviewedAt: entry.reviewDecision?.created_at ?? '',
    reviewRationale: entry.reviewDecision?.rationale ?? '',
    reviewHistory: entry.reviewHistory?.length ? JSON.stringify(entry.reviewHistory) : '',
    evidenceItemId: entry.evidenceItemId ?? '',
    evidenceRole: entry.evidenceRole ?? '',
    evidenceReviewStatus: entry.evidenceReviewStatus ?? '',
    qboAttachmentStatus: entry.qboAttachmentStatus ?? '',
    qboLink: buildQboTransactionUrl(entry.qboTxnType ?? entry.txnType ?? null, String(entry.qboTxnId ?? entry.attachedQboTxnId ?? '')) ?? '',
    matchProof: (Array.isArray(entry.matchFieldDetails) ? entry.matchFieldDetails : [])
      .filter((candidate: { transactionId?: string | null }) => String(candidate?.transactionId ?? '') === String(entry.qboTxnId ?? entry.correctQboTxnId ?? ''))
      .flatMap((candidate: { fieldComparisons?: ReadonlyArray<{ fieldName: string; match: boolean }> }) => candidate.fieldComparisons ?? [])
      .filter((field: { fieldName: string; match: boolean }) => ['vendorName', 'totalAmount', 'documentDate', 'documentNumber'].includes(field.fieldName) && typeof field.match === 'boolean')
      .map((field: { fieldName: string; match: boolean }) => `${field.fieldName}: ${field.match ? 'agrees' : 'differs or unavailable'}`)
      .join(' | '),
    transactionId: entry.qboTxnId ?? entry.attachedQboTxnId ?? '',
    correctTransactionId: entry.correctQboTxnId ?? '',
  }));
  
  return generateCsv(csvRecords, columns);
}

/**
 * Generate Missing Documents CSV from register entries with MISSING state.
 * Required columns: Date, Transaction Type, Doc Number, Vendor/Customer, Amount, Missing Since
 */
export function generateMissingReportCsv(registerEntries: readonly RegisterCsvEntry[]): string {
  const columns = [
    { key: 'date', header: 'Date' },
    { key: 'txnType', header: 'Transaction Type' },
    { key: 'docNumber', header: 'Doc Number' },
    { key: 'vendor', header: 'Vendor/Customer' },
    { key: 'amount', header: 'Amount' },
    { key: 'missingSince', header: 'Missing Since' },
  ];
  
  // Filter to only MISSING entries
  const missingEntries = registerEntries.filter(entry => entry.registerState === 'MISSING');
  
  // Map missing entries to CSV row format
  const csvRecords = missingEntries.map((entry) => ({
    date: entry.qboTxnDate ?? entry.date ?? '',
    txnType: entry.qboTxnType ?? entry.txnType ?? '',
    docNumber: entry.qboTxnDocNumber ?? entry.docNumber ?? '',
    vendor: entry.qboTxnVendor ?? entry.vendor ?? '',
    amount: entry.qboTxnAmount ?? entry.amount ?? '',
    // Missing Since: use the transaction date as the "missing since" date
    missingSince: entry.qboTxnDate ?? entry.date ?? '',
  }));
  
  return generateCsv(csvRecords, columns);
}
