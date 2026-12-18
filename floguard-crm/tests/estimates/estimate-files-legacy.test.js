import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import './helpers/env.js';
import { setup, seedLead, auth, ORG } from './helpers/setup.js';
import { makeReqRes } from '../leads/helpers/fake-supabase.js';

const fake = setup();
const { default: api } = await import('../../api/academy-leads.js');
const { createSessionToken } = await import('../../server/lib/academy-db.js');
after(() => fake.restore());

test('shared desk without an organizations table allows null-org leads only', async () => {
  const legacy = seedLead(fake, { org_id: null });
  const foreign = seedLead(fake, { org_id: ORG });
  const db = globalThis.fetch;
  globalThis.fetch = async (input, init) => {
    const path = new URL(input).pathname;
    if (path === '/rest/v1/organizations') return new Response('not configured', { status: 404 });
    if (path.startsWith('/storage/v1/bucket/')) return Response.json({ id: path.split('/').at(-1), public: false });
    if (path.startsWith('/storage/v1/object/list/')) return Response.json([]);
    return db(input, init);
  };
  const list = lead => auth(api, { action: 'estimate_files_list', lead_id: lead.id });
  assert.deepEqual((await list(legacy)).body, { ok: true, files: [] });
  assert.equal((await list(foreign)).status, 404);
  const staff = { id: 'saved-user', username: 'example-admin', role: 'admin' };
  const token = createSessionToken(staff);
  for (const [users, status] of [
    [[staff], 200], [[{ ...staff, role: 'rep' }], 403], [[{ ...staff, disabled: true }], 403], [[], 403],
  ]) {
    fake.storage.set((process.env.ACADEMY_STORAGE_BUCKET || 'floguard-academy') + '/users.json', JSON.stringify({ users }));
    const { req, res } = makeReqRes({ body: { action: 'estimate_files_list', lead_id: legacy.id }, token });
    await api(req, res);
    assert.equal(res.statusCode, status, JSON.stringify(res.body));
  }
});
