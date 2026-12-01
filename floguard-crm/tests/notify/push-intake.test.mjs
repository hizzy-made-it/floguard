import test from 'node:test';
import assert from 'node:assert/strict';
import { buildLeadPush, sendPushToAll, pushConfigured } from '../../server/lib/push.js';
import { normalizeIntake, guessList } from '../../api/intake.js';
import { notifyNewLead } from '../../server/lib/notify.js';

test('push payload: branded icons, deep link, source label', () => {
  const p = buildLeadPush({ uuid: 'abc-123', name: 'Julie Longfellow', phone: '(386) 547-4467', city: 'Ponce Inlet', kind: 'voicemail', message: 'Water in two bedrooms' });
  assert.equal(p.title, 'New lead · Julie Longfellow');
  assert.match(p.body, /^Voicemail · \(386\) 547-4467 · Ponce Inlet\nWater in two bedrooms$/);
  assert.equal(p.url, '/crm/?lead=abc-123');
  assert.equal(p.icon, '/crm/icons/icon-192.png');
  assert.equal(p.badge, '/crm/icons/badge-96.png');
  assert.equal(buildLeadPush({ name: 'X', returning: true }).title, 'Lead reached out again · X');
  assert.equal(buildLeadPush({}).url, '/crm/');
});

test('push disabled without VAPID keys and never throws', async () => {
  delete process.env.VAPID_PUBLIC_KEY; delete process.env.VAPID_PRIVATE_KEY;
  assert.equal(pushConfigured(), false);
  assert.equal((await sendPushToAll({ title: 't' })).status, 'disabled');
});

test('notifyNewLead keeps its email contract when push is off', async () => {
  delete process.env.RESEND_API_KEY;
  assert.equal(await notifyNewLead({ source: 'website' }), 'disabled');
});

test('intake normalization: phone format, list guess, dated note', () => {
  const n = normalizeIntake({ source: 'google_voice', kind: 'voicemail', phone: '+1 386-547-4467', name: '', message: 'water in my crawl space', submitted_at: '2026-11-30T14:57:00Z', external_id: 'gm-1' });
  assert.equal(n.phone, '(386) 547-4467');
  assert.equal(n.name, 'Caller (386) 547-4467');
  assert.equal(n.list, 'SumpPump');
  assert.match(n.note, /^Submitted: GV voicemail Nov 30, 2026, 9:57 AM\. water in my crawl space$/);
  const m = normalizeIntake({ source: 'google_voice', kind: 'missed_call', phone: '3864328112' });
  assert.equal(m.name, 'Missed call (386) 432-8112');
  assert.match(m.note, /No voicemail left\.$/);
  const f = normalizeIntake({ source: 'website', email: 'a@b.co', name: 'Pat' });
  assert.equal(f.kind, 'form');
  assert.equal(f.phone, '');
});

test('list guessing', () => {
  assert.equal(guessList('updating the preferred vendor list for the HOA'), 'PropertyMgmt');
  assert.equal(guessList('water against my foundation slab'), 'FrenchDrain');
  assert.equal(guessList('standing water in the backyard'), 'YardDrainage');
  assert.equal(guessList('anything', 'Maintenance'), 'Maintenance');
});

test('push deep link falls back to phone when no uuid', () => {
  assert.equal(buildLeadPush({ name: 'A', phone: '(386) 547-4467' }).url, '/crm/?phone=3865474467');
});

test('mergeDetails fills placeholders only', async () => {
  const { mergeDetails } = await import('../../api/intake.js');
  const n = { name: 'Julie Longfellow', email: 'j@x.co', address: '103 Old Carriage Rd', city: 'Ponce Inlet', zip: '', phone: '(386) 547-4467' };
  assert.deepEqual(mergeDetails({ name: 'Missed call (386) 547-4467', email: '', address: null, city: '', phone: '(386) 547-4467' }, n),
    { name: 'Julie Longfellow', email: 'j@x.co', address: '103 Old Carriage Rd', city: 'Ponce Inlet' });
  assert.deepEqual(mergeDetails({ name: 'Julie L', email: 'old@x.co', address: 'A', city: 'B', zip: '1', phone: 'p' }, n), {});
  assert.deepEqual(mergeDetails({ name: 'Caller (386) 547-4467' }, { name: 'Caller (386) 547-4467' }), {});
});
