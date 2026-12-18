/** Isolated CRM drawer test. All contacts and file APIs are fictional. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import {
  loadPlaywright, chromePath, startServer, FakeLeadsServer, fakeEnrich,
  stubApis, seed, f1Leads
} from './lib/crm-harness.mjs';

const chromium = await loadPlaywright();
const pdf = Buffer.from('%PDF-1.7\n% mock test document\n%%EOF\n');
const draft = { id: 'a'.repeat(64), title: 'Back yard', date: '2026-12-16',
  first_price: 585, full_price: null, filename: 'Back-yard.pdf' };

test('lead drawer keeps PDF versions, prices and uploads scoped to the open lead', {
  skip: !chromium && 'playwright-core unavailable', timeout: 90000
}, async t => {
  const server = await startServer();
  t.after(() => server.stop());
  const browser = await chromium.launch({ executablePath: chromePath() });
  t.after(() => browser.close());
  for (const width of [1280, 390]) {
    const context = await browser.newContext({
      viewport: { width, height: 844 }, isMobile: width < 600, hasTouch: width < 600,
      colorScheme: width < 600 ? 'dark' : 'light', serviceWorkers: 'block'
    });
    await context.route(url => !/^(localhost|127\.0\.0\.1)$/.test(url.hostname), r => r.abort());
    const calls = [], leads = new FakeLeadsServer(f1Leads());
    const [one, two] = leads.rows;
    const versions = [draft];
    const requests = [];
    let delayRead = null;
    let status = 200;
    await stubApis(context, { leads, enrich: fakeEnrich({ calls }), calls });
    await context.route('**/crm/api/academy-leads', async route => {
      const body = route.request().postDataJSON();
      if (!body.action.startsWith('estimate_files_')) return route.fallback();
      requests.push(body);
      if (status !== 200) return route.fulfill({ status, json: { error: 'denied' } });
      if (body.action === 'estimate_files_list') {
        return route.fulfill({ json: { ok: true, files: body.lead_id === one.uuid ? versions : [] } });
      }
      if (body.action === 'estimate_files_upload') {
        versions.unshift({ ...body, id: 'b'.repeat(64) });
        return route.fulfill({ json: { ok: true, file: versions[0], duplicate: false } });
      }
      if (body.action === 'estimate_files_read') {
        if (delayRead) await delayRead;
        return route.fulfill({ json: { ok: true, filename: 'Plan.pdf', pdf_base64: pdf.toString('base64') } });
      }
      return route.fulfill({ status: 400 });
    });
    await seed(context, { leads: leads.rows });
    const page = await context.newPage();
    page.setDefaultTimeout(6000);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.goto(server.base);
    await page.waitForFunction(() => window.FG?.ready && FG.leadById(1)?.uuid);
    const open = id => page.evaluate(id => openProfile(id), id);
    const section = page.locator('#pfEstimateFiles');
    const assertFits = async () => assert.ok(await section.evaluate(el =>
      el.scrollWidth <= el.clientWidth + 1 && el.getBoundingClientRect().right <= window.innerWidth + 1
    ), 'estimate panel fits ' + width);
    await open(1);
    await section.locator('.ef-price').filter({ hasText: 'Assessment only' }).waitFor();
    assert.equal(await page.locator('#pfExtActions [data-ext-action="estimate"]').count(), 1);
    assert.match(await section.innerText(), /\$585\.00/);
    await assertFits();
    await page.click('#efAdd');
    await page.setInputFiles('#efFile', { name: 'Plan.pdf', mimeType: 'application/pdf', buffer: pdf });
    await page.fill('#efTitle', '<em>Updated plan</em>');
    await page.fill('#efDate', '2026-12-17');
    await page.fill('#efFirst', '585');
    await page.fill('#efFull', '100');
    await assertFits();
    await section.getByText('Save PDF').click();
    await section.getByText('must include', { exact: false }).waitFor();
    assert.ok(!requests.some(x => x.action === 'estimate_files_upload'));
    await page.fill('#efFull', '4554.55');
    await section.getByText('Save PDF').click();
    await section.getByText('PDF saved.').waitFor();
    const [upload] = requests.filter(x => x.action === 'estimate_files_upload');
    assert.deepEqual(upload, {
      action: 'estimate_files_upload', lead_id: one.uuid, filename: 'Plan.pdf', title: '<em>Updated plan</em>',
      date: '2026-12-17', first_price: 585, full_price: 4554.55, pdf_base64: pdf.toString('base64')
    });
    assert.equal(await section.locator('em').count(), 0);
    assert.match(await section.innerText(), /Full total\s+\$4,554\.55/);
    await section.locator('summary').click();
    assert.equal(await section.locator('article').count(), 2);
    await assertFits();
    const [download] = await Promise.all([
      page.waitForEvent('download'), section.locator('article').first().getByText('Download').click()
    ]);
    assert.deepEqual(await readFile(await download.path()), pdf);
    assert.equal(requests.at(-1).id, 'b'.repeat(64));
    const [tab] = await Promise.all([
      page.waitForEvent('popup'), section.locator('article').first().getByText('Open PDF').click()
    ]);
    await tab.waitForURL(/^blob:/, { waitUntil: 'commit' });
    await tab.close();
    // A read still in flight when the drawer switches leads cannot open or save a stale PDF.
    const staleDownloads = [];
    page.on('download', file => staleDownloads.push(file.suggestedFilename()));
    let release;
    delayRead = new Promise(resolve => { release = resolve; });
    const [request] = await Promise.all([
      page.waitForRequest(r => r.postData()?.includes('estimate_files_read')),
      section.locator('article').last().getByText('Download').click()
    ]);
    assert.equal(request.postDataJSON().id, draft.id);
    await open(2);
    release();
    await section.getByText('No PDFs saved', { exact: false }).waitFor();
    assert.equal(await section.locator('article').count(), 0);
    assert.equal(requests.at(-1).lead_id, two.uuid);
    status = 401;
    await open(1);
    await section.getByText('Sign in again', { exact: false }).waitFor();
    assert.ok(await page.locator('#efAdd').isDisabled());
    status = 403;
    await page.click('#efRetry');
    await section.getByText('Only authorized FloGuard staff can access estimate PDFs.').waitFor();
    assert.ok(await page.locator('#efAdd').isDisabled());
    assert.ok(await page.locator('#efForm').isHidden());
    assert.equal(await section.locator('article').count(), 0);
    status = 200;
    await page.click('#efRetry');
    await section.getByText('<em>Updated plan</em>').waitFor();
    // A staff member can also lose permission after opening the profile.
    await page.click('#efAdd');
    status = 403;
    await section.locator('article').first().getByText('Download').click();
    await section.getByText('Only authorized FloGuard staff can access estimate PDFs.').waitFor();
    assert.ok(await page.locator('#efAdd').isDisabled());
    assert.ok(await page.locator('#efForm').isHidden());
    assert.equal(await section.locator('article').count(), 0);
    status = 200;
    const prepareForm = async () => {
      await open(1);
      await section.locator('article').first().waitFor();
      await page.click('#efAdd');
      await page.setInputFiles('#efFile', { name: 'Private.pdf', mimeType: 'application/pdf', buffer: pdf });
      assert.equal(await page.locator('#efFile').evaluate(input => input.files.length), 1);
    };
    const assertCleared = async () => {
      await page.locator('#profileDrawer.open').waitFor({ state: 'detached' });
      assert.equal(await section.locator('article').count(), 0);
      assert.equal(await page.locator('#efCount').textContent(), '');
      assert.equal(await page.locator('#efFile').evaluate(input => input.files.length), 0);
      assert.equal(await page.locator('#efTitle').inputValue(), '');
      assert.ok(await page.locator('#efAdd').isDisabled());
    };
    await page.evaluate(() => closeProfile());
    await prepareForm();
    await page.evaluate(() => document.querySelector('#logoutBtn').click());
    await assertCleared();
    await page.evaluate(() => {
      const user = { username: 'test-staff', role: 'admin' };
      setAuth({ token: 'smoke-token', user });
      showApp(user);
    });
    await assertCleared();
    const second = await context.newPage();
    await second.route('**/second-tab', r => r.fulfill({ contentType: 'text/html', body: '<title>Session</title>' }));
    await second.goto(server.base + 'second-tab');
    await prepareForm();
    delayRead = new Promise(resolve => { release = resolve; });
    await Promise.all([
      page.waitForRequest(r => r.postData()?.includes('estimate_files_read')),
      section.locator('article').first().getByText('Download').click()
    ]);
    await second.evaluate(() => localStorage.setItem('floguard_desk_auth_v1', JSON.stringify({ token: 'other-session' })));
    await assertCleared();
    release();
    await prepareForm();
    await second.evaluate(() => localStorage.removeItem('floguard_desk_auth_v1'));
    await assertCleared();
    await second.close();
    assert.deepEqual(staleDownloads, []);
    assert.deepEqual(errors, []);
    assert.ok(!calls.some(x => ['estimate_send', 'patch'].includes(x.action)));
    await context.close();
  }
});
