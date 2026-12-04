/**
 * Document Extraction and Transaction Matching Pipeline
 *
 * Extracts key fields from uploaded documents and matches them against
 * QuickBooks transactions from collection requests.
 */

import { supabaseAdmin } from './supabase-admin';
import { PDFParse } from 'pdf-parse';
import { createLocalOcrEngines } from './local-ocr-engines';
import { createHash } from 'node:crypto';
import { qboTransactionEntityType } from './qbo-transaction-types';

async function extractPdfText(buffer: Buffer): Promise<string> {
  const parser = new PDFParse({ data: buffer });
  // Page-number footers are parser metadata, not embedded document text.
  try {
    const result = await parser.getText({ pageJoiner: '' });
    return result.text;
  } finally {
    await parser.destroy();
  }
}

export interface ExtractedDocumentFields {
  vendorName: string | null;
  partyProvenance?: 'legacy_cache';
  counterparties?: { supplier: string | null; customer: string };
  documentDate: string | null;
  totalAmount: number | null;
  documentNumber: string | null;
  documentType: string | null;
  rawText: string;
}

export interface QBOTransaction {
  txnId: string;
  txnType: string | null;
  date: string | null;
  vendor: string | null;
  amount: number | null;
  docNumber: string | null;
}

export interface FieldComparisonDetail {
  fieldName: string;
  documentValue: string | number | null;
  transactionValue: string | number | null;
  match: boolean;
  similarity?: number; // For vendor name (Jaccard similarity)
  difference?: number; // For amount/date (absolute difference)
  normalizedTransactionValue?: number;
  normalization?: 'qbo_purchase_report_sign';
}

export interface CandidateMatchDetail {
  transactionId: string;
  confidence: number; // 0-100
  fieldComparisons: FieldComparisonDetail[];
  signals: {
    vendorMatch: boolean;
    amountMatch: boolean;
    dateMatch: boolean;
    documentNumberMatch: boolean;
  };
}

const MAX_PLAUSIBLE_MATCH_CANDIDATES = 4;
const MIN_PLAUSIBLE_MATCH_CONFIDENCE = 60;
const HIGH_CONFIDENCE_CANDIDATE_SCORE = 90;

export interface MatchResult {
  documentId: string;
  transactionId: string | null;
  confidence: number; // 0-100
  matchSignals: {
    vendorMatch: boolean;
    amountMatch: boolean;
    dateMatch: boolean;
    documentNumberMatch: boolean;
  };
  status: 'matched' | 'no_match' | 'multiple_candidates';
  matchedTransaction?: QBOTransaction;
  allCandidates?: QBOTransaction[];
  candidateDetails?: CandidateMatchDetail[];
}

export interface CollectionRequestWithTransactions {
  id: string;
  realmId: string;
  transactionIds: string[];
  transactions: QBOTransaction[];
}

/**
 * Combined result from processing an inbox document.
 * Includes both the match result and the extracted fields.
 */
export interface ProcessedDocumentResult {
  matchResult: MatchResult;
  extractedFields: ExtractedDocumentFields;
  isDuplicate: boolean;
  duplicateOfDocumentId: string | null;
}

/**
 * Find transaction IDs already claimed by previously matched documents
 * in this realm. These transactions are considered resolved and must be
 * excluded from future matching so new documents are evaluated only against
 * the remaining unresolved transactions.
 */
export async function getClaimedTransactionIds(realmId: string): Promise<Set<string>> {
  const claimed = new Set<string>();

  const { data: matchedDocs, error } = await supabaseAdmin
    .from('inbox_documents')
    .select('matched_transaction_id')
    .eq('realm_id', realmId)
    .not('matched_transaction_id', 'is', null);

  if (error) {
    throw new Error('Could not verify transactions with existing evidence');
  }

  for (const doc of matchedDocs || []) {
    if (doc.matched_transaction_id) {
      claimed.add(doc.matched_transaction_id);
    }
  }

  return claimed;
}

/**
 * Simple string similarity (Jaccard index on bigrams)
 * Avoids Set iteration for ES2017 target compatibility
 */
function stringSimilarity(a: string, b: string): number {
  const normalizeVendorText = (value: string) => value
    .normalize('NFKC')
    .toLocaleLowerCase()
    .replace(/[\u2018\u2019\u201a\u201b\u2032]/g, "'");
  a = normalizeVendorText(a);
  b = normalizeVendorText(b);
  const bigramsA: string[] = [];
  const bigramsB: string[] = [];

  for (let i = 0; i < a.length - 1; i++) {
    bigramsA.push(a.slice(i, i + 2));
  }
  for (let i = 0; i < b.length - 1; i++) {
    bigramsB.push(b.slice(i, i + 2));
  }

  // Deduplicate arrays manually
  const uniqueA: string[] = [];
  for (const bg of bigramsA) {
    if (!uniqueA.includes(bg)) uniqueA.push(bg);
  }
  const uniqueB: string[] = [];
  for (const bg of bigramsB) {
    if (!uniqueB.includes(bg)) uniqueB.push(bg);
  }

  // Calculate intersection
  let intersection = 0;
  for (const bg of uniqueA) {
    if (uniqueB.includes(bg)) intersection++;
  }

  // Calculate union
  const unionSet: string[] = [...uniqueA];
  for (const bg of uniqueB) {
    if (!unionSet.includes(bg)) unionSet.push(bg);
  }

  return intersection / unionSet.length;
}

/**
 * Extract text from document buffer based on content type
 */
export interface OcrEngine {
  name?: string;
  recognize(input: { buffer: Buffer; contentType: string }): Promise<string>;
}

let configuredOcrEngines: readonly OcrEngine[] = createLocalOcrEngines();

/** Configure an ordered OCR fallback chain. Existing callers can still set one engine. */
export function configureOcrEngine(engine: OcrEngine | null) {
  configureOcrEngines(engine ? [engine] : []);
}

export function configureOcrEngines(engines: readonly OcrEngine[]) {
  configuredOcrEngines = [...engines];
}

async function extractWithOcr(buffer: Buffer, contentType: string): Promise<string> {
  if (configuredOcrEngines.length === 0) {
    throw new Error('OCR is required for this document, but no OCR engine is configured');
  }

  const failures: string[] = [];
  for (const [index, engine] of configuredOcrEngines.entries()) {
    const name = engine.name || `OCR engine ${index + 1}`;
    try {
      const text = await engine.recognize({ buffer, contentType });
      if (text.trim()) return text;
      failures.push(`${name}: OCR completed without readable text`);
    } catch {
      // Do not include provider exception text; it may contain document data or request details.
      failures.push(`${name}: recognition failed`);
    }
  }

  throw new Error(`All configured OCR engines failed (${failures.join('; ')})`);
}
export async function extractTextFromDocument(buffer: Buffer, contentType: string): Promise<string> {
  if (contentType === 'application/pdf') {
    try {
      const text = await extractPdfText(buffer);
      if (text.trim()) return text;
    } catch (error) {
      // A PDF parser failure must not prevent the configured OCR chain from
      // attempting a scan. If OCR also fails, its explicit error reaches the
      // caller so the document can be marked for review.
      console.warn('Embedded PDF text extraction failed; attempting local OCR', {
        category: error instanceof Error && /worker|module|protocol|url/i.test(error.message) ? 'worker_configuration' : 'pdf_parse',
      });
    }
    return extractWithOcr(buffer, contentType);
  }

  if (contentType.startsWith('image/')) {
    return extractWithOcr(buffer, contentType);
  }

  if (contentType === 'text/plain') {
    return buffer.toString('utf-8');
  }

  // Default: try to decode as text
  try {
    return buffer.toString('utf-8');
  } catch {
    return '[UNSUPPORTED DOCUMENT TYPE]';
  }
}

/**
 * Extract key fields from document text using regex patterns
 */
export function extractFieldsFromText(text: string): ExtractedDocumentFields {
  const result: ExtractedDocumentFields = {
    vendorName: null,
    documentDate: null,
    totalAmount: null,
    documentNumber: null,
    documentType: null,
    rawText: text,
  };

  const supplierPatterns = [
    /^[ \t]*(?:vendor|supplier|from|pay to):[ \t]*([^\r\n]+)/im,
    /^[ \t]*(?:company|business)[ \t]*[:\-][ \t]*([^\r\n]+)/im,
  ];
  const customer = text.match(/^[ \t]*(?:bill to|customer):[ \t]*([^\r\n]+)/im)?.[1].trim() || null;
  const supplier = supplierPatterns.map(pattern => text.match(pattern)?.[1].trim()).find(Boolean) ??
    text.split(/\r?\n/).map(line => line.trim()).slice(0, 8).find(line =>
      /^[\p{L}][\p{L} &'’.,-]{2,}$/u.test(line) &&
      !/^(?:receipt|sale|(?:tax )?invoice|bill|statement(?: of account)?|thank you|welcome|card|subtotal|total|balance|amount|credit note|credit memo|refund)\b/i.test(line)
    ) ?? null;
  result.vendorName = supplier ?? customer;
  if (customer) result.counterparties = { supplier, customer };

  const dateValue = String.raw`(\d{4}[/.\-]\d{1,2}[/.\-]\d{1,2}|\d{1,2}[/.\-]\d{1,2}[/.\-](?:\d{4}|\d{2}))(?!\d)`;
  const lines = text.split(/\r?\n/);
  for (const label of ['(?:invoice|bill|document|receipt)[ \t]+date', 'date', '']) {
    const pattern = label
      ? new RegExp(`^[ \\t]*${label}(?:[ \\t]*:[ \\t]*|[ \\t]+)${dateValue}`, 'i')
      : new RegExp(`^[ \\t]*${dateValue}[ \\t]*$`);
    const dates = lines.flatMap(line => {
      const match = line.match(pattern);
      return match ? [normalizeDate(match[1])] : [];
    });
    if (dates.length > 0) {
      const unique = new Set(dates);
      result.documentDate = unique.size === 1 ? dates[0] : null;
      break;
    }
  }

  // Statement totals aggregate activity and cannot support a single transaction.
  const statementHeading = /^[ \t]*(?:bank statement|account statement|statement of account)(?:[ \t]*:[^\r\n]*)?[ \t]*$/im;
  const isStatement = statementHeading.test(text);

  // Use only explicit whole-line totals and preserve the printed sign.
  const totalLabels = ['grand total', 'total amount', 'total', 'gesamtbetrag', 'invoice total'];
  for (const label of isStatement ? [] : totalLabels) {
    const pattern = new RegExp(`^[ \\t]*${label}(?:[ \\t]*:[ \\t]*|[ \\t]+(?=[-($€£₹0-9]|INR\\b|Rs\\.?[ \\t]|USD\\b|EUR\\b|GBP\\b))(.+)$`, 'i');
    const values = lines.flatMap(line => {
      const match = line.match(pattern);
      return match ? [parseDocumentTotal(match[1])] : [];
    });
    if (!values.length) continue;
    const amounts = new Set(values);
    if (amounts.size === 1 && values[0] !== null) result.totalAmount = values[0];
    break;
  }


  // Document/Invoice number patterns
  const docNumberPatterns = [
    /\b(?:invoice|bill|document|ref(?:erence)?)(?:[ \t]*(?:#|no\.?|number))?[ \t]*:[ \t]*([A-Za-z0-9\-\/]+)/i,
    /\b((?:INVOICE|INV|BILL|DOC)[\-\/]?[A-Za-z0-9]*\d[A-Za-z0-9\-\/]*)\b/i,
    /\b(?:inv|bill|doc)\b[ \t\-]?#?[ \t]*:?[ \t]*([A-Za-z0-9\-\/]{3,})/i,
  ];

  for (const pattern of docNumberPatterns) {
    const match = text.match(pattern);
    if (match && (match[1] || match[2])) {
      result.documentNumber = (match[1] || match[2]).trim();
      break;
    }
  }

  const receiptReferences = new Set(lines.flatMap((line) => {
    const match = line.match(/^[ \t]*receipt[ \t]+(?:no\.?|number|ref\.?|reference|#)(?:[ \t]*[:#][ \t]*|[ \t]+)([A-Za-z0-9]+(?:[-/][A-Za-z0-9]+)*)(?=[ \t]*$)/i);
    return match?.[1] && /\d/.test(match[1]) ? [match[1]] : [];
  }));

  if (receiptReferences.size > 0) {
    result.documentNumber = receiptReferences.size === 1 ? [...receiptReferences][0] : null;
  }

  // Document type detection
  const typePatterns = [
    { pattern: statementHeading, type: 'statement' },
    { pattern: /^[ \t]*credit[ \t]*(?:memo|note)\b/im, type: 'credit_memo' },
    { pattern: /^[ \t]*refund[ \t]+receipt\b/im, type: 'refund_receipt' },
    { pattern: /invoice/i, type: 'invoice' },
    { pattern: /bill/i, type: 'bill' },
    { pattern: /receipt/i, type: 'receipt' },
    { pattern: /purchase\s*order|po\b/i, type: 'purchase_order' },
    { pattern: /credit\s*memo/i, type: 'credit_memo' },
    { pattern: /statement/i, type: 'statement' },
  ];

  for (const { pattern, type } of typePatterns) {
    if (pattern.test(text)) {
      result.documentType = type;
      break;
    }
  }

  return result;
}

function parseDocumentTotal(value: string): number | null {
  const text = value.trim();
  const parentheses = text.startsWith('(') && text.endsWith(')');
  const unsigned = parentheses ? text.slice(1, -1).trim() : text;
  const match = unsigned.match(/^(-)?[ \t]*(?:(USD|EUR|GBP|INR|Rs\.?|[$€£₹])[ \t]*)?(-)?[ \t]*([0-9]+(?:[.,][0-9]+)*)(?:[ \t]+(USD|EUR|GBP|INR|Rs\.?|[$€£₹]))?$/i);
  if (!match) return null;
  const [, leadingSign, prefix, innerSign, rawAmount, suffix] = match;
  if ((leadingSign && innerSign) || (parentheses && (leadingSign || innerSign)) || (prefix && suffix)) return null;
  const indianGrouping = /^(?:INR|Rs\.?|₹)$/i.test(prefix ?? suffix ?? '') && /^\d{1,2}(?:,\d{2})+,\d{3}(?:\.\d{2})?$/.test(rawAmount);
  const normalized = /^\d{1,3}(?:\.\d{3})+,\d{2}$/.test(rawAmount) || /^\d+,\d{2}$/.test(rawAmount)
    ? rawAmount.replace(/\./g, '').replace(',', '.')
    : indianGrouping || /^(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d+)?$/.test(rawAmount) ? rawAmount.replace(/,/g, '') : '';
  if (!normalized) return null;
  const amount = Number(normalized);
  if (!Number.isFinite(amount)) return null;
  return parentheses || leadingSign || innerSign ? -amount : amount;
}


/**
 * Normalize date string to YYYY-MM-DD format
 */
function normalizeDate(dateStr: string): string | null {
  const parts = dateStr.split(/[/.\-]/);
  if (parts.length !== 3) return null;
  const [first, second, third] = parts.map(Number);
  let year: number;
  let month: number;
  let day: number;
  if (parts[0].length === 4) {
    [year, month, day] = [first, second, third];
  } else {
    year = parts[2].length === 2 ? 2000 + third : third;
    if (first <= 12 && second <= 12 && first !== second) return null;
    [month, day] = first > 12 ? [second, first] : [first, second];
  }
  if (year < 2000 || year > 2100 || month < 1 || month > 12 || day < 1) return null;
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCMonth() === month - 1 ? date.toISOString().slice(0, 10) : null;
}

/**
 * Download document from Supabase storage
 */
export async function downloadDocument(storagePath: string): Promise<Buffer> {
  const { data, error } = await supabaseAdmin.storage
    .from('evidence')
    .download(storagePath);

  if (error || !data) {
    throw new Error(`Failed to download document: ${error?.message}`);
  }

  const arrayBuffer = await data.arrayBuffer();
  return Buffer.from(arrayBuffer);
}

/**
 * Get collection request with associated transactions
 * Fetches real transaction data from qbo_evidence_register by qbo_txn_id and realm_id
 */
export async function getCollectionRequestWithTransactions(
  collectionRequestId: string,
  includeMatchedTransactions = false
): Promise<CollectionRequestWithTransactions | null> {
  const { data: request, error } = await supabaseAdmin
    .from('collection_requests')
    .select('*')
    .eq('id', collectionRequestId)
    .single();

  if (error) throw new Error('Could not load the collection request for document matching');
  if (!request) {
    return null;
  }

  const transactionIds: string[] = request.transaction_ids || [];
  const realmId = request.realm_id;

  if (transactionIds.length === 0) {
    return {
      id: request.id,
      realmId,
      transactionIds,
      transactions: [],
    };
  }

  // Fetch real transaction data from qbo_evidence_register. Public inbox uploads
  // include matched rows so later certain documents can be classified as additional evidence.
  let registerQuery = supabaseAdmin
    .from('qbo_evidence_register')
    .select('qbo_txn_id, qbo_txn_type, qbo_txn_date, qbo_txn_vendor, qbo_txn_amount, qbo_txn_doc_number, register_state')
    .eq('realm_id', realmId)
    .in('qbo_txn_id', transactionIds);
  if (!includeMatchedTransactions) registerQuery = registerQuery.neq('register_state', 'MATCHED');
  const { data: registerRows, error: regError } = await registerQuery;

  if (regError) {
    throw new Error('Could not load transaction data for document matching');
  }

  // Build a map for quick lookup
  const registerMap = new Map<string, {
    qbo_txn_id: string;
    qbo_txn_type: string | null;
    qbo_txn_date: string | null;
    qbo_txn_vendor: string | null;
    qbo_txn_amount: number | null;
    qbo_txn_doc_number: string | null;
  }>();
  for (const row of registerRows || []) {
    registerMap.set(row.qbo_txn_id, row);
  }

  // Build transactions array from register data
  const transactions: QBOTransaction[] = [];
  for (const id of transactionIds) {
    const row = registerMap.get(id);
    if (!row) {
      console.warn('Transaction without a register row excluded from candidates');
      continue;
    }
    transactions.push({
      txnId: row.qbo_txn_id,
      txnType: row.qbo_txn_type,
      date: row.qbo_txn_date,
      vendor: row.qbo_txn_vendor,
      amount: row.qbo_txn_amount,
      docNumber: row.qbo_txn_doc_number,
    });
  }

  return {
    id: request.id,
    realmId,
    transactionIds: transactions.map(t => t.txnId), // Only IDs with register rows
    transactions,
  };
}

/**
 * Calculate match confidence between extracted document and QBO transaction
 * Also returns field-level comparison details
 */
export function calculateMatchConfidence(
  docFields: ExtractedDocumentFields,
  transaction: QBOTransaction
): { confidence: number; signals: MatchResult['matchSignals']; fieldComparisons: FieldComparisonDetail[] } {
  let score = 0;
  const signals = {
    vendorMatch: false,
    amountMatch: false,
    dateMatch: false,
    documentNumberMatch: false,
  };
  const fieldComparisons: FieldComparisonDetail[] = [];

  const entityType = qboTransactionEntityType(transaction.txnType ?? '');
  const salesTransaction = entityType === 'Invoice' || entityType === 'SalesReceipt' ||
    entityType === 'CreditMemo' || entityType === 'RefundReceipt' || entityType === 'Estimate';
  const purchaseTransaction = entityType === 'Bill' || entityType === 'Purchase' ||
    entityType === 'BillPayment' || entityType === 'PurchaseOrder' || entityType === 'VendorCredit';
  const counterparty = docFields.counterparties
    ? salesTransaction ? docFields.counterparties.customer : purchaseTransaction ? docFields.counterparties.supplier : null
    : docFields.vendorName;

  // Vendor name match (30 points)
  if (counterparty && transaction.vendor) {
    const similarity = stringSimilarity(counterparty.toLowerCase(), transaction.vendor.toLowerCase());
    const match = similarity > 0.8;
    if (match) {
      signals.vendorMatch = true;
      score += 30;
    } else if (similarity > 0.5) {
      score += 15; // Partial match
    }
    fieldComparisons.push({
      fieldName: 'vendorName',
      documentValue: counterparty,
      transactionValue: transaction.vendor,
      match,
      similarity,
    });
  } else {
    fieldComparisons.push({
      fieldName: 'vendorName',
      documentValue: counterparty,
      transactionValue: transaction.vendor,
      match: false,
    });
  }

  // Amount match (30 points) - exact match within 0.01
  if (docFields.totalAmount !== null && transaction.amount !== null) {
    // TransactionList expresses outgoing purchases as negative, while the
    // Purchase entity and supporting receipt use a positive TotalAmt.
    const normalizePurchaseSign = transaction.amount < 0 &&
      qboTransactionEntityType(transaction.txnType ?? '') === 'Purchase';
    const comparisonAmount = normalizePurchaseSign ? Math.abs(transaction.amount) : transaction.amount;
    const difference = Math.abs(docFields.totalAmount - comparisonAmount);
    const match = difference < 0.01;
    if (match) {
      signals.amountMatch = true;
      score += 30;
    } else if (difference < 1.00) {
      score += 15; // Close match
    }
    fieldComparisons.push({
      fieldName: 'totalAmount',
      documentValue: docFields.totalAmount,
      transactionValue: transaction.amount,
      ...(normalizePurchaseSign ? { normalizedTransactionValue: comparisonAmount, normalization: 'qbo_purchase_report_sign' as const } : {}),
      match,
      difference,
    });
  } else {
    fieldComparisons.push({
      fieldName: 'totalAmount',
      documentValue: docFields.totalAmount,
      transactionValue: transaction.amount,
      match: false,
    });
  }

  // Date match (20 points) - within 3 days
  if (docFields.documentDate && transaction.date) {
    const docDate = new Date(docFields.documentDate);
    const txnDate = new Date(transaction.date);
    const diffDays = Math.abs((docDate.getTime() - txnDate.getTime()) / (1000 * 60 * 60 * 24));

    const match = diffDays <= 1;
    if (match) {
      signals.dateMatch = true;
      score += 20;
    } else if (diffDays <= 3) {
      score += 10;
    } else if (diffDays <= 7) {
      score += 5;
    }
    fieldComparisons.push({
      fieldName: 'documentDate',
      documentValue: docFields.documentDate,
      transactionValue: transaction.date,
      match,
      difference: diffDays,
    });
  } else {
    fieldComparisons.push({
      fieldName: 'documentDate',
      documentValue: docFields.documentDate,
      transactionValue: transaction.date,
      match: false,
    });
  }

  // Document number match (20 points)
  if (docFields.documentNumber && transaction.docNumber) {
    const docNumLower = docFields.documentNumber.toLowerCase();
    const txnNumLower = transaction.docNumber.toLowerCase();
    const match = docNumLower === txnNumLower;
    if (match) {
      signals.documentNumberMatch = true;
      score += 20;
    }
    fieldComparisons.push({
      fieldName: 'documentNumber',
      documentValue: docFields.documentNumber,
      transactionValue: transaction.docNumber,
      match,
    });
  } else {
    fieldComparisons.push({
      fieldName: 'documentNumber',
      documentValue: docFields.documentNumber,
      transactionValue: transaction.docNumber,
      match: false,
    });
  }

  return { confidence: Math.min(score, 100), signals, fieldComparisons };
}

/**
 * Match a document against a list of QBO transactions.
 * If transactions are not provided, fetches them from the collection request (legacy behavior).
 * If transactions ARE provided, they are assumed to be pre-filtered (no claimed transaction filtering).
 * collectionRequestId is optional - required only when transactions are not supplied (legacy path).
 */
export async function matchDocumentToTransactions(
  documentId: string,
  docFields: ExtractedDocumentFields,
  collectionRequestId: string | undefined,
  transactions?: QBOTransaction[],
  realmId?: string,
  claimedTransactionIds: Set<string> = new Set(),
  allowClaimedTransactionMatch = false
): Promise<MatchResult> {
  let txns = transactions;

  // Legacy behavior: fetch from collection request if transactions not provided
  if (!txns) {
    // collectionRequestId is required for legacy path
    if (!collectionRequestId) {
      return {
        documentId,
        transactionId: null,
        confidence: 0,
        matchSignals: {
          vendorMatch: false,
          amountMatch: false,
          dateMatch: false,
          documentNumberMatch: false,
        },
        status: 'no_match',
      };
    }

    const request = await getCollectionRequestWithTransactions(collectionRequestId, allowClaimedTransactionMatch);

    if (!request || request.transactions.length === 0) {
      return {
        documentId,
        transactionId: null,
        confidence: 0,
        matchSignals: {
          vendorMatch: false,
          amountMatch: false,
          dateMatch: false,
          documentNumberMatch: false,
        },
        status: 'no_match',
      };
    }

    // Normal discovery excludes already-claimed transactions. Public inbox processing
    // explicitly includes them so a certain subsequent document can become additional evidence.
    if (allowClaimedTransactionMatch) {
      txns = request.transactions;
    } else {
      const claimedIds = await getClaimedTransactionIds(request.realmId);
      txns = request.transactions.filter(txn => !claimedIds.has(txn.txnId));
    }
  }
  // If transactions ARE provided, they are assumed to be pre-filtered already
  // (i.e., claimed transactions already removed). Do NOT call getClaimedTransactionIds again.
  // In this case, collectionRequestId is NOT passed to getCollectionRequestWithTransactions.

  if (!txns || txns.length === 0) {
    return {
      documentId,
      transactionId: null,
      confidence: 0,
      matchSignals: {
        vendorMatch: false,
        amountMatch: false,
        dateMatch: false,
        documentNumberMatch: false,
      },
      status: 'no_match',
    };
  }

  const results = txns.map(txn => {
    const { confidence, signals, fieldComparisons } = calculateMatchConfidence(docFields, txn);
    return { transaction: txn, confidence, signals, fieldComparisons };
  });

  // Sort by confidence descending
  results.sort((a, b) => b.confidence - a.confidence);

  const bestMatch = results[0];

  // Check for multiple high-confidence candidates
  // All four signals are required before a candidate can be automatically matched.
  // Ambiguous requires top candidate >= 60 (but not qualifying as auto-match).
  // No-match is below 60.
  const highConfidenceCount = results.filter(r => r.confidence >= HIGH_CONFIDENCE_CANDIDATE_SCORE).length;

  // Build candidate details with field-level comparisons
  const plausibleResults = results
    .filter(r => r.confidence >= MIN_PLAUSIBLE_MATCH_CONFIDENCE)
    .slice(0, MAX_PLAUSIBLE_MATCH_CANDIDATES);
  const candidateDetails: CandidateMatchDetail[] = plausibleResults.map(r => ({
    transactionId: r.transaction.txnId,
    confidence: r.confidence,
    fieldComparisons: r.fieldComparisons,
    signals: r.signals,
  }));

  const bestEntityType = qboTransactionEntityType(bestMatch.transaction.txnType ?? '');
  const compatibleCreditOrRefund = docFields.documentType === 'credit_memo'
    ? bestEntityType === 'CreditMemo' || bestEntityType === 'VendorCredit'
    : docFields.documentType !== 'refund_receipt' || bestEntityType === 'RefundReceipt';

  if (
    compatibleCreditOrRefund &&
    docFields.documentType !== 'statement' && docFields.partyProvenance !== 'legacy_cache' &&
    bestMatch.confidence >= HIGH_CONFIDENCE_CANDIDATE_SCORE && highConfidenceCount === 1 &&
    bestMatch.signals.vendorMatch && bestMatch.signals.dateMatch &&
    bestMatch.signals.documentNumberMatch && bestMatch.signals.amountMatch &&
    (allowClaimedTransactionMatch || !claimedTransactionIds.has(bestMatch.transaction.txnId))
  ) {
    return {
      documentId,
      transactionId: bestMatch.transaction.txnId,
      confidence: bestMatch.confidence,
      matchSignals: bestMatch.signals,
      status: 'matched',
      matchedTransaction: bestMatch.transaction,
      allCandidates: plausibleResults.map(r => r.transaction),
      candidateDetails,
    };
  } else if (bestMatch.confidence >= 60) {
    return {
      documentId,
      transactionId: null,
      confidence: bestMatch.confidence,
      matchSignals: bestMatch.signals,
      status: 'multiple_candidates',
      allCandidates: plausibleResults.map(r => r.transaction),
      candidateDetails,
    };
  } else {
    return {
      documentId,
      transactionId: null,
      confidence: bestMatch.confidence,
      matchSignals: bestMatch.signals,
      status: 'no_match',
      allCandidates: plausibleResults.map(r => r.transaction),
      candidateDetails,
    };
  }
}

/**
 * Check if a document is a duplicate of an already processed document in the same realm.
 * Compares extracted fields (vendor, amount, date, document number) to detect duplicates.
 * Returns the ID of the original document if duplicate found, null otherwise.
 */
export function hasStrongDuplicateMatch(
  fields: ExtractedDocumentFields,
  existing: { extracted_vendor: string | null; extracted_amount: number | null; extracted_date: string | null; extracted_document_number: string | null }
): boolean {
  const normalize = (value: string | null | undefined) => value?.trim().toLocaleLowerCase() || null;
  const current = {
    vendor: normalize(fields.vendorName),
    amount: fields.totalAmount === null ? null : Number(fields.totalAmount.toFixed(2)),
    date: normalize(fields.documentDate?.slice(0, 10)),
    documentNumber: normalize(fields.documentNumber),
  };
  const prior = {
    vendor: normalize(existing.extracted_vendor),
    amount: existing.extracted_amount === null ? null : Number(Number(existing.extracted_amount).toFixed(2)),
    date: normalize(existing.extracted_date?.slice(0, 10)),
    documentNumber: normalize(existing.extracted_document_number),
  };
  const currentKnown = Object.entries(current).filter(([, value]) => value !== null);
  const existingKnown = Object.entries(prior).filter(([, value]) => value !== null);
  const isStrong = (known: Array<[string, string | number | null]>) =>
    known.length >= 3 || (known.some(([key]) => key === 'documentNumber') && known.length >= 2);
  if (!isStrong(currentKnown) || !isStrong(existingKnown)) return false;

  const shared = currentKnown.filter(([key]) => prior[key as keyof typeof prior] !== null);
  if (shared.some(([key, value]) => value !== prior[key as keyof typeof prior])) return false;
  const sharedDocumentNumber = shared.some(([key]) => key === 'documentNumber');
  return shared.length >= 3 || (sharedDocumentNumber && shared.length >= 2);
}

export async function checkForDuplicateDocument(
  realmId: string,
  fields: ExtractedDocumentFields,
  currentDocumentId: string,
  currentBytes: Buffer,
): Promise<string | null> {
  const { data: existingDocs, error } = await supabaseAdmin
    .from('inbox_documents')
    .select('id, storage_path, extracted_vendor, extracted_amount, extracted_date, extracted_document_number')
    .eq('realm_id', realmId)
    .not('id', 'eq', currentDocumentId)
    .not('processed_at', 'is', null);

  if (error) throw new Error('Could not verify existing documents for duplicate detection');
  if (!existingDocs) return null;

  const currentHash = createHash('sha256').update(currentBytes).digest('hex');
  for (const doc of existingDocs) {
    // Matching invoice metadata identifies candidates, not identical documents:
    // a receipt and a delivery note can legitimately share every field.
    if (!hasStrongDuplicateMatch(fields, doc)) continue;
    if (!doc.storage_path) throw new Error('Duplicate candidate has no verifiable stored file');
    const priorBytes = await downloadDocument(doc.storage_path);
    if (createHash('sha256').update(priorBytes).digest('hex') === currentHash) return doc.id;
  }
  return null;
}
/**
 * Main pipeline function: Process an inbox document and match to transactions
 * Returns both the MatchResult and the extracted fields so the caller can
 * update the evidence register via the existing engine (updateRegisterForDocument).
 */
export async function processInboxDocument(
  documentId: string,
  collectionRequestId: string
): Promise<ProcessedDocumentResult> {
  // 1. Get document metadata
  const { data: document, error: docError } = await supabaseAdmin
    .from('inbox_documents')
    .select('*')
    .eq('id', documentId)
    .is('archived_at', null)
    .single();

  if (docError || !document) {
    throw new Error(`Document not found: ${documentId}`);
  }

  // 2. Download document from storage
  const buffer = await downloadDocument(document.storage_path);

  // 3. Extract text
  const text = await extractTextFromDocument(buffer, document.content_type);

  // 4. Extract fields
  const fields = extractFieldsFromText(text);

  // 5. Check for duplicate document in the same realm
  const duplicateOfDocumentId = await checkForDuplicateDocument(document.realm_id, fields, documentId, buffer);

  // 6. If duplicate, return early with duplicate flag
  if (duplicateOfDocumentId) {
    // Create a no_match result for duplicate documents
    const matchResult: MatchResult = {
      documentId,
      transactionId: null,
      confidence: 0,
      matchSignals: {
        vendorMatch: false,
        amountMatch: false,
        dateMatch: false,
        documentNumberMatch: false,
      },
      status: 'no_match',
    };

    // Still store the extracted fields for reference
    await supabaseAdmin
      .from('inbox_documents')
      .update({
        extracted_vendor: fields.vendorName,
        extracted_date: fields.documentDate,
        extracted_amount: fields.totalAmount,
        extracted_document_number: fields.documentNumber,
        extracted_type: fields.documentType,
        match_status: 'duplicate',
        match_confidence: 0,
        matched_transaction_id: null,
        match_field_details: null,
        processed_at: new Date().toISOString(),
      })
      .eq('id', documentId);

    return {
      matchResult,
      extractedFields: fields,
      isDuplicate: true,
      duplicateOfDocumentId,
    };
  }

  // 7. Match against collection request transactions
  const matchResult = await matchDocumentToTransactions(
    documentId,
    fields,
    collectionRequestId,
    undefined,
    document.realm_id,
    new Set(),
    true
  );

  // 8. Store match result in database (extend inbox_documents or create new table)
  await supabaseAdmin
    .from('inbox_documents')
    .update({
      extracted_vendor: fields.vendorName,
      extracted_date: fields.documentDate,
      extracted_amount: fields.totalAmount,
      extracted_document_number: fields.documentNumber,
      extracted_type: fields.documentType,
      match_status: matchResult.status,
      match_confidence: matchResult.confidence,
      matched_transaction_id: matchResult.transactionId,
      match_field_details: matchResult.candidateDetails || null,
      processed_at: new Date().toISOString(),
    })
    .eq('id', documentId);

  // 9. Return both match result and extracted fields.
  // The caller is responsible for calling updateRegisterForDocument to update the evidence register.
  // This ensures a single update path through the register engine.
  return {
    matchResult,
    extractedFields: fields,
    isDuplicate: false,
    duplicateOfDocumentId: null,
  };
}

/**
 * Process all documents for a collection request
 */
export async function processCollectionRequestDocuments(
  collectionRequestId: string
): Promise<ProcessedDocumentResult[]> {
  // Get all documents for this realm that haven't been processed
  const { data: request } = await supabaseAdmin
    .from('collection_requests')
    .select('realm_id')
    .eq('id', collectionRequestId)
    .single();

  if (!request) {
    throw new Error(`Collection request not found: ${collectionRequestId}`);
  }

  const { data: documents, error } = await supabaseAdmin
    .from('inbox_documents')
    .select('*')
    .eq('realm_id', request.realm_id)
    .is('processed_at', null)
    .is('archived_at', null); // Only unprocessed, active inbox documents

  if (error) {
    throw new Error(`Failed to fetch documents: ${error.message}`);
  }

  const results: ProcessedDocumentResult[] = [];

  for (const doc of documents || []) {
    try {
      const result = await processInboxDocument(doc.id, collectionRequestId);
      results.push(result);
    } catch {
      console.error('Failed to process document');
      results.push({
        matchResult: {
          documentId: doc.id,
          transactionId: null,
          confidence: 0,
          matchSignals: { vendorMatch: false, amountMatch: false, dateMatch: false, documentNumberMatch: false },
          status: 'no_match',
        },
        extractedFields: {
          vendorName: null,
          documentDate: null,
          totalAmount: null,
          documentNumber: null,
          documentType: null,
          rawText: '',
        },
        isDuplicate: false,
        duplicateOfDocumentId: null,
      });
    }
  }

  return results;
}
