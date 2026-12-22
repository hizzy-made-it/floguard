/**
 * Private, immutable estimate PDFs. An index object is the commit marker for a
 * version, written only after its PDF. No customer URL, send or pipeline event.
 */
import { createHash } from 'node:crypto';
import { adminUsernameSet, isAdminRole, loadUsers } from './academy-db.js';
import { fullAccessUsernames } from './access.js';
import { LeadsError, pgResolveLeadRow, resolveOrgId } from './academy-pg.js';
import { isUuid } from './leads-core.js';
import { rest, restGet, restHeaders, storageGetBytes, supabaseConfig } from './supabase-rest.js';

export const FILE_ACTIONS = new Set(['estimate_files_upload', 'estimate_files_list', 'estimate_files_read', 'estimate_files_dashboard']);
const MAX_BYTES = 3 * 1024 * 1024;
const HASH = /^[a-f0-9]{64}$/;
const digest = (bytes) => createHash('sha256').update(bytes).digest('hex');
const indexKey = (uid, id) => 'estimate-index/' + uid + '/' + id + '.json';
const fileKey = (uid, m) => ['estimates', m.date, uid, m.id.slice(0, 12), m.filename].join('/');

function unavailable() {
  return new LeadsError(503, 'estimate_files_unavailable', 'Private estimate files are unavailable. Please retry.');
}

function notFound() {
  return new LeadsError(404, 'not_found', 'Lead or estimate file not found.');
}

async function requireStaff(session) {
  const forbidden = new LeadsError(403, 'estimate_files_forbidden', 'Only approved FloGuard staff can access estimate files.');
  if (!session?.sub || !session.u) throw forbidden;
  const org = await resolveOrgId().catch(() => null);
  if ((session.org ?? null) !== org) throw forbidden;
  // The legacy desk stores users in Storage. For org-backed desks read the
  // current row directly because the standard user projection drops disabled
  // and deleted flags. Re-check staff privileges on every file operation.
  const users = org
    ? await restGet('desk_users', 'select=*&org_id=eq.' + encodeURIComponent(org) +
      '&id=eq.' + encodeURIComponent(session.sub) + '&limit=1')
    : (await loadUsers()).users;
  const user = users.find(u => String(u.id) === String(session.sub));
  if (!user || !user.username || user.username !== session.u || (user.org_id ?? null) !== org ||
      user.disabled || user.disabled_at || user.deleted_at || user.active === false || user.is_active === false ||
      user.enabled === false || /^(disabled|suspended|deleted|inactive)$/i.test(user.status) ||
      !(isAdminRole(user.role) || adminUsernameSet().has(user.username.toLowerCase()) ||
        // Named logins only, so turning the access limit off never opens files to every account.
        fullAccessUsernames().has(user.username.toLowerCase()))) {
    throw forbidden;
  }
  // 'locked' on the academy record tracks AI token usage, not account status.
}

async function activeLead(ref, sessionOrg) {
  if (!isUuid(ref)) throw new LeadsError(400, 'bad_lead_id', 'Choose a saved lead before adding files.');
  const uid = ref.trim().toLowerCase();
  const lead = await pgResolveLeadRow(uid);
  // The shared, single-tenant desk has no organizations table. Never extend
  // this fallback to a lead or authenticated session with an explicit org.
  const org = await resolveOrgId().catch(() => null);
  if (lead.id !== uid || lead.deleted_at || (lead.org_id ?? null) !== org || (sessionOrg && sessionOrg !== org)) {
    throw notFound();
  }
  return uid;
}

function amount(value) {
  if ((typeof value !== 'string' && typeof value !== 'number') ||
      !/^\d{1,8}(\.\d{1,2})?$/.test(String(value))) {
    throw new LeadsError(400, 'invalid_price', 'Use a nonnegative price with up to two decimal places.');
  }
  return Number(value);
}

function fields({ filename, title, date, first_price, full_price }) {
  if (typeof filename !== 'string' || filename.length > 180 || !/\.pdf$/i.test(filename) ||
      /[\\/\x00-\x1f\x7f]|\.\./.test(filename) || !filename.slice(0, -4).trim()) {
    throw new LeadsError(400, 'invalid_filename', 'Choose a PDF with a plain filename up to 180 characters.');
  }
  const stem = filename.slice(0, -4).replace(/[^a-zA-Z0-9_.-]+/g, '_').replace(/^\.+/, '');
  if (typeof title !== 'string' || !title.trim() || title.trim().length > 120 || /[\x00-\x1f\x7f]/.test(title)) {
    throw new LeadsError(400, 'invalid_title', 'Enter a title of up to 120 characters.');
  }
  if (typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(date) ||
      !Number.isFinite(Date.parse(date)) || new Date(date).toISOString().slice(0, 10) !== date) {
    throw new LeadsError(400, 'invalid_date', 'Enter a valid estimate date.');
  }
  const first = amount(first_price);
  const full = full_price == null ? null : amount(full_price);
  if (full !== null && full < first) {
    throw new LeadsError(400, 'invalid_price', 'The full estimate must include the first step.');
  }
  return { filename: (stem || 'estimate') + '.pdf', title: title.trim(), date, first_price: first, full_price: full };
}

function decodePdf(encoded) {
  if (typeof encoded !== 'string' || !encoded) throw new LeadsError(400, 'invalid_pdf', 'Select a PDF.');
  if (encoded.length > Math.ceil(MAX_BYTES / 3) * 4) {
    throw new LeadsError(413, 'file_too_large', 'PDFs must be 3 MiB or smaller.');
  }
  const bytes = Buffer.from(encoded, 'base64');
  const pdf = bytes.toString('latin1');
  const end = /startxref\s+(\d{1,10})\s+%%EOF\s*$/.exec(pdf.slice(-1024));
  const at = end && Number(end[1]);
  // Both classical PDF xref tables and PDF 1.5+ cross-reference streams.
  if (bytes.toString('base64') !== encoded || !/^%PDF-(?:1\.[0-7]|2\.0)[\r\n]/.test(pdf) ||
      !at || !/^(?:xref\b|\d+\s+\d+\s+obj\b)/.test(pdf.slice(at, at + 64)) ||
      !/\/Root\s+\d+\s+\d+\s+R\b/.test(pdf) || !/\/Type\s*\/(?:Page|ObjStm)\b/.test(pdf) ||
      /\/(?:JavaScript|JS|Launch|EmbeddedFile|Encrypt)\b/.test(pdf)) {
    throw new LeadsError(400, 'invalid_pdf', 'Choose a complete PDF without passwords, scripts or embedded files.');
  }
  return bytes;
}

// Surface only the allowlisted display fields. Reconstruct the permitted path
// from validated metadata instead of trusting a storage key supplied by a user.
async function metadata(bucket, uid, id) {
  const buf = await storageGetBytes(bucket, indexKey(uid, id));
  if (!buf) return null;
  try {
    const m = JSON.parse(buf.toString('utf8'));
    const safe = { ...fields(m), id, created_at: m.created_at };
    if (m.id !== id || typeof m.created_at !== 'string' || !Number.isFinite(Date.parse(m.created_at)) ||
        m.object !== fileKey(uid, safe)) throw unavailable();
    return safe;
  } catch {
    throw unavailable();
  }
}

async function list(bucket, uid) {
  const files = [];
  const limit = 100;
  for (let offset = 0; ; offset += limit) {
    const page = await rest('/storage/v1/object/list/' + encodeURIComponent(bucket), {
      method: 'POST',
      body: JSON.stringify({ prefix: 'estimate-index/' + uid + '/', limit, offset, sortBy: { column: 'name', order: 'asc' } }),
    });
    if (!Array.isArray(page)) throw unavailable();
    const ids = page.filter((item) => /^[a-f0-9]{64}\.json$/.test(item.name)).map((item) => item.name.slice(0, 64));
    for (let i = 0; i < ids.length; i += 6) {
      const rows = await Promise.all(ids.slice(i, i + 6).map((id) => metadata(bucket, uid, id)));
      if (rows.some((row) => !row)) throw unavailable();
      files.push(...rows);
    }
    if (page.length < limit) break;
  }
  files.sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at) || b.id.localeCompare(a.id));
  return { files };
}

// Only use private index folders as candidates. Restrict to live leads in the
// current desk before reading any file metadata. Never return lead notes,
// contacts, object paths or public links, even to an authenticated browser.
async function dashboard(bucket, offset) {
  if (!Number.isSafeInteger(offset) || offset < 0) {
    throw new LeadsError(400, 'invalid_offset', 'Invalid dashboard page.');
  }
  const limit = 32;
  const folders = await rest('/storage/v1/object/list/' + encodeURIComponent(bucket), {
    method: 'POST',
    body: JSON.stringify({ prefix: 'estimate-index/', limit, offset, sortBy: { column: 'name', order: 'asc' } }),
  });
  if (!Array.isArray(folders)) throw unavailable();
  const ids = new Set(folders.map(f => f.name).filter(isUuid));
  const result = { estimates: [], next_offset: folders.length < limit ? null : offset + limit };
  if (!ids.size) return result;
  const org = await resolveOrgId().catch(() => null);
  const scope = org ? 'eq.' + encodeURIComponent(org) : 'is.null';
  const rows = await restGet('leads', 'select=id,name,address,city,zip,org_id,deleted_at&org_id=' + scope +
    '&deleted_at=is.null&id=in.(' + [...ids].join(',') + ')');
  const active = rows.filter(r => ids.has(r.id) && !r.deleted_at && (r.org_id ?? null) === org);
  for (let i = 0; i < active.length; i += 6) {
    const summaries = await Promise.all(active.slice(i, i + 6).map(async lead => {
      const { files } = await list(bucket, lead.id);
      if (!files.length) return null;
      return { lead_id: lead.id, name: lead.name, address: lead.address, city: lead.city, zip: lead.zip, files };
    }));
    result.estimates.push(...summaries.filter(Boolean));
  }
  return result;
}

/** Newest PDF's prices per lead, for the leads given. Prices only: titles and filenames can name people. */
export async function latestEstimatePrices(leadIds) {
  const wanted = new Set(leadIds);
  const bucket = process.env.ACADEMY_STORAGE_BUCKET || 'floguard-academy';
  const out = new Map();
  const limit = 100;
  for (let offset = 0; ; offset += limit) {
    const folders = await rest('/storage/v1/object/list/' + encodeURIComponent(bucket), {
      method: 'POST',
      body: JSON.stringify({ prefix: 'estimate-index/', limit, offset, sortBy: { column: 'name', order: 'asc' } }),
    });
    if (!Array.isArray(folders)) throw unavailable();
    const ids = folders.map((f) => f.name).filter((id) => isUuid(id) && wanted.has(id));
    for (let i = 0; i < ids.length; i += 6) {
      await Promise.all(ids.slice(i, i + 6).map(async (id) => {
        const [newest] = (await list(bucket, id)).files;
        if (newest) out.set(id, { first_price: newest.first_price, full_price: newest.full_price });
      }));
    }
    if (folders.length < limit) return out;
  }
}

async function readPdf(bucket, uid, file) {
  const bytes = await storageGetBytes(bucket, fileKey(uid, file));
  if (!bytes || bytes.length > MAX_BYTES || digest(bytes) !== file.id) throw unavailable();
  return bytes;
}

// The standard Storage PUT helpers overwrite. Create only, even under a race.
async function createObject(bucket, key, data, type) {
  const { url } = supabaseConfig();
  const path = [bucket, ...key.split('/')].map(encodeURIComponent).join('/');
  const r = await fetch(url + '/storage/v1/object/' + path, {
    method: 'POST', body: data,
    headers: { ...restHeaders({ json: false }), 'Content-Type': type, 'x-upsert': 'false', 'Cache-Control': 'no-store' },
  });
  if (r.ok) return true;
  if (r.status === 409 || (r.status === 400 && /duplicate|already exists/i.test(await r.text()))) return false;
  throw unavailable();
}

async function upload(bucket, uid, body) {
  const display = fields(body);
  const bytes = decodePdf(body.pdf_base64);
  const id = digest(bytes);
  const existing = await metadata(bucket, uid, id);
  if (existing) {
    await readPdf(bucket, uid, existing);
    return { file: existing, duplicate: true };
  }
  const file = { ...display, id, created_at: new Date().toISOString() };
  const object = fileKey(uid, file);
  if (!await createObject(bucket, object, bytes, 'application/pdf')) {
    // A retry after a failed index write must verify the original bytes first.
    await readPdf(bucket, uid, file);
  }
  const saved = await createObject(bucket, indexKey(uid, id), JSON.stringify({ ...file, object }), 'application/json');
  if (saved) return { file, duplicate: false };
  const winner = await metadata(bucket, uid, id);
  if (!winner) throw unavailable();
  await readPdf(bucket, uid, winner);
  return { file: winner, duplicate: true };
}

export async function runEstimateFileAction(action, body, { session, viaSecret }) {
  try {
    if (viaSecret !== true) await requireStaff(session);
    const isDashboard = action === 'estimate_files_dashboard';
    const uid = isDashboard ? null : await activeLead(body.lead_id, session?.org);
    const bucket = process.env.ACADEMY_STORAGE_BUCKET || 'floguard-academy';
    const config = await rest('/storage/v1/bucket/' + encodeURIComponent(bucket));
    if (config?.id !== bucket || config.public !== false) throw unavailable();
    if (isDashboard) return await dashboard(bucket, body.offset ?? 0);
    if (action === 'estimate_files_list') return await list(bucket, uid);
    if (action === 'estimate_files_upload') return await upload(bucket, uid, body);
    if (action !== 'estimate_files_read' || typeof body.id !== 'string' || !HASH.test(body.id)) throw notFound();
    const file = await metadata(bucket, uid, body.id);
    if (!file) throw notFound();
    const bytes = await readPdf(bucket, uid, file);
    return { filename: file.filename, pdf_base64: bytes.toString('base64') };
  } catch (err) {
    if (err instanceof LeadsError) throw err;
    throw unavailable();
  }
}
