/**
 * Web Push for new-lead alerts (FloGuard-branded notifications on Heath's phone / desktop).
 *
 *   VAPID_PUBLIC_KEY / VAPID_PRIVATE_KEY   required; without them nothing is sent
 *   VAPID_SUBJECT                          default mailto:heath@hdconnex.com
 *
 * Subscriptions live in public.push_subscriptions (fsi/sql/025). Never throws.
 */
import webpush from 'web-push';
import { usernameHasFullAccess } from './access.js';
import { restGet, restInsert, restPatch, restDelete } from './supabase-rest.js';

const ENC = encodeURIComponent;
const ICON = '/crm/icons/icon-192.png';
const BADGE = '/crm/icons/badge-96.png';

export function pushConfigured() {
  return !!(process.env.VAPID_PUBLIC_KEY && process.env.VAPID_PRIVATE_KEY);
}

export function publicKey() {
  return process.env.VAPID_PUBLIC_KEY || '';
}

let _vapidSet = false;
function ensureVapid() {
  if (_vapidSet) return;
  webpush.setVapidDetails(
    process.env.VAPID_SUBJECT || 'mailto:heath@hdconnex.com',
    process.env.VAPID_PUBLIC_KEY,
    process.env.VAPID_PRIVATE_KEY,
  );
  _vapidSet = true;
}

const SOURCE_LABEL = {
  website: 'Website form',
  web: 'Website form',
  web_form: 'Website form',
  phone: 'Phone',
  phone_intake: 'Phone',
  google_voice: 'Google Voice',
  voicemail: 'Voicemail',
  missed_call: 'Missed call',
  text: 'Text',
};

function clip(s, n) {
  const t = String(s ?? '').replace(/\s+/g, ' ').trim();
  return t.length > n ? `${t.slice(0, n - 1)}…` : t;
}

/** Notification payload the service worker (public/crm/sw.js) renders. */
export function buildLeadPush(lead = {}) {
  const src = SOURCE_LABEL[String(lead.kind || lead.source || '').toLowerCase()] || clip(lead.source || 'New', 24);
  const who = clip(lead.name || lead.phone || lead.email || 'Unknown caller', 48);
  const bits = [lead.phone && lead.phone !== lead.name ? lead.phone : '', lead.city].filter(Boolean).join(' · ');
  const msg = clip(lead.message, 140);
  const d = String(lead.phone || '').replace(/\D/g, '').slice(-10);
  // Callers without the persisted uuid (Twilio phone intake, web form) deep-link by phone.
  const url = lead.uuid ? `/crm/?lead=${ENC(lead.uuid)}` : d.length === 10 ? `/crm/?phone=${d}` : '/crm/';
  return {
    title: `${lead.returning ? 'Lead reached out again' : 'New lead'} · ${who}`,
    body: [`${src}${bits ? ` · ${bits}` : ''}`, msg].filter(Boolean).join('\n'),
    icon: ICON,
    badge: BADGE,
    tag: `lead-${lead.uuid || lead.phone || Date.now()}`,
    url,
    ts: Date.now(),
  };
}

export async function saveSubscription(sub, { user = null, userAgent = '' } = {}) {
  const endpoint = String(sub?.endpoint || '');
  const p256dh = String(sub?.keys?.p256dh || '');
  const auth = String(sub?.keys?.auth || '');
  if (!/^https:\/\//.test(endpoint) || !p256dh || !auth) return { ok: false, error: 'invalid_subscription' };
  await restInsert(
    'push_subscriptions',
    [{ endpoint, p256dh, auth, user_sub: user?.sub || null, username: user?.u || null, user_agent: clip(userAgent, 300), failures: 0 }],
    { upsert: true, onConflict: 'endpoint' },
  );
  return { ok: true };
}

export async function removeSubscription(endpoint) {
  if (!endpoint) return;
  await restDelete('push_subscriptions', `endpoint=eq.${ENC(endpoint)}`);
}

/**
 * Send one payload to every stored subscription (or just `only` endpoints).
 * @returns {Promise<{sent:number, failed:number, removed:number, status:string}>}
 */
export async function sendPushToAll(payload, { only = null, send = null } = {}) {
  const out = { sent: 0, failed: 0, removed: 0, status: 'ok' };
  if (!pushConfigured() && !send) return { ...out, status: 'disabled' };
  try {
    let subs = await restGet('push_subscriptions', 'select=endpoint,p256dh,auth,failures,username');
    if (!Array.isArray(subs)) subs = [];
    // Alerts name the lead, so limited accounts that subscribed earlier get none.
    subs = subs.filter((s) => usernameHasFullAccess(s.username));
    if (only) subs = subs.filter((s) => only.includes(s.endpoint));
    if (!subs.length) return { ...out, status: 'no_subscribers' };
    if (!send) ensureVapid();
    const doSend = send || ((s, body) => webpush.sendNotification(s, body, { TTL: 86400, urgency: 'high' }));
    const body = JSON.stringify(payload);
    await Promise.all(
      subs.map(async (s) => {
        try {
          await doSend({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, body);
          out.sent += 1;
          await restPatch('push_subscriptions', `endpoint=eq.${ENC(s.endpoint)}`, { last_ok_at: new Date().toISOString(), failures: 0 }).catch(() => {});
        } catch (e) {
          const code = e?.statusCode || e?.status;
          if (code === 404 || code === 410 || (s.failures || 0) >= 9) {
            out.removed += 1;
            await removeSubscription(s.endpoint).catch(() => {});
          } else {
            out.failed += 1;
            await restPatch('push_subscriptions', `endpoint=eq.${ENC(s.endpoint)}`, { failures: (s.failures || 0) + 1 }).catch(() => {});
          }
          console.error('[push] send failed', code || '', String(e?.message || e).slice(0, 120));
        }
      }),
    );
    if (!out.sent) out.status = out.removed && !out.failed ? 'no_subscribers' : 'error';
    return out;
  } catch (e) {
    console.error('[push] failed:', String(e?.message || e).slice(0, 160));
    return { ...out, status: 'error' };
  }
}

export async function pushNewLead(lead, opts = {}) {
  return sendPushToAll(buildLeadPush(lead), opts);
}
