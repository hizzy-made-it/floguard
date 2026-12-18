/* Private PDF history for one saved lead. Files stay out of local lead state,
 * public proposals and the CRM's contact / stage actions. */
(function () {
  'use strict';
  const FG = window.FG;
  const byId = id => document.getElementById(id);
  const form = byId('efForm');
  if (!FG || !form) return;
  const add = byId('efAdd'), retry = byId('efRetry'), history = byId('efHistory');
  const count = byId('efCount'), status = byId('efStatus'), fileInput = byId('efFile');
  const fields = form.querySelector('fieldset');
  const usd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });
  const dateFormat = new Intl.DateTimeFormat('en-US', { dateStyle: 'medium' });
  const maxBytes = 3 * 1024 * 1024;
  const signedOut = 'Sign in again to access estimate files.';
  const restricted = 'Only authorized FloGuard staff can access estimate PDFs.';
  let active = null;

  function current(view) {
    return view && active === view && view.id === FG.leadDrawer.current()?.uuid;
  }
  function message(text, error = false) {
    status.textContent = text;
    status.classList.toggle('ef-error', error);
  }
  function clear() {
    active?.controller.abort();
    active = null;
    form.reset();
    count.textContent = '';
    form.hidden = count.hidden = retry.hidden = add.disabled = true;
    fields.disabled = false;
    add.setAttribute('aria-expanded', 'false');
    history.replaceChildren();
    message('');
  }
  function show(lead) {
    // A background enrichment refresh can repaint the same drawer during data entry.
    if (!lead || lead !== FG.leadDrawer.current() || (current(active) && active.token === getToken())) return;
    clear();
    if (!lead.uuid) return message('Save and sync this lead to add estimate PDFs.');
    if (!getToken()) return message(signedOut, true);
    active = { id: lead.uuid, token: getToken(), controller: new AbortController() };
    load(active);
  }
  FG.estimateFiles = { show, clear };

  // Access can be revoked while the drawer is open. Drop any visible files,
  // cancel pending reads and reset the upload controls on all three actions.
  function deny(view, reason) {
    if (current(view)) {
      clear();
      message(reason, true);
      retry.hidden = false;
    }
    throw Error(reason);
  }
  async function request(view, action, body = {}) {
    if (!current(view) || getToken() !== view.token) deny(view, signedOut);
    let response;
    try {
      response = await fetch('/crm/api/academy-leads', {
        method: 'POST', cache: 'no-store', signal: view.controller.signal,
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + view.token },
        body: JSON.stringify({ action: 'estimate_files_' + action, lead_id: view.id, ...body })
      });
    } catch {
      throw Error('Connection interrupted. Check your connection and try again.');
    }
    const data = await response.json().catch(() => null);
    if (!current(view) || getToken() !== view.token || response.status === 401) deny(view, signedOut);
    if (response.status === 403) deny(view, restricted);
    if (response.status === 413) throw Error('Choose a PDF no larger than 3 MB.');
    if (response.status === 404) throw Error('This lead or file is unavailable. Reload the lead and try again.');
    if (response.status === 429) throw Error('Too many requests. Please wait a minute and try again.');
    if (!response.ok || !data?.ok) {
      throw Error(response.status === 400 && data?.detail ? data.detail : 'Estimate files are unavailable. Please try again.');
    }
    return data;
  }

  function child(parent, tag, text, css) {
    const el = document.createElement(tag);
    el.className = css;
    el.textContent = text;
    parent.append(el);
    return el;
  }
  function version(parent, item, number, view) {
    const card = child(parent, 'article', '', 'ef-version');
    child(card, 'div', item.title || item.filename, 'ef-title');
    const date = dateFormat.format(new Date(item.date + 'T12:00:00'));
    child(card, 'div', date + ' · Version ' + number + ' · ' + item.filename, 'ef-date');
    if (item.full_price == null) {
      child(card, 'div', 'Assessment only  ' + usd.format(item.first_price), 'ef-price');
    } else {
      child(card, 'div', 'First step  ' + usd.format(item.first_price), 'ef-price');
      child(card, 'div', 'Full total  ' + usd.format(item.full_price) + ' (includes first step)', 'ef-price');
    }
    const buttons = child(card, 'div', '', 'ef-actions');
    for (const open of [true, false]) {
      const b = child(buttons, 'button', open ? 'Open PDF' : 'Download', 'btn btn--sm' + (open ? ' p' : ''));
      b.type = 'button';
      b.addEventListener('click', () => read(view, item, b, open));
    }
  }
  async function load(view, notice = '') {
    add.disabled = retry.hidden = true;
    message('Loading estimate files…');
    try {
      const data = await request(view, 'list');
      if (!current(view)) return;
      const files = data.files;
      const fragment = document.createDocumentFragment();
      if (files.length) version(fragment, files[0], files.length, view);
      if (files.length > 1) {
        const older = child(fragment, 'details', '', 'ef-older');
        child(older, 'summary', 'Earlier versions (' + (files.length - 1) + ')', '');
        files.slice(1).forEach((item, i) => version(older, item, files.length - 1 - i, view));
      }
      history.replaceChildren(fragment);
      count.hidden = !files.length;
      count.textContent = String(files.length);
      add.disabled = false;
      message(notice || (files.length ? '' : 'No PDFs saved for this lead yet.'));
    } catch (e) {
      if (!current(view)) return;
      history.replaceChildren();
      count.hidden = true;
      message((notice ? notice + ' ' : '') + e.message, true);
      retry.hidden = false;
    }
  }
  retry.addEventListener('click', () => current(active) ? load(active) : show(FG.leadDrawer.current()));

  async function read(view, item, button, open) {
    if (!current(view)) return;
    // Start the new tab inside the user's click, before waiting for the private file.
    const tab = open ? window.open('about:blank', '_blank') : null;
    if (open && !tab) return message('The browser blocked the new tab. Use Download to save a copy.', true);
    if (tab) tab.opener = null;
    button.disabled = true;
    message('Loading PDF…');
    try {
      const data = await request(view, 'read', { id: item.id });
      if (!current(view)) return tab?.close();
      const binary = atob(data.pdf_base64);
      if (!binary.startsWith('%PDF-')) throw Error('This file is not a valid PDF.');
      const bytes = Uint8Array.from(binary, c => c.charCodeAt(0));
      const url = URL.createObjectURL(new Blob([bytes], { type: 'application/pdf' }));
      setTimeout(() => URL.revokeObjectURL(url), 60000);
      if (tab) {
        if (!tab.closed) tab.location.replace(url);
      } else {
        const a = document.createElement('a');
        a.href = url;
        a.download = data.filename || 'FloGuard-estimate.pdf';
        a.click();
      }
      message('');
    } catch (e) {
      tab?.close();
      if (current(view)) message(e.message, true);
    } finally {
      button.disabled = false;
    }
  }

  function edit(open) {
    form.hidden = !open;
    add.setAttribute('aria-expanded', String(open));
    if (open) {
      byId('efDate').value = new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/New_York' }).format(new Date());
      message('');
      fileInput.focus();
    } else {
      form.reset();
      message(history.childElementCount ? '' : 'No PDFs saved for this lead yet.');
      add.focus();
    }
  }
  add.addEventListener('click', () => edit(form.hidden));
  byId('efCancel').addEventListener('click', () => edit(false));
  fileInput.addEventListener('change', () => {
    const file = fileInput.files[0];
    if (file && !byId('efTitle').value.trim()) {
      byId('efTitle').value = file.name.replace(/\.pdf$/i, '').replace(/[_-]+/g, ' ').slice(0, 120);
    }
  });
  function encode(file, signal) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      const abort = () => reader.abort();
      signal.addEventListener('abort', abort, { once: true });
      reader.onloadend = () => signal.removeEventListener('abort', abort);
      reader.onabort = () => reject(Error('Upload canceled.'));
      reader.onerror = () => reject(Error('Cannot read this file. Choose a local PDF.'));
      reader.onload = () => resolve(reader.result.split(',')[1]);
      reader.readAsDataURL(file);
    });
  }
  form.addEventListener('submit', async event => {
    event.preventDefault();
    const view = active;
    if (!current(view) || fields.disabled || form.hidden) return;
    const file = fileInput.files[0];
    const title = byId('efTitle').value.trim(), date = byId('efDate').value;
    const first_price = byId('efFirst').valueAsNumber;
    const full_price = byId('efFull').value === '' ? null : byId('efFull').valueAsNumber;
    if (!file?.size || !/\.pdf$/i.test(file.name)) return message('Choose a PDF file.', true);
    if (file.size > maxBytes) return message('Choose a PDF no larger than 3 MB.', true);
    if (file.name.length > 180) return message('Shorten the filename to 180 characters or fewer.', true);
    if (!title) return message('Enter an estimate title.', true);
    if (full_price != null && full_price < first_price) return message('The full total must include the first step.', true);
    fields.disabled = add.disabled = true;
    message('Saving PDF…');
    try {
      const pdf_base64 = await encode(file, view.controller.signal);
      if (!current(view)) return;
      const result = await request(view, 'upload', { filename: file.name, date, title, first_price, full_price, pdf_base64 });
      if (!current(view)) return;
      edit(false);
      await load(view, result.duplicate ? 'This PDF is already saved.' : 'PDF saved.');
    } catch (e) {
      if (current(view)) {
        message(e.message, true);
        add.disabled = false;
      }
    } finally {
      if (current(view)) fields.disabled = false;
    }
  });
})();
