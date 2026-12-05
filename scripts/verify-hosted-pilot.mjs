import { readFile } from 'node:fs/promises';
import { chromium } from 'playwright';

const fixture = process.argv.includes('--isolated-smoke');
const origin = new URL(process.env.BOOKTSALL_ACCEPTANCE_ORIGIN ?? 'http://127.0.0.1:3023');
if (origin.username || origin.password || origin.pathname !== '/' || origin.search || origin.hash ||
    (fixture ? origin.hostname !== '127.0.0.1' : origin.protocol !== 'https:')) {
  throw new Error('Use an explicit HTTPS sandbox origin or an isolated loopback smoke test.');
}

const acceptUrl = (path) => new URL(path, origin).href;
const absentId = '00000000-0000-4000-8000-000000000001';
class MissingAcceptanceFixture extends Error {}
class UnexpectedHttpStatus extends Error {
  constructor(status) { super("Unexpected HTTP status"); this.status = status; }
}
const results = [];
const required = (name) => {
  if (!process.env[name]) throw new MissingAcceptanceFixture(name);
  return process.env[name];
};

async function test(name, action) {
  try {
    const evidence = await action();
    results.push({ name, status: 'PASS', ...evidence });
  } catch (error) {
    if (error instanceof MissingAcceptanceFixture) results.push({ name, status: 'BLOCKED', input: error.message });
    else results.push({ name, status: 'FAIL', ...(error instanceof UnexpectedHttpStatus ? { http: error.status } : {}) });
  }
}

function expectStatus(response, allowed) {
  if (!allowed.includes(response.status())) throw new UnexpectedHttpStatus(response.status());
  return response.status();
}

async function checkedGet(request, path, allowed = [200]) {
  const response = await request.get(acceptUrl(path), { maxRedirects: 0, timeout: 20_000 });
  expectStatus(response, allowed);
  return response;
}

function valueMatches(value, pattern) {
  if (!pattern.test(value)) throw new Error('Invalid fixture configuration');
  return value;
}

const browser = await chromium.launch(process.env.CI ? {} : { channel: 'chrome' });
try {
  const guest = await browser.newContext();
  await test('Login renders in a signed-out browser', async () => {
    const page = await guest.newPage();
    try {
      const response = await page.goto(acceptUrl('/login'), { timeout: 20_000 });
      if (!response || new URL(page.url()).origin !== origin.origin) throw new Error('Login navigation failed');
      return { http: expectStatus(response, [200]) };
    } finally {
      await page.close();
    }
  });
  await test('Signed-out audit packages asks for sign-in', async () => {
    const page = await guest.newPage();
    try {
      const response = await page.goto(acceptUrl('/audit-packages'), { timeout: 20_000 });
      if (!response) throw new Error('Audit workspace did not respond');
      await page.getByText('Sign in to view your audit checklists.', { exact: true }).waitFor({ timeout: 15_000 });
      return { http: expectStatus(response, [200]) };
    } finally {
      await page.close();
    }
  });
  await test('Invitation link requires explicit browser confirmation', async () => {
    const page = await guest.newPage();
    try {
      const response = await page.goto(acceptUrl('/join?token_hash=acceptance-fixture-invite'), { timeout: 20_000 });
      if (!response) throw new Error('Invitation page did not respond');
      await page.getByRole('button', { name: 'Accept invitation' }).waitFor({ timeout: 15_000 });
      const invalid = await guest.request.post(acceptUrl('/api/auth/invite'), {
        form: { token_hash: 'short', password: 'fixture-password' }, maxRedirects: 0, timeout: 20_000,
      });
      if (!invalid.headers().location?.endsWith('/join?error=invalid')) throw new Error('Invalid invitation was not denied');
      return { http: [expectStatus(response, [200]), expectStatus(invalid, [303])] };
    } finally {
      await page.close();
    }
  });
  await test('Signed-out protected paths reject unauthenticated access', async () => {
    const paths = [
      '/api/auth/intuit', '/api/quickbooks/companies', '/api/evidence/qbo-register',
      '/api/firm/usage?from=2026-02-01&until=2026-03-01',
      '/api/evidence/plan?format=csv&engagement_id=' + absentId,
      '/api/evidence/document/' + absentId, '/api/evidence/package/' + absentId + '/download',
    ];
    return { http: await Promise.all(paths.map(async (path) => (await checkedGet(guest.request, path, [401])).status())) };
  });
  await test('Cross-origin company switch is rejected', async () => {
    const response = await guest.request.post(acceptUrl('/api/quickbooks/companies'), {
      headers: { Origin: 'https://acceptance-foreign.invalid' }, data: {}, maxRedirects: 0, timeout: 20_000,
    });
    return { http: expectStatus(response, [403]) };
  });

  if (!fixture) {
    const restrictedRealm = valueMatches(required('BOOKTSALL_ACCEPTANCE_OWN_REALM'), /^\d+$/);
    const foreignRealm = valueMatches(required('BOOKTSALL_ACCEPTANCE_FOREIGN_REALM'), /^\d+$/);
    if (restrictedRealm === foreignRealm) throw new Error('Acceptance requires two distinct realms');
    const session = await browser.newContext({ storageState: required('BOOKTSALL_ACCEPTANCE_STATE') });

    await test('Restricted session can load its company after reload', async () => {
      const page = await session.newPage();
      try {
        await page.goto(acceptUrl('/quickbooks'), { timeout: 20_000 });
        const before = await checkedGet(page.request, '/api/quickbooks/companies');
        await page.reload({ timeout: 20_000 });
        const after = await checkedGet(page.request, '/api/quickbooks/companies');
        for (const response of [before, after]) {
          const body = await response.json();
          if (body.activeRealmId !== restrictedRealm || !Array.isArray(body.companies) ||
              !body.companies.some(company => company.realm_id === restrictedRealm) ||
              body.companies.some(company => company.realm_id === foreignRealm)) throw new Error('Unexpected company membership');
        }
        return { http: [before.status(), after.status()] };
      } finally {
        await page.close();
      }
    });
    await test('Restricted account sees its register and cannot forge a realm', async () => {
      const own = await checkedGet(session.request, '/api/evidence/qbo-register?realmId=' + restrictedRealm);
      const foreign = await checkedGet(session.request, '/api/evidence/qbo-register?realmId=' + foreignRealm, [403]);
      const rows = await own.json();
      if (!Array.isArray(rows) || !rows.length) throw new Error('Seed the authorized register fixture first');
      return { http: [own.status(), foreign.status()], registerRows: rows.length };
    });
    await test('Foreign fixture document and package are unreadable', async () => {
      const uuid = /^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/i;
      const doc = valueMatches(required('BOOKTSALL_ACCEPTANCE_FOREIGN_DOCUMENT_ID'), uuid);
      const pkg = valueMatches(required('BOOKTSALL_ACCEPTANCE_FOREIGN_PACKAGE_ID'), uuid);
      const owner = await browser.newContext({ storageState: required('BOOKTSALL_ACCEPTANCE_FOREIGN_STATE') });
      try {
        const accounts = await checkedGet(owner.request, '/api/quickbooks/companies');
        if ((await accounts.json()).activeRealmId !== foreignRealm) throw new Error('Incorrect owner fixture realm');
        const documentPath = '/api/evidence/document/' + doc;
        const packagePath = '/api/evidence/package/' + pkg + '/download';
        const ownedDocument = await checkedGet(owner.request, documentPath);
        const ownedPackage = await checkedGet(owner.request, packagePath);
        const document = await checkedGet(session.request, documentPath, [403, 404]);
        const packageFile = await checkedGet(session.request, packagePath, [403, 404]);
        return { http: [ownedDocument.status(), ownedPackage.status(), document.status(), packageFile.status()] };
      } finally {
        await owner.close();
      }
    });
    await test('Client inbox works in a signed-out session', async () => {
      const token = valueMatches(required('BOOKTSALL_ACCEPTANCE_INBOX_TOKEN'), /^[a-z\d_-]{20,256}$/i);
      const valid = await checkedGet(guest.request, '/api/inbox/' + token);
      const unknown = await checkedGet(guest.request, '/api/inbox/' + absentId, [404]);
      const body = await valid.json();
      if (body.inbox?.available !== true || !valid.headers()['cache-control']?.includes('no-store')) {
        throw new Error('Unexpected public inbox response');
      }
      return { http: [valid.status(), unknown.status()] };
    });
    await test('Public verifier accepts the downloaded ZIP and rejects a changed copy', async () => {
      const seal = valueMatches(required('BOOKTSALL_ACCEPTANCE_PACKAGE_SEAL'), /^[a-z\d_.-]{20,2048}$/i);
      const original = await readFile(required('BOOKTSALL_ACCEPTANCE_ZIP'));
      if (original.length < 4) throw new Error('Empty fixture ZIP');
      const changed = Buffer.from(original);
      changed[Math.floor(changed.length / 2)] ^= 1;
      const page = await guest.newPage();
      try {
        await page.route('**/*', route => new URL(route.request().url()).origin === origin.origin ? route.continue() : route.abort());
        const response = await page.goto(acceptUrl('/verify-package/' + seal), { timeout: 20_000 });
        if (!response) throw new Error('Verifier did not respond');
        const http = expectStatus(response, [200]);
        const input = page.locator('#zip-check');
        await input.setInputFiles({ name: 'original.zip', mimeType: 'application/zip', buffer: original });
        await page.getByText('Verified. This is the exact ZIP sealed by Zevidt.', { exact: true }).waitFor({ timeout: 15_000 });
        await input.setInputFiles({ name: 'changed.zip', mimeType: 'application/zip', buffer: changed });
        await page.getByText('This file differs from the ZIP sealed by Zevidt.', { exact: true }).waitFor({ timeout: 15_000 });
        return { http, tamperingRejected: true };
      } finally {
        await page.close();
      }
    });
    await session.close();
  }
  await guest.close();
} catch (error) {
  const name = 'Hosted acceptance configuration and session';
  if (error instanceof MissingAcceptanceFixture) results.push({ name, status: 'BLOCKED', input: error.message });
  else results.push({ name, status: 'FAIL' });
} finally {
  await browser.close();
  process.stdout.write(JSON.stringify({ scope: fixture ? 'isolated smoke' : 'hosted read-only', results }, null, 2) + '\n');
  if (results.some(result => result.status !== 'PASS')) process.exitCode = 1;
}
