/**
 * What a limited account sees: a lead, its job scope, estimate total and area, plus an area-level map.
 *
 * Every field sent is built here from a fixed vocabulary, a number or an opaque code, except the job
 * scope kept in `lead_scopes`: a summary written for this page, without names, addresses or contacts.
 * Nothing else typed by a person (names, notes, titles, form messages, a city we don't know) is
 * passed through, and no lead, parcel or file id leaves the server. Map prospects are single properties FloGuard found, so they
 * are left out. Area pins use town centres, never a lead's own position.
 */
import { createHmac } from 'node:crypto';
import { restGet } from './supabase-rest.js';
import { resolveOrgId } from './academy-pg.js';
import { latestEstimatePrices } from './estimate-files.js';

const KINDS = {
  FrenchDrain: 'French drain',
  YardDrainage: 'Yard drainage',
  SumpPump: 'Sump pump',
  PropertyMgmt: 'Property management',
  Maintenance: 'Maintenance',
};

/** Town centres, [lon, lat]. A city outside this list is shown as "Other area" without a pin. */
const AREAS = {
  'Port Orange': [-81.0, 29.118],
  'South Daytona': [-81.006, 29.166],
  'Daytona Beach': [-81.05, 29.205],
  'Daytona Beach Shores': [-80.983, 29.176],
  'New Smyrna Beach': [-80.935, 29.022],
  'Ormond Beach': [-81.076, 29.286],
  'Ponce Inlet': [-80.937, 29.096],
  'Holly Hill': [-81.046, 29.244],
  Edgewater: [-80.903, 28.976],
  'Oak Hill': [-80.854, 28.864],
  'Ormond-by-the-Sea': [-81.066, 29.349],
  Deland: [-81.303, 29.028],
  Deltona: [-81.215, 28.901],
  'Orange City': [-81.299, 28.949],
  'Debary': [-81.309, 28.883],
  'Lake Helen': [-81.233, 28.981],
  'Palm Coast': [-81.208, 29.585],
  'Flagler Beach': [-81.127, 29.475],
};
const LABELS = { Deland: 'DeLand', Debary: 'DeBary' };
const BY_KEY = new Map(Object.keys(AREAS).map((a) => [key(a), a]));
export const NO_AREA = 'Area not given';
export const OTHER_AREA = 'Other area';

function key(s) {
  return String(s || '').toLowerCase().replace(/[^a-z]/g, '');
}

// A known town that closes an address: "..., Port Orange, FL 32127". Only the town's name is used.
const TOWN_AT_END = new RegExp(`(?:^|[\\s,])(${Object.keys(AREAS).join('|')})[\\s,]*(?:FL|Florida)?[\\s,.]*(?:\\d{5}(?:-\\d{4})?)?[\\s,]*(?:USA?|United States)?\\s*$`, 'i');

export function areaOf(city, address = '') {
  const k = key(city) || key(TOWN_AT_END.exec(String(address || ''))?.[1]);
  if (!k) return NO_AREA;
  const a = BY_KEY.get(k);
  return a ? LABELS[a] || a : OTHER_AREA;
}

function pinOf(area) {
  const name = Object.keys(LABELS).find((k) => LABELS[k] === area) || area;
  return AREAS[name] || null;
}

export function kindOf(row) {
  const lists = Array.isArray(row.lists) && row.lists.length ? row.lists : [row.list];
  const known = lists.find((l) => Object.hasOwn(KINDS, l));
  return known ? KINDS[known] : 'Drainage';
}

/** Short code that stays the same for a lead but can't be turned back into its id. */
export function leadCode(id) {
  const secret = process.env.ACADEMY_SESSION_SECRET || process.env.SUPABASE_SERVICE_ROLE_KEY || 'dev';
  const abc = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
  const h = createHmac('sha256', secret).update(`limited-lead:${id}`).digest();
  return Array.from(h.subarray(0, 5), (b) => abc[b % 32]).join('');
}

const money = (v) => {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? Math.round(n * 100) / 100 : null;
};

/**
 * One total: the newest formal estimate, else the newest estimate PDF, else the preliminary total.
 * A PDF without a full price covers the site visit only, so it is marked as such.
 */
export function estimateOf(row, formal, file) {
  const visit = file?.full_price == null ? money(file?.first_price) : null;
  const total = money(formal) ?? money(file?.full_price) ?? visit
    ?? money(Number(row.preliminary_total) / 100); // the estimate engine counts in cents
  return total == null ? null : { total, visit_only: money(formal) == null && visit != null };
}

// The website form's own answers, and how each reads in a scope. An answer not listed is dropped.
const ISSUES = {
  'Flooded yard / standing water': 'Standing water in the yard',
  'Wet basement or crawlspace': 'Wet basement or crawl space',
  'Foundation moisture': 'Moisture at the foundation',
  'Soil erosion': 'Soil erosion',
  'Flooded patio / lanai': 'Flooded patio or lanai',
};
const PLACES = {
  Backyard: 'backyard', 'Front yard': 'front yard', 'Side yard': 'side yard', Driveway: 'driveway',
  'Patio or lanai': 'patio or lanai', 'Around the foundation': 'foundation',
  'Crawlspace / under the home': 'crawl space', Garage: 'garage', 'Near the AC unit': 'AC unit',
};
const LASTS = {
  'Drains within an hour': 'Drains within an hour', 'A few hours': 'Stays a few hours', 'About a day': 'Stays about a day',
  'Several days': 'Stays several days', 'It never fully dries': 'Never fully dries',
};
const OFTEN = {
  'Only in heavy storms': 'in heavy storms', 'Every time it rains': 'every time it rains',
  'Seasonally (rainy season)': 'in the rainy season', "It's constant": 'all the time',
};
const SIZES = {
  'A small spot': 'A small spot', 'A section of the yard': 'A section of the yard',
  'Most of the yard': 'Most of the yard', 'Multiple areas': 'Several areas',
};

/** Reads the saved form answers. "Message" is the customer's own text and is cut off before parsing. */
export function formScope(saved) {
  const answers = {};
  for (const part of String(saved || '').split(/(?:^|•)\s*Message:/)[0].split(' • ')) {
    const at = part.indexOf(': ');
    if (at > 0) answers[part.slice(0, at)] = part.slice(at + 2);
  }
  const pick = (name, words) => String(answers[name] || '').split(', ').filter((a) => Object.hasOwn(words, a)).map((a) => words[a]);
  const places = pick('Areas', PLACES);
  const lasts = [pick('Duration', LASTS)[0], pick('Frequency', OFTEN)[0]].filter(Boolean).join(', ');
  const out = [
    ...pick('Issues', ISSUES),
    places.length ? `Where: ${places.join(', ')}` : '',
    pick('Extent', SIZES)[0],
    lasts && lasts[0].toUpperCase() + lasts.slice(1),
  ].filter(Boolean);
  return out.length ? `${out.join('. ')}.` : null;
}

/** A written summary, unless it looks like it holds a phone number, an email, a link or a street address. */
export function safeScope(text) {
  const s = String(text || '').replace(/\s+/g, ' ').trim();
  if (!s || s.length > 400) return null;
  if (/@|https?:|www\.|(?:\d[\s().-]*){7,}/i.test(s)) return null;
  if (/\b\d+\s+(?:[NSEW]\.?\s+)?(?:[A-Z][a-z]+\s+){1,3}(?:St|Street|Ave|Avenue|Dr|Drive|Rd|Road|Ln|Lane|Ct|Court|Cir|Circle|Blvd|Boulevard|Way|Pl|Place)\b/.test(s)) return null;
  return s;
}

async function allRows(table, query) {
  const out = [];
  for (let offset = 0; offset < 20000; offset += 1000) {
    const page = await restGet(table, `${query}&limit=1000&offset=${offset}`);
    if (!Array.isArray(page)) throw new Error(`${table}: unexpected response`);
    out.push(...page);
    if (page.length < 1000) break;
  }
  return out;
}

async function build() {
  const org = await resolveOrgId().catch(() => null);
  const scope = `org_id=${org ? `eq.${encodeURIComponent(org)}` : 'is.null'}`;
  const [leadRows, formal, written, neighborhoods] = await Promise.all([
    allRows('leads', `select=id,city,address,source,list,lists,preliminary_total:data->preliminary->total,form_scope:data->job_scope&${scope}&deleted_at=is.null&order=created_at.desc,id`),
    allRows('lead_estimates', 'select=lead_id,total&status=neq.draft&voided_at=is.null&order=updated_at.desc,id'),
    allRows('lead_scopes', 'select=lead_id,scope&order=lead_id'),
    restGet('nfip_claim_block_group', 'select=heat,geom_geojson&limit=1000'),
  ]);
  const rows = leadRows.filter((r) => r.source !== 'FSI map');
  const files = await latestEstimatePrices(rows.map((r) => r.id));
  const scopes = new Map(written.map((w) => [w.lead_id, safeScope(w.scope)]));
  const totals = new Map();
  for (const f of formal) if (!totals.has(f.lead_id)) totals.set(f.lead_id, f.total);

  const leads = rows.map((r) => ({
    lead: leadCode(r.id),
    kind: kindOf(r),
    scope: scopes.get(r.id) || formScope(r.form_scope),
    estimate: estimateOf(r, totals.get(r.id), files.get(r.id)),
    area: areaOf(r.city, r.address),
  }));
  const areas = new Map();
  for (const { area } of leads) {
    const a = areas.get(area) || { area, leads: 0, center: pinOf(area) };
    a.leads += 1;
    areas.set(area, a);
  }
  return {
    leads,
    areas: [...areas.values()].sort((a, b) => b.leads - a.leads),
    // Census block groups (hundreds of homes each) with public FEMA claim totals.
    neighborhoods: (Array.isArray(neighborhoods) ? neighborhoods : [])
      .filter((n) => n.geom_geojson)
      .map((n) => ({ heat: Number(n.heat) || 0, geometry: n.geom_geojson })),
  };
}

const TTL_MS = 60_000;
let cached = null;
export async function limitedView() {
  if (cached && Date.now() - cached.at < TTL_MS) return cached.view;
  const view = await build();
  cached = { at: Date.now(), view };
  return view;
}
export function _resetLimitedView() {
  cached = null;
}
