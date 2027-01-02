// Prerendered pages can include this script in <head> before the body exists.
function initializeFloGuardAnalytics() {
  // Load only on public production pages after a visitor opts in.
  (() => {
    const id = 'G-F6R8YM05VK';
    const hosts = ["floguardfl.com","www.floguardfl.com"];
    const allowed = () => hosts.includes(location.hostname) && /^\/(?:(?:about|process|case-studies|contact|(?:services|blog|areas)(?:\/[a-z0-9-]+)?))?\/?$/i.test(location.pathname);
    if (!allowed() || navigator.globalPrivacyControl || navigator.doNotTrack === '1') return;
    const key = 'analytics-choice-' + id;
    let active = false;
    let lastPath = location.pathname;
    let page = () => {};
    let choice;
    try { choice = localStorage.getItem(key); } catch { /* session only */ }

    function start() {
      if (active || !allowed() || document.querySelector('script[src*="googletagmanager.com/gtag"]')) return;
      active = true;
      window.dataLayer = window.dataLayer || [];
      function tag() { window.dataLayer.push(arguments); }
      tag('consent', 'default', { analytics_storage: 'granted', ad_storage: 'denied', ad_user_data: 'denied', ad_personalization: 'denied' });
      // Set URL defaults before the Google tag emits its automatic page view.
      tag('set', {
        page_location: location.origin + location.pathname,
        page_referrer: document.referrer ? new URL(document.referrer).origin : '',
        allow_google_signals: false,
        allow_ad_personalization_signals: false
      });
      tag('js', new Date());
      tag('config', id, {
        allow_google_signals: false,
        allow_ad_personalization_signals: false,
        page_location: location.origin + location.pathname,
        page_referrer: document.referrer ? new URL(document.referrer).origin : '',
        cookie_domain: location.hostname,
        cookie_flags: 'SameSite=Lax;Secure'
      });
      page = () => tag('event', 'page_view', { send_to: id, page_location: location.origin + location.pathname, page_title: document.title });
      const loader = document.createElement('script');
      loader.async = true;
      loader.src = 'https://www.googletagmanager.com/gtag/js?id=' + id;
      document.head.append(loader);

      function record(event) {
        if (allowed() && active) tag('event', event, { send_to: id, page_location: location.origin + location.pathname });
      }
      window.addEventListener('fg-intent', e => {
        if (['quote_start', 'contact_open', 'form_start'].includes(e.detail)) record(e.detail);
        // A request the server accepted. Only the fixed form name is sent, never an answer.
        if (['lead_assessment', 'lead_form'].includes(e.detail)) {
          if (allowed() && active) tag('event', 'generate_lead', { send_to: id, page_location: location.origin + location.pathname, form: e.detail.slice(5) });
        }
      });
      document.addEventListener('click', e => {
        const a = e.target.closest('a');
        if (a?.protocol === 'tel:') record('call_click');
        if (a?.protocol === 'sms:') record('sms_click');
        if (e.target.closest('[data-quote], [data-job], a[href$="#quote"]')) record('estimate_open');
      }, true);
      document.addEventListener('submit', e => {
        if (e.target.matches('.mini, #details, [data-testid="quote-form"]')) record('estimate_review');
      }, true);
    }

    const ui = document.createElement('aside');
    ui.setAttribute('aria-label', 'Analytics privacy');
    ui.style.cssText = 'position:fixed;bottom:calc(84px + env(safe-area-inset-bottom));left:12px;max-width:min(340px,calc(100vw - 24px));z-index:9999;background:#172820;color:white;font:14px/1.45 system-ui;padding:14px;box-sizing:border-box;border-radius:14px;box-shadow:0 4px 24px #0003';
    const preferences = document.createElement('button');
    preferences.type = 'button';
    preferences.textContent = 'Analytics settings';
    preferences.style.cssText = 'margin:14px auto 96px;padding:12px 16px;background:#172820;color:white;border:0;border-radius:20px;font:14px system-ui;cursor:pointer';
    preferences.onclick = () => { ui.hidden = false; ui.querySelector('button').focus(); };
    ui.append('Allow Google Analytics cookies to measure visits and contact clicks? You can change your choice in Analytics settings at the bottom of the page.');
    const actions = document.createElement('div');
    actions.style.cssText = 'display:flex;gap:10px;margin-top:12px';
    for (const label of ['Decline', 'Allow']) {
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = label;
      button.style.cssText = 'flex:1;padding:12px 10px;border:0;color:#10291f;background:#fff;border-radius:8px;font:600 14px system-ui;cursor:pointer';
      button.onclick = () => {
        choice = label;
        try { localStorage.setItem(key, label); } catch { /* session only */ }
        ui.hidden = true;
        if (label === 'Allow') { start(); return; }
        if (!active) return;
        active = false;
        window['ga-disable-' + id] = true;
        for (const cookie of ['_ga', '_ga_' + id.slice(2)]) {
          document.cookie = cookie + '=; Max-Age=0; path=/; domain=' + location.hostname;
        }
        location.reload();
      };
      actions.append(button);
    }
    ui.append(actions);
    ui.hidden = !allowed() || !!choice;
    preferences.hidden = !allowed();
    document.body.append(preferences, ui);
    preferences.style.display = 'block';
    if (choice === 'Allow') start();
    function update() {
      if (lastPath === location.pathname) return;
      lastPath = location.pathname;
      preferences.style.display = allowed() ? 'block' : 'none';
      ui.hidden = !allowed() || !!choice;
      window['ga-disable-' + id] = !allowed();
      if (!allowed() || choice !== 'Allow') return;
      if (active) page();
      else start();
    }
    window.addEventListener('popstate', update);
    for (const method of ['pushState', 'replaceState']) {
      const original = history[method];
      history[method] = function (...args) {
        const result = original.apply(this, args);
        update();
        return result;
      };
    }
  })();

}
if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', initializeFloGuardAnalytics, { once: true });
} else {
  initializeFloGuardAnalytics();
}
