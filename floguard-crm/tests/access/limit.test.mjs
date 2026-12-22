/** Limited accounts must be refused by every full-CRM endpoint, before any lead or parcel read. */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

process.env.CRM_ACCESS_LIMIT = '';
delete process.env.CRM_FULL_ACCESS_USERNAMES;
process.env.ACADEMY_SESSION_SECRET = 'test-secret';
process.env.ACADEMY_SYNC_SECRET = 'sync-secret';
process.env.OPENAI_API_KEY = 'x';
process.env.SUPABASE_URL = 'http://supabase.test';
process.env.SUPABASE_SERVICE_ROLE_KEY = 'service';

const { createSessionToken, publicUser } = await import('../../server/lib/academy-db.js');
const access = await import('../../server/lib/access.js');

const USERS = ['hizzy', 'heath', 'hizzyd', 'tom'].map((u) => ({
  id: `id-${u}`, username: u, role: u === 'heath' || u === 'hizzy' ? 'admin' : 'rep', pin_hash: '',
}));
const token = (u) => createSessionToken(USERS.find((x) => x.username === u) || { id: `id-${u}`, username: u });

let touched = [];
const realFetch = globalThis.fetch;
before(() => {
  globalThis.fetch = async (url) => {
    const u = String(url);
    if (u.includes('users.json')) return new Response(JSON.stringify({ users: USERS }), { status: 200 });
    touched.push(u);
    return new Response('[]', { status: 200 });
  };
});
after(() => { globalThis.fetch = realFetch; });

let n = 1;
export async function call(file, body, headers = {}) {
  const { default: handler } = await import(`../../api/${file}.js`);
  let raw = '';
  const h = {};
  const res = { statusCode: 200, setHeader: (k, v) => { h[k] = v; }, end: (d) => { raw = d || ''; } };
  const ip = `10.0.${(n >> 8) & 255}.${n++ & 255}`; // a fresh caller each time, so rate limits stay out of it
  await handler({ method: 'POST', headers: { 'x-forwarded-for': ip, 'x-real-ip': ip, ...headers }, body, url: '/', socket: { remoteAddress: String(Math.random()) } }, res);
  return { status: res.statusCode, body: raw ? JSON.parse(raw) : null };
}

const LEAD_ID = '11111111-1111-4111-8111-111111111111';
const CALLS = [
  ...['list', 'push', 'bulk_upsert', 'replace', 'prune_placeholders', 'get', 'patch', 'delete', 'activity_add',
    'activity_list', 'task_add', 'task_done', 'tasks_due', 'funnel', 'estimate_list', 'estimate_get', 'jobs_list',
    'estimate_files_dashboard', 'estimate_files_list', 'nonsense'].map((action) => ['academy-leads', { action, id: LEAD_ID }]),
  ...['list', 'list_for_lead', 'append'].map((action) => ['academy-activity', { action, lead_key: 'x' }]),
  ...['list', 'append', 'approve', 'mark_sent'].map((action) => ['academy-drafts', { action, id: 'x' }]),
  ...['summary', 'users', 'user_detail', 'set_role', 'approve'].map((action) => ['academy-admin', { action }]),
  ...['viewport', 'top', 'storm', 'claims_layer', 'claims_events', 'parcel_geom', 'search', 'lead_scores']
    .map((action) => ['fsi-parcels', { action, q: 'smith', bbox: [-81.1, 29.1, -81, 29.2] }]),
  ...['record', 'list', 'readiness', 'field_report', 'field_report_list'].map((action) => ['lead-outcomes', { action }]),
  ...['capabilities', 'estimate', 'enrich'].map((action) => ['enrich-contacts', { action }]),
  ...['subscribe', 'test'].map((action) => ['push', { action }]),
  ...['list', 'download', 'pause', 'approve'].map((op) => ['leads', { action: 'preliminary', op, lead_id: LEAD_ID }]),
  ['academy-chat', { messages: [{ role: 'user', content: 'hi' }] }],
  ['academy-practice', { action: 'list' }],
];

test('limited accounts, an admin included, get 403 everywhere and nothing is read', async () => {
  for (const u of ['heath', 'hizzyd', 'tom', 'brand_new']) {
    for (const [file, body] of CALLS) {
      touched = [];
      const r = await call(file, body, { authorization: `Bearer ${token(u)}` });
      assert.equal(r.status, 403, `${u} ${file} ${body.action}/${body.op || ''} -> ${r.status}`);
      assert.equal(r.body.error, 'limited_access');
      assert.deepEqual(touched, [], `${file} ${body.action} read data for ${u}`);
    }
  }
});

test('every API file that checks a session also checks access', () => {
  const dir = new URL('../../api/', import.meta.url);
  for (const f of fs.readdirSync(dir)) {
    const src = fs.readFileSync(new URL(f, dir), 'utf8');
    if (f === 'academy-auth.js' || !/verifySessionToken\(/.test(src)) continue;
    assert.match(src, /hasFullAccess\(/, `${f} accepts a session without an access check`);
  }
});

test('the full account and machine callers pass the check', async () => {
  const r = await call('academy-practice', { action: 'list' }, { authorization: `Bearer ${token('hizzy')}` });
  assert.equal(r.status, 200);
  const s = await call('academy-activity', { action: 'list' }, { 'x-academy-sync-secret': 'sync-secret' });
  assert.equal(s.status, 200);
});

test('a full-access name cannot be claimed by signing up', async () => {
  const r = await call('academy-auth', { action: 'register', username: 'Hizzy', pin: '1234' });
  assert.equal(r.status, 409);
});

test('the setting: exact names, case-insensitive, and only "off" lifts it', () => {
  assert.equal(publicUser(USERS[0]).access, 'full');
  assert.equal(publicUser(USERS[1]).access, 'limited');
  assert.equal(access.usernameHasFullAccess('HIZZY'), true);
  assert.equal(access.usernameHasFullAccess('hizzyd'), false);
  assert.equal(access.usernameHasFullAccess(''), false);
  assert.equal(access.hasFullAccess(null), false);
  process.env.CRM_FULL_ACCESS_USERNAMES = 'hizzy, Someone';
  assert.equal(access.usernameHasFullAccess('someone'), true);
  delete process.env.CRM_FULL_ACCESS_USERNAMES;
  process.env.CRM_ACCESS_LIMIT = 'false';
  assert.equal(access.usernameHasFullAccess('tom'), false);
  process.env.CRM_ACCESS_LIMIT = 'off';
  assert.equal(access.usernameHasFullAccess('tom'), true);
  process.env.CRM_ACCESS_LIMIT = '';
});
