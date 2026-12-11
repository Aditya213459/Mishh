'use strict';
const crypto = require('crypto');
const store = require('./store');

const COOKIE = 'mishhh_sid';
const IDLE_MS = 12 * 3600 * 1000;

const PERMS = {
  owner: ['*'],
  admin: ['dashboard', 'menu', 'menu.read', 'menu.availability', 'offers', 'orders', 'orders.status', 'orders.create', 'tables', 'tables.manage',
    'settings', 'reports', 'billing', 'bills', 'bills.void', 'kitchen', 'table.sessions', 'order.requests'],
  billing: ['menu.read', 'orders', 'orders.create', 'orders.status', 'tables', 'billing', 'bills'],
  kitchen: ['menu.read', 'menu.availability', 'orders', 'orders.status', 'kitchen'],
  waiter: ['menu.read', 'orders', 'orders.create', 'orders.status', 'tables', 'table.sessions', 'order.requests', 'kitchen']
};
const HOME = { owner: '/admin', admin: '/admin', billing: '/billing', kitchen: '/kitchen', waiter: '/waiter' };
const can = (role, perm) => { const p = PERMS[role] || []; return p.includes('*') || p.includes(perm); };

function hashPassword(pw) {
  const salt = crypto.randomBytes(16).toString('hex');
  return salt + ':' + crypto.scryptSync(String(pw), salt, 32).toString('hex');
}
function checkPassword(pw, stored) {
  const [salt, hash] = String(stored || '').split(':');
  if (!salt || !hash) return false;
  const a = Buffer.from(crypto.scryptSync(String(pw), salt, 32).toString('hex'));
  const b = Buffer.from(hash);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}
const sha = (t) => crypto.createHash('sha256').update(t).digest('hex');

function cookie(req, name) {
  const m = String(req.headers.cookie || '').split(/;\s*/).find((c) => c.startsWith(name + '='));
  return m ? decodeURIComponent(m.slice(name.length + 1)) : '';
}
function createSession(res, user) {
  const db = store.get();
  const token = crypto.randomBytes(32).toString('hex');
  db.sessions[sha(token)] = { username: user.username, at: Date.now(), seen: Date.now() };
  store.save();
  const secure = String(process.env.NODE_ENV || '').toLowerCase() === 'production' || String(res.req && res.req.headers && res.req.headers['x-forwarded-proto'] || '').split(',')[0].trim() === 'https';
  res.setHeader('Set-Cookie', `${COOKIE}=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${IDLE_MS / 1000}${secure ? '; Secure' : ''}`);
}
function destroySession(req, res) {
  const t = cookie(req, COOKIE);
  if (t) { delete store.get().sessions[sha(t)]; store.save(); }
  const secure = String(process.env.NODE_ENV || '').toLowerCase() === 'production' || String(res.req && res.req.headers && res.req.headers['x-forwarded-proto'] || '').split(',')[0].trim() === 'https';
  res.setHeader('Set-Cookie', `${COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${secure ? '; Secure' : ''}`);
}
function sessionUser(req) {
  const t = cookie(req, COOKIE);
  if (!t) return null;
  const db = store.get();
  const s = db.sessions[sha(t)];
  if (!s) return null;
  if (Date.now() - s.seen > IDLE_MS) { delete db.sessions[sha(t)]; return null; }
  const u = db.users.find((x) => x.username === s.username && x.active);
  if (!u) return null;
  if (Date.now() - s.seen > 60000) { s.seen = Date.now(); store.save(); }
  return u;
}
const publicUser = (u) => ({ username: u.username, name: u.name, role: u.role, mustChange: !!u.mustChange });

function attach(req, _res, next) { req.user = sessionUser(req); next(); }
const need = (perm) => (req, res, next) => {
  if (!req.user) return res.status(401).json({ ok: false, error: { code: 'AUTH_REQUIRED', message: 'Please sign in.' }, message: 'Please sign in.', requestId: req.id });
  if (perm && !can(req.user.role, perm)) return res.status(403).json({ ok: false, error: { code: 'FORBIDDEN', message: 'Your role cannot do this.' }, message: 'Your role cannot do this.', requestId: req.id });
  next();
};
function cleanSessions() {
  const db = store.get();
  for (const k of Object.keys(db.sessions)) if (Date.now() - db.sessions[k].seen > IDLE_MS) delete db.sessions[k];
}

/* Login throttling: 8 failures per 15 minutes per ip+username. */
const fails = new Map();
function throttled(key) {
  const f = fails.get(key);
  return f && f.n >= 8 && Date.now() - f.t < 15 * 60000;
}
function noteFail(key) {
  const f = fails.get(key);
  if (!f || Date.now() - f.t > 15 * 60000) fails.set(key, { n: 1, t: Date.now() }); else f.n++;
}
const clearFail = (key) => fails.delete(key);

module.exports = { PERMS, HOME, can, hashPassword, checkPassword, createSession, destroySession, attach, need, publicUser, cleanSessions, throttled, noteFail, clearFail };
