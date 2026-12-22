import { test, beforeEach, after } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import './helpers/env.js';
import { setup, seedLead, auth, ORG } from './helpers/setup.js';
import { makeReqRes } from '../leads/helpers/fake-supabase.js';

const fake = setup();
const { default: api } = await import('../../api/academy-leads.js');
const { createSessionToken } = await import('../../server/lib/academy-db.js');
const db = globalThis.fetch;
process.env.ACADEMY_STORAGE_BUCKET = 'floguard-academy';
process.env.ACADEMY_ADMIN_USERNAMES = 'allowlisted';
const bucket = process.env.ACADEMY_STORAGE_BUCKET;
const objects = new Map();
let lead, failIndex, publicBucket, storageCalls;

globalThis.fetch = async (input, init = {}) => {
  const path = new URL(input).pathname;
  if (!path.startsWith('/storage/')) return db(input, init);
  storageCalls++;
  if (path === '/storage/v1/bucket/' + bucket) return Response.json({ id: bucket, public: publicBucket });
  if (path === '/storage/v1/object/list/' + bucket) {
    const { prefix, limit, offset } = JSON.parse(init.body);
    const names = [...objects.keys()].filter(k => k.startsWith(prefix))
      .map(k => k.slice(prefix.length).split('/')[0]);
    const data = [...new Set(names)].sort().map(name => ({ name }));
    return Response.json(data.slice(offset, offset + limit));
  }
  assert.ok(path.startsWith('/storage/v1/object/' + bucket + '/'));
  const key = path.slice(('/storage/v1/object/' + bucket + '/').length);
  if (init.method === 'POST') {
    assert.equal(init.headers['x-upsert'], 'false');
    if (objects.has(key)) return new Response('Duplicate', { status: 409 });
    if (failIndex && key.endsWith('.json')) return new Response('secret storage failure', { status: 500 });
    objects.set(key, Buffer.from(init.body));
    return Response.json({});
  }
  return objects.has(key) ? new Response(objects.get(key)) :
    Response.json({ statusCode: '404', message: 'Object not found' }, { status: 400 });
};
after(() => fake.restore());
beforeEach(() => {
  objects.clear();
  fake.tables.leads.length = 0;
  fake.tables.desk_users = [{ id: 'test', username: 'test', role: 'admin', org_id: ORG }];
  lead = seedLead(fake);
  storageCalls = 0;
  publicBucket = failIndex = false;
});

function pdf(comment = 'quote') {
  let data = '%PDF-1.4\n% ' + comment + '\n';
  let xref = 'xref\n0 4\n0000000000 65535 f \n';
  ['<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources <<>> >>'].forEach((s, i) => {
    xref += String(data.length).padStart(10, '0') + ' 00000 n \n';
    data += (i + 1) + ' 0 obj\n' + s + '\nendobj\n';
  });
  return Buffer.from(data + xref + 'trailer\n<< /Size 4 /Root 1 0 R >>\nstartxref\n' + data.length + '\n%%EOF\n');
}

const upload = (over = {}) => auth(api, { action: 'estimate_files_upload', lead_id: lead.id,
  filename: 'FloGuard_Draft.pdf', date: '2026-12-16', title: 'Drainage plan', first_price: 585,
  full_price: 2300.25, pdf_base64: pdf().toString('base64'), ...over });
const list = (id = lead.id) => auth(api, { action: 'estimate_files_list', lead_id: id });
const read = (id, uid = lead.id) => auth(api, { action: 'estimate_files_read', lead_id: uid, id });

test('private save, display, read and retry never modify the lead, trigger actions or expose keys', async () => {
  const before = structuredClone(fake.tables);
  const r = await upload();
  const id = createHash('sha256').update(pdf()).digest('hex');
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.headers['cache-control'], 'no-store');
  assert.equal(r.body.duplicate, false);
  assert.deepEqual(r.body.file, { id, filename: 'FloGuard_Draft.pdf', date: '2026-12-16',
    title: 'Drainage plan', first_price: 585, full_price: 2300.25, created_at: r.body.file.created_at });
  assert.ok(objects.has('estimates/2026-12-16/' + lead.id + '/' + id.slice(0, 12) + '/FloGuard_Draft.pdf'));
  assert.ok(objects.has('estimate-index/' + lead.id + '/' + id + '.json'));
  const retry = await upload({ title: 'should not replace', first_price: 1, filename: 'new.pdf' });
  assert.deepEqual(retry.body, { ...r.body, duplicate: true });
  assert.equal(objects.size, 2);
  assert.deepEqual((await list()).body, { ok: true, files: [r.body.file] });
  assert.deepEqual((await read(id)).body, { ok: true, filename: 'FloGuard_Draft.pdf', pdf_base64: pdf().toString('base64') });
  assert.deepEqual(fake.tables, before);
});

test('two versions are independent, latest upload first, no full price on assessment', async () => {
  const first = (await upload({ full_price: null })).body.file;
  const second = (await upload({ pdf_base64: pdf('v2').toString('base64') })).body.file;
  assert.notEqual(first.id, second.id);
  const firstIndex = 'estimate-index/' + lead.id + '/' + first.id + '.json';
  first.created_at = '2024-01-01T00:00:00.000Z';
  objects.set(firstIndex, Buffer.from(JSON.stringify({ ...JSON.parse(objects.get(firstIndex)), created_at: first.created_at })));
  assert.deepEqual((await list()).body.files, [second, first]);
  assert.equal(first.full_price, null);
  assert.equal((await read(first.id)).body.pdf_base64, pdf().toString('base64'));
});

test('sessions and sync secret require active leads, exact UUID and correct organization', async () => {
  const body = { action: 'estimate_files_list', lead_id: lead.id };
  assert.equal((await auth(api, body, { secret: '' })).status, 401);
  const session = async org => {
    const token = createSessionToken({ id: 'test', username: 'test', org_id: org });
    const { req, res } = makeReqRes({ body, token });
    await api(req, res);
    return res;
  };
  assert.equal((await session('other')).statusCode, 403);
  assert.equal((await list('123')).status, 400);
  assert.equal((await list(seedLead(fake, { org_id: 'other' }).id)).status, 404);
  assert.equal((await list(seedLead(fake, { deleted_at: new Date().toISOString() }).id)).status, 404);
  assert.equal(storageCalls, 0);
  assert.equal((await session(ORG)).statusCode, 200);
});

test('re-checks current role and account identity on every private file request', async () => {
  const staff = fake.tables.desk_users[0];
  const token = createSessionToken(staff);
  const call = async (action, bearer = token) => {
    const { req, res } = makeReqRes({ body: { action, lead_id: lead.id, viaSecret: true, role: 'admin' }, token: bearer });
    await api(req, res);
    return res;
  };
  for (const change of [
    { role: 'rep' }, { username: 'renamed' }, { disabled: true }, { deleted_at: '2026-12-15' },
    { active: false }, { status: 'suspended' }, { id: 'replacement' },
  ]) {
    fake.tables.desk_users = [{ ...staff, ...change }];
    for (const action of ['estimate_files_upload', 'estimate_files_list', 'estimate_files_read', 'estimate_files_dashboard']) {
      const denied = await call(action);
      assert.equal(denied.statusCode, 403);
      assert.equal(denied.body.error, 'estimate_files_forbidden');
    }
  }
  fake.tables.desk_users = [];
  assert.equal((await call('estimate_files_list')).statusCode, 403);
  assert.equal(storageCalls, 0);
  for (const change of [{ role: 'owner' }, { role: 'admin', locked: true }, { role: 'rep', username: 'allowlisted' }]) {
    const approved = { ...staff, ...change };
    fake.tables.desk_users = [approved];
    assert.equal((await call('estimate_files_list', createSessionToken(approved))).statusCode, 200);
  }
});

test('the owner\'s named logins open estimate files whatever their role, and nobody else does', async () => {
  const staff = fake.tables.desk_users[0];
  const before = { names: process.env.CRM_FULL_ACCESS_USERNAMES, limit: process.env.CRM_ACCESS_LIMIT };
  const status = async change => {
    const user = { ...staff, role: 'rep', ...change };
    fake.tables.desk_users = [user];
    const { req, res } = makeReqRes({ body: { action: 'estimate_files_list', lead_id: lead.id }, token: createSessionToken(user) });
    await api(req, res);
    return res.statusCode;
  };
  try {
    process.env.CRM_FULL_ACCESS_USERNAMES = 'owner,Owner2';
    for (const limit of ['', 'off']) {
      process.env.CRM_ACCESS_LIMIT = limit;
      assert.equal(await status({ username: 'owner2' }), 200);
      assert.equal(await status({ username: 'owner2', disabled: true }), 403);
      assert.equal(await status({ username: 'someone' }), 403);
    }
  } finally {
    for (const [k, v] of [['CRM_FULL_ACCESS_USERNAMES', before.names], ['CRM_ACCESS_LIMIT', before.limit]]) {
      if (v === undefined) delete process.env[k]; else process.env[k] = v;
    }
  }
});

test('staff dashboard returns only linked, active leads and client prices in this desk', async () => {
  const body = { action: 'estimate_files_dashboard' };
  assert.equal((await auth(api, body, {secret: ''})).status, 401);
  assert.equal((await auth(api, {...body, offset: -1})).status, 400);
  assert.equal((await auth(api, {...body, offset: '0'})).status, 400);
  assert.deepEqual((await auth(api,body)).body.estimates, []);
  await upload();
  await upload({ pdf_base64: pdf('Revision').toString('base64') });
  const assessment = seedLead(fake, { name:'Second property' });
  await upload({ lead_id: assessment.id, full_price: null });
  seedLead(fake, { name:'Unquoted' });
  const removed = seedLead(fake), foreign = seedLead(fake);
  for (const l of [removed, foreign]) await upload({lead_id: l.id});
  fake.tables.leads.find(l => l.id === removed.id).deleted_at = new Date().toISOString();
  fake.tables.leads.find(l => l.id === foreign.id).org_id = 'foreign';
  const before = structuredClone(fake.tables);
  const token = createSessionToken(fake.tables.desk_users[0]);
  const { req, res } = makeReqRes({ body, token });
  await api(req, res);
  assert.equal(res.statusCode, 200);
  assert.equal(res.headers['cache-control'], 'no-store');
  assert.equal(res.body.next_offset, null);
  const hits = res.body.estimates;
  assert.equal(hits.length, 2);
  assert.deepEqual(hits.find(l => l.lead_id === lead.id).files, (await list()).body.files);
  assert.equal(hits.find(l => l.lead_id === assessment.id).files[0].full_price, null);
  assert.doesNotMatch(JSON.stringify(hits), /internal|notes|secret|storage|object|phone|email|base64|markup|floguard-academy/i);
  assert.deepEqual(fake.tables, before);
  publicBucket = true;
  assert.equal((await auth(api, body)).status, 503);
});

test('dashboard pages do not drop follow-up entries', async () => {
  for (let n=0; n<33; n++) {
    const id = seedLead(fake).id;
    const hash = 'a'.repeat(64);
    const data = { id:hash, filename:'Plan.pdf', date:'2026-12-16', title:'Plan', first_price:100,
      full_price:null, created_at:'2026-12-18T10:33:04-05:00', object:'estimates/2026-12-16/' + id + '/aaaaaaaaaaaa/Plan.pdf' };
    objects.set('estimate-index/' + id + '/' + hash + '.json', Buffer.from(JSON.stringify(data)));
  }
  const action = 'estimate_files_dashboard';
  const first = (await auth(api, {action})).body;
  assert.equal(first.next_offset, 32);
  const last = (await auth(api, {action, offset:first.next_offset})).body;
  assert.equal(last.next_offset, null);
  assert.equal(new Set(first.estimates.concat(last.estimates).map(l=>l.lead_id)).size, 33);
});

test('one lead cannot list or read another lead’s files, even with a valid hash or edited index', async () => {
  const other = seedLead(fake);
  const { id } = (await upload()).body.file;
  assert.deepEqual((await list(other.id)).body.files, []);
  assert.equal((await read(id, other.id)).status, 404);
  assert.equal((await read('../' + id)).status, 404);
  objects.set('estimate-index/' + other.id + '/' + id + '.json',
    objects.get('estimate-index/' + lead.id + '/' + id + '.json'));
  assert.equal((await read(id, other.id)).status, 503);
  const key = [...objects.keys()].find(k => k.endsWith('.pdf'));
  objects.set(key, pdf('corrupt'));
  assert.equal((await read(id)).status, 503);
});

test('public bucket or incomplete index fails closed and retry recovers original bytes', async () => {
  publicBucket = true;
  assert.equal((await upload()).status, 503);
  assert.equal(objects.size, 0);
  publicBucket = false;
  failIndex = true;
  const bad = await upload();
  assert.equal(bad.status, 503);
  assert.doesNotMatch(JSON.stringify(bad.body), /secret storage failure|estimate-index/);
  assert.deepEqual((await list()).body.files, []);
  failIndex = false;
  assert.equal((await upload()).status, 200);
  assert.equal(objects.size, 2);
});

test('rejects invalid PDF data, path input, invalid dates and invalid prices before writing', async () => {
  for (const fields of [
    { filename: '../request.pdf' }, { filename: 'bad.txt' }, { filename: 'D:\\test.pdf' }, { title: ' ' },
    { first_price: -1 }, { first_price: 1.001 }, { full_price: 200 }, { date: '2026-02-31' },
    { pdf_base64: 'garbage' }, { pdf_base64: Buffer.from('%PDF-1.4\n%%EOF').toString('base64') },
    { pdf_base64: pdf('/JavaScript').toString('base64') }, { pdf_base64: pdf().toString('base64') + '!' },
  ]) assert.equal((await upload(fields)).status, 400, JSON.stringify(fields));
  assert.equal((await upload({ pdf_base64: 'X'.repeat(4194305) })).status, 413);
  assert.equal(objects.size, 0);
});
