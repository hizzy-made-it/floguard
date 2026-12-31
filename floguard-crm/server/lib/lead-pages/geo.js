/**
 * Free public GIS lookups for a lead's address. Every call has a timeout and never throws to the
 * caller: a missing piece only downgrades the page from "full" to "simple".
 *
 *   geocode     US Census geocoder (point lands on the street centerline)
 *   parcel      Volusia County parcels (Pictometry_Parcels/MapServer/0), matched by house number
 *   aerial      Volusia 2021 ImageServer -> Volusia 2018 3-in MapServer -> USGS imagery (any US address)
 *   elevation   USGS 3DEP lidar getSamples on a grid inside the lot (metres)
 *
 * Only geometry and lot size are kept from the parcel record (never owner, sale or value fields).
 */

const R = 6378137;
export const toMerc = ([lon, lat]) => [
  (R * lon * Math.PI) / 180,
  R * Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360)),
];
export const fromMerc = ([x, y]) => [
  (x / R) * (180 / Math.PI),
  (2 * Math.atan(Math.exp(y / R)) - Math.PI / 2) * (180 / Math.PI),
];

async function getJson(url, { fetchImpl = globalThis.fetch, timeoutMs = 10000, body } = {}) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const init = { signal: ctrl.signal };
    if (body) {
      init.method = 'POST';
      init.headers = { 'Content-Type': 'application/x-www-form-urlencoded' };
      init.body = body;
    }
    const r = await fetchImpl(url, init);
    if (!r.ok) {
      console.error('[lead-page:gis]', new URL(url).host, 'status', r.status);
      return null;
    }
    const j = await r.json();
    if (j?.error) console.error('[lead-page:gis]', new URL(url).host, 'error', JSON.stringify(j.error).slice(0, 160));
    return j && !j.error ? j : null;
  } catch (e) {
    console.error('[lead-page:gis]', new URL(url).host, String(e?.name || e).slice(0, 60));
    return null;
  } finally {
    clearTimeout(t);
  }
}

async function getBytes(url, { fetchImpl = globalThis.fetch, timeoutMs = 12000 } = {}) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const r = await fetchImpl(url, { signal: ctrl.signal });
    const type = String(r.headers?.get?.('content-type') || '');
    if (!r.ok || (type && !/^image\//i.test(type))) {
      console.error('[lead-page:img]', new URL(url).host, r.status, type.slice(0, 40));
      return null;
    }
    const buf = Buffer.from(await r.arrayBuffer());
    return buf.length > 2000 ? buf : null;
  } catch (e) {
    console.error('[lead-page:img]', new URL(url).host, String(e?.name || e).slice(0, 60));
    return null;
  } finally {
    clearTimeout(t);
  }
}

/** "504 NW 31st St, Gainesville FL" -> { number: '504', street: 'NW 31ST ST' } */
export function splitAddress(address) {
  const s = String(address || '').trim();
  const m = s.match(/^\s*(\d+[A-Za-z]?)\s+([^,]+)/);
  if (!m) return { number: '', street: '' };
  return { number: m[1], street: m[2].trim().toUpperCase() };
}

export async function geocode(address, city, opts = {}) {
  const one = [address, city && !String(address).toLowerCase().includes(String(city).toLowerCase()) ? city : ''].filter((v) => v && String(v).trim()).join(', ');
  if (!splitAddress(address).number) return null; // need a street number to place the lot
  const q = /\bFL\b|Florida/i.test(one) ? one : `${one}, FL`;
  const url =
    'https://geocoding.geo.census.gov/geocoder/locations/onelineaddress?benchmark=Public_AR_Current&format=json&address=' +
    encodeURIComponent(q);
  const j = await getJson(url, opts);
  const matches=j?.result?.addressMatches || [];
  const m = matches.length===1 ? matches[0] : null;
  if (!m?.coordinates) return null;
  return { lon: m.coordinates.x, lat: m.coordinates.y, matched: String(m.matchedAddress || '') };
}

const PARCEL_URL =
  process.env.LEAD_PAGE_PARCEL_URL ||
  'https://maps2.vcgov.org/arcgis/rest/services/Pictometry_Parcels/MapServer/0/query';

function ringArea(ring) {
  let a = 0;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) a += (ring[j][0] + ring[i][0]) * (ring[j][1] - ring[i][1]);
  return Math.abs(a / 2);
}

export function pointInRing([x, y], ring) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i];
    const [xj, yj] = ring[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

function distToSeg(p, a, b) {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const L = dx * dx + dy * dy;
  let t = L ? ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / L : 0;
  t = Math.max(0, Math.min(1, t));
  const q = [a[0] + t * dx, a[1] + t * dy];
  return { d: Math.hypot(p[0] - q[0], p[1] - q[1]), q };
}

// Match complete street names and directions. Never substitute a nearby address.
const aliases={NORTH:'N',SOUTH:'S',EAST:'E',WEST:'W',ROAD:'RD',STREET:'ST',DRIVE:'DR',AVENUE:'AVE',BOULEVARD:'BLVD',COURT:'CT',LANE:'LN',PLACE:'PL',TERRACE:'TER',CIRCLE:'CIR',TRAIL:'TRL',TR:'TRL',PARKWAY:'PKWY',HIGHWAY:'HWY'};
function streetKey(value){
  const {number,street}=splitAddress(value);
  if(!number||!street)return '';
  return number.toUpperCase()+' '+street.replace(/\./g,'').split(/\s+/).map(t=>aliases[t]||t).join(' ');
}
/** "6 OAK CIRCLE PORT ORANGE FL 32128" -> "6 OAK CIRCLE". People often leave the commas out. */
export function streetLine(address,city){
  const s=String(address||'').trim().replace(/[\s,]+(?:FL|FLORIDA)\b\.?(?:[\s,]+\d{5}(?:-\d{4})?)?\s*$/i,''), town=String(city||'').trim();
  return town&&s.toLowerCase().endsWith(' '+town.toLowerCase())?s.slice(0,-town.length).replace(/[\s,]+$/,''):s;
}
const DIRECTION=/^(?:N|S|E|W|NE|NW|SE|SW)$/;
/**
 * The county's own record for an address, without a geocoder. Census misses some streets and places others
 * too far from the lot. Returns null unless exactly one lot fits.
 */
export async function parcelByAddress(address,city,opts={}){
  const line=streetLine(address,city), want=streetKey(line), town=String(city||'').trim().toUpperCase();
  if(!want)return null;
  if(/\b(?:UNIT|APT|APARTMENT|SUITE|BLDG|CONDO)\b|#/i.test(line)){opts.onAmbiguous?.();return null;}
  const plain=key=>key.split(' ').filter((t,i,all)=>!(DIRECTION.test(t)&&(i===1||i===all.length-1))).join(' ');
  const [number,...words]=plain(want).split(' ');
  // The suffix has several spellings, so ask for the name alone and compare whole streets below.
  const name=(words.length>1?words.slice(0,-1):words).join(' ').replace(/[^A-Z0-9 ]/g,'%');
  if(!name)return null;
  const p=new URLSearchParams({where:`ADDRFULL LIKE '${number} %${name}%'`,outFields:'ADDRFULL,CITYNAME,ZIP1,LANDSQFT',returnGeometry:'true',outSR:'4326',f:'json'});
  const j=await getJson(PARCEL_URL+'?'+p,{...opts,timeoutMs:9000});
  if(!Array.isArray(j?.features)||j.exceededTransferLimit)return null;
  const zip=String(address).match(/\b\d{5}(?:-\d{4})?\s*(?:,|$)/)?.[0].slice(0,5);
  const rows=j.features.map(f=>{const a=f.attributes||{};return {label:String(a.ADDRFULL||'').trim(),city:String(a.CITYNAME||'').trim().toUpperCase(),zip:String(a.ZIP1||''),lot:a.LANDSQFT,rings:f.geometry?.rings};});
  const near=r=>zip&&r.zip?r.zip.startsWith(zip):!!town&&r.city===town;
  let found=rows.filter(r=>streetKey(r.label)===want);
  if(found.length>1)found=found.filter(near);
  // A missing or extra N, S, E or W is fine only in the customer's own town.
  if(!found.length&&!rows.some(r=>streetKey(r.label)===want))found=rows.filter(r=>plain(streetKey(r.label))===plain(want)&&near(r));
  if(found.length>1){opts.onAmbiguous?.();return null;}
  const [r]=found, ring=r?.rings?.reduce((a,b)=>ringArea(a)>ringArea(b)?a:b,[[0,0]]);
  if(!ring||ring.length<4||!ring.every(q=>Number.isFinite(q[0])&&Number.isFinite(q[1]))||!ringArea(ring))return null;
  const mid=[0,1].map(k=>(Math.min(...ring.map(q=>q[k]))+Math.max(...ring.map(q=>q[k])))/2);
  return {geo:{lon:mid[0],lat:mid[1],matched:[r.label,r.city].filter(Boolean).join(', ')},
    parcel:{ring,streetMatch:r.rings.length===1,source:'Volusia County',lot_sqft:Number(r.lot)||null}};
}
const STATE_PARCEL='https://ca.dep.state.fl.us/arcgis/rest/services/Map_Direct/Boundaries/MapServer/16/query';
export async function findParcel(pt,address,opts={}){
  const expected=streetKey(address);
  if(!expected||!Number.isFinite(pt.lat)||!Number.isFinite(pt.lon))return null;
  const exact=expected===streetKey(pt.matched);
  const ambiguous=()=>{opts.onAmbiguous?.();return null;};
  if (/\b(?:UNIT|APT|APARTMENT|SUITE|BLDG|CONDO)\b|#/i.test(address))return ambiguous();
  async function query(state){
    const p=new URLSearchParams({
      geometry:pt.lon+','+pt.lat,geometryType:'esriGeometryPoint',inSR:'4326',
      spatialRel:'esriSpatialRelIntersects',distance:'70',units:'esriSRUnit_Meter',
      outFields:state?'PHY_ADDR1,PHY_CITY,PHY_ZIPCD':'ADRNO,ADDRFULL,LANDSQFT',
      returnGeometry:'true',outSR:'4326',f:'json'
    });
    const j=await getJson((state?STATE_PARCEL:PARCEL_URL)+'?'+p,{...opts,timeoutMs:Math.min(opts.timeoutMs||5500,5500)});
    if(!Array.isArray(j?.features))return null;
    if(j.exceededTransferLimit)return ambiguous();
    const labels=j.features.map(f=>String((state?f.attributes?.PHY_ADDR1:f.attributes?.ADDRFULL)||''));
    if(labels.some(s=>streetKey(s.replace(/\s*(?:\b(?:UNIT|APT|APARTMENT|SUITE|BLDG|CONDO)\b|#).*$/i,''))===expected &&
        /(?:\b(?:UNIT|APT|APARTMENT|SUITE|BLDG|CONDO)\b|#)/i.test(s)))return ambiguous();
    const rows=j.features.filter(f=>{
      const a=f.attributes||{};
      const label=state?a.PHY_ADDR1:a.ADDRFULL;
      const zip=String(pt.matched||'').match(/\b\d{5}\b/)?.[0];
      if(state&&zip&&a.PHY_ZIPCD&&String(a.PHY_ZIPCD)!==zip)return false;
      return streetKey(label)===expected;
    });
    if(rows.length>1)return ambiguous();
    if(!rows.length)return null;
    const rings=rows[0].geometry?.rings;
    if(!rings?.length)return null;
    const ring=rings.reduce((a,b)=>ringArea(a)>ringArea(b)?a:b);
    if(ring.length<4||!ring.every(p=>Number.isFinite(p[0])&&Number.isFinite(p[1]))||!ringArea(ring))return null;
    const xy=toMerc([pt.lon,pt.lat]);
    if(!pointInRing([pt.lon,pt.lat],ring)&&!ring.some((p,i)=>i&&distToSeg(xy,toMerc(ring[i-1]),toMerc(p)).d<85))return null;
    return {ring,streetMatch:exact&&rings.length===1,source:state?'Florida DEP 2023':'Volusia County',lot_sqft:Number(rows[0].attributes.LANDSQFT)||null};
  }
  const primary=await query(false);
  return primary || (opts.disableFallback?null:await query(true));
}

/** Street-side midpoint of the lot: the edge closest to the geocoded (street centerline) point. */
export function frontage(ring, streetPt) {
  let best = null;
  for (let i = 0; i < ring.length - 1; i++) {
    const a = toMerc(ring[i]);
    const b = toMerc(ring[i + 1]);
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (len < 3) continue;
    const mid = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
    const { d } = distToSeg(toMerc([streetPt.lon, streetPt.lat]), a, b);
    if (!best || d < best.d) best = { d, a, b, mid };
  }
  return best ? { mid: fromMerc(best.mid), a: fromMerc(best.a), b: fromMerc(best.b) } : null;
}

const IMAGERY = () =>
  (process.env.LEAD_PAGE_IMAGERY ||
    [
      'image|https://maps2.vcgov.org/arcgis/rest/services/Aerial_2021/ImageServer/exportImage|Volusia County aerial (2021)',
      'map|https://maps2.vcgov.org/arcgis/rest/services/Aerials/MapServer/export|layers=show:1,2|Volusia County 3-in. aerial (2018)',
      'map|https://basemap.nationalmap.gov/arcgis/rest/services/USGSImageryOnly/MapServer/export||USGS National Map imagery',
    ].join(';'))
    .split(';')
    .map((s) => s.split('|'))
    .map((p) => (p[0] === 'image' ? { kind: 'image', url: p[1], extra: '', credit: p[2] } : { kind: 'map', url: p[1], extra: p[2] || '', credit: p[3] }));

/**
 * Frame around the lot (16:9, ~2.4x the lot), in Web Mercator so pixels map linearly.
 * Returns { jpeg, extent:{xmin,ymin,xmax,ymax}, width, height, credit } or null.
 */
export function frameFor(ring, { width = 1200, height = 675 } = {}) {
  const pts = ring.map(toMerc);
  const xs = pts.map((p) => p[0]);
  const ys = pts.map((p) => p[1]);
  const cx = (Math.min(...xs) + Math.max(...xs)) / 2;
  const cy = (Math.min(...ys) + Math.max(...ys)) / 2;
  const w = Math.max(...xs) - Math.min(...xs);
  const h = Math.max(...ys) - Math.min(...ys);
  const half = Math.max((w * 2.4) / 2, ((h * 2.4) / 2) * (width / height), 38);
  const halfY = half * (height / width);
  return { xmin: cx - half, xmax: cx + half, ymin: cy - halfY, ymax: cy + halfY, width, height };
}

/** Tighter 5:4 frame for the estimate PDF: the lot fills about four fifths of the picture. */
export function planFrame(ring) {
  const { xmin, xmax, ymin, ymax } = bounds(ring.map(toMerc));
  const half = Math.max(((xmax - xmin) * 1.22) / 2, ((ymax - ymin) * 1.22 * 1.25) / 2, 19);
  const [cx, cy, halfY] = [(xmin + xmax) / 2, (ymin + ymax) / 2, half / 1.25];
  return { xmin: cx - half, xmax: cx + half, ymin: cy - halfY, ymax: cy + halfY, width: 1350, height: 1080 };
}

export async function fetchAerial(frame, opts = {}) {
  const { xmin, ymin, xmax, ymax, width, height } = frame;
  const candidates=IMAGERY();
  const attempt=async src=>{
    const p = new URLSearchParams({
      bbox: [xmin, ymin, xmax, ymax].join(','),
      bboxSR: '3857',
      imageSR: '3857',
      size: `${width},${height}`,
      format: 'jpg',
      f: 'json',
    });
    if (src.kind === 'map') {
      p.set('transparent', 'false');
      p.set('dpi', '96');
      for (const kv of src.extra.split('&').filter(Boolean)) {
        const [k, v] = kv.split('=');
        p.set(k, v);
      }
    } else {
      p.set('interpolation', 'RSP_BilinearInterpolation');
    }
    const meta = await getJson(`${src.url}?${p}`, opts);
    const href = meta?.href;
    const ext = meta?.extent;
    if (!href || !ext || ![ext.xmin,ext.ymin,ext.xmax,ext.ymax].every(Number.isFinite) ||
        ext.xmax<=ext.xmin || ext.ymax<=ext.ymin) throw Error('No extent');
    if (!opts.fetchImpl && (new URL(href).protocol!=='https:' || new URL(href).hostname!==new URL(src.url).hostname)) throw Error('Unexpected imagery host');
    const jpeg = await getBytes(href, opts);
    if (!jpeg || jpeg[0]!==255 || jpeg[1]!==216) throw Error('No JPEG');
    return {
      jpeg,
      extent: { xmin: ext.xmin, ymin: ext.ymin, xmax: ext.xmax, ymax: ext.ymax },
      width: meta.width || width,
      height: meta.height || height,
      credit: src.credit,
    };
  };
  // Parallel tile requests keep a hung county server from blocking USGS.
  try{return await Promise.any(candidates.map(attempt));}catch{return null;}
}

const ELEV_URL =
  process.env.LEAD_PAGE_ELEVATION_URL ||
  'https://elevation.nationalmap.gov/arcgis/rest/services/3DEPElevation/ImageServer/getSamples';

const bounds = (pts) => ({
  xmin: Math.min(...pts.map((p) => p[0])),
  xmax: Math.max(...pts.map((p) => p[0])),
  ymin: Math.min(...pts.map((p) => p[1])),
  ymax: Math.max(...pts.map((p) => p[1])),
});

/** Ground heights in feet for up to ~200 points, in the order given. NaN where there is no reading. */
async function heights(pts, opts) {
  const body = new URLSearchParams({
    geometry: JSON.stringify({ points: pts, spatialReference: { wkid: 4326 } }),
    geometryType: 'esriGeometryMultipoint',
    returnFirstValueOnly: 'true',
    f: 'json',
  }).toString();
  const j = await getJson(ELEV_URL, { ...opts, body, timeoutMs: opts.heightsMs || Math.min(9000, opts.timeoutMs || 9000) });
  const out = pts.map(() => NaN);
  for (const s of j?.samples || []) {
    const z = s.value == null || s.value === '' ? NaN : Number(s.value);
    if (z > -50 && z < 500 && s.locationId in out) out[s.locationId] = Math.round(z * 3.28084 * 100) / 100;
  }
  return out;
}

/**
 * Even grid of ground heights over a whole frame, north row first, or null when readings are missing.
 * One request of about the size used for the lot: the USGS service times out when several run at once.
 */
export async function sampleFrame(frame, opts = {}, nx = 16, ny = 12) {
  const pts = [];
  for (let j = 0; j < ny; j++) {
    for (let i = 0; i < nx; i++) {
      pts.push(fromMerc([
        frame.xmin + ((i + 0.5) / nx) * (frame.xmax - frame.xmin),
        frame.ymax - ((j + 0.5) / ny) * (frame.ymax - frame.ymin),
      ]));
    }
  }
  const z = await heights(pts, opts);
  if (z.filter(Number.isFinite).length < z.length * 0.9) return null;
  // Fill the odd gap from its neighbor along the row.
  z.forEach((v, i) => {
    if (!Number.isFinite(v)) z[i] = Number.isFinite(z[i - 1]) ? z[i - 1] : z.slice(i).find(Number.isFinite);
  });
  return z.every(Number.isFinite) ? { nx, ny, z } : null;
}

/** One reading near each side of the lot, so the estimate can compare them. */
export function lotSpots(points) {
  if (!points?.length) return [];
  const xy = points.map((p) => toMerc([p.lon, p.lat]));
  const { xmin, xmax, ymin, ymax } = bounds(xy);
  const [cx, cy] = [(xmin + xmax) / 2, (ymin + ymax) / 2];
  const used = new Set();
  const out = [];
  for (const [name, dx, dy] of [['North side', 0, 1], ['East side', 1, 0], ['South side', 0, -1], ['West side', -1, 0]]) {
    const target = [cx + dx * (xmax - xmin) * 0.4, cy + dy * (ymax - ymin) * 0.4];
    const far = (i) => Math.hypot(xy[i][0] - target[0], xy[i][1] - target[1]);
    const best = xy.map((_, i) => i).filter((i) => !used.has(i)).sort((a, b) => far(a) - far(b))[0];
    if (best === undefined) break;
    used.add(best);
    out.push({ name, x: xy[best][0], y: xy[best][1], z: points[best].z });
  }
  return out;
}

/** Grid of ~150 lidar samples inside the lot. Returns [{lon,lat,z}] (z in feet) or null. */
export async function sampleElevation(ring, opts = {}) {
  const lons = ring.map((p) => p[0]);
  const lats = ring.map((p) => p[1]);
  const [x0, x1, y0, y1] = [Math.min(...lons), Math.max(...lons), Math.min(...lats), Math.max(...lats)];
  const N = 14;
  const pts = [];
  for (let i = 0; i < N; i++) {
    for (let j = 0; j < N; j++) {
      const p = [x0 + ((i + 0.5) / N) * (x1 - x0), y0 + ((j + 0.5) / N) * (y1 - y0)];
      if (pointInRing(p, ring)) pts.push(p);
    }
  }
  if (pts.length < 12) return null;
  const samples = (await heights(pts, opts)).map((z, id) => ({ id, z })).filter((s) => Number.isFinite(s.z));
  if (samples.length < 12) return null;
  return {
    cell: { dlon: (x1 - x0) / N, dlat: (y1 - y0) / N },
    points: samples.map((s) => ({ lon: pts[s.id][0], lat: pts[s.id][1], z: s.z })),
  };
}

/** Low ground = the lowest quarter of the lot, if the lot actually has a bowl (>= 0.3 ft relief). */
export function lowGround(elev) {
  if (!elev?.points?.length) return null;
  const zs = elev.points.map((p) => p.z).sort((a, b) => a - b);
  const min = zs[0];
  const max = zs[zs.length - 1];
  if (max - min < 0.3) return { flat: true, min, max, cells: [], low: null };
  const cut = zs[Math.floor(zs.length * 0.25)];
  const cells = elev.points.filter((p) => p.z <= cut);
  const low = elev.points.reduce((a, b) => (b.z < a.z ? b : a));
  return { flat: false, min, max, cells, low, cut };
}

/** Everything the page needs, best effort, in about 25 s worst case. */
export async function enrichAddress(address, city, opts = {}) {
  const out = { geo: null, parcel: null, front: null, frame: null, aerial: null, elev: null };
  const started = Date.now();
  opts={...opts,timeoutMs:Math.min(opts.timeoutMs||4800,4800)};
  const onAmbiguous=()=>{out.ambiguous=true;};
  if (opts.plan) Object.assign(out, await parcelByAddress(address, city, {...opts,onAmbiguous}));
  if (!out.parcel && !out.ambiguous) {
    out.geo = await geocode(address, city, opts);
    if (!out.geo) return out;
    out.parcel = await findParcel(out.geo,opts.plan?streetLine(address,city):address,{...opts,onAmbiguous});
  }
  if(out.ambiguous)out.parcel=null;
  if (!out.parcel) return out;
  out.front = frontage(out.parcel.ring, out.geo);
  out.frame = (opts.plan ? planFrame : frameFor)(out.parcel.ring);
  const [aerial, elev] = await Promise.all([fetchAerial(out.frame, opts), sampleElevation(out.parcel.ring, opts)]);
  out.aerial = aerial;
  // USGS often answers the second time.
  out.elev = elev || (opts.plan && Date.now() - started < 24000 ? await sampleElevation(out.parcel.ring, opts) : null);
  // The lot's own heights decide whether the map is verified, so the picture's grid waits until they are in.
  out.grid = opts.plan && out.elev ? await sampleFrame(out.frame, opts) : null;
  // Callers wait 58 s, so ask again only with room for a full request.
  if (opts.plan && out.elev && !out.grid && Date.now() - started < 40000) out.grid = await sampleFrame(out.frame, opts);
  return out;
}
