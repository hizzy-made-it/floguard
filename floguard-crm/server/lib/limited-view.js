/**
 * What a limited account sees: a lead, its estimate and its area, plus an area-level map.
 *
 * Every field sent is built here from a fixed vocabulary, a number or an opaque code. Nothing typed
 * by a person (names, notes, titles, addresses, a city we don't know) is passed through, and no lead,
 * parcel or file id leaves the server. Map prospects are single properties FloGuard found, so they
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
const range = (low, high) => (low == null ? null : { low, high: high != null && high > low ? high : low });

/** Newest formal estimate, else the newest estimate PDF, else the preliminary total. */
export function estimateOf(row, formal, file) {
  return range(money(formal), null)
    || range(money(file?.first_price) ?? money(file?.full_price), money(file?.full_price))
    || range(money(Number(row.preliminary_total) / 100), null); // the estimate engine counts in cents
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
  const [leadRows, formal, neighborhoods] = await Promise.all([
    allRows('leads', `select=id,city,address,source,list,lists,preliminary_total:data->preliminary->total&${scope}&deleted_at=is.null&order=created_at.desc,id`),
    allRows('lead_estimates', 'select=lead_id,total&status=neq.draft&voided_at=is.null&order=updated_at.desc,id'),
    restGet('nfip_claim_block_group', 'select=heat,geom_geojson&limit=1000'),
  ]);
  const rows = leadRows.filter((r) => r.source !== 'FSI map');
  const files = await latestEstimatePrices(rows.map((r) => r.id));
  const totals = new Map();
  for (const f of formal) if (!totals.has(f.lead_id)) totals.set(f.lead_id, f.total);

  const leads = rows.map((r) => ({
    lead: leadCode(r.id),
    kind: kindOf(r),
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
