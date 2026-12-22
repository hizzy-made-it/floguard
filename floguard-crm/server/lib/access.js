/**
 * Who gets the full CRM (names, contacts, addresses, parcels) and who gets the limited view.
 *
 *   CRM_FULL_ACCESS_USERNAMES   comma-separated usernames with full access. Default: hizzy
 *   CRM_ACCESS_LIMIT=off        turns the limit off: every signed-in account is full again
 *
 * Everyone else, admins and new accounts included, is limited. Any other value of
 * CRM_ACCESS_LIMIT (or none) keeps the limit on, so a typo can't open the CRM up.
 * Nothing is stored on accounts or leads, so switching it back needs no data change.
 *
 * Usernames are unique, can't be renamed, and the one in a session token is signed by the
 * server, so the check needs no store read. Machine callers (sync, intake, forward and cron
 * secrets) don't hold a session and aren't affected.
 */
import { json } from './http.js';

export function accessLimitOn() {
  return String(process.env.CRM_ACCESS_LIMIT || '').trim().toLowerCase() !== 'off';
}

export function fullAccessUsernames() {
  const raw = String(process.env.CRM_FULL_ACCESS_USERNAMES || '').trim() || 'hizzy';
  return new Set(raw.toLowerCase().split(/[,;\s]+/).filter(Boolean));
}

export function usernameHasFullAccess(username) {
  if (!accessLimitOn()) return true;
  return fullAccessUsernames().has(String(username || '').toLowerCase());
}

/** @param {{u?: string}|null} session verified session payload */
export function hasFullAccess(session) {
  return !!session?.u && usernameHasFullAccess(session.u);
}

/** One 403 for every full-CRM endpoint. The browser reads `error` to switch to the limited page. */
export function denyLimited(res) {
  return json(res, 403, { error: 'limited_access', detail: 'This account has the limited view.' });
}
