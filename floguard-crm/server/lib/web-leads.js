/**
 * Public web leads store (<bucket>/web-leads.json) + required sales CRM sync
 */
import { saveForm } from './form-sync.js';
import { createHmac, randomBytes } from 'crypto';

const BUCKET = process.env.ACADEMY_STORAGE_BUCKET || 'floguard-academy';
const WEB_OBJECT = 'web-leads.json';
const MAX_WEB = 5000;

function supabaseConfig() {
  const url = (process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL || '').replace(
    /\/$/,
    '',
  );
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY || '';
  if (!url || !key) {
    throw new Error('Supabase is not configured (SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY).');
  }
  return { url, key };
}

function headers(json = true) {
  const { key } = supabaseConfig();
  const h = {
    apikey: key,
    Authorization: `Bearer ${key}`,
  };
  if (json) h['Content-Type'] = 'application/json';
  return h;
}

export async function loadWebLeadsStore() {
  const { url } = supabaseConfig();
  // Cache-buster: shared read-modify-write store — a stale CDN read loses data.
  const r = await fetch(`${url}/storage/v1/object/${BUCKET}/${WEB_OBJECT}?cb=${Date.now()}`, {
    headers: headers(false),
    cache: 'no-store',
  });
  if (r.status === 404) return { leads: [], updated_at: null };
  if (!r.ok) {
    const t = await r.text();
    throw new Error(`Failed to load web-leads (${r.status}): ${t.slice(0, 200)}`);
  }
  const data = await r.json();
  if (!data || !Array.isArray(data.leads)) return { leads: [], updated_at: null };
  return data;
}

export async function saveWebLeadsStore(store) {
  const { url } = supabaseConfig();
  const updated_at = new Date().toISOString();
  const body = JSON.stringify({ leads: store.leads || [], updated_at });
  const r = await fetch(`${url}/storage/v1/object/${BUCKET}/${WEB_OBJECT}`, {
    method: 'POST',
    headers: { ...headers(true), 'x-upsert': 'true' },
    body,
  });
  if (!r.ok) {
    const t = await r.text();
    throw new Error(`Failed to save web-leads (${r.status}): ${t.slice(0, 200)}`);
  }
  return updated_at;
}

export function newLeadId() {
  return randomBytes(12).toString('hex');
}

/**
 * Persist public form lead. Save to the shared CRM before archiving.
 */
export async function persistWebLead(input) {
  const id = newLeadId();
  const created_at = new Date().toISOString();
  const quiz = input.quiz && typeof input.quiz === 'object' && !Array.isArray(input.quiz) ? input.quiz : null;
  const lead = {
    id,
    source: input.source || 'website',
    name: String(input.name || '').trim(),
    email: String(input.email || '').trim().toLowerCase(),
    phone: String(input.phone || '').trim(),
    company: String(input.company || '').trim(),
    message: String(input.message || '').trim(),
    services: Array.isArray(input.services) ? input.services : [],
    budget: String(input.budget || '').trim(),
    page: String(input.page || '').trim(),
    city: String(input.city || quiz?.location || '').trim(),
    address: String(input.address || '').trim().slice(0, 160),
    quiz,
    created_at,
  };

  const crm = await saveForm(input, input.source_id);
  if (!crm.duplicate) {
    try {
      const store = await loadWebLeadsStore();
      const leads = Array.isArray(store.leads) ? store.leads : [];
      leads.push(lead);
      await saveWebLeadsStore({ leads: leads.slice(-MAX_WEB) });
    } catch {
      console.error('[web-leads] archive unavailable after CRM save');
    }
  }
  return { ...lead, crm };
}

export function validateLeadPayload(body) {
  const name = String(body?.name || '').trim();
  const email = String(body?.email || '').trim();
  if (name.length < 2) return { ok: false, error: 'Name is required (min 2 characters).' };
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return { ok: false, error: 'Valid email is required.' };
  }
  if (String(body?.message || '').length > 8000) {
    return { ok: false, error: 'Message too long.' };
  }
  // Honeypot
  if (body?.website || body?.hp) {
    return { ok: false, error: 'Rejected.', honeypot: true };
  }
  return { ok: true };
}
