import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { loadPlaywright, chromePath, startServer, USER } from './lib/crm-harness.mjs';

const chromium = await loadPlaywright();
const pdf = Buffer.from('%PDF-1.7\n% Example test only\n%%EOF\n');
const id = createHash('sha256').update(pdf).digest('hex');
const sample = { id, title: 'Yard drainage plan', filename: 'Example.pdf', date: '2026-12-16',
  first_price: 585, full_price: 2300.75 };
const leads = [
  { lead_id:'a', name:'Taylor Smith', address:'21 Example Way', city:'Ormond Beach', zip:'32174',
    files:[sample, {...sample, id:'1'.repeat(64), title:'Earlier plan', first_price:400, date:'2026-12-14'}] },
  { lead_id:'b', name:'Jess Morgan', address:'55 Sample Street, Port Orange, FL 32127',
    files:[{...sample, title:'Site review', full_price:null}] },
  { lead_id:'c', name:'Sam Winters', address:'3 Demo Drive', city:'Daytona Beach', files:[{...sample, title:'Patio drainage plan'}] }
];

test('staff link returns after CRM sign-in, scopes documents, clears revoked sessions and fits mobile', {
  skip: !chromium && 'playwright-core unavailable', timeout: 120000
}, async t => {
  const srv = await startServer();
  t.after(() => srv.stop());
  const browser = await chromium.launch({executablePath:chromePath()});
  t.after(() => browser.close());
  for (const width of [1280,390]) {
    const ctx = await browser.newContext({ viewport:{width,height:870}, isMobile:width < 600,
      hasTouch:width < 600, serviceWorkers:'block', permissions:['clipboard-read','clipboard-write'] });
    const errors = [], calls = [];
    let status = 200;
    await ctx.route(url => !['localhost','127.0.0.1'].includes(url.hostname), route => route.abort());
    await ctx.route('**/crm/api/**', async route => {
      const rq = route.request();
      const req = rq.postDataJSON();
      if (rq.url().endsWith('academy-auth')) {
        return route.fulfill({json:{ok:true,token:'example-token',user:USER}});
      }
      if (!rq.url().endsWith('academy-leads')) return route.fulfill({ json:{} });
      calls.push(req);
      assert.equal(rq.headers().authorization,'Bearer example-token');
      if (status !== 200) return route.fulfill({status,json:{error:'denied'}});
      if (req.action === 'estimate_files_dashboard') return route.fulfill({json:{
        ok:true, estimates:req.offset ? leads.slice(1) : leads.slice(0,1),
        next_offset:req.offset ? null : 1
      }});
      if (req.action === 'estimate_files_read') return route.fulfill({json:{
        ok:true, pdf_base64:pdf.toString('base64'), filename:sample.filename
      }});
      return route.fulfill({status:400,json:{error:'unexpected'}});
    });
    const page = await ctx.newPage();
    page.setDefaultTimeout(20000);
    page.on('pageerror', err => errors.push(err.message));
    const path = srv.base + 'estimates/';
    await page.goto(path);
    await page.locator('#login').waitFor();
    assert.equal(calls.length,0);
    assert.equal(await page.locator('article').count(),0);
    await page.locator('#login').click();
    await page.waitForURL(srv.base + '?next=estimates', {waitUntil:'load'});
    await page.locator('#authUser').fill('example');
    await page.locator('#authPin').fill('123456');
    await page.locator('#authSubmit').click();
    await page.waitForURL(path).catch(async error => {
      console.error(width, page.url(), errors, await page.locator('body').innerText().then(t=>t.slice(0,400)));
      throw error;
    });
    await page.locator('#desk').waitFor();
    assert.equal(await page.locator('article').count(),3);
    assert.equal(await page.locator('#plansCount').textContent(),'2');
    assert.equal(await page.locator('#assessmentsCount').textContent(),'1');
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    if (process.env.DASHBOARD_TEST_SHOTS) await page.screenshot({path:process.env.DASHBOARD_TEST_SHOTS+'/dash-'+width+'.png',fullPage:true});
    await page.locator('[data-type=assessments]').click();
    assert.equal(await page.locator('article').count(),1);
    assert.equal(await page.locator('article h2').innerText(),'Jess Morgan');
    await page.locator('[data-type=all]').click();
    await page.locator('#search').fill('ormond');
    assert.equal(await page.locator('article h2').innerText(),'Taylor Smith');
    await page.locator('select').selectOption('1');
    assert.equal(await page.locator('.estimate').textContent(),'Earlier plan');
    await page.locator('select').selectOption('0');
    await page.locator('#copy').click();
    await page.getByText(/Link copied/).waitFor();
    assert.equal(await page.evaluate(()=>navigator.clipboard.readText()),path);
    const download = page.waitForEvent('download');
    await page.locator('.save').click();
    assert.equal((await download).suggestedFilename(),sample.filename);
    assert.deepEqual(calls.at(-1),{action:'estimate_files_read',lead_id:'a',id});
    const popup = ctx.waitForEvent('page');
    await page.locator('.open').click();
    const opened = await popup;
    await opened.waitForURL(/^blob:/,{waitUntil:'commit'});
    await opened.close();
    status = 403;
    await page.locator('.save').click();
    await page.getByText(/Only authorized FloGuard/).waitFor();
    assert.equal(await page.locator('article').count(),0);
    status = 401;
    await page.reload();
    await page.locator('#login').waitFor();
    assert.equal(await page.locator('article').count(),0);
    status = 200;
    await page.locator('#login').click();
    await page.waitForURL(path);
    await page.locator('#desk').waitFor();
    const other = await ctx.newPage();
    await other.goto(path);
    await other.evaluate(()=>localStorage.removeItem('floguard_desk_auth_v1'));
    await page.locator('#login').waitFor();
    assert.equal(await page.locator('article').count(),0);
    assert.deepEqual(calls.map(c=>c.action).filter(a=>!['estimate_files_dashboard','estimate_files_read'].includes(a)),[]);
    assert.deepEqual(errors,[]);
    await ctx.close();
  }
});
