'use strict';
const { Router } = require('./mini');
const crypto = require('crypto');
const store = require('./store');
const auth = require('./auth');
const events = require('./events');
const site = require('./site');
const pos = require('./pos');
const core = require('./core');
const { HttpError, bad, r2, str } = core;
const { need } = auth;

const router = new Router();
const wrap = (fn) => (req, res, next) => { try { const out = fn(req, res, next); if (out && out.catch) out.catch(next); } catch (e) { next(e); } };
const ok = (res, data) => res.json({ ok: true, data: data || {}, ...(data || {}) });
const DB = () => store.get();
pos.ensureSchema(DB());
const bump = (what) => { const db = DB(); db.version++; store.save(); events.emit(what, {}); };

/* --------------------------------- auth --------------------------------- */
router.post('/auth/login', wrap((req, res) => {
  const username = str(req.body.username, 40).toLowerCase(), key = req.ip + '|' + username;
  if (auth.throttled(key)) throw new HttpError(429, 'Too many attempts. Wait 15 minutes and try again.');
  const u = DB().users.find((x) => x.username === username && x.active);
  if (!u || !auth.checkPassword(req.body.password, u.passwordHash)) { auth.noteFail(key); throw new HttpError(401, 'Wrong username or password.'); }
  auth.clearFail(key);
  auth.createSession(res, u);
  store.audit(u, 'login');
  ok(res, { user: auth.publicUser(u), home: auth.HOME[u.role] });
}));
router.post('/auth/logout', wrap((req, res) => { auth.destroySession(req, res); ok(res); }));
router.get('/auth/me', wrap((req, res) => ok(res, { user: req.user ? auth.publicUser(req.user) : null })));
router.post('/auth/password', need(), wrap((req, res) => {
  const { current, next } = req.body;
  if (!auth.checkPassword(current, req.user.passwordHash)) throw bad('Current password is wrong.');
  if (String(next || '').length < 6) throw bad('New password must be at least 6 characters.');
  if (next === current) throw bad('Choose a password different from the old one.');
  req.user.passwordHash = auth.hashPassword(next); req.user.mustChange = false;
  store.audit(req.user, 'password.change'); store.save(); ok(res);
}));

/* ------------------------------ public website --------------------------- */
router.get('/public/menu', wrap((req, res) => { res.set('Cache-Control', 'no-store'); ok(res, { md: site.buildMD(DB()), version: DB().version }); }));
router.get('/public/events', (req, res) => events.subscribe(req, res, true));
const orderHits = new Map();
const tableRequestHits = new Map();
router.post('/public/orders', wrap((req, res) => {
  throw new HttpError(410, 'Direct website ordering is disabled. For dine-in, scan the QR code at your table.');
}));
router.get('/public/orders/:token', wrap((req, res) => {
  throw new HttpError(410, 'Direct website ordering has been removed. Use your table QR for dine-in ordering.');
}));

/* -------------------------- table QR ordering -------------------------- */
router.get('/public/tables/:id', wrap((req, res) => {
  res.set('Cache-Control', 'no-store');
  ok(res, pos.publicTable(req.params.id));
}));
router.get('/public/tables/:id/requests', wrap((req, res) => {
  res.set('Cache-Control', 'no-store');
  ok(res, { requests: pos.customerRequests(req.params.id, req.query.token) });
}));
router.post('/public/tables/:id/order-requests', wrap((req, res) => {
  const b = req.body || {};
  const token = str(b.customerToken || req.headers['x-table-token'], 100);
  const idk = str(b.idempotencyKey || req.headers['idempotency-key'], 120);
  const hitKey = req.ip + '|' + req.params.id;
  const hits = (tableRequestHits.get(hitKey) || []).filter((t) => Date.now() - t < 10 * 60000);
  if (hits.length >= 12) throw new HttpError(429, 'Too many table requests from this device. Please ask your waiter.');
  hits.push(Date.now());
  tableRequestHits.set(hitKey, hits);
  const request = pos.createRequest(req.params.id, token, Object.assign({}, b, { idempotencyKey: idk }), req.ip);
  ok(res, { request: {
    id: request.id, no: request.no, status: request.status, tableName: request.tableName,
    course: request.course, hold: request.hold, items: request.items, createdAt: request.createdAt
  }});
}));
router.post('/public/tables/:id/bill-request', wrap((req, res) => {
  const token = str((req.body || {}).customerToken || req.headers['x-table-token'], 100);
  const check = pos.customerRequests(req.params.id, token);
  const publicTable = pos.publicTable(req.params.id);
  if (!publicTable.active || !check) throw new HttpError(410, 'This table session is no longer active.');
  const session = pos.requestBill(publicTable.session.id, null);
  ok(res, { session: { id: session.id, no: session.no, status: session.status } });
}));

/* everything below needs a signed-in user */
router.use(need());
router.get('/events', (req, res) => events.subscribe(req, res, false));

router.get('/bootstrap', need('menu.read'), wrap((req, res) => {
  const db = DB(), st = db.settings;
  ok(res, {
    user: auth.publicUser(req.user), version: db.version,
    settings: { name: st.name, taxPct: st.taxPct, serviceChargePct: st.serviceChargePct, maxBillingDiscountPct: st.maxBillingDiscountPct, upiId: st.upiId },
    categories: db.categories, dishes: db.dishes.filter((d) => !d.deleted), tables: db.tables
  });
}));

/* ------------------------------ categories ------------------------------- */
function catBody(b, cur) {
  const title = str(b.title, 60).replace(/\|/g, '/');
  if (!title) throw bad('Category name is required.');
  const group = ['S', 'M', 'D'].includes(b.group) ? b.group : 'S';
  const variants = (Array.isArray(b.variants) ? b.variants : String(b.variants || '').split(/[,·]/)).map((x) => str(x, 20).replace(/\|/g, '')).filter(Boolean).slice(0, 4);
  if (cur && variants.length !== (cur.variants || []).length && DB().dishes.some((d) => !d.deleted && d.categoryId === cur.id))
    throw bad('This category already has dishes priced as ' + ((cur.variants || []).length || 1) + ' size(s). Rename sizes freely, but to change how many sizes it has, move its dishes out first.');
  if (DB().categories.some((c) => (!cur || c.id !== cur.id) && c.title.toLowerCase() === title.toLowerCase())) throw bad('A category named "' + title + '" already exists.');
  return { title, group, note: str(b.note != null ? b.note : variants.join(' · '), 60).replace(/\|/g, ''), variants, active: b.active !== false };
}
router.post('/categories', need('menu'), wrap((req, res) => {
  const c = { id: 'c' + store.nextSeq('category'), ...catBody(req.body) };
  DB().categories.push(c); store.audit(req.user, 'category.add', c.title); bump('menu'); ok(res, { category: c });
}));
router.put('/categories/:id', need('menu'), wrap((req, res) => {
  const c = core.catOf(DB(), req.params.id); if (!c) throw new HttpError(404, 'Category not found.');
  Object.assign(c, catBody(req.body, c)); store.audit(req.user, 'category.edit', c.title); bump('menu'); ok(res, { category: c });
}));
router.post('/categories/:id/move', need('menu'), wrap((req, res) => {
  const a = DB().categories, i = a.findIndex((c) => c.id === req.params.id), j = i + (req.body.dir === 'up' ? -1 : 1);
  if (i < 0 || j < 0 || j >= a.length) return ok(res);
  [a[i], a[j]] = [a[j], a[i]]; bump('menu'); ok(res);
}));
router.delete('/categories/:id', need('menu'), wrap((req, res) => {
  const db = DB(), c = core.catOf(db, req.params.id); if (!c) throw new HttpError(404, 'Category not found.');
  if (db.dishes.some((d) => !d.deleted && d.categoryId === c.id)) throw bad('Move or delete this category\'s dishes first.');
  db.categories.splice(db.categories.indexOf(c), 1); store.audit(req.user, 'category.delete', c.title); bump('menu'); ok(res);
}));

/* --------------------------------- dishes -------------------------------- */
function dishBody(b, cur) {
  const db = DB(), name = str(b.name, 80).replace(/[|`\\]/g, ' ').replace(/\s+/g, ' ').trim();
  if (!name) throw bad('Dish name is required.');
  const cat = core.catOf(db, b.categoryId); if (!cat) throw bad('Choose a category.');
  const n = Math.max(1, (cat.variants || []).length);
  const prices = (Array.isArray(b.prices) ? b.prices : [b.price]).slice(0, n).map((p) => (p === '' || p == null ? null : Number(p)));
  while (prices.length < n) prices.push(null);
  if (prices.some((p) => p !== null && !(p >= 0 && p <= 100000))) throw bad('Prices must be numbers from 0 to 100000.');
  if (prices.every((p) => p === null)) throw bad('Enter at least one price.');
  if (n === 1 && prices[0] === null) throw bad('Price is required.');
  if (db.dishes.some((d) => !d.deleted && d !== cur && d.categoryId === cat.id && d.name.toLowerCase() === name.toLowerCase())) throw bad('"' + name + '" already exists in ' + cat.title + '.');
  let code = str(b.code, 20).toUpperCase();
  if (code) {
    if (!/^[A-Z0-9-]+$/.test(code)) throw bad('Billing code can only use letters, numbers and dashes.');
    if (db.dishes.some((d) => d !== cur && (d.code === code || d.uniqueCode === code))) throw bad('Billing code ' + code + ' is already used by another dish.');
  }
  return { name, categoryId: cat.id, prices, code, spicy: !!b.spicy, chef: !!b.chef, popular: !!b.popular, available: b.available !== false };
}
router.post('/dishes', need('menu'), wrap((req, res) => {
  const db = DB(), body = dishBody(req.body);
  const codes = require('./seed').newCodes(db);
  if (body.code) { codes.code = body.code; } // custom billing code; unique code is always generated
  const d = { id: 'd' + String(db.counters.dish).padStart(4, '0'), ...body, code: codes.code, uniqueCode: codes.uniqueCode, deleted: false, createdAt: store.now() };
  db.dishes.push(d); store.audit(req.user, 'dish.add', d.code + ' ' + d.name); bump('menu'); ok(res, { dish: d });
}));
router.put('/dishes/:id', need('menu'), wrap((req, res) => {
  const d = core.dishOf(DB(), req.params.id); if (!d) throw new HttpError(404, 'Dish not found.');
  const body = dishBody(req.body, d), old = d.prices.join('/');
  Object.assign(d, body, { code: body.code || d.code }); d.updatedAt = store.now();
  store.audit(req.user, 'dish.edit', d.code + ' ' + d.name + (old !== d.prices.join('/') ? ' price ' + old + ' -> ' + d.prices.join('/') : '')); bump('menu'); ok(res, { dish: d });
}));
router.patch('/dishes/:id/availability', need('menu.availability'), wrap((req, res) => {
  const d = core.dishOf(DB(), req.params.id); if (!d) throw new HttpError(404, 'Dish not found.');
  d.available = !!req.body.available; store.audit(req.user, 'dish.availability', d.code + ' ' + d.available); bump('menu'); ok(res, { dish: d });
}));
router.delete('/dishes/:id', need('menu'), wrap((req, res) => {
  const d = core.dishOf(DB(), req.params.id); if (!d) throw new HttpError(404, 'Dish not found.');
  d.deleted = true; d.deletedAt = store.now(); // codes stay reserved so they can never be reused
  store.audit(req.user, 'dish.delete', d.code + ' ' + d.name); bump('menu'); ok(res);
}));

/* --------------------------------- offers -------------------------------- */
function offerBody(b) {
  const title = str(b.title, 80), text = str(b.text, 300);
  if (!title || !text) throw bad('Offer title and description are required.');
  const dt = (v) => (/^\d{4}-\d{2}-\d{2}$/.test(v || '') ? v : '');
  if (dt(b.from) && dt(b.to) && b.from > b.to) throw bad('The end date is before the start date.');
  return { title, text, note: str(b.note, 80), from: dt(b.from), to: dt(b.to), active: b.active !== false };
}
router.get('/offers', need('offers'), wrap((req, res) => ok(res, { offers: DB().offers })));
router.post('/offers', need('offers'), wrap((req, res) => { const o = { id: 'o' + store.nextSeq('offer'), ...offerBody(req.body) }; DB().offers.push(o); bump('site'); ok(res, { offer: o }); }));
router.put('/offers/:id', need('offers'), wrap((req, res) => { const o = DB().offers.find((x) => x.id === req.params.id); if (!o) throw new HttpError(404, 'Offer not found.'); Object.assign(o, offerBody(req.body)); bump('site'); ok(res, { offer: o }); }));
router.delete('/offers/:id', need('offers'), wrap((req, res) => { const a = DB().offers, i = a.findIndex((x) => x.id === req.params.id); if (i < 0) throw new HttpError(404, 'Offer not found.'); a.splice(i, 1); bump('site'); ok(res); }));

/* --------------------------------- tables -------------------------------- */
router.get('/tables', need('tables'), wrap((req, res) => ok(res, { tables: core.tableStatus() })));
function tableBody(b, cur) {
  const name = str(b.name, 12); if (!name) throw bad('Table name is required.');
  if (DB().tables.some((t) => t !== cur && t.name.toLowerCase() === name.toLowerCase())) throw bad('A table named ' + name + ' already exists.');
  const seats = Math.floor(Number(b.seats) || 4); if (seats < 1 || seats > 50) throw bad('Seats must be 1 to 50.');
  return { name, seats, area: str(b.area, 30) };
}
router.post('/tables', need('tables.manage'), wrap((req, res) => { const t = { id: 't' + store.nextSeq('table'), ...tableBody(req.body) }; DB().tables.push(t); bump('tables'); ok(res, { table: t }); }));
router.put('/tables/:id', need('tables.manage'), wrap((req, res) => { const t = core.tableOf(DB(), req.params.id); if (!t) throw new HttpError(404, 'Table not found.'); Object.assign(t, tableBody(req.body, t)); bump('tables'); ok(res, { table: t }); }));
router.delete('/tables/:id', need('tables.manage'), wrap((req, res) => {
  const db = DB(), t = core.tableOf(db, req.params.id); if (!t) throw new HttpError(404, 'Table not found.');
  if (core.openOrdersForTable(db, t.id).length) throw bad('This table has an open bill. Close or move it first.');
  db.tables.splice(db.tables.indexOf(t), 1); bump('tables'); ok(res);
}));
function moveTable(from, to, mustBeFree) {
  const db = DB(), a = core.tableOf(db, from), b = core.tableOf(db, to);
  if (!a || !b || a === b) throw bad('Choose two different tables.');
  const orders = core.openOrdersForTable(db, a.id);
  const sf = pos.activeSession(db, a.id);
  const st = pos.activeSession(db, b.id);
  if (!orders.length && !sf) throw bad(a.name + ' has no open dining session or orders.');
  if (mustBeFree && (core.openOrdersForTable(db, b.id).length || st)) throw bad(b.name + ' is occupied. Use Merge to combine the two tables.');
  orders.forEach((o) => { o.tableId = b.id; o.tableName = b.name; if (st && sf) o.sessionId = st.id; o.updatedAt = store.now(); });
  if (sf) {
    if (st && !mustBeFree) {
      db.orders.filter((o) => o.sessionId === sf.id).forEach((o) => { o.tableId = b.id; o.tableName = b.name; o.sessionId = st.id; o.updatedAt = store.now(); });
      db.orderRequests.filter((r) => r.sessionId === sf.id).forEach((r) => { r.tableId = b.id; r.tableName = b.name; r.sessionId = st.id; r.updatedAt = store.now(); });
      sf.status = 'CLOSED'; sf.closedAt = store.now(); sf.closedBy = 'merge'; sf.mergedInto = st.id;
    } else {
      sf.tableId = b.id; sf.tableName = b.name; sf.updatedAt = store.now();
    }
  }
  store.save(); events.emit('tables', {}); events.emit('order', {}); events.emit('pos', {});
  return { from: a.name, to: b.name };
}
router.post('/tables/:id/transfer', need('tables'), wrap((req, res) => { const r = moveTable(req.params.id, req.body.to, true); store.audit(req.user, 'table.transfer', r.from + ' -> ' + r.to); ok(res); }));
router.post('/tables/:id/merge', need('tables'), wrap((req, res) => { const r = moveTable(req.params.id, req.body.to, false); store.audit(req.user, 'table.merge', r.from + ' -> ' + r.to); ok(res); }));
router.post('/tables/:id/items', need('orders.create'), wrap((req, res) => {
  const o = pos.buildManualOrder(req.params.id, req.body || {}, req.user);
  ok(res, { order: o });
}));

/* --------------------------------- orders -------------------------------- */
router.get('/orders', need('orders'), wrap((req, res) => {
  const { status, date, active, type, q } = req.query;
  let list = DB().orders.slice().reverse();
  if (date) list = list.filter((o) => o.date === date);
  if (status) list = list.filter((o) => o.status === status);
  if (type) list = list.filter((o) => o.type === type);
  if (active) list = list.filter((o) => ['NEW', 'ACCEPTED', 'PREPARING', 'READY'].includes(o.status) || (o.status === 'COMPLETED' && o.date === store.dateKey()));
  if (req.query.unbilled) list = list.filter((o) => !o.billId && o.status !== 'CANCELLED');
  if (q) { const s = String(q).toLowerCase(); list = list.filter((o) => (o.no + ' ' + o.customer.name + ' ' + o.customer.phone + ' ' + o.tableName).toLowerCase().includes(s)); }
  ok(res, { orders: list.slice(0, 300).map((o) => ({ ...o, token: undefined, total: core.orderTotal(o) })) });
}));
router.post('/orders', need('orders.create'), wrap((req, res) => {
  const b = req.body || {};
  if (b.type === 'dine-in' && b.tableId && pos.activeSession(DB(), b.tableId))
    return ok(res, { order: pos.buildManualOrder(b.tableId, b, req.user) });
  ok(res, { order: core.createOrder({ ...b, source: 'pos', user: req.user }) });
}));
router.patch('/orders/:id/status', need('orders.status'), wrap((req, res) => {
  const o = DB().orders.find((x) => x.id === req.params.id); if (!o) throw new HttpError(404, 'Order not found.');
  core.setStatus(o, req.body.status, req.user, ['owner', 'admin'].includes(req.user.role)); ok(res, { order: o });
}));
router.post('/orders/:id/cancel', need('orders.status'), wrap((req, res) => {
  const o = DB().orders.find((x) => x.id === req.params.id); if (!o) throw new HttpError(404, 'Order not found.');
  if (o.billId) throw bad('This order is already billed. Void the bill instead.');
  if (o.status === 'CANCELLED') return ok(res, { order: o });
  const reason = str(req.body.reason, 100);
  if (!reason && o.status !== 'NEW') throw bad('Please give a reason for cancelling.');
  o.status = 'CANCELLED'; o.cancelReason = reason; o.updatedAt = store.now(); o.history.push({ status: 'CANCELLED', at: store.now(), by: req.user.username, note: reason });
  store.audit(req.user, 'order.cancel', o.no + ' ' + reason); store.save(); events.emit('order', {}); events.emit('tables', {}); ok(res, { order: o });
}));

/* --------------------------------- billing ------------------------------- */
router.post('/bills', need('billing'), wrap((req, res) => {
  const body = Object.assign({}, req.body || {});
  body.orderIds = Array.isArray(body.orderIds) ? body.orderIds.slice() : [];
  if (body.type === 'dine-in' && body.tableId && Array.isArray(body.items) && body.items.length && pos.activeSession(DB(), body.tableId)) {
    const order = pos.buildManualOrder(body.tableId, {
      items: body.items, note: body.note, course: body.course || 'Main Course',
      hold: false, sendToKitchen: body.sendToKitchen !== false
    }, req.user);
    body.orderIds.push(order.id);
    body.items = [];
  }
  const bill = core.createBill(body, req.user);
  pos.onBillCreated(bill);
  return ok(res, { bill: bill });
}));
router.get('/bills', need('bills'), wrap((req, res) => {
  const { date, from, to, q, limit } = req.query;
  let list = DB().bills.slice().reverse();
  if (date) list = list.filter((b) => b.date === date);
  if (from) list = list.filter((b) => b.date >= from);
  if (to) list = list.filter((b) => b.date <= to);
  if (q) { const s = String(q).toLowerCase(); list = list.filter((b) => (b.no + ' ' + b.customer.name + ' ' + b.customer.phone + ' ' + b.table + ' ' + b.payment.mode).toLowerCase().includes(s)); }
  ok(res, { bills: list.slice(0, Math.min(Number(limit) || 200, 500)) });
}));
router.get('/bills/:id', need('bills'), wrap((req, res) => { const b = DB().bills.find((x) => x.id === req.params.id || x.no === req.params.id); if (!b) throw new HttpError(404, 'Bill not found.'); ok(res, { bill: b }); }));
router.post('/bills/:id/print', need('bills'), wrap((req, res) => {
  const b = DB().bills.find((x) => x.id === req.params.id); if (!b) throw new HttpError(404, 'Bill not found.');
  b.printCount = (b.printCount || 0) + 1; store.audit(req.user, 'bill.print', b.no + ' #' + b.printCount); store.save(); ok(res, { bill: b });
}));
router.post('/bills/:id/void', need('bills.void'), wrap((req, res) => {
  const b = DB().bills.find((x) => x.id === req.params.id); if (!b) throw new HttpError(404, 'Bill not found.');
  const reason = str(req.body.reason, 100); if (!reason) throw bad('Please give a reason for voiding the bill.');
  if (b.status === 'VOID') throw bad('This bill is already void.');
  b.status = 'VOID'; b.voidReason = reason; b.voidedBy = req.user.username; b.voidedAt = store.now();
  store.audit(req.user, 'bill.void', b.no + ' ' + reason); store.save(); events.emit('bills', {}); ok(res, { bill: b });
}));

/* ------------------------------ dine-in POS ------------------------------ */
router.get('/pos/board', need('tables'), wrap((req, res) => {
  ok(res, { tables: pos.tableBoard(), requests: pos.pendingRequests(), kots: pos.activeKots() });
}));
router.get('/pos/requests', need('order.requests'), wrap((req, res) => ok(res, { requests: pos.pendingRequests() })));
router.get('/pos/kots', need('kitchen'), wrap((req, res) => ok(res, { kots: pos.activeKots() })));
router.get('/pos/sessions/:id', need('table.sessions'), wrap((req, res) => ok(res, pos.getSession(req.params.id))));
router.post('/pos/sessions', need('table.sessions'), wrap((req, res) => {
  ok(res, { session: pos.openSession(req.body.tableId, req.body.guests, req.user) });
}));
router.post('/pos/sessions/:id/request-bill', need('table.sessions'), wrap((req, res) => {
  ok(res, { session: pos.requestBill(req.params.id, req.user) });
}));
router.post('/pos/sessions/:id/close', need('table.sessions'), wrap((req, res) => {
  ok(res, { session: pos.closeSession(req.params.id, req.user) });
}));
router.post('/pos/requests/:id/confirm', need('order.requests'), wrap((req, res) => {
  ok(res, pos.confirmRequest(req.params.id, req.user, { hold: req.body && req.body.hold }));
}));
router.post('/pos/requests/:id/reject', need('order.requests'), wrap((req, res) => {
  ok(res, { request: pos.rejectRequest(req.params.id, req.user, req.body && req.body.reason) });
}));
router.post('/pos/orders/:id/fire', need('order.requests'), wrap((req, res) => {
  ok(res, { order: pos.fireOrder(req.params.id, req.user) });
}));
router.patch('/pos/kots/:id/status', need('kitchen'), wrap((req, res) => {
  ok(res, { order: pos.setKotStatus(req.params.id, req.body && req.body.status, req.user) });
}));
router.post('/pos/tables/:id/manual-order', need('orders.create'), wrap((req, res) => {
  ok(res, { order: pos.buildManualOrder(req.params.id, req.body || {}, req.user) });
}));
router.get('/pos/tables/:id/qr', need('tables'), wrap((req, res) => ok(res, pos.tableQrData(req, req.params.id))));

/* ------------------------------ reports & dashboard ---------------------- */
const isDate = (s) => /^\d{4}-\d{2}-\d{2}$/.test(s || '');
router.get('/reports', need('reports'), wrap((req, res) => {
  let { from, to, group } = req.query;
  const today = store.dateKey(), d30 = new Date(); d30.setDate(d30.getDate() - 29);
  if (!isDate(to)) to = today; if (!isDate(from)) from = store.dateKey(d30);
  if (from > to) throw bad('The start date is after the end date.');
  ok(res, core.reports(from, to, group === 'month' ? 'month' : 'day'));
}));
router.get('/dashboard', need('dashboard'), wrap((req, res) => {
  const db = DB(), today = store.dateKey(), y = new Date(); y.setDate(y.getDate() - 1);
  const d6 = new Date(); d6.setDate(d6.getDate() - 6);
  const t = core.reports(today, today, 'day'), yy = core.reports(store.dateKey(y), store.dateKey(y), 'day'), w = core.reports(store.dateKey(d6), today, 'day');
  const act = db.orders.filter((o) => ['NEW', 'ACCEPTED', 'PREPARING', 'READY'].includes(o.status));
  const tables = core.tableStatus();
  ok(res, {
    today: t.summary, yesterday: yy.summary, week: w.series, top: t.topDishes.slice(0, 5), payments: t.payments,
    active: { NEW: act.filter((o) => o.status === 'NEW').length, ACCEPTED: act.filter((o) => o.status === 'ACCEPTED').length, PREPARING: act.filter((o) => o.status === 'PREPARING').length, READY: act.filter((o) => o.status === 'READY').length },
    qrRequests: Array.isArray(db.orderRequests) ? db.orderRequests.filter((x) => x.createdAt && x.createdAt.slice(0, 10) === today).length : 0,
    tables: { total: tables.length, occupied: tables.filter((x) => x.occupied).length },
    unavailable: db.dishes.filter((d) => !d.deleted && !d.available).map((d) => ({ id: d.id, name: d.name, code: d.code })),
    dishes: db.dishes.filter((d) => !d.deleted).length
  });
}));

/* -------------------------------- settings ------------------------------- */
router.get('/settings', need('settings'), wrap((req, res) => ok(res, { settings: DB().settings, site: DB().site })));
router.put('/settings', need('settings'), wrap((req, res) => {
  const b = req.body, st = DB().settings, num = (v, lo, hi, label) => { const n = Number(v); if (!(n >= lo && n <= hi)) throw bad(label + ' must be between ' + lo + ' and ' + hi + '.'); return n; };
  const next = {
    name: str(b.name, 80) || st.name, address: str(b.address, 250), phone: str(b.phone, 30), gstin: str(b.gstin, 20).toUpperCase(), fssai: str(b.fssai, 20),
    taxPct: num(b.taxPct, 0, 28, 'GST'), serviceChargePct: num(b.serviceChargePct || 0, 0, 25, 'Service charge'), billHeaderNote: str(b.billHeaderNote, 120), billFooter: str(b.billFooter, 160),
    upiId: str(b.upiId, 60), onlineOrdering: !!b.onlineOrdering, minOrderValue: num(b.minOrderValue || 0, 0, 10000, 'Minimum order'), maxBillingDiscountPct: num(b.maxBillingDiscountPct, 0, 100, 'Cashier discount limit')
  };
  Object.assign(st, next); store.audit(req.user, 'settings.update'); bump('site'); ok(res, { settings: st });
}));
const SITE_STR = ['phone', 'phoneDisplay', 'whatsapp', 'email', 'instagram', 'instagramHandle', 'zomato', 'swiggy', 'facebook', 'hours'];
router.put('/site', need('settings'), wrap((req, res) => {
  const b = req.body, s = DB().site;
  SITE_STR.forEach((k) => { if (b[k] != null) s[k] = str(b[k], 250); });
  ['openHour', 'closeHour'].forEach((k) => { if (b[k] != null) { const n = Number(b[k]); if (!(n >= 0 && n <= 24)) throw bad('Opening hours must be between 0 and 24.'); s[k] = n; } });
  if (b.introEveryVisit != null) s.introEveryVisit = !!b.introEveryVisit;
  if (Array.isArray(b.amenities)) s.amenities = b.amenities.map((x) => str(x, 40)).filter(Boolean).slice(0, 20);
  if (b.story) s.story = { title: str(b.story.title, 60) || 'Our story', paragraphs: (b.story.paragraphs || []).map((x) => str(x, 800)).filter(Boolean).slice(0, 8) };
  const list = (k, f) => { if (Array.isArray(b[k])) s[k] = b[k].map(f).filter((x) => Object.values(x).some(Boolean)).slice(0, 30); };
  list('faqs', (x) => ({ q: str(x.q, 160), a: str(x.a, 600) }));
  list('reviews', (x) => ({ text: str(x.text, 400), name: str(x.name, 40), source: str(x.source, 30) }));
  list('events', (x) => ({ date: str(x.date, 30), title: str(x.title, 80), text: str(x.text, 300) }));
  s.faqs = (s.faqs || []).filter((x) => x.q && x.a);
  store.audit(req.user, 'site.update'); bump('site'); ok(res, { site: s });
}));

/* ---------------------------------- users -------------------------------- */
const ownerOnly = need('users');
const userView = (u) => ({ username: u.username, name: u.name, role: u.role, active: u.active, mustChange: !!u.mustChange });
router.get('/users', ownerOnly, wrap((req, res) => ok(res, { users: DB().users.map(userView) })));
router.post('/users', ownerOnly, wrap((req, res) => {
  const username = str(req.body.username, 30).toLowerCase();
  if (!/^[a-z0-9._-]{3,30}$/.test(username)) throw bad('Username: 3-30 letters, numbers, dot, dash or underscore.');
  if (DB().users.some((u) => u.username === username)) throw bad('That username is taken.');
  if (!Object.keys(auth.PERMS).includes(req.body.role)) throw bad('Choose a role.');
  if (String(req.body.password || '').length < 6) throw bad('Password must be at least 6 characters.');
  const u = { username, name: str(req.body.name, 40) || username, role: req.body.role, active: true, passwordHash: auth.hashPassword(req.body.password), mustChange: true, createdAt: store.now() };
  DB().users.push(u); store.audit(req.user, 'user.add', username); store.save(); ok(res, { user: userView(u) });
}));
router.put('/users/:username', ownerOnly, wrap((req, res) => {
  const db = DB(), u = db.users.find((x) => x.username === req.params.username); if (!u) throw new HttpError(404, 'User not found.');
  const role = req.body.role || u.role, active = req.body.active != null ? !!req.body.active : u.active;
  if (!Object.keys(auth.PERMS).includes(role)) throw bad('Unknown role.');
  const owners = db.users.filter((x) => x.role === 'owner' && x.active && x !== u).length;
  if (u.role === 'owner' && (role !== 'owner' || !active) && !owners) throw bad('There must be at least one active owner.');
  u.name = str(req.body.name, 40) || u.name; u.role = role; u.active = active;
  if (req.body.password) { if (String(req.body.password).length < 6) throw bad('Password must be at least 6 characters.'); u.passwordHash = auth.hashPassword(req.body.password); u.mustChange = true; Object.keys(db.sessions).forEach((k) => { if (db.sessions[k].username === u.username) delete db.sessions[k]; }); }
  store.audit(req.user, 'user.edit', u.username); store.save(); ok(res, { user: userView(u) });
}));
router.get('/audit', ownerOnly, wrap((req, res) => ok(res, { audit: DB().audit.slice(-200).reverse() })));
router.get('/backup', ownerOnly, wrap((req, res) => { store.flushNow(); res.download(store.DB_FILE, 'mishhh-backup-' + store.dateKey() + '.json'); }));

router.use((req, res) => res.status(404).json({ ok: false, error: { code: 'NOT_FOUND', message: 'Unknown API endpoint.' }, message: 'Unknown API endpoint.', requestId: req.id }));
router.use((err, req, res, _next) => {
  if (err instanceof HttpError) return res.status(err.status).json({ ok: false, error: { code: 'HTTP_' + err.status, message: err.message, ...(err.extra || {}) }, message: err.message, ...(err.extra || {}), requestId: req.id });
  if (err.type === 'entity.parse.failed') return res.status(400).json({ ok: false, error: { code: 'INVALID_JSON', message: 'Invalid request.' }, message: 'Invalid request.', requestId: req.id });
  console.error('[api error]', req.id, err); res.status(500).json({ ok: false, error: { code: 'INTERNAL_ERROR', message: 'Something went wrong on the server. Please try again.' }, message: 'Something went wrong on the server. Please try again.', requestId: req.id });
});
module.exports = router;
