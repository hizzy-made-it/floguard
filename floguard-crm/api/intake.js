/**
 * Machine-to-machine lead intake for sources outside the CRM:
 *   - MongoDB Atlas trigger on floguard.leads (website contact form, FastAPI backend)
 *   - Google Apps Script that reads Google Voice voicemail / missed-call / text emails
 *
 * POST /crm/api/intake   header X-Intake-Secret: <INTAKE_SECRET>
 * Body (JSON):
 *   source        'website' | 'google_voice' | ...            (required)
 *   kind          'form' | 'voicemail' | 'missed_call' | 'text' | 'call'
 *   external_id   stable id from the source (Mongo _id, Gmail message id) — makes retries idempotent
 *   name, phone, email, address, city, zip, message, submitted_at (ISO), list
 *
 * Matches an existing lead by phone (then email). New lead -> inserted; existing -> note + activity
 * appended. Either way the lead gets a lead_activity row and Heath gets a push + email alert.
 * Response: { ok, created, duplicate, lead_id }
 */
import { saveForm } from '../server/lib/form-sync.js';
import { timingSafeEqual } from 'crypto';
import { json, parseBody } from '../server/lib/http.js';
import { restGet, restInsert, restPatch } from '../server/lib/supabase-rest.js';
import { digits10, prettyPhone } from '../server/lib/phone-intake.js';
import { notifyNewLead } from '../server/lib/notify.js';
import { mirrorLeadsToStorage } from '../server/lib/academy-db.js';
import { resolveOrgId } from '../server/lib/academy-pg.js';

export const config = { maxDuration: 20 };

const ENC = encodeURIComponent;
const LISTS = ['FrenchDrain', 'YardDrainage', 'SumpPump', 'PropertyMgmt', 'Maintenance'];
const KIND_LABEL = { form: 'website form', voicemail: 'GV voicemail', missed_call: 'GV missed call', text: 'GV text', call: 'call' };

function secretOk(req) {
  const want = process.env.INTAKE_SECRET || '';
  const got = String(req.headers?.['x-intake-secret'] || '');
  if (!want || !got) return false;
  const a = Buffer.from(got);
  const b = Buffer.from(want);
  return a.length === b.length && timingSafeEqual(a, b);
}

const s = (v, n = 500) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, n);

export function guessList(text, explicit) {
  if (LISTS.includes(explicit)) return explicit;
  const t = String(text || '').toLowerCase();
  if (/\b(hoa|association|property manag|preferred vendor|apartments|condo|board)\b/.test(t)) return 'PropertyMgmt';
  if (/crawl ?space|sump|pump|encapsulat|basement|under (the|my) house/.test(t)) return 'SumpPump';
  if (/french drain|foundation|slab|seep|bedroom|garage|into (the|my) (house|home|room)/.test(t)) return 'FrenchDrain';
  if (/jett?ing|clog|maintenance|clean/.test(t)) return 'Maintenance';
  return 'YardDrainage';
}

function stampET(iso) {
  const d = new Date(iso);
  return d.toLocaleString('en-US', { timeZone: 'America/New_York', month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' });
}

export function normalizeIntake(body) {
  const source = s(body.source, 40).toLowerCase();
  const kind = s(body.kind || (source === 'website' ? 'form' : 'call'), 20).toLowerCase();
  const at = Date.parse(body.submitted_at || '') ? new Date(body.submitted_at).toISOString() : new Date().toISOString();
  const phone = digits10(body.phone).length === 10 ? prettyPhone(body.phone) : '';
  const email = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s(body.email, 200)) ? s(body.email, 200) : '';
  const message = String(body.message ?? '').trim().slice(0, 4000);
  const name = s(body.name, 120) || (phone ? `${kind === 'missed_call' ? 'Missed call' : 'Caller'} ${phone}` : email);
  const list = guessList(`${message} ${body.issues || ''}`, body.list);
  const note = `Submitted: ${KIND_LABEL[kind] || kind} ${stampET(at)}.${message ? ` ${message}` : kind === 'missed_call' ? ' No voicemail left.' : ''}`;
  return {
    source, kind, at, phone, email, message, name, list, note,
    address: s(body.address, 200), city: s(body.city, 80), zip: s(body.zip, 10),
    external_id: s(body.external_id, 160),
    commercial: list === 'PropertyMgmt' || /commercial/i.test(String(body.property_type || '')),
  };
}

/** Match by phone digits (any stored format), then email. */
async function findLead(n) {
  const cols = 'select=id,name,notes,stage,data,phone,phones,email,address,city,zip';
  const d = digits10(n.phone);
  if (d.length === 10) {
    const rows = await restGet('leads', `${cols}&deleted_at=is.null&phone=like.${ENC(`*${d.slice(-4)}`)}&order=created_at.asc&limit=500`);
    const hit = (Array.isArray(rows) ? rows : []).find((r) =>
      digits10(r.phone) === d || (Array.isArray(r.phones) && r.phones.some((p) => digits10(p) === d)));
    if (hit) return hit;
  }
  if (n.email) {
    const rows = await restGet('leads', `${cols}&deleted_at=is.null&email=ilike.${ENC(n.email)}&order=created_at.asc&limit=1`);
    if (Array.isArray(rows) && rows[0]) return rows[0];
  }
  return null;
}

const PLACEHOLDER_NAME = /^(caller|missed call|text-only|unknown)\b|^\(\d{3}\) \d{3}-\d{4}$/i;

/** Fill empty / placeholder fields on a matched lead; never overwrite real contact info. */
export function mergeDetails(lead, n) {
  const patch = {};
  if (n.name && !/^(caller|missed call) \(/i.test(n.name) && (!lead.name || PLACEHOLDER_NAME.test(lead.name))) patch.name = n.name;
  if (n.email && !lead.email) patch.email = n.email;
  if (n.address && !lead.address) patch.address = n.address;
  if (n.city && !lead.city) patch.city = n.city;
  if (n.zip && !lead.zip) patch.zip = n.zip;
  if (n.phone && !lead.phone) patch.phone = n.phone;
  return patch;
}

async function orgIdOrNull() {
  try { return await resolveOrgId(); } catch { return null; }
}

async function seen(externalId) {
  if (!externalId) return false;
  const rows = await restGet('lead_activity', `select=id&meta->>external_id=eq.${ENC(externalId)}&limit=1`);
  return Array.isArray(rows) && rows.length > 0;
}

export default async function handler(req, res) {
  if (req.method !== 'POST') return json(res, 405, { error: 'Method not allowed' });
  if (!secretOk(req)) return json(res, 401, { error: 'unauthorized' });
  const body = parseBody(req);
  if (!body || !body.source) return json(res, 400, { error: 'source_required' });
  const n = normalizeIntake(body);
  if (!n.phone && !n.email) return json(res, 400, { error: 'phone_or_email_required' });

  try {
    if (await seen(n.external_id)) return json(res, 200, { ok: true, duplicate: true });

    if (n.kind === 'form') {
      const saved = await saveForm({ ...body, name:n.name, email:n.email, phone:n.phone, submitted_at:n.at }, n.external_id);
      if (!saved.duplicate) {
        await restInsert('lead_activity', [{ lead_id:saved.id, at:n.at, actor:'intake:website',
          type:'system', direction:'inbound', outcome:'form', body:n.note,
          meta:{external_id:n.external_id || null, source:n.source, kind:n.kind} }]);
        await notifyNewLead({uuid:saved.id, source:n.source, kind:n.kind, returning:!saved.created,
          name:n.name, phone:n.phone, email:n.email, city:n.city, message:n.message});
      }
      return json(res,200,{ok:true,created:saved.created,duplicate:saved.duplicate,lead_id:saved.id});
    }
    let lead = await findLead(n);
    let created = false;
    if (lead) {
      const details = [n.email, n.address, n.city].filter(Boolean).join(' · ');
      const note = details && n.kind === 'form' ? `${n.note} (${details})` : n.note;
      const filled = mergeDetails(lead, n);
      await restPatch('leads', `id=eq.${ENC(lead.id)}`, {
        ...filled,
        notes: [String(lead.notes || '').trim(), note].filter(Boolean).join('\n'),
        last_activity_at: n.at,
      });
      lead = { ...lead, ...filled };
      n.note = note;
    } else {
      const orgId = await orgIdOrNull();
      const rows = await restInsert('leads', [{
        ...(orgId ? { org_id: orgId } : {}),
        name: n.name, phone: n.phone, phones: n.phone ? [n.phone] : [], email: n.email,
        address: n.address || null, city: n.city, zip: n.zip || null,
        lead_type: n.commercial ? 'commercial' : 'residential', industry: n.commercial ? 'Commercial' : 'Residential',
        list: n.list, lists: [n.list], source: n.source, notes: n.note,
        stage: 'new', status: 'New', pipeline_status: 'new', created_at: n.at, last_activity_at: n.at,
        data: { list_status: { [n.list]: 'New' }, submitted_at: n.at, intake: 'auto', origin: n.source },
      }]);
      lead = Array.isArray(rows) ? rows[0] : rows;
      created = true;
      if (lead?.legacy_id && /^[0-9]+$/.test(lead.legacy_id)) {
        const cid = Number(lead.legacy_id);
        await restPatch('leads', `id=eq.${ENC(lead.id)}`, { data: { ...(lead.data || {}), client_id: cid, server_id: cid } }).catch(() => {});
      }
    }

    await restInsert('lead_activity', [{
      lead_id: lead.id, at: n.at, actor: `intake:${n.source}`,
      type: n.kind === 'form' ? 'system' : n.kind === 'text' ? 'text' : 'call',
      direction: 'inbound', outcome: n.kind, body: n.note,
      meta: { external_id: n.external_id || null, source: n.source, kind: n.kind },
    }]);

    await mirrorLeadsToStorage().catch(() => {});
    await notifyNewLead({
      uuid: lead.id, source: n.source, kind: n.kind, returning: !created,
      name: created ? n.name : lead.name || n.name, phone: n.phone, email: n.email,
      city: n.city || lead.city || '', message: n.message || (n.kind === 'missed_call' ? 'Missed call, no voicemail' : ''),
    });
    return json(res, 200, { ok: true, created, duplicate: false, lead_id: lead.id });
  } catch (e) {
    console.error('[intake] failed:', String(e?.message || e).slice(0, 200));
    return json(res, 500, { error: 'intake_failed' });
  }
}
