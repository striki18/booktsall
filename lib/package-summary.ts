import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';

type Transaction = { txnId?: string | number | null; txnType?: string | null; date?: string | null; docNumber?: string | null; vendor?: string | null };
type RegisterRow = { qboTxnId?: string | number | null; txnType?: string | null; registerState?: string };

export type ClientEvidenceException = {
  transaction_type: string;
  transaction_id: string;
  explanation: string;
  expected_date: string | null;
};

export async function buildPackageSummary(input: {
  companyId: string; startDate: string; endDate: string; retrievedAt: string;
  transactions: Transaction[]; register: RegisterRow[]; failedDownloads: number;
  clientExceptions?: ClientEvidenceException[];
  clientExceptionsUnavailable?: boolean;
}) {
  const key = (type: string | null | undefined, id: string | number) => `${type?.toLowerCase().replace(/\s+/g, '') ?? ''}:${id}`;
  const clientExceptions = new Map((input.clientExceptions ?? []).map((entry) => [
    key(entry.transaction_type, entry.transaction_id), entry,
  ]));
  const states = new Map<string, Set<string>>();
  for (const entry of input.register) {
    if (entry.qboTxnId == null || !entry.registerState) continue;
    const identity = key(entry.txnType, entry.qboTxnId);
    const existing = states.get(identity) ?? new Set<string>();
    existing.add(entry.registerState);
    states.set(identity, existing);
  }
  const counts = { MATCHED: 0, MISSING: 0, REVIEW_REQUIRED: 0, WRONG_MATCHED: 0 };
  const exceptions: string[] = [];
  const seen = new Set<string>();
  for (const txn of input.transactions) {
    const identity = txn.txnId == null ? null : key(txn.txnType, txn.txnId);
    if (identity && seen.has(identity)) continue;
    if (identity) seen.add(identity);
    const flags = identity ? states.get(identity) : undefined;
    const state = flags?.has('WRONG_MATCHED') ? 'WRONG_MATCHED'
      : flags?.has('MATCHED') ? 'MATCHED'
      : flags?.has('REVIEW_REQUIRED') || !identity ? 'REVIEW_REQUIRED' : 'MISSING';
    counts[state]++;
    if (state !== 'MATCHED') {
      const label = [txn.date, txn.txnType, txn.docNumber, txn.vendor, txn.txnId == null ? 'ID unavailable' : `QBO ID ${txn.txnId}`]
        .filter(Boolean).join(' | ').replace(/[\r\n\t]/g, ' ');
      const clientException = identity ? clientExceptions.get(identity) : undefined;
      const explanation = clientException?.explanation.replace(/\s+/g, ' ').trim() || 'No shared explanation recorded';
      const expectedDate = clientException?.expected_date || 'Not provided';
      exceptions.push(`${state}  ${label}\n  Client explanation: ${explanation} | Expected date: ${expectedDate}`);
    }
  }
  const total = Object.values(counts).reduce((sum, count) => sum + count, 0);
  const coverage = total ? `${(100 * counts.MATCHED / total).toFixed(1)}%` : 'N/A';
  const pdf = await PDFDocument.create();
  const page = pdf.addPage([612, 792]);
  const regular = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  const ink = rgb(0.08, 0.12, 0.21);
  const blue = rgb(0.15, 0.29, 0.72);
  const line = (value: string, y: number, size = 12, emphasized = false) =>
    page.drawText(value, { x: 48, y, size, font: emphasized ? bold : regular, color: emphasized ? blue : ink });
  line('ZEVIDT / QUICKBOOKS EVIDENCE', 735, 11, true);
  line('Evidence package summary', 687, 30);
  line(`QuickBooks company ID: ${input.companyId.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64)}`, 641);
  line(`Report period: ${input.startDate} to ${input.endDate}`, 621);
  line(`QuickBooks transactions retrieved: ${input.retrievedAt}`, 601);
  page.drawRectangle({ x: 40, y: 407, width: 532, height: 165, color: rgb(0.94, 0.96, 0.99) });
  line(`${coverage} matched coverage`, 535, 23, true);
  line(`${counts.MATCHED} matched / ${total} transactions retrieved`, 505);
  line(`${counts.MISSING} missing    ${counts.REVIEW_REQUIRED} require review    ${counts.WRONG_MATCHED} wrongly linked`, 479);
  line(`${input.failedDownloads} evidence download failures. See the manifest for details.`, 445);
  line('What Zevidt checked', 365, 15, true);
  line('Zevidt collected and matched supporting evidence against the QuickBooks report.', 338);
  line('Coverage reflects transaction match status. Check the manifest for file availability.', 315);
  line('The package does not certify the accuracy of the books or give an audit opinion.', 292);
  line('Where to look next', 235, 15, true);
  line('Open missing_evidence_appendix.txt for transaction exceptions and the CSV', 209);
  line('register for document-level matches and review decisions.', 188);
  line('ZEVIDT  /  EVIDENCE SUMMARY', 57, 10, true);
  return {
    cover: Buffer.from(await pdf.save()),
    appendix: Buffer.from([
      'ZEVIDT | MISSING EVIDENCE AND TRANSACTION EXCEPTIONS',
      `Period: ${input.startDate} to ${input.endDate}`,
      '',
      input.clientExceptionsUnavailable
        ? 'Shared client explanations could not be loaded for this package.'
        : 'Only client replies explicitly shared for evidence packages are included.',
      'See evidence_register.csv for document-level reviews and the manifest for download failures.',
      '',
      ...(exceptions.length ? exceptions : ['No transaction-level exceptions recorded.']),
      '',
    ].join('\n'), 'utf8'),
  };
}
