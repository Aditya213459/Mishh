'use strict';
/* Mishhh Cafe & Restaurant: one server, one database.
   Website (/), Admin (/admin), Billing (/billing), Kitchen (/kitchen), Tables (/tables). */
const path = require('path');
const os = require('os');
const mini = require('./lib/mini');
const store = require('./lib/store');
const seed = require('./lib/seed');
const auth = require('./lib/auth');
const site = require('./lib/site');
const pos = require('./lib/pos');

const PORT = Number(process.env.PORT || 3000);
const HOST = process.env.HOST || '0.0.0.0';
const WEB = path.join(__dirname, 'web');

store.init(seed.seed);
const db = store.get();
// Upgrade path: a database from an older build keeps working.
db.sessions = db.sessions || {}; db.audit = db.audit || []; db.counters.daily = db.counters.daily || {};
auth.cleanSessions();
pos.ensureSchema(db);

const app = mini.app();
app.use(auth.attach);

/* ---- customer website: your Mishhh page, rendered from the database ---- */
app.get('/', (req, res) => {
  try { res.set('Cache-Control', 'no-cache'); res.send(site.render(), 'text/html; charset=utf-8'); }
  catch (e) { console.error(e); res.status(500).send('The Mishhh page could not be loaded: ' + e.message, 'text/plain'); }
});
app.use('/media', mini.serveStatic(site.MEDIA, { maxAge: 31536000 }));
const staticFiles = mini.serveStatic(WEB);
app.use('/static', (req, res, next) => (req.path.endsWith('.html') ? next() : staticFiles(req, res, next)));
app.get('/shared/calc.js', (req, res) => res.sendFile(path.join(__dirname, 'lib', 'calc.js')));
app.get('/healthz', (req, res) => res.json({ ok: true, version: store.get().version }));

/* ---- staff screens: each only opens for the roles that need it ---- */
const PAGES = { admin: ['owner', 'admin'], billing: ['owner', 'admin', 'billing'], kitchen: ['owner', 'admin', 'kitchen', 'waiter'], tables: ['owner', 'admin', 'billing', 'waiter'], waiter: ['owner', 'admin', 'waiter'] };
app.get('/waiter', (req, res) => {
  if (!req.user) return res.redirect('/login?next=/waiter');
  if (!['owner', 'admin', 'waiter'].includes(req.user.role)) return res.status(403).send('This area is not for your role.', 'text/plain');
  res.set('Cache-Control', 'no-store'); res.sendFile(path.join(WEB, 'waiter.html'));
});
app.get('/table/:id', (req, res) => {
  res.set('Cache-Control', 'no-store'); res.sendFile(path.join(WEB, 'table.html'));
});
app.get('/login', (req, res) => {
  if (req.user && !req.query.switch) return res.redirect(auth.HOME[req.user.role] || '/');
  res.sendFile(path.join(WEB, 'login.html'));
});
Object.entries(PAGES).forEach(([name, roles]) => app.get('/' + name, (req, res) => {
  if (!req.user) return res.redirect('/login?next=/' + name);
  if (!roles.includes(req.user.role)) {
    return res.status(403).send(`<!doctype html><meta name=viewport content="width=device-width,initial-scale=1"><title>No access</title><body style="font:16px system-ui;padding:40px;max-width:480px;margin:auto"><h1>This area is not for your role</h1><p>You are signed in as <b>${req.user.role}</b>.</p><p><a href="${auth.HOME[req.user.role]}">Go to my screen</a> · <a href="/login?switch=1">Sign in as someone else</a></p>`, 'text/html; charset=utf-8');
  }
  res.set('Cache-Control', 'no-store'); res.sendFile(path.join(WEB, name + '.html'));
}));

app.use('/api', require('./lib/api'));

app.server.on('error', (e) => {
  if (e.code === 'EADDRINUSE') console.error(`\nPort ${PORT} is already in use. Run:  PORT=3001 npm start\n`);
  else console.error(e);
  process.exit(1);
});
app.listen(PORT, HOST, () => {
  let ips = [];
  try { ips = Object.values(os.networkInterfaces()).flat().filter((i) => i && i.family === 'IPv4' && !i.internal).map((i) => i.address); } catch (_) { /* some Android builds block this call */ }
  const line = (l, p) => console.log('  ' + l.padEnd(10) + 'http://localhost:' + PORT + p);
  console.log('\n  Mishhh restaurant system is running (' + db.dishes.filter((d) => !d.deleted).length + ' dishes, one database)\n');
  line('Website', '/'); line('Admin', '/admin'); line('Billing', '/billing'); line('Kitchen', '/kitchen'); line('Tables', '/tables');
  ips.forEach((ip) => console.log('  On your Wi-Fi: http://' + ip + ':' + PORT));
  // Build the customer-site cache after the server has bound its port. This keeps
  // Render's startup/health check responsive even when the original HTML needs a
  // one-time media extraction on a fresh instance.
  setImmediate(() => {
    try { site.ensure(); console.log('  Customer site cache ready.'); }
    catch (e) { console.error('  Customer site build failed:', e); }
  });
  const firsts = db.users.filter((u) => u.mustChange);
  if (firsts.length) console.log('\n  First sign-in (you will be asked to change each password):\n' + firsts.map((u) => '    ' + u.role.padEnd(8) + 'username: ' + u.username + '   password: ' + (process.env[u.role.toUpperCase() + '_PASSWORD'] || u.role + '@mishhh')).join('\n'));
  console.log('\n  Data: ' + store.DB_FILE + '\n');
});
