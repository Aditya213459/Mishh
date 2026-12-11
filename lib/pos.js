'use strict';

const crypto = require('crypto');
const store = require('./store');
const auth = require('./auth');
const core = require('./core');
const events = require('./events');

const ACTIVE_SESSION_STATES = new Set(['OPEN', 'ACTIVE', 'BILL_REQUESTED', 'PAYMENT_PENDING']);
const now = () => store.now();
const safe = (v, max) => core.str(v, max);
const hash = (v) => crypto.createHash('sha256').update(String(v)).digest('hex');

function ensureSchema(db) {
  let changed = false;
  db.tableSessions = Array.isArray(db.tableSessions) ? db.tableSessions : (changed = true, []);
  db.orderRequests = Array.isArray(db.orderRequests) ? db.orderRequests : (changed = true, []);
  db.counters = db.counters || {};
  db.counters.daily = db.counters.daily || {};
  if (!Number.isFinite(db.counters.session)) { db.counters.session = 0; changed = true; }
  if (!Number.isFinite(db.counters.kot)) { db.counters.kot = 0; changed = true; }

  for (const t of db.tables || []) {
    if (!t.qrSecret) {
      t.qrSecret = crypto.randomBytes(18).toString('hex');
      changed = true;
    }
  }

  if (!db.settings) { db.settings = {}; changed = true; }
  if (db.settings.onlineOrdering !== false) { db.settings.onlineOrdering = false; changed = true; }
  if (db.settings.tableOrderingEnabled !== true) { db.settings.tableOrderingEnabled = true; changed = true; }

  if (!db.users.some((u) => u.role === 'waiter')) {
    const pw = process.env.WAITER_PASSWORD || 'waiter@mishhh';
    db.users.push({
      username: 'waiter',
      name: 'Waiter',
      role: 'waiter',
      active: true,
      passwordHash: auth.hashPassword(pw),
      mustChange: !process.env.WAITER_PASSWORD,
      createdAt: now()
    });
    changed = true;
  }

  for (const o of db.orders || []) {
    if (o.sessionId === undefined) { o.sessionId = null; changed = true; }
    if (o.requestId === undefined) { o.requestId = null; changed = true; }
    if (o.course === undefined) { o.course = ''; changed = true; }
    if (o.kotNo === undefined) { o.kotNo = null; changed = true; }
    if (o.hold === undefined) { o.hold = false; changed = true; }
  }

  if (changed) store.save();
  return db;
}

function getTable(db, tableId) {
  const t = core.tableOf(db, tableId);
  if (!t) throw new core.HttpError(404, 'Table not found.');
  return t;
}

function activeSession(db, tableId) {
  return db.tableSessions.find((s) => s.tableId === tableId && ACTIVE_SESSION_STATES.has(s.status)) || null;
}

function sessionById(db, id) {
  return db.tableSessions.find((s) => s.id === id) || null;
}

function customerToken(session, table) {
  return crypto.createHmac('sha256', table.qrSecret).update(session.id).digest('hex').slice(0, 48);
}

function validCustomerToken(db, tableId, token) {
  const table = getTable(db, tableId);
  const session = activeSession(db, tableId);
  if (!session || !token) return null;
  const expected = customerToken(session, table);
  const a = Buffer.from(expected);
  const b = Buffer.from(String(token));
  if (a.length !== b.length) return null;
  return crypto.timingSafeEqual(a, b) ? session : null;
}

function nextSessionNo() {
  return 'T' + String(store.nextDaily('session')).padStart(4, '0');
}
function nextRequestNo() {
  return 'RQ-' + String(store.nextDaily('request')).padStart(4, '0');
}
function nextKotNo() {
  return 'KOT-' + String(store.nextDaily('kot')).padStart(3, '0');
}

function openSession(tableId, guests, user) {
  const db = store.get();
  ensureSchema(db);
  const table = getTable(db, tableId);
  const existing = activeSession(db, table.id);
  if (existing) return existing;
  const g = Math.max(1, Math.min(50, Math.floor(Number(guests) || 1)));
  const session = {
    id: crypto.randomUUID(),
    no: nextSessionNo(),
    tableId: table.id,
    tableName: table.name,
    guests: g,
    status: 'OPEN',
    openedAt: now(),
    openedBy: user.username,
    updatedAt: now()
  };
  db.tableSessions.push(session);
  store.audit(user, 'session.open', table.name + ' ' + session.no + ' (' + g + ' guests)');
  store.save();
  events.emit('tables', {});
  events.emit('pos', { sessionId: session.id });
  return session;
}

function requestBill(sessionId, user) {
  const db = store.get();
  const s = sessionById(db, sessionId);
  if (!s || !ACTIVE_SESSION_STATES.has(s.status)) throw new core.HttpError(404, 'Active table session not found.');
  s.status = 'BILL_REQUESTED';
  s.billRequestedAt = now();
  s.billRequestedBy = user ? user.username : 'customer';
  s.updatedAt = now();
  store.audit(user || null, 'session.bill_requested', s.no);
  store.save();
  events.emit('tables', {});
  events.emit('pos', { sessionId: sessionId });
  return s;
}

function closeSession(sessionId, user) {
  const db = store.get();
  const s = sessionById(db, sessionId);
  if (!s) throw new core.HttpError(404, 'Table session not found.');
  if (s.status === 'CLOSED') return s;
  const open = db.orders.filter((o) => o.sessionId === s.id && !o.billId && o.status !== 'CANCELLED');
  if (open.length) throw core.bad('There are still unbilled items/orders on this table.');
  s.status = 'CLOSED';
  s.closedAt = now();
  s.updatedAt = now();
  s.closedBy = user ? user.username : 'system';
  store.audit(user || null, 'session.close', s.no);
  store.save();
  events.emit('tables', {});
  events.emit('pos', { sessionId: sessionId });
  return s;
}

function sessionOrders(db, sessionId) {
  return db.orders.filter((o) => o.sessionId === sessionId);
}

function sessionRequests(db, sessionId) {
  return db.orderRequests.filter((r) => r.sessionId === sessionId);
}

function attachOrder(order, session, request, user, hold) {
  order.sessionId = session.id;
  order.requestId = request && request.id ? request.id : null;
  order.course = safe(request && request.course, 30) || '';
  order.round = sessionRequests(store.get(), session.id).filter((r) => r.status === 'CONFIRMED').length || 1;
  order.hold = !!hold;
  order.kotNo = hold ? null : nextKotNo();
  order.source = request ? 'qr' : 'waiter';
  order.createdBy = user.username;
  order.status = hold ? 'HOLD' : 'NEW';
  order.updatedAt = now();
  order.history.push({ status: order.status, at: now(), by: user.username, note: hold ? 'Held by waiter' : 'KOT fired' });
  return order;
}

function buildManualOrder(tableId, body, user) {
  const db = store.get();
  const table = getTable(db, tableId);
  let session = activeSession(db, table.id);
  if (!session) session = openSession(table.id, body.guests || table.seats, user);
  const hold = !!body.hold;
  const completedDirect = body.sendToKitchen === false;
  const order = core.createOrder({
    source: 'pos',
    type: 'dine-in',
    tableId: table.id,
    items: body.items,
    note: body.note,
    user: user,
    status: completedDirect ? 'COMPLETED' : (hold ? 'HOLD' : 'NEW')
  });
  attachOrder(order, session, { id: null, course: safe(body.course, 30) }, user, hold || completedDirect);
  if (completedDirect) {
    order.hold = false;
    order.kotNo = null;
    order.status = 'COMPLETED';
    order.history[order.history.length - 1].status = 'COMPLETED';
    order.history[order.history.length - 1].note = 'Added directly to bill';
    order.source = user.role === 'waiter' ? 'waiter' : 'pos';
  }
  store.audit(user, completedDirect ? 'order.bill_item' : (hold ? 'order.hold' : 'kot.create'), (order.no + ' ' + session.no + ' ' + (order.course || '')).trim());
  store.save();
  events.emit('order', { id: order.id, no: order.no });
  events.emit('tables', {});
  events.emit('pos', { sessionId: session.id });
  return order;
}

function createRequest(tableId, token, body, reqId) {
  const db = store.get();
  ensureSchema(db);
  const table = getTable(db, tableId);
  if (db.settings.tableOrderingEnabled === false) throw core.bad('Table QR ordering is currently disabled.');
  const session = validCustomerToken(db, table.id, token);
  if (!session) throw new core.HttpError(410, 'This table session is no longer active. Please scan the current table QR or ask your waiter.');
  const idempotencyKey = safe(body && body.idempotencyKey, 120) || safe(reqId, 120);
  if (idempotencyKey) {
    const prior = db.orderRequests.find((r) => r.sessionId === session.id && r.idempotencyKey === idempotencyKey);
    if (prior) return prior;
  }
  const items = core.resolveItems(body && body.items);
  const totalQty = items.reduce((n, i) => n + i.qty, 0);
  if (totalQty > 50) throw core.bad('A table request cannot contain more than 50 total items. Split it into another round.');
  const pending = db.orderRequests.filter((r) => r.sessionId === session.id && r.status === 'PENDING').length;
  if (pending >= 20) throw new core.HttpError(429, 'This table already has many pending requests. Please ask your waiter.');
  const request = {
    id: crypto.randomUUID(),
    no: nextRequestNo(),
    sessionId: session.id,
    tableId: table.id,
    tableName: table.name,
    customerTokenHash: hash(token),
    idempotencyKey: idempotencyKey,
    customerName: safe(body && body.customerName, 60),
    course: safe(body && body.course, 30) || 'Main Course',
    note: safe(body && body.note, 200),
    hold: !!(body && body.hold),
    items: items,
    status: 'PENDING',
    createdAt: now(),
    updatedAt: now()
  };
  db.orderRequests.push(request);
  session.status = 'ACTIVE';
  session.updatedAt = now();
  store.save();
  events.emit('requests', { id: request.id, tableId: table.id });
  events.emit('tables', {});
  events.emit('pos', { sessionId: session.id });
  return request;
}

function confirmRequest(requestId, user, opts) {
  const db = store.get();
  const r = db.orderRequests.find((x) => x.id === requestId);
  if (!r) throw new core.HttpError(404, 'Order request not found.');
  if (r.status !== 'PENDING') throw core.bad('This request has already been handled.');
  const session = sessionById(db, r.sessionId);
  if (!session || !ACTIVE_SESSION_STATES.has(session.status)) throw core.bad('The table session is no longer active.');
  const hold = opts && opts.hold != null ? !!opts.hold : !!r.hold;
  const order = core.createOrder({
    source: 'qr',
    type: 'dine-in',
    tableId: r.tableId,
    customer: { name: r.customerName },
    items: r.items.map((i) => ({ dishId: i.dishId, variant: i.vi, qty: i.qty, note: i.note })),
    note: r.note,
    user: user,
    status: hold ? 'HOLD' : 'NEW'
  });
  attachOrder(order, session, r, user, hold);
  r.status = 'CONFIRMED';
  r.orderId = order.id;
  r.confirmedBy = user.username;
  r.confirmedAt = now();
  r.updatedAt = now();
  store.audit(user, hold ? 'order.request_hold' : 'order.request_confirm', r.no + ' -> ' + order.no);
  store.save();
  events.emit('requests', { id: r.id, status: r.status });
  events.emit('order', { id: order.id, no: order.no });
  events.emit('tables', {});
  events.emit('pos', { sessionId: session.id });
  return { request: r, order: order };
}

function rejectRequest(requestId, user, reason) {
  const db = store.get();
  const r = db.orderRequests.find((x) => x.id === requestId);
  if (!r) throw new core.HttpError(404, 'Order request not found.');
  if (r.status !== 'PENDING') throw core.bad('This request has already been handled.');
  r.status = 'REJECTED';
  r.rejectedBy = user.username;
  r.rejectedAt = now();
  r.reason = safe(reason, 160) || 'Rejected by waiter.';
  r.updatedAt = now();
  store.audit(user, 'order.request_reject', r.no + ': ' + r.reason);
  store.save();
  events.emit('requests', { id: r.id, status: r.status });
  events.emit('pos', { sessionId: r.sessionId });
  return r;
}

function fireOrder(orderId, user) {
  const db = store.get();
  const o = db.orders.find((x) => x.id === orderId);
  if (!o) throw new core.HttpError(404, 'Order not found.');
  if (o.status !== 'HOLD' || !o.sessionId) throw core.bad('Only a held dine-in order can be fired.');
  const s = sessionById(db, o.sessionId);
  if (!s || !ACTIVE_SESSION_STATES.has(s.status)) throw core.bad('The table session is no longer active.');
  o.hold = false;
  o.kotNo = nextKotNo();
  o.status = 'NEW';
  o.updatedAt = now();
  o.history.push({ status: 'NEW', at: now(), by: user.username, note: 'Held order fired' });
  store.audit(user, 'kot.fire', o.kotNo + ' ' + o.no);
  store.save();
  events.emit('order', { id: o.id, status: o.status });
  events.emit('tables', {});
  events.emit('pos', { sessionId: o.sessionId });
  return o;
}

function setKotStatus(orderId, status, user) {
  const allowed = ['NEW', 'ACCEPTED', 'PREPARING', 'READY', 'COMPLETED'];
  if (!allowed.includes(status)) throw core.bad('Invalid kitchen status.');
  const db = store.get();
  const o = db.orders.find((x) => x.id === orderId);
  if (!o) throw new core.HttpError(404, 'KOT not found.');
  if (!o.kotNo) throw core.bad('This order is held and has not been fired.');
  core.setStatus(o, status, user, ['owner', 'admin'].includes(user.role));
  events.emit('kitchen', { id: o.id, status: status });
  events.emit('pos', { sessionId: o.sessionId || null });
  return o;
}

function tableBoard() {
  const db = store.get();
  ensureSchema(db);
  const calc = require('./calc');
  return db.tables.map((t) => {
    const s = activeSession(db, t.id);
    const orders = s ? sessionOrders(db, s.id).filter((o) => !o.billId && o.status !== 'CANCELLED') : core.openOrdersForTable(db, t.id);
    const requests = s ? sessionRequests(db, s.id).filter((r) => r.status === 'PENDING') : [];
    const items = orders.flatMap((o) => o.items);
    const totals = calc.calcTotals(items, { taxPct: db.settings.taxPct, serviceChargePct: db.settings.serviceChargePct });
    let status = 'AVAILABLE';
    if (s) status = s.status === 'BILL_REQUESTED' ? 'BILL REQUESTED' : requests.length ? 'NEW REQUEST' : 'DINING';
    else if (core.openOrdersForTable(db, t.id).length) status = 'LEGACY ORDER';
    return {
      id: t.id, name: t.name, seats: t.seats, area: t.area, status: status,
      sessionId: s ? s.id : null, sessionNo: s ? s.no : null, guests: s ? s.guests : 0,
      openedAt: s ? s.openedAt : null, amount: totals.total, orderCount: orders.length,
      requestCount: requests.length, readyCount: orders.filter((o) => o.status === 'READY').length,
      heldCount: orders.filter((o) => o.status === 'HOLD').length
    };
  });
}

function getSession(sessionId) {
  const db = store.get();
  const s = sessionById(db, sessionId);
  if (!s) throw new core.HttpError(404, 'Table session not found.');
  const table = getTable(db, s.tableId);
  const orders = sessionOrders(db, s.id);
  const requests = sessionRequests(db, s.id);
  return {
    session: Object.assign({}, s, { customerToken: undefined }),
    table: { id: table.id, name: table.name, seats: table.seats, area: table.area },
    requests: requests.map(publicRequest),
    orders: orders.map((o) => Object.assign({}, o, { token: undefined, total: core.orderTotal(o) }))
  };
}

function publicRequest(r) {
  const db = store.get();
  const o = r.orderId ? db.orders.find((x) => x.id === r.orderId) : null;
  return {
    id: r.id, no: r.no, tableId: r.tableId, tableName: r.tableName, customerName: r.customerName,
    course: r.course, note: r.note, hold: r.hold, status: r.status, items: r.items,
    orderId: r.orderId || null, orderNo: o ? o.no : null, orderStatus: o ? o.status : null,
    kotNo: o ? o.kotNo : null, createdAt: r.createdAt, reason: r.reason || ''
  };
}

function pendingRequests() {
  const db = store.get();
  return db.orderRequests.filter((r) => r.status === 'PENDING')
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt)).map(publicRequest);
}

function activeKots() {
  const db = store.get();
  return db.orders.filter((o) => o.kotNo && ['NEW', 'ACCEPTED', 'PREPARING', 'READY'].includes(o.status) && !o.billId)
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
    .map((o) => Object.assign({}, o, { token: undefined, total: core.orderTotal(o) }));
}

function publicTable(tableId) {
  const db = store.get();
  ensureSchema(db);
  const table = getTable(db, tableId);
  const s = activeSession(db, table.id);
  return {
    table: { id: table.id, name: table.name, seats: table.seats, area: table.area },
    active: !!s,
    session: s ? { id: s.id, no: s.no, status: s.status, guests: s.guests, openedAt: s.openedAt } : null,
    customerToken: s ? customerToken(s, table) : null
  };
}

function customerRequests(tableId, token) {
  const db = store.get();
  const s = validCustomerToken(db, tableId, token);
  if (!s) throw new core.HttpError(410, 'This table session is no longer active.');
  return sessionRequests(db, s.id).map(publicRequest);
}

function onBillCreated(bill) {
  const db = store.get();
  ensureSchema(db);
  const sessionIds = new Set((bill.orderIds || []).map((id) => {
    const o = db.orders.find((x) => x.id === id);
    return o && o.sessionId;
  }).filter(Boolean));

  for (const sid of sessionIds) {
    const s = sessionById(db, sid);
    if (!s || s.status === 'CLOSED') continue;
    const orders = sessionOrders(db, sid);
    const allSettled = orders.every((o) => o.billId || o.status === 'CANCELLED');
    if (allSettled) {
      s.status = 'CLOSED';
      s.paidAt = now();
      s.closedAt = now();
      s.updatedAt = now();
      s.closedBy = bill.cashier || 'billing';
      store.audit(null, 'session.paid', s.no + ' -> ' + bill.no);
      events.emit('tables', {});
      events.emit('pos', { sessionId: sid });
    } else if (s.status === 'BILL_REQUESTED') {
      s.status = 'ACTIVE';
      s.updatedAt = now();
    }
  }
  store.save();
}

function tableQrData(req, tableId) {
  const db = store.get();
  const table = getTable(db, tableId);
  const proto = String(req.headers['x-forwarded-proto'] || 'https').split(',')[0].trim() || 'https';
  const host = req.headers.host;
  const tableUrl = proto + '://' + host + '/table/' + encodeURIComponent(table.id);
  const qrUrl = 'https://quickchart.io/qr?size=360&margin=2&text=' + encodeURIComponent(tableUrl);
  return {
    table: { id: table.id, name: table.name, seats: table.seats, area: table.area },
    tableUrl: tableUrl,
    qrUrl: qrUrl
  };
}

module.exports = {
  ensureSchema, openSession, requestBill, closeSession, buildManualOrder, createRequest,
  confirmRequest, rejectRequest, fireOrder, setKotStatus, tableBoard, getSession,
  pendingRequests, activeKots, publicTable, customerRequests, onBillCreated, tableQrData, activeSession
};
