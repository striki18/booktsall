import { registerHooks } from 'node:module';
import { setTimeout as delay } from 'node:timers/promises';

const workerRealm = process.env.INTUIT_REALM_ID;
const approvedRealms = (process.env.ZEVIDT_SANDBOX_WORKER_REALMS ?? '9341458707866620')
  .split(',').map((realm) => realm.trim());
if (
  process.env.NEXT_PUBLIC_SUPABASE_URL?.replace(/\/$/, '') !== 'https://ozruxywdztetkpykmvmh.supabase.co' ||
  (process.env.INTUIT_ENVIRONMENT ?? 'sandbox') !== 'sandbox' ||
  !approvedRealms.every((realm) => /^\d+$/.test(realm)) ||
  !approvedRealms.includes(workerRealm)
) throw new Error('Unexpected Booktsall sandbox target');

if (!/^[a-f0-9]{64}$/i.test(process.env.ZEVIDT_QBO_TOKEN_KEY ?? '')) {
  throw new Error('The evidence worker needs the same QBO token-protection key as the application');
}

registerHooks({
  resolve(specifier, context, next) {
    if (specifier.startsWith('@/lib/')) return next(new URL('../../lib/' + specifier.slice(6) + '.ts', import.meta.url).href, context);
    if (context.parentURL?.endsWith('.ts') && /^\.\.?\//.test(specifier) && !/\.[a-z]+$/i.test(specifier)) return next(specifier + '.ts', context);
    return next(specifier, context);
  },
});

const { supabaseAdmin } = await import('../../lib/supabase-admin.ts');
const { processInboxDocument } = await import('../../lib/document-extraction.ts');
const { updateRegisterForDocument } = await import('../../lib/qbo-evidence-register.ts');
const { recordProcessedEvidence } = await import('../../lib/qbo-evidence-ingestion.ts');

if (process.argv.includes('--check-config')) {
  console.log('Booktsall evidence-job runner loaded');
  process.exit(0);
}

let stopping = false;
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => { stopping = true; });

async function processJob(job) {
  if (job.realm_id !== workerRealm) throw new Error('Unexpected company scope');
  let lostLease = false;
  async function renew() {
    const { data, error } = await supabaseAdmin.rpc('renew_direct_inbox_processing_job', { p_lease: job.lease_id });
    lostLease ||= Boolean(error) || data !== true;
    if (lostLease) throw new Error('Job lease lost');
  }
  const heartbeat = setInterval(() => void renew().catch(() => { lostLease = true; }), 30_000);
  let succeeded = false;
  try {
    const { data: collection, error } = await supabaseAdmin.from('collection_requests')
      .select('id').eq('id', job.collection_request_id).eq('realm_id', job.realm_id).maybeSingle();
    if (error || !collection) throw new Error('Collection scope could not be verified');
    const extracted = await processInboxDocument(job.document_id, collection.id);
    await renew();
    await updateRegisterForDocument(job.document_id, job.realm_id, collection.id, extracted.matchResult,
      extracted.extractedFields, extracted.isDuplicate, extracted.duplicateOfDocumentId);
    await renew();
    const evidence = await recordProcessedEvidence({ realmId: job.realm_id, documentId: job.document_id, result: extracted, actorUserId: job.actor_user_id });
    succeeded = !evidence.error;
  } catch {
    console.error('Booktsall evidence job failed');
  } finally {
    clearInterval(heartbeat);
  }
  if (lostLease) return;
  const { data, error } = await supabaseAdmin.rpc('finish_direct_inbox_processing_job', {
    p_lease: job.lease_id, p_succeeded: succeeded,
  });
  if (error || data !== true) console.error('Booktsall evidence job outcome could not be confirmed');
}

const once = process.argv.includes('--once');
while (!stopping) {
  try {
    const { data, error } = await supabaseAdmin.rpc('claim_direct_inbox_processing_job', { p_realm: workerRealm });
    if (error) throw new Error('Job lookup failed');
    if (data?.length) await processJob(data[0]);
    else if (!once) await delay(5_000);
  } catch {
    console.error('Booktsall evidence queue unavailable');
    if (once) process.exitCode = 1;
    else await delay(15_000);
  }
  if (once) break;
}
