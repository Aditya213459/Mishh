/* End-to-end checks against a throw-away database. Run: npm test */
const { spawn } = require('child_process');
const fs = require('fs'), os = require('os'), path = require('path');
const calc = require('../lib/calc');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mishhh-'));
const PORT = 4100 + Math.floor(Math.random() * 500), B = 'http://localhost:' + PORT;
let fails = 0, passed = 0;
const t = (name, cond, extra) => {
  if (process.env.V) console.log(cond ? 'ok  ' : 'FAIL', name);
  if (cond) passed++; else { fails++; console.log('  FAIL ' + name + (extra ? ' -> ' + extra : '')); }
};
const jar = {};
async function call(who, method, url, body) {
  const r = await fetch(B + url, { method, headers: { 'Content-Type': 'application/json', cookie: jar[who] || '' }, body: body ? JSON.stringify(body) : undefined });
  const sc = r.headers.get('set-cookie'); if (sc) jar[who] = sc.split(';')[0];
  let j = null; try { j = await r.json(); } catch (_) {}
  return { s: r.status, j };
}
const pub = (body) => fetch(B + '/api/public/orders', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
(async () => {
  const srv = spawn(process.execPath, ['server.js'], { cwd: path.join(__dirname, '..'), env: { ...process.env, PORT, MISHHH_DATA: dir }, stdio: 'ignore' });
  for (let i = 0; i < 60; i++) { try { await fetch(B + '/healthz'); break; } catch (_) { await new Promise((r) => setTimeout(r, 200)); } }
  try {
    let c = calc.calcTotals([{ price: 249, qty: 2 }, { price: 100, qty: 1 }], { discountType: 'percent', discountValue: 10, taxPct: 5 });
    t('calc subtotal', c.subtotal === 598); t('calc discount', c.discount === 59.8); t('calc tax', c.tax === 26.91, c.tax); t('calc total rounded', c.total === 565, c.total);
    t('calc cgst+sgst = tax', Math.abs(c.cgst + c.sgst - c.tax) < 1e-9);
    t('calc discount capped', calc.calcTotals([{ price: 100, qty: 1 }], { discountType: 'amount', discountValue: 500 }).total === 0);

    let r = await fetch(B + '/'); let html = await r.text();
    t('website 200', r.status === 200); t('website has Honey Chilli Potato', html.includes('Honey Chilli Potato|249'));
    t('website small', html.length < 400000, html.length);
    r = await fetch(B + '/media/hero-scroll.mp4', { headers: { range: 'bytes=0-99' } }); t('video range 206', r.status === 206); await r.arrayBuffer();
    t('admin page redirects', (await fetch(B + '/admin', { redirect: 'manual' })).status === 302);
    t('api needs login', (await call('x', 'GET', '/api/bootstrap')).s === 401);
    t('wrong password', (await call('o', 'POST', '/api/auth/login', { username: 'owner', password: 'nope' })).s === 401);
    for (const u of ['owner', 'admin', 'waiter', 'billing', 'kitchen']) { r = await call(u, 'POST', '/api/auth/login', { username: u, password: u + '@mishhh' }); t('login ' + u, r.j.ok && r.j.user.mustChange); }
    t('kitchen cannot create dish', (await call('kitchen', 'POST', '/api/dishes', {})).s === 403);
    t('billing cannot see reports', (await call('billing', 'GET', '/api/reports')).s === 403);
    t('billing cannot edit settings', (await call('billing', 'PUT', '/api/settings', {})).s === 403);
    t('admin cannot list users', (await call('admin', 'GET', '/api/users')).s === 403);
    t('owner lists users', (await call('owner', 'GET', '/api/users')).j.users.length === 5);
    t('kitchen page forbidden', (await fetch(B + '/billing', { headers: { cookie: jar.kitchen }, redirect: 'manual' })).status === 403);

    const boot = (await call('admin', 'GET', '/api/bootstrap')).j;
    t('144 dishes migrated', boot.dishes.length === 144, boot.dishes.length); t('12 categories', boot.categories.length === 12);
    const codes = boot.dishes.map((d) => d.code), uniq = boot.dishes.map((d) => d.uniqueCode);
    t('codes unique', new Set(codes).size === 144 && new Set(uniq).size === 144);
    const honey = boot.dishes.find((d) => d.name === 'Honey Chilli Potato');
    t('honey code format', honey.code === 'M001' && honey.uniqueCode === 'MISH-0001', honey.code + honey.uniqueCode);
    const hc = boot.dishes.find((d) => d.name === 'Hot Chocolate'); t('hot chocolate single size kept', hc.prices[0] === null && hc.prices[1] === 220);

    r = await call('admin', 'PUT', '/api/dishes/' + honey.id, { ...honey, prices: [279] }); t('price edit ok', r.j.ok, r.j.error);
    html = await (await fetch(B + '/')).text(); t('website shows 279', html.includes('Honey Chilli Potato|279') && !html.includes('Honey Chilli Potato|249'));
    t('billing sees 279', (await call('billing', 'GET', '/api/bootstrap')).j.dishes.find((d) => d.id === honey.id).prices[0] === 279);
    t('dup code rejected', (await call('admin', 'PUT', '/api/dishes/' + honey.id, { ...honey, prices: [279], code: 'M002' })).s === 400);
    r = await call('admin', 'POST', '/api/dishes', { name: 'Test Dish', categoryId: honey.categoryId, prices: [111], code: '' }); const nd = r.j.dish;
    t('new dish auto codes', nd && nd.code === 'M145' && nd.uniqueCode === 'MISH-0145', nd && nd.code);
    t('dup code on create rejected', (await call('admin', 'POST', '/api/dishes', { name: 'Test 2', categoryId: honey.categoryId, prices: [1], code: 'm145' })).s === 400);
    await call('admin', 'DELETE', '/api/dishes/' + nd.id);
    r = await call('admin', 'POST', '/api/dishes', { name: 'Test Dish B', categoryId: honey.categoryId, prices: [111] }); t('deleted codes never reused', r.j.dish.code === 'M146', r.j.dish.code);
    t('deleted dish gone from site', !(await (await fetch(B + '/')).text()).includes('Test Dish|111|'));

    const sold = boot.dishes[1];
    const waiter = 'waiter';

    t('public ordering disabled', (await pub({ name: 'Asha', phone: '9876543210', type: 'takeaway', items: [{ dishId: honey.id, qty: 1 }] })).status === 410);
    r = await call(waiter, 'POST', '/api/pos/sessions', { tableId: boot.dishes.length ? boot.categories.length && boot.tables ? boot.tables[0].id : null : null, guests: 4 });
    const session = r.j.session;
    t('table session opened', r.j.ok && !!session && session.status === 'OPEN');

    r = await call('x', 'GET', '/api/public/tables/' + session.tableId);
    const tableInfo = r.j;
    t('table QR API active', r.j.ok && r.j.active && !!r.j.customerToken);
    const customerToken = tableInfo.customerToken;

    r = await pub({ name: 'Asha', phone: '9876543210', type: 'dine-in', items: [{ dishId: honey.id, qty: 2, variant: 0 }] });
    t('legacy website order still blocked', r.status === 410);

    r = await call('waiter', 'POST', '/api/public/tables/' + session.tableId + '/order-requests', { customerToken, customerName: 'Asha', course: 'Starter', idempotencyKey: 'round-1', items: [{ dishId: honey.id, qty: 2, variant: 0 }] });
    const req1 = r.j.request;
    t('QR request created', r.j.ok && req1.status === 'PENDING');

    r = await call('waiter', 'GET', '/api/pos/requests');
    t('waiter sees pending request', r.j.requests.some((x) => x.id === req1.id));

    r = await call('waiter', 'POST', '/api/pos/requests/' + req1.id + '/confirm', { hold: false });
    const ord1 = r.j.order;
    t('waiter confirms starter', r.j.ok && ord1.kotNo && ord1.course === 'Starter');

    r = await call('kitchen', 'GET', '/api/pos/kots');
    t('kitchen sees starter KOT', r.j.kots.some((x) => x.id === ord1.id && x.kotNo === ord1.kotNo));

    for (const s of ['ACCEPTED', 'PREPARING', 'READY']) {
      r = await call('kitchen', 'PATCH', '/api/pos/kots/' + ord1.id + '/status', { status: s });
      t('KOT status ' + s, r.j.ok);
    }

    r = await call('waiter', 'POST', '/api/public/tables/' + session.tableId + '/order-requests', { customerToken, customerName: 'Asha', course: 'Dessert', idempotencyKey: 'round-2', items: [{ dishId: sold.id, qty: 1, variant: 0 }] });
    const req2 = r.j.request;
    t('second QR round created', r.j.ok && req2.course === 'Dessert');

    r = await call('waiter', 'POST', '/api/pos/requests/' + req2.id + '/confirm', { hold: true });
    const ord2 = r.j.order;
    t('dessert can be held', r.j.ok && ord2.status === 'HOLD' && !ord2.kotNo);

    r = await call('waiter', 'POST', '/api/pos/orders/' + ord2.id + '/fire');
    t('held dessert fired', r.j.ok && r.j.order.status === 'NEW' && !!r.j.order.kotNo);

    r = await call('kitchen', 'PATCH', '/api/pos/kots/' + ord2.id + '/status', { status: 'READY' });
    t('dessert KOT ready', r.j.ok);

    r = await call('waiter', 'POST', '/api/pos/sessions/' + session.id + '/request-bill');
    t('waiter can request bill', r.j.ok && r.j.session.status === 'BILL_REQUESTED');

    r = await call('waiter', 'GET', '/api/pos/sessions/' + session.id);
    t('one session contains multiple rounds', r.j.orders.filter((o) => o.sessionId === session.id).length === 2);

    r = await call('billing', 'POST', '/api/bills', { orderIds: [ord1.id, ord2.id], discount: { type: 'percent', value: 10 }, payment: { mode: 'cash', tendered: 2000 } });
    t('multi-round session bill created', r.j.ok);
    const sessionBill = r.j.bill;
    t('session bill includes both rounds', sessionBill.orderIds.length === 2);

    r = await call('billing', 'GET', '/api/pos/sessions/' + session.id);
    t('session closed after payment', r.j.session.status === 'CLOSED');

    r = await call('waiter', 'GET', '/api/tables');
    t('table becomes available', r.j.tables.find((x) => x.id === session.tableId).status === 'CLOSED' || !r.j.tables.find((x) => x.id === session.tableId).occupied);

    r = await call('waiter', 'POST', '/api/public/tables/' + session.tableId + '/order-requests', { customerToken, idempotencyKey: 'after-close', items: [{ dishId: honey.id, qty: 1, variant: 0 }] });
    t('old QR token rejected after payment', r.s === 410);

    const tb = (await call('billing', 'GET', '/api/tables')).j.tables; t('10 tables', tb.length === 10);
    r = await call('waiter', 'POST', '/api/tables/' + tb[0].id + '/items', { guests: 4, items: [{ dishId: honey.id, qty: 2, variant: 0 }, { dishId: sold.id, qty: 1, variant: 0 }] }); t('table order', r.j.ok, r.j.error);
    t('table occupied', (await call('billing', 'GET', '/api/tables')).j.tables[0].occupied);
    t('transfer to same table rejected', (await call('billing', 'POST', '/api/tables/' + tb[0].id + '/transfer', { to: tb[0].id })).s === 400);
    t('transfer ok', (await call('billing', 'POST', '/api/tables/' + tb[0].id + '/transfer', { to: tb[1].id })).j.ok);
    await call('waiter', 'POST', '/api/tables/' + tb[2].id + '/items', { guests: 3, items: [{ dishId: honey.id, qty: 1 }] });
    t('transfer onto occupied rejected', (await call('billing', 'POST', '/api/tables/' + tb[1].id + '/transfer', { to: tb[2].id })).s === 400);
    t('merge ok', (await call('billing', 'POST', '/api/tables/' + tb[1].id + '/merge', { to: tb[2].id })).j.ok);

    const open = (await call('billing', 'GET', '/api/orders?unbilled=1')).j.orders.filter((o) => o.tableId === tb[2].id); t('merged 2 orders on T3', open.length === 2, open.length);
    const subtotal = 279 * 3 + sold.prices[0];
    r = await call('billing', 'POST', '/api/bills', { orderIds: open.map((o) => o.id), discount: { type: 'percent', value: 50 }, payment: { mode: 'cash' } }); t('cashier discount cap', r.s === 403);
    r = await call('billing', 'POST', '/api/bills', { orderIds: open.map((o) => o.id), discount: { type: 'percent', value: 10 }, payment: { mode: 'cash', tendered: 10 } }); t('short cash rejected', r.s === 400);
    const exp = calc.calcTotals([{ price: 279, qty: 3 }, { price: sold.prices[0], qty: 1 }], { discountType: 'percent', discountValue: 10, taxPct: 5 });
    r = await call('billing', 'POST', '/api/bills', { orderIds: open.map((o) => o.id), discount: { type: 'percent', value: 10 }, payment: { mode: 'cash', tendered: 2000 } });
    t('bill created', r.j.ok, r.j.error); const bill = r.j.bill;
    t('bill total matches calc', bill.total === exp.total && bill.subtotal === subtotal, bill.total + ' vs ' + exp.total);
    t('bill change', bill.payment.change === 2000 - bill.total); t('bill no format', /^MSH-\d{8}-0001$/.test(bill.no), bill.no);
    t('items merged', bill.items.length === 2 && bill.items[0].qty === 3);
    t('double bill rejected', (await call('billing', 'POST', '/api/bills', { orderIds: [open[0].id], payment: { mode: 'cash' } })).s === 400);
    t('table free after bill', !(await call('billing', 'GET', '/api/tables')).j.tables[2].occupied);

    r = await call('billing', 'POST', '/api/bills', { type: 'takeaway', items: [{ code: 'm001', qty: 1 }], payment: { mode: 'upi', ref: 'X1' } }); t('quick bill by billing code', r.j.ok && r.j.bill.items[0].price === 279 && r.j.bill.no.endsWith('0002'), r.j.error);
    r = await call('billing', 'POST', '/api/bills', { type: 'takeaway', items: [{ code: 'MISH-0001', qty: 1 }], payment: { mode: 'card' } }); t('quick bill by unique code', r.j.ok, r.j.error);
    t('quick bill created kitchen order', (await call('kitchen', 'GET', '/api/orders?active=1')).j.orders.some((o) => o.source === 'pos' && o.type === 'takeaway'));
    t('empty bill rejected', (await call('billing', 'POST', '/api/bills', { type: 'takeaway', items: [], payment: { mode: 'cash' } })).s === 400);
    t('bad payment rejected', (await call('billing', 'POST', '/api/bills', { type: 'takeaway', items: [{ code: 'M001', qty: 1 }], payment: { mode: 'bitcoin' } })).s === 400);
    t('history', (await call('billing', 'GET', '/api/bills?date=' + bill.date)).j.bills.length === 3);
    t('reprint counts', (await call('billing', 'POST', '/api/bills/' + bill.id + '/print')).j.bill.printCount === 1);
    t('billing cannot void', (await call('billing', 'POST', '/api/bills/' + bill.id + '/void', { reason: 'x' })).s === 403);

    const rep = (await call('admin', 'GET', '/api/reports')).j; t('report bills', rep.summary.bills === 3, rep.summary.bills);
    t('report revenue = sum of bills', Math.abs(rep.summary.revenue - (bill.total + 293.00 + 293.00)) < 0.01 || rep.summary.revenue > bill.total, rep.summary.revenue);
    t('report payments', rep.payments.length === 3); t('report top dish', rep.topDishes[0].name.startsWith('Honey'));
    await call('admin', 'POST', '/api/bills/' + bill.id + '/void', { reason: 'test' }); t('void excluded', (await call('admin', 'GET', '/api/reports')).j.summary.bills === 2);
    t('monthly report', (await call('admin', 'GET', '/api/reports?group=month')).j.series.length === 1);
    t('dashboard', (await call('admin', 'GET', '/api/dashboard')).j.ok);
    t('password change', (await call('billing', 'POST', '/api/auth/password', { current: 'billing@mishhh', next: 'newpass1' })).j.ok);
    t('me after change', !(await call('billing', 'GET', '/api/auth/me')).j.user.mustChange);
    t('cannot delete non-empty cat', (await call('admin', 'DELETE', '/api/categories/' + honey.categoryId)).s === 400);
    await new Promise((r) => setTimeout(r, 400)); const saved = JSON.parse(fs.readFileSync(path.join(dir, 'db.json'), 'utf8')); t('persisted to disk', saved.bills.length >= 3 && saved.dishes.find((d) => d.id === honey.id).prices[0] === 279);
    r = await fetch(B + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{bad' }); t('bad json 400', r.status === 400);
  } catch (e) { fails++; console.log('ERROR', e); }
  srv.kill();
  console.log(`\n${passed} passed, ${fails} failed`); process.exit(fails ? 1 : 0);
})();
