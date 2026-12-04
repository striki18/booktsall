import assert from 'node:assert/strict';
import { chromium } from 'playwright';

const origin = new URL(process.env.BOOKTSALL_BROWSER_ORIGIN ?? 'http://127.0.0.1:3023');
if (origin.hostname !== '127.0.0.1') throw new Error('Use an isolated localhost build.');

const browser = await chromium.launch({ channel: 'chrome' });
try {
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
} finally {
  await browser.close();
}
