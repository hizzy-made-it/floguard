/**
 * Web Push for new-lead alerts.
 *   GET  /crm/api/push                         -> { configured, publicKey }
 *   POST /crm/api/push { action:'subscribe', subscription }   (signed-in rep)
 *   POST /crm/api/push { action:'unsubscribe', endpoint }     (signed-in rep)
 *   POST /crm/api/push { action:'test', endpoint? }           (signed-in rep) sends a sample alert
 * Auth: Authorization: Bearer <academy session token>.
 */
import { setCors, json, parseBody, rateLimit, clientIp } from '../server/lib/http.js';
import { verifySessionToken } from '../server/lib/academy-db.js';
import { denyLimited, hasFullAccess } from '../server/lib/access.js';
import {
  pushConfigured, publicKey, saveSubscription, removeSubscription, sendPushToAll, buildLeadPush,
} from '../server/lib/push.js';

export const config = { maxDuration: 15 };

function sessionUser(req) {
  const h = req.headers?.authorization || req.headers?.Authorization || '';
  const m = String(h).match(/^Bearer\s+(.+)$/i);
  return m ? verifySessionToken(m[1].trim()) : null;
}

export default async function handler(req, res) {
  setCors(req, res);
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  if (req.method === 'OPTIONS') {
    res.statusCode = 204;
    return res.end();
  }
  if (req.method === 'GET') return json(res, 200, { configured: pushConfigured(), publicKey: publicKey() });
  if (req.method !== 'POST') return json(res, 405, { error: 'Method not allowed' });

  const rl = rateLimit(`push:${clientIp(req)}`, { limit: 20, windowMs: 60_000 });
  if (!rl.ok) return json(res, 429, { error: 'Too many requests' });
  const user = sessionUser(req);
  if (!user) return json(res, 401, { error: 'unauthorized' });
  const body = parseBody(req);
  if (!body) return json(res, 400, { error: 'Invalid JSON body' });
  const action = String(body.action || '').toLowerCase();

  // Alerts carry the lead's name and phone. Unsubscribing stays open to everyone.
  if (action !== 'unsubscribe' && !hasFullAccess(user)) return denyLimited(res);

  try {
    if (action === 'subscribe') {
      if (!pushConfigured()) return json(res, 503, { error: 'push_not_configured' });
      const out = await saveSubscription(body.subscription, { user, userAgent: req.headers?.['user-agent'] || '' });
      return json(res, out.ok ? 200 : 400, out);
    }
    if (action === 'unsubscribe') {
      await removeSubscription(String(body.endpoint || ''));
      return json(res, 200, { ok: true });
    }
    if (action === 'test') {
      const payload = buildLeadPush({
        name: 'Test alert', kind: 'website', city: 'Port Orange',
        message: 'Lead alerts are on. New FloGuard leads will show up here.',
      });
      payload.tag = 'lead-test';
      const out = await sendPushToAll(payload, { only: body.endpoint ? [String(body.endpoint)] : null });
      return json(res, 200, out);
    }
    return json(res, 400, { error: 'unknown_action' });
  } catch (e) {
    console.error('[api/push]', String(e?.message || e).slice(0, 200));
    return json(res, 500, { error: 'push_failed' });
  }
}
