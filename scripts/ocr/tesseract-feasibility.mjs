import { registerHooks } from 'node:module';
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { execFileSync } from 'node:child_process';

const blockedClient = 'data:text/javascript,export const supabaseAdmin = new Proxy({}, {get(){throw Error("Database unavailable in benchmark")}})';
registerHooks({
  resolve(specifier, context, next) {
    if (specifier === './supabase-admin' && context.parentURL?.endsWith('/document-extraction.ts')) {
      return next(blockedClient, context);
    }
    if (context.parentURL?.endsWith('.ts') && /^\.\.?\//.test(specifier) && !/\.[a-z]+$/i.test(specifier)) {
      return next(specifier + '.ts', context);
    }
    return next(specifier, context);
  },
});
const { configureOcrEngines, extractTextFromDocument, extractFieldsFromText, matchDocumentToTransactions } =
  await import('../../lib/document-extraction.ts');
const { createLocalOcrEngines } = await import('../../lib/local-ocr-engines.ts');
const [directory, mode, destination, psm] = process.argv.slice(2);
if (!directory || !['full','tesseract','rapid','deskew'].includes(mode) || !destination) throw Error('Expected fixture directory, mode and output path');
const fixtures = JSON.parse(await readFile(path.join(directory, 'manifest.json'), 'utf8'));
const transactions = fixtures.filter(f => f.expected.vendorName !== null).map(f => ({
  txnId: f.id, txnType: f.transaction?.txnType ?? 'Bill', date: f.transaction?.documentDate ?? f.expected.documentDate,
  vendor: f.transaction?.vendor ?? f.expected.vendorName, amount: f.transaction?.amount ?? f.expected.totalAmount, docNumber: f.transaction?.documentNumber ?? f.expected.documentNumber,
}));
const order = mode === 'full' ? 'PaddleOCR,docTR,Tesseract' : 'Tesseract';
if (psm && (mode !== 'tesseract' || !['1', '6', '11'].includes(psm))) throw Error('Unsupported test PSM');
const experimental = mode === 'rapid' || mode === 'deskew';
const run = psm || experimental ? async (program, args) => {
  const isTesseract = path.basename(program).toLowerCase().replace(/\.exe$/, '') === 'tesseract';
  if (experimental && isTesseract) {
    const python = process.env.OCR_BENCHMARK_PYTHON;
    if (!python) throw Error('Missing benchmark Python interpreter');
    return execFileSync(python, ['scripts/ocr/compare-lightweight-engine.py', mode, args[0]], {
      encoding: 'utf8', timeout: 120_000, maxBuffer: 20 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'],
    });
  }
  return execFileSync(program, isTesseract ? [...args, '--psm', psm] : args, {
    encoding: 'utf8', windowsHide: true, timeout: 120_000, maxBuffer: 20 * 1024 * 1024,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
} : undefined;
let attempts = [];
configureOcrEngines(createLocalOcrEngines({ run, env: { ...process.env, ZEVIDT_OCR_ORDER: order } }).map(engine => ({
  name: mode === 'rapid' ? 'RapidOCR ONNX CPU' : engine.name,
  async recognize(input) {
    const attempt = { engine: mode === 'rapid' ? 'RapidOCR ONNX CPU' : engine.name, status: 'error' };
    attempts.push(attempt);
    try {
      const text = await engine.recognize(input);
      attempt.status = text.trim() ? 'text' : 'empty';
      return text;
    } catch (error) {
      throw error;
    }
  },
})));
const normalize = value => typeof value === 'string' ? value.toLowerCase().replace(/[^a-z0-9]/g, '') : value ?? null;
const rows = [];
const keys = ['vendorName','documentNumber','documentDate','totalAmount'];
for (const fixture of fixtures) {
  const extension = path.extname(fixture.filename);
  const mime = extension === '.pdf' ? 'application/pdf' : extension === '.jpg' ? 'image/jpeg' : 'image/png';
  const buffer = await readFile(path.join(directory, fixture.filename));
  attempts = [];
  const started = performance.now();
  let text = '';
  try { text = await extractTextFromDocument(buffer, mime); } catch { /* Blank or unreadable documents stay unresolved. */ }
  const fields = extractFieldsFromText(text);
  const match = await matchDocumentToTransactions(fixture.id, fields, undefined, transactions, 'synthetic');
  const autoEligible = match.status === 'matched';
  const expectedReview = fixture.requiresReview;
  const unsafeAutoEligible = autoEligible && (match.transactionId !== fixture.id || expectedReview);
  const extracted = Object.fromEntries(keys.map(key => [key, fields[key]]));
  const correct = keys.filter(k => normalize(extracted[k]) === normalize(fixture.expected[k]));
  const missing = keys.filter(k => fixture.expected[k] !== null && extracted[k] === null);
  const incorrect = keys.filter(k => !correct.includes(k) && !missing.includes(k));
  const reasons = [];
  if (missing.length) reasons.push('missing fields');
  if (incorrect.length) reasons.push('incorrect fields');
  if (unsafeAutoEligible) reasons.push('unsafe matching eligibility');
  if (!fixture.requiresReview && !autoEligible) reasons.push('expected match requires review');
  rows.push({ ...fixture, extracted, correct, missing, incorrect, engineAttempts: attempts,
    source: attempts.length ? 'ocr' : 'embedded', recognized: !!text.trim(), match: match.status,
    transactionId: match.transactionId, documentType: fields.documentType, review: !autoEligible, autoEligible, unsafeAutoEligible,
    milliseconds: Math.round(performance.now() - started), result: reasons.length ? 'FAIL' : 'PASS', reasons,
  });
}
const summarize = group => ({
  documents: group.length, correctFields: Object.fromEntries(keys.map(k => [k, group.filter(r => r.correct.includes(k)).length])),
  expectedFields: Object.fromEntries(keys.map(k => [k, group.filter(r => r.expected[k] !== null).length])),
  correctKnownFields: Object.fromEntries(keys.map(k => [k, group.filter(r => r.expected[k] !== null && r.correct.includes(k)).length])),
  recognized: group.filter(r => r.recognized).length, reviews: group.filter(r => r.review).length,
  unsafeAutoEligible: group.filter(r => r.unsafeAutoEligible).length,
  processingMs: group.reduce((sum, r) => sum + r.milliseconds, 0),
});
const categories = [...new Set(rows.map(r => r.category))];
const result = { mode, psm: psm ?? null, summary: summarize(rows), categories: Object.fromEntries(categories.map(c => [c, summarize(rows.filter(r => r.category === c))])), rows };
await writeFile(destination, JSON.stringify(result, null, 2));
console.log(JSON.stringify({ summary: result.summary, categories: result.categories }));
if (result.summary.unsafeAutoEligible > 0) process.exitCode = 1;
