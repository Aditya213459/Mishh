'use strict';
/* Domain logic shared by every screen: ordering, tables, billing, reports. */
const store = require('./store');
const { calcTotals } = require('./calc');
const events = require('./events');

class HttpError extends Error { constructor(status, msg, extra) { super(msg); this.status = status; this.extra = extra || {}; } }
const bad = (msg, extra) => new HttpError(400, msg, extra);
const r2 = (n) => Math.round(Number(n) * 100) / 100;
const str = (v, max) => String(v == null ? '' : v).replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, max || 200);

const STATUSES = ['NEW', 'ACCEPTED', 'PREPARING', 'READY', 'COMPLETED'];
const TYPES = ['dine-in', 'takeaway', 'delivery'];
const PAY_MODES = ['cash', 'upi', 'card'];

const catOf = (db, id) => db.categories.find((c) => c.id === id);
const dishOf = (db, id) => db.dishes.find((d) => d.id === id && !d.deleted);
const tableOf = (db, id) => db.tables.find((t) => t.id === id);

/* Turn requested lines into priced lines. Prices ALWAYS come from the dish record. */
function resolveItems(raw) {
  const db = store.get();
  if (!Array.isArray(raw) || !raw.length) throw bad('Add at least one dish.');
  if (raw.length > 60) throw bad('Too many different dishes in one order.');
  const lines = [], gone = [];
  for (const r of raw) {
    let d = dishOf(db, r.dishId);
    if (!d && r.code) { const c = String(r.code).trim().toUpperCase(); d = db.dishes.find((x) => !x.deleted && (x.code === c || x.uniqueCode === c)); }
    const qty = Math.floor(Number(r.qty));
    if (!d) { gone.push(str(r.name, 60) || 'A dish'); continue; }
    if (!(qty >= 1 && qty <= 99)) throw bad('Quantity for ' + d.name + ' must be between 1 and 99.');
    const cat = catOf(db, d.categoryId);
    let vi = Number(r.variant);
    if (!Number.isInteger(vi)) vi = Math.max(0, (cat.variants || []).indexOf(r.variant));
    const price = d.prices[vi];
    if (price == null || !(price >= 0)) throw bad(d.name + ' is not sold in that size.', { menuChanged: true });
    if (!d.available || !cat.active) gone.push(d.name);
    lines.push({ lid: store.uid().slice(0, 8), dishId: d.id, code: d.code, uniqueCode: d.uniqueCode, name: d.name, category: cat.title,
      variant: (cat.variants || [])[vi] || '', vi, price, qty, note: str(r.note, 80) });
  }
  if (gone.length) throw bad('Not available right now: ' + [...new Set(gone)].join(', ') + '.', { menuChanged: true });
  return lines;
}

function openOrdersForTable(db, tableId) {
  return db.orders.filter((o) => o.tableId === tableId && !o.billId && o.status !== 'CANCELLED');
}

function createOrder({ source, type, tableId, tableText, customer, items, note, time, user, status }) {
  const db = store.get();
  if (!TYPES.includes(type)) throw bad('Choose dine-in, takeaway or delivery.');
  let table = null;
  if (type === 'dine-in' && tableId) { table = tableOf(db, tableId); if (!table) throw bad('That table does not exist.'); }
  customer = customer || {};
  if (type === 'delivery' && !str(customer.address)) throw bad('Delivery address is required.');
  const lines = resolveItems(items);
  const seq = store.nextDaily('order');
  const o = {
    id: store.uid(), no: (source === 'website' ? 'W-' : 'S-') + String(seq).padStart(3, '0'), date: store.dateKey(), source, type,
    tableId: table ? table.id : null, tableName: table ? table.name : (type === 'dine-in' ? str(tableText, 20) : ''),
    customer: { name: str(customer.name, 60), phone: str(customer.phone, 20), address: str(customer.address, 200) },
    items: lines, note: str(note, 200), time: str(time, 40), status: status || 'NEW', billId: null, token: source === 'website' ? require('crypto').randomBytes(12).toString('hex') : null,
    createdAt: store.now(), updatedAt: store.now(), createdBy: user ? user.username : 'customer',
    history: [{ status: status || 'NEW', at: store.now(), by: user ? user.username : 'customer' }]
  };
  db.orders.push(o);
  store.save();
  events.emit('order', { id: o.id, no: o.no, source });
  events.emit('tables', {});
  return o;
}

function orderTotal(o) {
  const st = store.get().settings;
  return calcTotals(o.items, { taxPct: st.taxPct, serviceChargePct: st.serviceChargePct }).total;
}

function setStatus(order, status, user, force) {
  const idx = (s) => STATUSES.indexOf(s);
  if (!STATUSES.includes(status)) throw bad('Unknown status.');
  if (order.status === 'CANCELLED') throw bad('This order was cancelled.');
  if (!force && idx(status) < idx(order.status)) throw new HttpError(403, 'Only a manager can move an order backwards.');
  order.status = status; order.updatedAt = store.now();
  order.history.push({ status, at: store.now(), by: user.username });
  store.save();
  events.emit('order', { id: order.id, status });
  events.emit('tables', {});
}

function tableStatus() {
  const db = store.get();
  return db.tables.map((t) => {
    const open = openOrdersForTable(db, t.id);
    const sess = Array.isArray(db.tableSessions) ? db.tableSessions.find((s) => s.tableId === t.id && ['OPEN', 'ACTIVE', 'BILL_REQUESTED', 'PAYMENT_PENDING'].includes(s.status)) : null;
    const items = open.flatMap((o) => o.items);
    const st = db.settings;
    return {
      ...t,
      occupied: !!sess || open.length > 0,
      sessionId: sess ? sess.id : null,
      sessionNo: sess ? sess.no : null,
      sessionStatus: sess ? sess.status : null,
      guests: sess ? sess.guests : 0,
      orderCount: open.length,
      itemCount: items.reduce((a, i) => a + i.qty, 0),
      amount: calcTotals(items, { taxPct: st.taxPct, serviceChargePct: st.serviceChargePct }).total,
      since: sess ? sess.openedAt : (open.length ? open.map((o) => o.createdAt).sort()[0] : null),
      pending: open.some((o) => ['NEW', 'ACCEPTED', 'PREPARING'].includes(o.status)),
      ready: open.some((o) => o.status === 'READY'),
      orders: open.map((o) => ({ id: o.id, no: o.no, status: o.status, createdAt: o.createdAt, items: o.items, note: o.note, kotNo: o.kotNo || null, course: o.course || '' }))
    };
  });
}

function createBill(body, user) {
  const db = store.get(), st = db.settings;
  const orders = [];
  if (!body || typeof body !== 'object') throw bad('Invalid bill request.');
  if (Array.isArray(body.orderIds) && body.orderIds.length > 100) throw bad('A bill cannot contain more than 100 open orders.');
  if (body.type && !TYPES.includes(body.type)) throw bad('Choose dine-in, takeaway or delivery.');
  if (body.type === 'dine-in' && body.tableId && !tableOf(db, body.tableId)) throw bad('That table does not exist.');
  for (const id of body.orderIds || []) {
    const o = db.orders.find((x) => x.id === id);
    if (!o) throw bad('An order in this bill no longer exists.');
    if (o.billId) throw bad('Order ' + o.no + ' is already billed.');
    if (o.status === 'CANCELLED') throw bad('Order ' + o.no + ' was cancelled.');
    orders.push(o);
  }
  const pay = body.payment || {};
  if (!PAY_MODES.includes(pay.mode)) throw bad('Choose a payment method: cash, UPI or card.');
  if (pay.mode === 'cash' && pay.tendered != null && pay.tendered !== '' && (!Number.isFinite(Number(pay.tendered)) || Number(pay.tendered) < 0)) throw bad('Cash received must be a valid non-negative number.');
  const dtype = body.discount && body.discount.type === 'percent' ? 'percent' : 'amount';
  const rawDiscount = Number(body.discount && body.discount.value);
  if (!Number.isFinite(rawDiscount) || rawDiscount < 0) throw bad('Discount must be a valid non-negative number.');
  const dval = rawDiscount;
  if (dtype === 'percent' && dval > 100) throw bad('Discount cannot exceed 100%.');
  const taxEnabled = body.taxEnabled !== false;

  // validate new lines first so nothing is created if something is wrong
  let newLines = null;
  if (Array.isArray(body.items) && body.items.length) newLines = resolveItems(body.items);
  if (!orders.length && !newLines) throw bad('Nothing to bill. Add at least one dish.');
  if (orders.length && body.type && orders.some((o) => o.type !== body.type)) throw bad('The bill type does not match the selected open orders.');

  const preview = (list) => calcTotals(list, { discountType: dtype, discountValue: dval, taxPct: taxEnabled ? st.taxPct : 0, serviceChargePct: st.serviceChargePct });
  const allLines = orders.flatMap((o) => o.items).concat(newLines || []);
  const t0 = preview(allLines);
  if (user.role === 'billing' && t0.subtotal > 0 && t0.discount / t0.subtotal * 100 > st.maxBillingDiscountPct + 1e-9)
    throw new HttpError(403, 'Discounts above ' + st.maxBillingDiscountPct + '% need a manager. Ask the owner/admin to bill this.');
  if (pay.mode === 'cash' && pay.tendered != null && pay.tendered !== '' && Number(pay.tendered) + 1e-9 < t0.total)
    throw bad('Cash received is less than the bill total.');

  if (newLines) {
    const type = body.type;
    const o = createOrder({ source: 'pos', type, tableId: body.tableId, customer: body.customer, items: body.items, note: body.note, user, status: body.sendToKitchen === false ? 'COMPLETED' : 'NEW' });
    orders.push(o);
  }
  // merge identical lines for the printed bill
  const map = new Map();
  orders.flatMap((o) => o.items).forEach((i) => {
    const k = i.dishId + '|' + i.vi + '|' + i.price;
    const m = map.get(k) || { ...i, qty: 0 };
    m.qty += i.qty; map.set(k, m);
  });
  const items = [...map.values()].map((i) => ({ dishId: i.dishId, code: i.code, uniqueCode: i.uniqueCode, name: i.name, category: i.category, variant: i.variant, price: i.price, qty: i.qty, amount: r2(i.price * i.qty) }));
  const t = preview(items);
  const first = orders[0];
  const tables = [...new Set(orders.map((o) => o.tableName).filter(Boolean))];
  const bill = {
    id: store.uid(), no: 'MSH-' + store.dateKey().replace(/-/g, '') + '-' + String(store.nextDaily('bill')).padStart(4, '0'),
    date: store.dateKey(), createdAt: store.now(), cashier: user.username, orderIds: orders.map((o) => o.id), orderNos: orders.map((o) => o.no),
    type: first.type, table: tables.join(', '), customer: first.customer, items, ...t,
    discountType: dtype, discountValue: dval, taxEnabled, note: str(body.note, 200), status: 'PAID', printCount: 0,
    payment: { mode: pay.mode, ref: str(pay.ref, 40), tendered: pay.mode === 'cash' && pay.tendered !== '' && pay.tendered != null ? r2(pay.tendered) : null,
      change: pay.mode === 'cash' && pay.tendered ? r2(Number(pay.tendered) - t.total) : 0 },
    shop: { name: st.name, address: st.address, phone: st.phone, gstin: st.gstin, fssai: st.fssai, header: st.billHeaderNote, footer: st.billFooter }
  };
  db.bills.push(bill);
  orders.forEach((o) => { o.billId = bill.id; o.updatedAt = store.now(); });
  store.audit(user, 'bill.create', bill.no + ' ₹' + bill.total);
  store.save();
  events.emit('bills', { id: bill.id });
  events.emit('tables', {});
  events.emit('order', {});
  return bill;
}

/* ---------- reports ---------- */
function reports(from, to, group) {
  const db = store.get();
  const paid = db.bills.filter((b) => b.status === 'PAID' && b.date >= from && b.date <= to);
  const sum = (arr, f) => r2(arr.reduce((a, x) => a + f(x), 0));
  const revenue = sum(paid, (b) => b.total);
  const keyOf = (d) => (group === 'month' ? d.slice(0, 7) : d);
  const series = new Map();
  if (group !== 'month') {
    for (let d = new Date(from + 'T00:00:00'); store.dateKey(d) <= to && series.size < 400; d.setDate(d.getDate() + 1)) series.set(store.dateKey(d), { key: store.dateKey(d), revenue: 0, bills: 0 });
  }
  paid.forEach((b) => {
    const k = keyOf(b.date);
    const s = series.get(k) || { key: k, revenue: 0, bills: 0 };
    s.revenue = r2(s.revenue + b.total); s.bills++; series.set(k, s);
  });
  const by = (fn) => { const m = new Map(); paid.forEach((b) => { const k = fn(b); const x = m.get(k) || { key: k, amount: 0, count: 0 }; x.amount = r2(x.amount + b.total); x.count++; m.set(k, x); }); return [...m.values()].sort((a, b) => b.amount - a.amount); };
  const dishes = new Map(), cats = new Map();
  paid.forEach((b) => {
    const f = b.subtotal ? (b.subtotal - b.discount) / b.subtotal : 1;
    b.items.forEach((i) => {
      const k = i.dishId + '|' + i.variant;
      const d = dishes.get(k) || { name: i.name + (i.variant ? ' (' + i.variant + ')' : ''), code: i.code, qty: 0, revenue: 0 };
      d.qty += i.qty; d.revenue = r2(d.revenue + i.amount * f); dishes.set(k, d);
      const c = cats.get(i.category) || { key: i.category, amount: 0, qty: 0 };
      c.amount = r2(c.amount + i.amount * f); c.qty += i.qty; cats.set(i.category, c);
    });
  });
  const ords = db.orders.filter((o) => o.date >= from && o.date <= to);
  return {
    from, to, group,
    summary: { revenue, bills: paid.length, average: paid.length ? r2(revenue / paid.length) : 0, subtotal: sum(paid, (b) => b.subtotal), discount: sum(paid, (b) => b.discount),
      tax: sum(paid, (b) => b.tax + 0), serviceCharge: sum(paid, (b) => b.serviceCharge || 0), itemsSold: paid.reduce((a, b) => a + b.items.reduce((x, i) => x + i.qty, 0), 0),
      voided: db.bills.filter((b) => b.status === 'VOID' && b.date >= from && b.date <= to).length, orders: ords.filter((o) => o.status !== 'CANCELLED').length, cancelled: ords.filter((o) => o.status === 'CANCELLED').length },
    series: [...series.values()].sort((a, b) => a.key.localeCompare(b.key)),
    payments: by((b) => b.payment.mode), types: by((b) => b.type), categories: [...cats.values()].sort((a, b) => b.amount - a.amount),
    topDishes: [...dishes.values()].sort((a, b) => b.qty - a.qty || b.revenue - a.revenue).slice(0, 15)
  };
}

module.exports = { HttpError, bad, r2, str, STATUSES, TYPES, PAY_MODES, catOf, dishOf, tableOf, resolveItems, createOrder, orderTotal, setStatus, tableStatus, openOrdersForTable, createBill, reports };
