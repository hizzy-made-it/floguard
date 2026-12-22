/** The limited view: only a coded lead, its scope, an estimate total and an area may leave the server. */
import { test, before, beforeEach, after } from 'node:test';
import assert from 'node:assert/strict';

Object.assign(process.env, {
  CRM_ACCESS_LIMIT: '', ACADEMY_SESSION_SECRET: 'test-secret', LEADS_BACKEND: 'postgres', ACADEMY_BACKEND: 'postgres',
  SUPABASE_URL: 'http://supabase.test', SUPABASE_SERVICE_ROLE_KEY: 'service',
});
delete process.env.CRM_FULL_ACCESS_USERNAMES;

const { createSessionToken } = await import('../../server/lib/academy-db.js');
const { _resetLimitedView, areaOf, estimateOf, formScope, kindOf, leadCode, safeScope } = await import('../../server/lib/limited-view.js');

const ID = (n) => `${String(n).repeat(8)}-1111-4111-8111-111111111111`;
const SECRET = ['Pat Example', '386-555-0100', 'pat@example.com', '12 Hidden Ln', 'Secretville', '29.111111', 'PDF for Pat'];
const LEADS = [
  { id: ID(1), city: 'PORT ORANGE', source: 'Website', list: 'SumpPump', lists: ['SumpPump'], preliminary_total: 90000, name: SECRET[0], phone: SECRET[1], email: SECRET[2], address: SECRET[3], lat: 29.111111 },
  { id: ID(2), city: 'Secretville', source: 'Phone', list: 'Pat Example', lists: null, preliminary_total: '420000', form_scope: 'Property: Single-family home • Issues: Flooded yard / standing water, Pat Example • Areas: Backyard, 12 Hidden Ln • Duration: A few hours • Frequency: Only in heavy storms • Extent: A section of the yard • Photos: 3 • Message: Call Pat Example at 386-555-0100 • Issues: Soil erosion' },
  { id: ID(3), city: '', source: 'Website', list: 'FrenchDrain', lists: [], preliminary_total: null },
  { id: ID(4), city: 'Port Orange', source: 'FSI map', list: 'FrenchDrain', name: 'Owner Name', address: '9 Parcel Way' },
];
const FILE = 'a'.repeat(64);
const GEO = { type: 'Polygon', coordinates: [[[-81, 29], [-81, 29.1], [-80.9, 29.1], [-81, 29]]] };

const realFetch = globalThis.fetch;
let failLeads = false;
before(() => {
  globalThis.fetch = async (url, opts = {}) => {
    const u = String(url);
    const send = (v, status = 200) => new Response(JSON.stringify(v), { status });
    if (u.includes('/rest/v1/leads?')) return failLeads ? send({ message: SECRET.join() }, 500) : send(LEADS);
    if (u.includes('/rest/v1/lead_estimates?')) return send([]);
    if (u.includes('/rest/v1/lead_scopes?')) return send([
      { lead_id: ID(1), scope: 'Water in the garage. Bury 85 ft of pipe.' },
      { lead_id: ID(3), scope: 'Call Pat at 386-555-0100' },
    ]);
    if (u.includes('/rest/v1/nfip_claim_block_group?')) return send([{ heat: 0.5, geom_geojson: GEO }]);
    if (u.includes('/object/list/')) {
      const { prefix } = JSON.parse(opts.body);
      return send(prefix === 'estimate-index/' ? [{ name: ID(1) }] : [{ name: `${FILE}.json` }]);
    }
    if (u.includes('/estimate-index/')) return send({ id: FILE, title: SECRET[6], filename: 'Pat.pdf', object: `estimates/2026-12-01/${ID(1)}/${FILE.slice(0, 12)}/Pat.pdf`, size: 5, created_at: '2026-12-01T00:00:00Z', date: '2026-12-01', first_price: 1500, full_price: 3200 });
    return send([]);
  };
});
beforeEach(() => { failLeads = false; _resetLimitedView(); });
after(() => { globalThis.fetch = realFetch; });

async function view(username) {
  const { default: handler } = await import('../../api/academy-leads.js');
  let raw = '';
  const res = { statusCode: 200, setHeader() {}, end: (d) => { raw = d || ''; } };
  const auth = username ? { authorization: `Bearer ${createSessionToken({ id: `id-${username}`, username })}` } : {};
  const ip = `10.9.0.${Math.ceil(Math.random() * 250)}`;
  await handler({ method: 'POST', headers: { 'x-forwarded-for': ip, 'x-real-ip': ip, ...auth }, body: { action: 'limited_view' }, url: '/', socket: {} }, res);
  return { status: res.statusCode, raw, body: JSON.parse(raw) };
}

test('sends a coded lead, its scope, an estimate total and an area, and nothing else', async () => {
  const { status, raw, body } = await view('tom');
  assert.equal(status, 200, raw);
  assert.deepEqual(body, {
    ok: true,
    leads: [
      { lead: leadCode(ID(1)), kind: 'Sump pump', scope: 'Water in the garage. Bury 85 ft of pipe.', estimate: { total: 3200, visit_only: false }, area: 'Port Orange' },
      { lead: leadCode(ID(2)), kind: 'Drainage', scope: 'Standing water in the yard. Where: backyard. A section of the yard. Stays a few hours, in heavy storms.', estimate: { total: 4200, visit_only: false }, area: 'Other area' },
      { lead: leadCode(ID(3)), kind: 'French drain', scope: null, estimate: null, area: 'Area not given' },
    ],
    areas: [
      { area: 'Port Orange', leads: 1, center: [-81, 29.118] },
      { area: 'Other area', leads: 1, center: null },
      { area: 'Area not given', leads: 1, center: null },
    ],
    neighborhoods: [{ heat: 0.5, geometry: GEO }],
  });
  for (const s of [...SECRET, 'Owner Name', 'Parcel Way', ...LEADS.map((l) => l.id), FILE]) assert.ok(!raw.includes(s), `leaked ${s}`);
});

test('needs a sign-in, and an error says nothing about the data', async () => {
  assert.equal((await view(null)).status, 401);
  failLeads = true;
  const r = await view('tom');
  assert.equal(r.status, 503);
  assert.deepEqual(r.body, { error: 'limited_view_unavailable' });
});

test('area, kind and estimate fall back safely', () => {
  assert.equal(areaOf(' ormond beach '), 'Ormond Beach');
  assert.equal(areaOf('DELAND'), 'DeLand');
  assert.equal(areaOf('12 Hidden Ln'), 'Other area');
  assert.equal(areaOf(null), 'Area not given');
  assert.equal(areaOf('', '9 Test St, Daytona Beach Shores, FL 32118'), 'Daytona Beach Shores');
  assert.equal(areaOf('', '9 Test St port orange'), 'Port Orange');
  assert.equal(areaOf('', '9 Port Orange Ave'), 'Area not given');
  assert.equal(kindOf({ list: 'constructor' }), 'Drainage');
  assert.deepEqual(estimateOf({ preliminary_total: 900 }, 5000, { first_price: 1, full_price: 2 }), { total: 5000, visit_only: false });
  assert.equal(estimateOf({ preliminary_total: 'call Pat' }, 0, null), null);
  assert.deepEqual(estimateOf({ preliminary_total: 277000 }, null, null), { total: 2770, visit_only: false }, 'cents, not dollars');
  assert.deepEqual(estimateOf({}, null, { first_price: 585, full_price: null }), { total: 585, visit_only: true });
});

test('a scope never carries free text, contacts or a street address', () => {
  assert.equal(formScope(null), null);
  assert.equal(formScope('Scope not supplied. Confirm on callback.'), null);
  assert.equal(formScope('Issues: constructor, Pat Example • Areas: Garage'), 'Where: garage.');
  assert.equal(formScope('Message: Issues: Soil erosion • Areas: Garage'), null);
  for (const bad of ['Call (386) 555-0100', 'pat@example.com', 'See https://x.test', 'Wet yard at 12 Hidden Lane', 'At 9 N Test Park Dr', '', 'x'.repeat(401)]) {
    assert.equal(safeScope(bad), null, bad);
  }
  assert.equal(safeScope(' Swale, 34 ft.  Sod, 204 sq ft. '), 'Swale, 34 ft. Sod, 204 sq ft.');
});
