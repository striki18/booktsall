import { createClient } from '@supabase/supabase-js';

const origin = 'https://ozruxywdztetkpykmvmh.supabase.co';
const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (process.env.NEXT_PUBLIC_SUPABASE_URL?.replace(/\/$/, '') !== origin || !key) {
  console.error('Missing credentials for the Booktsall sandbox project.');
  process.exit(1);
}

const client = createClient(origin, key, { auth: { persistSession: false, autoRefreshToken: false } });
const { data, error } = await client.rpc('find_abandoned_direct_evidence_uploads');
if (error || !Array.isArray(data)) {
  console.error('Unable to find expired upload reservations.');
  process.exit(1);
}

const onlyId = process.argv[2];
if (onlyId && !/^[a-f0-9-]{36}$/i.test(onlyId)) throw new Error('Expected an upload reservation UUID');
const candidates = onlyId ? data.filter(item => item.id === onlyId) : data;
let completed = 0;
for (const reservation of candidates) {
  const path = typeof reservation.storage_path === 'string' ? reservation.storage_path : '';
  if (!/^(?:inbox\/[A-Za-z0-9_-]+\/|[0-9a-f-]+\/[0-9a-f-]+\/)[0-9a-f-]+\/document\.(?:pdf|jpe?g|png|webp)$/.test(path) ||
      path.split('/')[2] !== reservation.id) {
    process.exitCode = 1;
    continue;
  }
  const removed = await client.storage.from('evidence').remove([path]);
  if (removed.error) {
    process.exitCode = 1;
    continue;
  }
  const folder = path.slice(0, path.lastIndexOf('/'));
  const name = path.slice(folder.length + 1);
  const remaining = await client.storage.from('evidence').list(folder, { search: name });
  if (remaining.error || remaining.data?.some(object => object.name === name)) {
    process.exitCode = 1;
    continue;
  }
  const updated = await client.from('direct_evidence_uploads')
    .update({ cleanup_at: new Date().toISOString() }).eq('id', reservation.id).eq('storage_path', path);
  if (updated.error) {
    process.exitCode = 1;
    continue;
  }
  completed++;
}
console.log(`Expired upload reservations processed: ${completed}/${candidates.length}`);
