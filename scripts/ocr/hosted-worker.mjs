import { createServer } from 'node:http';
import { timingSafeEqual } from 'node:crypto';
import { createLocalOcrEngines } from '../../lib/local-ocr-engines.ts';

const key = process.env.ZEVIDT_OCR_SERVICE_KEY;
if (!key || !/^[a-f0-9]{64}$/i.test(key)) throw new Error('Missing OCR service key');
const expected = Buffer.from(`Bearer ${key}`);
const runtimeEnv = { ...process.env, ZEVIDT_OCR_SERVICE_URL: undefined, ZEVIDT_OCR_SERVICE_KEY: undefined };
const engines = new Map(createLocalOcrEngines({ env: runtimeEnv }).map(engine => [engine.name, engine]));
const maxBytes = 20 * 1024 * 1024;
const allowedTypes = new Set(['application/pdf', 'image/jpeg', 'image/png', 'image/webp', 'image/tiff', 'image/bmp']);
let busy = false;

function respond(response, status, body) {
  response.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
  response.end(JSON.stringify(body));
}

const server = createServer(async (request, response) => {
  if (request.method === 'GET' && request.url === '/healthz') {
    return respond(response, 200, { status: 'up', engines: [...engines.keys()] });
  }
  if (request.method !== 'POST' || request.url !== '/recognize') return respond(response, 404, { error: 'Not found' });
  const received = Buffer.from(request.headers.authorization ?? '');
  if (received.length !== expected.length || !timingSafeEqual(received, expected)) {
    return respond(response, 401, { error: 'Unauthorized' });
  }
  const engine = engines.get(request.headers['x-booktsall-ocr-engine']);
  const contentType = request.headers['content-type'];
  if (!engine || !allowedTypes.has(contentType)) return respond(response, 400, { error: 'Invalid recognition request' });
  const length = Number(request.headers['content-length']);
  if (!Number.isSafeInteger(length) || length < 1 || length > maxBytes) {
    return respond(response, 413, { error: 'Invalid input size' });
  }
  if (busy) {
    response.setHeader('Retry-After', '5');
    return respond(response, 503, { error: 'Worker busy' });
  }

  busy = true;
  try {
    const chunks = [];
    let used = 0;
    for await (const chunk of request) {
      used += chunk.length;
      if (used > length || used > maxBytes) return respond(response, 413, { error: 'Input too large' });
      chunks.push(chunk);
    }
    if (used !== length) return respond(response, 400, { error: 'Incomplete document' });
    const text = await engine.recognize({ buffer: Buffer.concat(chunks, used), contentType });
    return respond(response, 200, { text });
  } catch {
    return respond(response, 422, { error: 'Recognition failed' });
  } finally {
    busy = false;
  }
});
server.requestTimeout = 45_000;
server.listen(Number(process.env.PORT || '8788'), process.env.ZEVIDT_OCR_BIND_HOST || '127.0.0.1', () => {
  console.log('Booktsall OCR worker listening');
});
