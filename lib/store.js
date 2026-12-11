'use strict';
/* Single central database for the whole system: one JSON document, held in memory,
   written atomically to data/db.json (debounced) with daily backups. */
const fs = require('fs');
const path = require('path');
const DATA_DIR = process.env.MISHHH_DATA || path.join(__dirname, '..', 'data');
const DB_FILE = path.join(DATA_DIR, 'db.json');
const BACKUP_DIR = path.join(DATA_DIR, 'backups');
fs.mkdirSync(BACKUP_DIR, { recursive: true });

let db = null, timer = null, dirty = false;
const listeners = new Set();

const now = () => new Date().toISOString();
// Local (restaurant) calendar date, YYYY-MM-DD. Uses the server clock's timezone;
// set TZ=Asia/Kolkata on the host if the device clock is in another zone.
const dateKey = (d) => {
  d = d ? new Date(d) : new Date();
  return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
};
const uid = () => require('crypto').randomUUID();

function load() {
  if (fs.existsSync(DB_FILE)) {
    try { db = JSON.parse(fs.readFileSync(DB_FILE, 'utf8')); }
    catch (e) {
      const bad = DB_FILE + '.corrupt-' + Date.now();
      fs.copyFileSync(DB_FILE, bad);
      console.error('db.json is unreadable, saved a copy to ' + bad);
      throw e;
    }
  }
  return db;
}
function init(seedFn) {
  load();
  if (!db) { db = seedFn(); flushNow(); }
  dailyBackup();
  setInterval(dailyBackup, 6 * 3600 * 1000).unref();
  return db;
}
function get() { return db; }
function setDb(d) { db = d; }
function flushNow() {
  clearTimeout(timer); timer = null; dirty = false;
  const tmp = DB_FILE + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(db));
  fs.renameSync(tmp, DB_FILE);
}
function save() {
  db.updatedAt = now();
  dirty = true;
  if (!timer) timer = setTimeout(() => { try { flushNow(); } catch (e) { console.error('DB write failed:', e.message); } }, 150);
}
function dailyBackup() {
  try {
    if (!fs.existsSync(DB_FILE)) return;
    const f = path.join(BACKUP_DIR, 'db-' + dateKey() + '.json');
    if (!fs.existsSync(f)) fs.copyFileSync(DB_FILE, f);
    const all = fs.readdirSync(BACKUP_DIR).filter((x) => x.startsWith('db-')).sort();
    all.slice(0, Math.max(0, all.length - 14)).forEach((x) => fs.unlinkSync(path.join(BACKUP_DIR, x)));
  } catch (e) { console.error('Backup failed:', e.message); }
}
['SIGINT', 'SIGTERM'].forEach((s) => process.on(s, () => { if (dirty) try { flushNow(); } catch (_) {} process.exit(0); }));
process.on('exit', () => { if (dirty) try { flushNow(); } catch (_) {} });

/* Never-reused sequence numbers (dish codes, order numbers). */
function nextSeq(name) {
  db.counters[name] = (db.counters[name] || 0) + 1;
  return db.counters[name];
}
function nextDaily(name) {
  const k = dateKey();
  const c = db.counters.daily[name] || (db.counters.daily[name] = { date: k, seq: 0 });
  if (c.date !== k) { c.date = k; c.seq = 0; }
  c.seq += 1;
  return c.seq;
}
function audit(user, action, detail) {
  db.audit.push({ at: now(), user: user ? user.username : 'system', role: user ? user.role : '', action, detail: detail || '' });
  if (db.audit.length > 5000) db.audit.splice(0, db.audit.length - 5000);
}
module.exports = { setDb, DATA_DIR, DB_FILE, init, get, save, flushNow, now, dateKey, uid, nextSeq, nextDaily, audit, listeners };
