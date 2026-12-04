export interface MissingTransaction {
  txnId: string;
  txnType: string | null;
  docNumber: string | null;
  date: string | null;
  vendor: string | null;
  amount: number | null;
}

/** Adapt the canonical evidence register for the collection-request panel. */
export function readMissingTransactions(register: unknown, realmId: string): MissingTransaction[] {
  if (!Array.isArray(register)) throw new Error('The evidence register response was invalid');
  const entries: unknown[] = register;
  const transactions = new Map<string, MissingTransaction>();
  for (const entry of entries) {
    if (!entry || typeof entry !== 'object' || !('registerState' in entry) || entry.registerState !== 'MISSING' ||
        !('realmId' in entry) || entry.realmId !== realmId ||
        !('qboTxnId' in entry) || typeof entry.qboTxnId !== 'string' || !entry.qboTxnId.trim() ||
        transactions.has(entry.qboTxnId)) continue;
    const txnType = 'qboTxnType' in entry ? entry.qboTxnType : null;
    const docNumber = 'qboTxnDocNumber' in entry ? entry.qboTxnDocNumber : null;
    const date = 'qboTxnDate' in entry ? entry.qboTxnDate : null;
    const vendor = 'qboTxnVendor' in entry ? entry.qboTxnVendor : null;
    const amount = 'qboTxnAmount' in entry ? entry.qboTxnAmount : null;
    transactions.set(entry.qboTxnId, {
      txnId: entry.qboTxnId,
      txnType: typeof txnType === 'string' ? txnType : null,
      docNumber: typeof docNumber === 'string' ? docNumber : null,
      date: typeof date === 'string' ? date : null,
      vendor: typeof vendor === 'string' ? vendor : null,
      amount: typeof amount === 'number' && Number.isFinite(amount) ? amount : null,
    });
  }
  return [...transactions.values()];
}
