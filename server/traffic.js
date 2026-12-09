import { createHash, createHmac } from 'node:crypto';
import { isIP } from 'node:net';
import { ADMIN_KEY } from './security-config.js';
import { db, run } from './db.js';

const HOUR = 60 * 60 * 1000;
const RETENTION = 30 * 24 * HOUR;
const IP_SALT = process.env.BANPANI_IP_SALT || 'salt:' + ADMIN_KEY;
const TRUST_PROXY = process.env.BANPANI_TRUST_PROXY === '1';
const LOOPBACK = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);

function network(address) {
  // The URL parser canonicalizes IPv6 spelling, including IPv4-mapped addresses.
  if (isIP(address) !== 6) return address;
  const canonical = new URL('http://[' + address + ']').hostname.slice(1, -1);
  const mapped = canonical.match(/^::ffff:([0-9a-f]+):([0-9a-f]+)$/);
  if (mapped) {
    const first = parseInt(mapped[1], 16), last = parseInt(mapped[2], 16);
    return [first >> 8, first & 255, last >> 8, last & 255].join('.');
  }
  const [left, right] = canonical.split('::');
  const groups = left ? left.split(':') : [];
  if (right !== undefined) {
    const suffix = right ? right.split(':') : [];
    groups.push(...Array(8 - groups.length - suffix.length).fill('0'), ...suffix);
  }
  return groups.slice(0, 4).join(':') + '::/64';
}

export function ipHash(req) {
  const peer = req.socket.remoteAddress || '';
  const forwarded = req.headers['x-banpani-client-ip'];
  const address = TRUST_PROXY && LOOPBACK.has(peer) && typeof forwarded === 'string' && isIP(forwarded)
    ? forwarded : peer;
  return createHmac('sha256', IP_SALT).update(network(address)).digest('hex');
}

const configured = JSON.parse(process.env.BANPANI_RESPONDER_TOKENS || '{}');
if (!configured || typeof configured !== 'object' || Array.isArray(configured)) {
  throw new Error('BANPANI_RESPONDER_TOKENS must be a JSON object of responder IDs and SHA-256 digests.');
}
const responders = new Map();
for (const [id, digest] of Object.entries(configured)) {
  if (!/^[a-zA-Z0-9_-]{1,80}$/.test(id) || typeof digest !== 'string' ||
      !/^[0-9a-f]{64}$/.test(digest) || responders.has(digest)) {
    throw new Error('Invalid or duplicate responder credential in BANPANI_RESPONDER_TOKENS.');
  }
  responders.set(digest, id);
}
export const responderAccessEnabled = responders.size > 0;
export function responderId(req) {
  const credential = req.headers.authorization?.match(/^Bearer ([0-9a-f]{64})$/i);
  if (!credential) return null;
  return responders.get(createHash('sha256').update(credential[1]).digest('hex')) || null;
}

export function maskedContact(contact) {
  if (!contact) return null;
  const phone = contact.normalize('NFKC').trim();
  if (!/^\+?[0-9 ().-]+$/.test(phone)) return 'XXXX';
  const digits = phone.replace(/\D/g, '');
  return digits.length < 7 ? 'XXXX' : digits.slice(0, 2) + 'X'.repeat(digits.length - 4) + digits.slice(-2);
}

// Claim quota in one SQLite write. Route patterns, not individual resource IDs, are buckets.
const claim = db.prepare(`INSERT INTO request_limits(scope, actor, created_at)
  SELECT ?, ?, ? WHERE (SELECT COUNT(*) FROM request_limits
    WHERE scope=? AND actor=? AND created_at>?) < ?`);
export function allowRequest(scope, actor, limit, at = Date.now()) {
  return claim.run(scope, actor, at, scope, actor, at - HOUR, limit).changes === 1;
}

export function pruneRequestLimits(at = Date.now()) {
  run('DELETE FROM request_limits WHERE created_at <= ?', at - HOUR);
}

export function purgeExpiredContacts(at = Date.now()) {
  const cutoff = new Date(at - RETENTION).toISOString();
  for (const table of ['reports', 'offers', 'routes', 'collection_points']) {
    run(`UPDATE ${table} SET contact=NULL
      WHERE contact IS NOT NULL AND ((created_at <= ? AND NOT EXISTS (
        SELECT 1 FROM events WHERE id=${table}.event_id
      )) OR event_id IN (
        SELECT id FROM events WHERE status='archived' AND archived_at <= ?
      ))`, cutoff, cutoff);
  }
  for (const table of ['ngos', 'messages']) {
    run(`UPDATE ${table} SET contact=NULL WHERE contact IS NOT NULL AND created_at <= ?`, cutoff);
  }
}
