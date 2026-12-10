const crypto = require('crypto');
const { get, run } = require('./db');
const { SESSION_DAYS, ADMINS, SECURE_COOKIES } = require('./config');

const COOKIE = 'vn_session';
const COLORS = ['#4fc3f7', '#ff8a65', '#aed581', '#ba68c8', '#ffd54f', '#f06292', '#4db6ac', '#7986cb', '#e57373', '#90a4ae'];

function hashPassword(pw) {
  const salt = crypto.randomBytes(16);
  const hash = crypto.scryptSync(pw, salt, 64, { N: 16384, r: 8, p: 1 });
  return `scrypt$${salt.toString('base64')}$${hash.toString('base64')}`;
}
function verifyPassword(pw, stored) {
  const [alg, saltB64, hashB64] = String(stored).split('$');
  if (alg !== 'scrypt') return false;
  const expected = Buffer.from(hashB64, 'base64');
  const actual = crypto.scryptSync(pw, Buffer.from(saltB64, 'base64'), expected.length, { N: 16384, r: 8, p: 1 });
  return crypto.timingSafeEqual(expected, actual);
}

function parseCookies(header) {
  const out = {};
  for (const part of String(header || '').split(';')) {
    const i = part.indexOf('=');
    if (i < 0) continue;
    const k = part.slice(0, i).trim();
    try { out[k] = decodeURIComponent(part.slice(i + 1).trim()); } catch { out[k] = part.slice(i + 1).trim(); }
  }
  return out;
}

function publicUser(u) {
  if (!u) return null;
  return { id: u.id, username: u.username, displayName: u.display_name, color: u.color, isAdmin: !!u.is_admin };
}

function userFromToken(token) {
  if (!token) return null;
  const row = get(`SELECT u.* , s.expires_at FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token = ?`, token);
  if (!row) return null;
  if (row.expires_at < Date.now()) { run('DELETE FROM sessions WHERE token = ?', token); return null; }
  return row;
}

function userFromCookieHeader(header) {
  return userFromToken(parseCookies(header)[COOKIE]);
}

function createSession(res, userId) {
  const token = crypto.randomBytes(32).toString('base64url');
  const maxAge = SESSION_DAYS * 864e5;
  run('INSERT INTO sessions (token, user_id, expires_at) VALUES (?, ?, ?)', token, userId, Date.now() + maxAge);
  // secure automatically when served over HTTPS (incl. behind a tunnel/proxy that sets X-Forwarded-Proto)
  res.cookie(COOKIE, token, { httpOnly: true, sameSite: 'lax', secure: SECURE_COOKIES || !!res.req?.secure, maxAge, path: '/' });
  return token;
}

function destroySession(req, res) {
  const token = parseCookies(req.headers.cookie)[COOKIE];
  if (token) run('DELETE FROM sessions WHERE token = ?', token);
  res.clearCookie(COOKIE, { path: '/' });
}

// Express middleware: attaches req.user (raw row) when signed in
function attachUser(req, _res, next) {
  req.user = userFromCookieHeader(req.headers.cookie);
  next();
}
function requireUser(req, res, next) {
  if (!req.user) return res.status(401).json({ error: 'Please sign in first.' });
  next();
}

// Very small in-memory rate limiter for auth endpoints
const hits = new Map();
function rateLimit(key, limit, windowMs) {
  const now = Date.now();
  const rec = hits.get(key) || { n: 0, reset: now + windowMs };
  if (now > rec.reset) { rec.n = 0; rec.reset = now + windowMs; }
  rec.n++;
  hits.set(key, rec);
  if (hits.size > 5000) for (const [k, v] of hits) if (v.reset < now) hits.delete(k);
  return rec.n <= limit;
}

function isAdminName(username, isFirst) {
  return isFirst || ADMINS.includes(String(username).toLowerCase());
}

function randomColor() { return COLORS[Math.floor(Math.random() * COLORS.length)]; }

module.exports = {
  COOKIE, hashPassword, verifyPassword, parseCookies, publicUser, userFromToken, userFromCookieHeader,
  createSession, destroySession, attachUser, requireUser, rateLimit, isAdminName, randomColor,
};
