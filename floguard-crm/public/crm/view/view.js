// The limited CRM. Everything shown comes from academy-leads `limited_view`, which sends no names,
// contacts, addresses or parcels. Access itself is decided on the server (server/lib/access.js).
(() => {
  'use strict';
  const AUTHKEY = 'floguard_desk_auth_v1';
  const $ = (id) => document.getElementById(id);
  const usd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 });
  let data = null;
  let map = null;

  const auth = () => { try { return JSON.parse(localStorage.getItem(AUTHKEY)); } catch { return null; } };
  const signIn = () => location.replace('/crm/');

  async function post(url, body, token) {
    const r = await fetch(url, {
      method: 'POST', cache: 'no-store', body: JSON.stringify(body),
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
    });
    const out = await r.json().catch(() => null);
    if (!r.ok) throw Object.assign(new Error('Request failed'), { status: r.status });
    return out;
  }

  // Lead data this browser saved while the account still had the full CRM.
  function clearOldLeads() {
    for (const k of Object.keys(localStorage)) if (k !== AUTHKEY && k !== 'floguard_theme') localStorage.removeItem(k);
    sessionStorage.clear();
  }

  const plural = (n, one, many) => n.toLocaleString('en-US') + ' ' + (n === 1 ? one : many);

  function cell(tr, cls, text, ...more) {
    const td = tr.insertCell();
    td.className = cls;
    td.textContent = text;
    for (const [tag, value, css] of more) {
      const el = document.createElement(tag);
      if (css) el.className = css;
      el.textContent = value;
      td.append(el);
    }
  }

  function render() {
    const area = $('area').value;
    const leads = data.leads.filter((l) => !area || l.area === area);
    const rows = document.createDocumentFragment();
    for (const l of leads) {
      const tr = document.createElement('tr');
      cell(tr, 'job', '', ['strong', l.kind],
        l.scope ? ['p', l.scope] : ['p', 'Scope not known yet', 'none'], ['small', 'Lead ' + l.lead]);
      cell(tr, 'area', l.area);
      if (!l.estimate) cell(tr, 'num none', 'None yet');
      else cell(tr, 'num', usd.format(l.estimate.total), ...(l.estimate.visit_only ? [['small', 'Site visit only']] : []));
      rows.append(tr);
    }
    $('rows').replaceChildren(rows);
    const withPrice = leads.filter((l) => l.estimate).length;
    $('status').textContent = plural(leads.length, 'lead', 'leads') + ', ' + withPrice.toLocaleString('en-US') + ' with an estimate.';
    for (const p of document.querySelectorAll('.pin')) p.setAttribute('aria-pressed', String(p.dataset.area === area));
  }

  function pick(area) {
    $('area').value = area;
    render();
  }

  function drawMap() {
    if (typeof maplibregl === 'undefined') { $('map').textContent = 'The map could not load.'; return; }
    const dark = document.documentElement.dataset.theme === 'dark' ||
      (!document.documentElement.dataset.theme && matchMedia('(prefers-color-scheme: dark)').matches);
    map = new maplibregl.Map({
      container: 'map', center: [-81.0, 29.13], zoom: 9.6, minZoom: 7,
      maxZoom: 12.5, // streets and neighborhoods, never single buildings
      style: 'https://tiles.openfreemap.org/styles/' + (dark ? 'dark' : 'liberty'),
      attributionControl: { compact: true }, dragRotate: false, pitchWithRotate: false,
    });
    map.touchZoomRotate.disableRotation();
    map.addControl(new maplibregl.NavigationControl({ showCompass: false }), 'top-right');
    map.on('load', () => {
      for (const l of map.getStyle().layers) if (/building|housenum|poi/i.test(l.id + (l['source-layer'] || ''))) map.removeLayer(l.id);
      const labels = map.getStyle().layers.find((l) => l.type === 'symbol');
      map.addSource('claims', { type: 'geojson', data: { type: 'FeatureCollection', features: data.neighborhoods.map((n) => ({ type: 'Feature', geometry: n.geometry, properties: { heat: n.heat } })) } });
      map.addLayer({ id: 'claims', type: 'fill', source: 'claims', paint: { 'fill-color': '#1E88C7', 'fill-opacity': ['interpolate', ['linear'], ['get', 'heat'], 0, 0.02, 0.5, 0.3, 1, 0.6] } }, labels && labels.id);
    });
    const bounds = new maplibregl.LngLatBounds();
    for (const a of data.areas) {
      if (!a.center) continue;
      const el = document.createElement('button');
      el.type = 'button';
      el.className = 'pin';
      el.dataset.area = a.area;
      el.textContent = a.leads;
      el.title = a.area;
      el.setAttribute('aria-label', a.area + ', ' + plural(a.leads, 'lead', 'leads'));
      el.setAttribute('aria-pressed', 'false');
      el.addEventListener('click', () => pick($('area').value === a.area ? '' : a.area));
      new maplibregl.Marker({ element: el }).setLngLat(a.center).addTo(map);
      bounds.extend(a.center);
    }
    if (!bounds.isEmpty()) map.fitBounds(bounds, { padding: 48, maxZoom: 11, animate: false });
  }

  async function load() {
    const token = auth()?.token;
    if (!token) return signIn();
    $('retry').hidden = true;
    $('status').textContent = 'Loading leads…';
    try {
      const { user } = await post('/crm/api/academy-auth', { action: 'me' }, token);
      const limited = user.access !== 'full';
      if (limited) clearOldLeads();
      $('who').textContent = user.username;
      $('preview').hidden = limited;
      data = await post('/crm/api/academy-leads', { action: 'limited_view' }, token);
    } catch (e) {
      if (e.status === 401) { localStorage.removeItem(AUTHKEY); return signIn(); }
      $('status').textContent = 'The leads could not load. Check your connection and try again.';
      $('retry').hidden = false;
      return;
    }
    $('area').append(...data.areas.map((a) => new Option(a.area + ' (' + a.leads + ')', a.area)));
    $('content').hidden = false;
    render();
    drawMap();
  }

  $('area').addEventListener('change', render);
  $('retry').addEventListener('click', load);
  $('signout').addEventListener('click', () => { localStorage.removeItem(AUTHKEY); signIn(); });
  load();
})();
