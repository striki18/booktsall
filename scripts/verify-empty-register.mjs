import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import AdmZip from 'adm-zip';
import { packageVerificationKey, signPackageSeal } from '../lib/package-verification.ts';
import { chromium } from 'playwright';

const origin = new URL(process.env.BOOKTSALL_BROWSER_ORIGIN ?? 'http://127.0.0.1:3023');
if (origin.hostname !== '127.0.0.1') throw new Error('Use an isolated localhost build.');

const browser = await chromium.launch(process.env.CI ? {} : { channel: 'chrome' });
try {
  const signedOut = await browser.newContext();
  try {
    const oauth = await signedOut.request.get(new URL('/api/auth/intuit', origin).href, { maxRedirects: 0 });
    assert.equal(oauth.status(), 401);
    const unavailablePackage = new URL('/api/download', origin);
    unavailablePackage.searchParams.set('packageId', '00000000-0000-4000-8000-000000000001');
    const download = await signedOut.request.get(unavailablePackage.href, { maxRedirects: 0 });
    assert.equal(download.status(), 401);
    const crossOrigin = await signedOut.request.post(new URL('/api/quickbooks/companies', origin).href, {
      headers: { Origin: 'https://foreign.example.test' },
      data: {},
    });
    assert.equal(crossOrigin.status(), 403);
    assert.deepEqual(await crossOrigin.json(), { error: 'Cross-origin request rejected' });
    console.log('Browser HTTP PASS: signed-out OAuth and package download, and cross-origin company switch, were denied.');
  } finally {
    await signedOut.close();
  }

  for (const status of [200, 503]) {
    const page = await browser.newPage();
    const requests = [];
    const pageErrors = [];
    const consoleErrors = [];
    page.on('pageerror', error => pageErrors.push(error.name));
    page.on('console', message => {
      if (message.type() === 'error') consoleErrors.push(message.text().match(/\b\d{3}\b/)?.[0] ?? 'error');
    });

    await page.route('**/*', async route => {
      const request = route.request();
      const url = new URL(request.url());
      if (url.origin !== origin.origin) return route.abort();
      if (!url.pathname.startsWith('/api/')) return route.continue();

      switch (url.pathname) {
        case '/api/evidence/qbo-register':
          requests.push({ method: request.method(), path: url.pathname + url.search, status });
          await new Promise(resolve => setTimeout(resolve, 150));
          return route.fulfill({ status, json: status === 200 ? [] : { error: 'Register fixture unavailable' } });
        case '/api/auth/intuit/token':
          return route.fulfill({ json: { realm_id: 'fixture-company' } });
        case '/api/quickbooks/companyInfo':
          return route.fulfill({ json: { CompanyInfo: { CompanyName: 'Fixture Company' } } });
        case '/api/quickbooks/companies':
          return route.fulfill({ json: { companies: [] } });
        case '/api/quickbooks/transactions':
          return route.fulfill({ json: { transactions: [] } });
        default:
          return route.fulfill({ json: [] });
      }
    });

    await page.goto(new URL('/quickbooks?section=evidence', origin).href);
    const refresh = page.getByRole('button', { name: 'Load register' });
    const expected = page.getByText(
      status === 200 ? 'Choose a date range and load the register.' : 'Register fixture unavailable',
      { exact: true },
    );
    await expected.waitFor();
    await page.waitForTimeout(1200); // Give an erroneous automatic retry time to surface.
    assert.equal(requests.length, 1, 'Initial load must settle without a repeated request.');

    await refresh.click();
    await expected.waitFor();
    await page.waitForTimeout(700);
    assert.equal(requests.length, 2, 'Manual refresh must make exactly one additional request.');
    assert.deepEqual(pageErrors, []);
    console.log(JSON.stringify({ requests, pageErrors, consoleErrors }));
    await page.close();
  }

  const key = packageVerificationKey();
  assert.ok(key, 'Use the same ephemeral verifier key for this script and the local application.');
  const archive = new AdmZip();
  archive.addFile('fixture.txt', Buffer.from('Booktsall synthetic package'));
  const original = archive.toBuffer();
  const modified = Buffer.from(original);
  modified[10] ^= 1;
  const seal = signPackageSeal({
    sha256: createHash('sha256').update(original).digest('hex'),
    createdAt: new Date().toISOString(),
    version: 1,
  }, key);

  const verification = await browser.newPage();
  const externalRequests = [];
  await verification.route('**/*', route => {
    if (new URL(route.request().url()).origin === origin.origin) return route.continue();
    externalRequests.push('external-request');
    return route.abort();
  });
  const response = await verification.goto(new URL('/verify-package/' + seal, origin).href);
  assert.equal(response?.status(), 200);
  assert.match(response.headers()['content-security-policy'] ?? '', /object-src 'none'/);
  assert.match(response.headers()['content-security-policy-report-only'] ?? '', /script-src 'self'/);
  const file = verification.locator('#zip-check');
  await file.setInputFiles({ name: 'fixture.zip', mimeType: 'application/zip', buffer: original });
  await verification.getByText('Verified. This is the exact ZIP sealed by Zevidt.', { exact: true }).waitFor();
  await file.setInputFiles({ name: 'modified.zip', mimeType: 'application/zip', buffer: modified });
  await verification.getByText('This file differs from the ZIP sealed by Zevidt.', { exact: true }).waitFor();
  assert.deepEqual(externalRequests, []);
  await verification.close();
  console.log('Browser PASS: the original ZIP verified and the one-byte modification failed.');
} finally {
  await browser.close();
}
