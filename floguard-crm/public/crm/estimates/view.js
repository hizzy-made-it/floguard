// This page is a read-only view. Session validation and lead access live in academy-leads.
(() => {
  'use strict';
  const $ = id => document.getElementById(id);
  const authKey = 'floguard_desk_auth_v1';
  const canonical = new URL('/crm/estimates/', location.origin).href;
  const usd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });
  const day = new Intl.DateTimeFormat('en-US', { dateStyle: 'medium', timeZone: 'UTC' });
  const tabs = [...document.querySelectorAll('[data-type]')];
  const blobs = new Set();
  let view;
  function token() {
    try { return JSON.parse(localStorage.getItem(authKey))?.token || ''; }
    catch { return ''; }
  }
  function clear() {
    view?.controller.abort();
    view = null;
    for (const url of blobs) URL.revokeObjectURL(url);
    blobs.clear();
    $('desk').hidden = true;
    $('results').replaceChildren();
    $('search').value = '';
    for (const id of ['allCount','plansCount','assessmentsCount','summary','copyStatus','alert']) $(id).textContent = '';
  }
  function gate(reason, mode) {
    clear();
    $('gate').hidden = false;
    $('reason').textContent = reason;
    $('login').hidden = mode !== 'login';
    $('retry').hidden = mode !== 'retry';
  }
  function active(ctx) {
    return ctx === view && !!ctx && ctx.token === token();
  }
  async function call(ctx, action, params) {
    if (!active(ctx)) throw Error('Session changed');
    const response = await fetch('/crm/api/academy-leads', {
      method: 'POST', cache: 'no-store', signal: ctx.controller.signal,
      headers: { Authorization: 'Bearer ' + ctx.token, 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'estimate_files_' + action, ...params })
    });
    if (!active(ctx)) throw Error('Session changed');
    if (response.status === 401) gate('Please sign in again to view estimates.', 'login');
    if (response.status === 403) gate('Only authorized FloGuard staff can view estimates. Check your account with the CRM administrator.');
    if (!response.ok) throw Error('Request failed');
    const data = await response.json();
    if (!active(ctx) || !data.ok) throw Error('Request failed');
    return data;
  }
  async function openFile(ctx, lead, file, download, button) {
    if (!active(ctx)) return refresh();
    $('alert').textContent = '';
    const tab = download ? null : window.open('about:blank', '_blank');
    if (tab) tab.opener = null;
    button.disabled = true;
    try {
      const data = await call(ctx, 'read', { lead_id: lead.lead_id, id: file.id });
      const bytes = Uint8Array.from(atob(data.pdf_base64), c => c.charCodeAt(0));
      const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
      if (!active(ctx) || Array.from(hash, n => n.toString(16).padStart(2, '0')).join('') !== file.id ||
          data.filename !== file.filename) throw Error('File mismatch');
      const url = URL.createObjectURL(new Blob([bytes], { type: 'application/pdf' }));
      blobs.add(url);
      if (tab && !tab.closed) tab.location.replace(url);
      else {
        const anchor = document.createElement('a');
        anchor.href = url;
        anchor.download = file.filename;
        anchor.click();
        if (!download) $('alert').textContent = 'The PDF downloaded because the browser blocked a new tab.';
      }
      setTimeout(() => { URL.revokeObjectURL(url); blobs.delete(url); }, 90000);
    } catch {
      if (tab && !tab.closed) tab.close();
      if (active(ctx)) $('alert').textContent = 'Could not load the PDF for ' + lead.name + '. Refresh the dashboard and try again.';
    } finally { button.disabled = false; }
  }
  function el(tag, css, text) {
    const node = document.createElement(tag);
    if (css) node.className = css;
    if (text != null) node.textContent = text;
    return node;
  }
  function site(lead) {
    const street = String(lead.address || '').trim();
    if (street.includes(',')) return street;
    return [street, [lead.city, lead.zip].filter(Boolean).join(' ')].filter(Boolean).join(', ');
  }
  function row(ctx, lead) {
    const article = el('article', 'row');
    const person = el('div');
    person.append(el('h2', '', lead.name), el('div', 'detail', site(lead)));
    const proposal = el('div'), title = el('div', 'estimate'), date = el('div', 'detail');
    const first = el('div', 'price'), full = el('div', 'price full');
    const actions = el('div', 'actions');
    const open = el('button', 'open', 'Open PDF'), save = el('button', 'save');
    save.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3v12m-5-5 5 5 5-5M4 15v5h16v-5"/></svg>';
    actions.append(open, save);
    proposal.append(title, date);
    let selected;
    function select(file) {
      selected = file;
      title.textContent = file.title;
      date.textContent = day.format(new Date(file.date)) + (file.full_price == null ? ' · Assessment only' : '');
      first.replaceChildren(el('b', '', 'First step'), usd.format(file.first_price));
      full.replaceChildren(el('b', '', 'Full price'), file.full_price == null ? el('span','pending','After review') : usd.format(file.full_price));
      save.title = 'Download PDF for ' + lead.name;
      save.setAttribute('aria-label', save.title);
      open.setAttribute('aria-label', 'Open PDF for ' + lead.name);
    }
    select(lead.files[0]);
    if (lead.files.length > 1) {
      const versions = el('select');
      versions.setAttribute('aria-label', 'Versions for ' + lead.name);
      lead.files.forEach((file, i) => versions.add(new Option(
        (i === 0 ? 'Latest' : 'Version ' + (lead.files.length - i)) + ' · ' + day.format(new Date(file.date)), String(i))));
      versions.onchange = () => select(lead.files[versions.selectedIndex]);
      proposal.append(versions);
    }
    open.onclick = () => openFile(ctx, lead, selected, false, open);
    save.onclick = () => openFile(ctx, lead, selected, true, save);
    article.append(person, proposal, first, full, actions);
    return article;
  }
  function render() {
    const ctx = view;
    if (!active(ctx)) return;
    const filter = $('search').value.trim().toLowerCase();
    const matches = ctx.leads.filter(l => [l.name,site(l),...l.files.map(f => f.title)].join(' ').toLowerCase().includes(filter));
    const type = lead => lead.files[0].full_price == null ? 'assessments' : 'plans';
    const visible = matches.filter(l => ctx.filter === 'all' || type(l) === ctx.filter);
    for (const tab of tabs) {
      const key = tab.dataset.type;
      tab.setAttribute('aria-pressed', String(ctx.filter === key));
      $(key + 'Count').textContent = matches.filter(l => key === 'all' || type(l) === key).length;
    }
    $('results').replaceChildren(...visible.map(l => row(ctx, l)));
    $('empty').hidden = visible.length !== 0;
    $('empty').textContent = ctx.leads.length ? 'No estimates match these filters.' : 'No estimates have been uploaded yet.';
    $('summary').textContent = visible.length + ' of ' + ctx.leads.length + (ctx.leads.length === 1 ? ' lead' : ' leads');
  }
  async function refresh() {
    gate('Loading estimates…');
    const session = token();
    if (!session) return gate('Use your FloGuard CRM account to view private customer estimates.', 'login');
    const ctx = { token: session, controller: new AbortController(), filter: 'all', leads: [] };
    view = ctx;
    try {
      let offset = 0;
      const byLead = new Map();
      do {
        const page = await call(ctx, 'dashboard', { offset });
        for (const lead of page.estimates) byLead.set(lead.lead_id, lead);
        if (page.next_offset != null && !(page.next_offset > offset)) throw Error('Invalid page');
        offset = page.next_offset;
      } while (offset != null);
      if (!active(ctx)) return;
      ctx.leads = [...byLead.values()].sort((a,b) => b.files[0].date.localeCompare(a.files[0].date) || a.name.localeCompare(b.name));
      render();
      $('gate').hidden = true;
      $('desk').hidden = false;
    } catch {
      if (active(ctx)) gate('Estimates could not be loaded. Check your connection and try again.', 'retry');
    }
  }
  tabs.forEach(tab => tab.onclick = () => { if (active(view)) { view.filter = tab.dataset.type; render(); } });
  $('retry').onclick = refresh;
  $('search').oninput = render;
  $('copy').onclick = async () => {
    try { await navigator.clipboard.writeText(canonical); $('copyStatus').textContent = 'Link copied. Staff sign-in is required.'; }
    catch { $('copyStatus').textContent = 'Copy this staff link manually — ' + canonical; }
  };
  addEventListener('storage', event => {
    if ((event.key === null || event.key === authKey) && (view?.token || '') !== token()) refresh();
  });
  addEventListener('pagehide', clear);
  addEventListener('pageshow', event => { if (event.persisted) refresh(); });
  refresh();
})();
