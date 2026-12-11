(async function () {
  const { $, $$, esc, money, money2 } = M;
  await M.boot('billing');
  const app = $('#app');
  const S = { mode: 'new', dishes: [], cats: [], tables: [], settings: {}, cat: '', q: '', type: 'dine-in', tableId: '', cname: '', cphone: '', caddr: '', cart: new Map(),
    loaded: { orders: [], ids: [] }, dtype: 'percent', dval: '', tax: true, pay: 'cash', tendered: '', ref: '', kitchen: true, note: '', busy: false, bills: [], date: M.today(), bq: '' };
  const canVoid = ['owner', 'admin'].includes(M.user.role);

  app.innerHTML = M.loading('Loading menu…');
  async function loadMenu() {
    const d = await M.get('/api/bootstrap');
    S.dishes = d.dishes; S.cats = d.categories.filter((c) => c.active); S.tables = d.tables; S.settings = d.settings;
  }
  try { await loadMenu(); } catch (e) { app.innerHTML = `<div class="errbox">Could not load the menu: ${esc(e.message)} <button class="btn sm o" onclick="location.reload()">Retry</button></div>`; return; }

  const dishById = (id) => S.dishes.find((d) => d.id === id);
  const catOf = (d) => S.cats.find((c) => c.id === d.categoryId);
  const priceTxt = (d) => d.prices.map((p) => (p == null ? '–' : p)).join(' / ');
  /* cart lines in the shape the shared calculator expects */
  const cartLines = () => [...S.cart.values()].map((l) => { const d = dishById(l.id); return d ? { ...l, dish: d, name: d.name, code: d.code, price: d.prices[l.vi] || 0, variant: (catOf(d).variants || [])[l.vi] || '' } : null; }).filter(Boolean);
  const loadedLines = () => S.loaded.orders.flatMap((o) => o.items);
  const totals = () => MishCalc.calcTotals(loadedLines().concat(cartLines()), { discountType: S.dtype, discountValue: Number(S.dval) || 0, taxPct: S.tax ? S.settings.taxPct : 0, serviceChargePct: S.settings.serviceChargePct });
  const tableName = (id) => (S.tables.find((t) => t.id === id) || {}).name || '';

  /* ------------------------------- layout ------------------------------- */
  function shell() {
    app.innerHTML = '<div class="staff-shell billing-shell"><section class="staff-main"><header class="workspace-head"><div><div class="eyebrow">Finance</div><h1>Billing</h1><p>Build, review and settle bills without leaving the payment flow.</p></div><div class="workspace-actions"><span class="live-dot">Live</span></div></header><div class="billing-nav tabs" id="mt"><button class="tab" data-m="new">New bill</button><button class="tab" data-m="open">Open orders <span class="badge" id="oc">0</span></button><button class="tab" data-m="hist">Bill history</button></div><div id="view"></div></section></div>';
    $('#mt').onclick = (e) => { const b = e.target.closest('.tab'); if (b) setMode(b.dataset.m); };
  }
  function setMode(m) { S.mode = m; $$('#mt .tab').forEach((b) => b.classList.toggle('on', b.dataset.m === m)); ({ new: drawNew, open: drawOpen, hist: drawHist })[m](); }

  /* -------------------------------- new bill ----------------------------- */
  function drawNew() {
    $('#view').innerHTML = `<div class="bl" style="display:grid;gap:14px;grid-template-columns:minmax(0,1.5fr) minmax(320px,1fr);align-items:start">
      <section><div class="f" style="margin-bottom:8px"><input id="q" placeholder="Search dish, billing code (M001) or unique code (MISH-0001)" autocomplete="off" autocapitalize="off" value="${esc(S.q)}"></div>
      <div class="tabs" id="ct"></div><div id="dg"></div></section>
      <section class="card" id="bp" style="position:sticky;top:64px"></section></div>
      <button class="btn ac" id="mb" style="display:none;position:fixed;left:12px;right:12px;bottom:max(12px,env(safe-area-inset-bottom));z-index:15;justify-content:space-between;box-shadow:0 8px 24px rgba(0,0,0,.3)"></button>`;
    const mq = matchMedia('(max-width:900px)');
    const rs = () => { $('.bl').style.gridTemplateColumns = mq.matches ? 'minmax(0,1fr)' : 'minmax(0,1.5fr) minmax(320px,1fr)'; $('#bp').style.position = mq.matches ? 'static' : 'sticky'; $('#mb').style.display = mq.matches ? 'flex' : 'none'; };
    rs(); mq.onchange = rs;
    $('#q').oninput = (e) => { S.q = e.target.value; drawDishes(); };
    $('#q').onkeydown = (e) => {
      if (e.key !== 'Enter') return; const q = S.q.trim().toLowerCase(); if (!q) return;
      const ex = S.dishes.filter((d) => d.available && (d.code.toLowerCase() === q || d.uniqueCode.toLowerCase() === q));
      const hit = ex.length === 1 ? ex[0] : matches().length === 1 ? matches()[0] : null;
      if (hit) { addDish(hit, hit.prices.findIndex((p) => p != null)); S.q = ''; e.target.value = ''; drawDishes(); } else M.toast(matches().length ? 'Several dishes match. Tap the one you want.' : 'No dish found for "' + S.q + '".', 'err');
    };
    $('#ct').onclick = (e) => { const b = e.target.closest('.tab'); if (b) { S.cat = b.dataset.c; drawDishes(); } };
    $('#dg').onclick = (e) => { const b = e.target.closest('[data-add]'); if (b) { const d = dishById(b.dataset.add); if (d) addDish(d, +b.dataset.vi); } };
    $('#mb').onclick = () => { $('#bp').scrollIntoView({ behavior: 'smooth' }); };
    drawDishes(); drawPanel();
  }
  const matches = () => {
    const q = S.q.trim().toLowerCase();
    return S.dishes.filter((d) => catOf(d) && (S.q ? (d.name + ' ' + d.code + ' ' + d.uniqueCode).toLowerCase().includes(q) : (!S.cat || d.categoryId === S.cat)) && (d.available || true));
  };
  function drawDishes() {
    $('#ct').innerHTML = `<button class="tab ${!S.cat ? 'on' : ''}" data-c="">All</button>` + S.cats.map((c) => `<button class="tab ${S.cat === c.id ? 'on' : ''}" data-c="${c.id}">${esc(c.title)}</button>`).join('');
    const list = matches();
    $('#dg').innerHTML = list.length ? `<div style="display:grid;gap:8px;grid-template-columns:repeat(auto-fill,minmax(155px,1fr))">` + list.map((d) => {
      const c = catOf(d), v = c.variants || [];
      const btns = d.prices.map((p, i) => p == null ? '' : `<button class="btn sm ${d.available ? '' : 'o'}" ${d.available ? '' : 'disabled'} data-add="${d.id}" data-vi="${i}" style="flex:1;min-width:0">${v.length > 1 ? esc(v[i]) + ' ' : ''}${money(p)}</button>`).join('');
      return `<div class="card" style="padding:10px;display:flex;flex-direction:column;gap:6px;${d.available ? '' : 'opacity:.55'}"><div style="flex:1"><b style="font-size:14px;line-height:1.25;display:block">${esc(d.name)}</b><span class="mono mute">${esc(d.code)}</span>${d.available ? '' : ' <span class="badge b-CANCELLED">Unavailable</span>'}</div><div class="row" style="gap:4px;flex-wrap:nowrap">${btns}</div></div>`;
    }).join('') + '</div>' : M.empty('No dishes found', S.q ? 'Try a different name or code.' : 'This category is empty.');
  }
  function addDish(d, vi) {
    if (!d.available) return M.toast(d.name + ' is unavailable.', 'err');
    const k = d.id + '|' + vi, l = S.cart.get(k) || { id: d.id, vi, qty: 0 };
    l.qty = Math.min(99, l.qty + 1); S.cart.set(k, l); drawPanel();
  }

  /* bill panel: type, table, customer, lines, discount, tax, payment */
  function drawPanel() {
    const t = totals(), lines = cartLines(), lo = S.loaded.orders, has = lines.length || lo.length;
    const tbl = S.tables.find((x) => x.id === S.tableId);
    const opts = S.tables.map((x) => `<option value="${x.id}" ${x.id === S.tableId ? 'selected' : ''}>${esc(x.name)}${x.area ? ' · ' + esc(x.area) : ''}</option>`).join('');
    const quick = [t.total, Math.ceil(t.total / 100) * 100, Math.ceil(t.total / 500) * 500, Math.ceil(t.total / 1000) * 1000].filter((v, i, a) => v > 0 && a.indexOf(v) === i).slice(0, 4);
    const tend = Number(S.tendered), change = tend - t.total;
    $('#bp').innerHTML = `<div class="tabs" id="ty" style="margin-bottom:8px">${['dine-in', 'takeaway', 'delivery'].map((x) => `<button class="tab ${S.type === x ? 'on' : ''}" data-t="${x}">${M.TYPE[x]}</button>`).join('')}</div>
    ${S.type === 'dine-in' ? `<div class="f"><label>Table</label><select id="tb"><option value="">Select table…</option>${opts}</select></div>` : ''}
    <div class="row"><div class="f"><label>Customer (optional)</label><input id="cn" value="${esc(S.cname)}" placeholder="Name"></div><div class="f"><label>Phone</label><input id="cp" value="${esc(S.cphone)}" inputmode="tel" placeholder="Phone"></div></div>
    ${S.type === 'delivery' ? `<div class="f"><label>Delivery address *</label><input id="ca" value="${esc(S.caddr)}"></div>` : ''}
    ${lo.length ? `<div class="banner sm" style="margin:0 0 10px">Includes open order${lo.length > 1 ? 's' : ''} ${lo.map((o) => esc(o.no)).join(', ')} (${loadedLines().reduce((a, i) => a + i.qty, 0)} items) <button class="btn sm o" id="unl" style="margin-left:6px">Remove</button></div>` : ''}
    <div id="ln">${lines.length ? lines.map((l) => `<div class="row" style="align-items:center;flex-wrap:nowrap;gap:8px;padding:7px 0;border-bottom:1px solid var(--line)"><div style="flex:1;min-width:0"><b class="sm">${esc(l.name)}</b>${l.variant ? ` <span class="mute sm">(${esc(l.variant)})</span>` : ''}<div class="mute sm">${money(l.price)} · <span class="mono">${esc(l.code)}</span></div></div>
      <div class="row" style="flex:none;gap:4px;flex-wrap:nowrap;align-items:center"><button class="btn sm o" data-q="-1" data-k="${l.id}|${l.vi}" aria-label="Less" style="min-width:34px;padding:0">−</button><input type="number" inputmode="numeric" min="1" max="99" value="${l.qty}" data-qi="${l.id}|${l.vi}" style="width:52px;min-height:34px;text-align:center;padding:0" aria-label="Quantity"><button class="btn sm o" data-q="1" data-k="${l.id}|${l.vi}" aria-label="More" style="min-width:34px;padding:0">+</button></div><b class="n" style="width:68px;text-align:right">${money(l.price * l.qty)}</b></div>`).join('') : (lo.length ? '' : M.empty('Bill is empty', 'Search above or tap a dish to add it.'))}</div>
    <div class="row" style="margin-top:10px"><div class="f" style="flex:1.3"><label>Discount</label><div class="row" style="gap:6px;flex-wrap:nowrap"><select id="dt" style="flex:0 0 74px;min-width:74px"><option value="percent" ${S.dtype === 'percent' ? 'selected' : ''}>%</option><option value="amount" ${S.dtype === 'amount' ? 'selected' : ''}>₹</option></select><input id="dv" type="number" inputmode="decimal" min="0" value="${esc(S.dval)}" placeholder="0"></div></div>
      <label class="chk" style="flex:1;align-self:center;margin-top:8px"><input type="checkbox" id="tx" ${S.tax ? 'checked' : ''}> GST ${S.settings.taxPct}%</label></div>
    <div style="background:var(--sage);border-radius:10px;padding:10px 12px">
      <div class="row" style="justify-content:space-between"><span>Subtotal</span><span>${money2(t.subtotal)}</span></div>
      ${t.discount ? `<div class="row" style="justify-content:space-between"><span>Discount</span><span>−${money2(t.discount)}</span></div>` : ''}
      ${t.serviceCharge ? `<div class="row" style="justify-content:space-between"><span>Service charge</span><span>${money2(t.serviceCharge)}</span></div>` : ''}
      ${t.tax ? `<div class="row" style="justify-content:space-between"><span>CGST ${t.taxPct / 2}% + SGST ${t.taxPct / 2}%</span><span>${money2(t.tax)}</span></div>` : ''}
      ${t.roundOff ? `<div class="row mute sm" style="justify-content:space-between"><span>Round off</span><span>${t.roundOff > 0 ? '+' : '−'}${money2(Math.abs(t.roundOff))}</span></div>` : ''}
      <div class="row" style="justify-content:space-between;font:400 26px var(--d);margin-top:4px"><span>Total</span><span id="tt">${money(t.total)}</span></div></div>
    <div class="tabs" id="pm" style="margin:12px 0 8px">${['cash', 'upi', 'card'].map((p) => `<button class="tab ${S.pay === p ? 'on' : ''}" data-p="${p}">${p.toUpperCase()}</button>`).join('')}</div>
    ${S.pay === 'cash' ? `<div class="f"><label>Cash received</label><input id="td" type="number" inputmode="decimal" value="${esc(S.tendered)}" placeholder="${t.total}"><div class="row" style="gap:6px;margin-top:6px">${quick.map((v) => `<button class="btn sm o" data-qc="${v}" style="min-width:60px">${money(v)}</button>`).join('')}</div>${S.tendered !== '' ? `<div class="${change < 0 ? 'err' : ''}" style="margin-top:6px;font-weight:600">${change < 0 ? 'Short by ' + money2(-change) : 'Change to return: ' + money2(change)}</div>` : ''}</div>` : `<div class="f"><label>${S.pay === 'upi' ? 'UPI transaction ref (optional)' : 'Card approval / last 4 digits (optional)'}</label><input id="rf" value="${esc(S.ref)}"></div>${S.pay === 'upi' && S.settings.upiId ? `<p class="mute sm" style="margin:-6px 0 8px">Pay to: <b>${esc(S.settings.upiId)}</b></p>` : ''}`}
    <label class="chk"><input type="checkbox" id="kt" ${S.kitchen ? 'checked' : ''}> Send new items to kitchen</label>
    <div class="row" style="margin-top:8px"><button class="btn o" id="kot" ${has && !lo.length ? '' : 'disabled'} title="Create the order without billing yet">Send to kitchen only</button><button class="btn ac" id="gen" ${has && !S.busy ? '' : 'disabled'} style="flex:2">${S.busy ? 'Working…' : 'Generate bill · ' + money(t.total)}</button></div>
    <button class="btn o sm block" id="clr" style="margin-top:8px" ${has ? '' : 'disabled'}>Clear bill</button>`;
    const mb = $('#mb'); if (mb) mb.innerHTML = `<span>${lines.reduce((a, l) => a + l.qty, 0) + loadedLines().reduce((a, i) => a + i.qty, 0)} items</span><span>${money(t.total)} · Review ›</span>`;
    bindPanel(t);
  }
  function bindPanel(t) {
    const p = $('#bp');
    $('#ty', p).onclick = (e) => { const b = e.target.closest('[data-t]'); if (b) { S.type = b.dataset.t; drawPanel(); } };
    const tb = $('#tb', p); if (tb) tb.onchange = async () => {
      S.tableId = tb.value; S.loaded = { orders: [], ids: [] };
      if (S.tableId) { const r = await M.act(() => M.get('/api/tables')); const x = r && r.tables.find((y) => y.id === S.tableId); if (x && x.occupied && await M.confirm(x.name + ' has open orders (' + money(x.amount) + '). Add them to this bill?', 'Yes, bill the table')) await loadTable(S.tableId); }
      drawPanel();
    };
    const bind = (id, k) => { const el = $(id, p); if (el) el.oninput = () => { S[k] = el.value; }; };
    bind('#cn', 'cname'); bind('#cp', 'cphone'); bind('#ca', 'caddr'); bind('#rf', 'ref');
    $('#dt', p).onchange = (e) => { S.dtype = e.target.value; drawPanel(); };
    $('#dv', p).onchange = (e) => { S.dval = e.target.value; drawPanel(); };
    $('#tx', p).onchange = (e) => { S.tax = e.target.checked; drawPanel(); };
    $('#kt', p).onchange = (e) => { S.kitchen = e.target.checked; };
    $('#pm', p).onclick = (e) => { const b = e.target.closest('[data-p]'); if (b) { S.pay = b.dataset.p; drawPanel(); } };
    const td = $('#td', p); if (td) td.onchange = () => { S.tendered = td.value; drawPanel(); };
    $$('[data-qc]', p).forEach((b) => (b.onclick = () => { S.tendered = b.dataset.qc; drawPanel(); }));
    $('#ln', p).onclick = (e) => { const b = e.target.closest('[data-q]'); if (!b) return; const l = S.cart.get(b.dataset.k), n = l.qty + Number(b.dataset.q); n < 1 ? S.cart.delete(b.dataset.k) : (l.qty = Math.min(99, n)); drawPanel(); };
    $('#ln', p).onchange = (e) => { const k = e.target.dataset.qi; if (!k) return; const n = Math.floor(Number(e.target.value)); n >= 1 ? (S.cart.get(k).qty = Math.min(99, n)) : S.cart.delete(k); drawPanel(); };
    const un = $('#unl', p); if (un) un.onclick = () => { S.loaded = { orders: [], ids: [] }; drawPanel(); };
    $('#clr', p).onclick = async () => { if (await M.confirm('Clear the whole bill?', 'Clear', 'danger')) { resetBill(); drawPanel(); } };
    $('#kot', p).onclick = sendKitchen; $('#gen', p).onclick = () => generate(t);
  }
  function resetBill() { S.cart.clear(); S.loaded = { orders: [], ids: [] }; Object.assign(S, { cname: '', cphone: '', caddr: '', dval: '', tendered: '', ref: '', tableId: '', note: '' }); }
  async function loadTable(id) {
    const r = await M.act(() => M.get('/api/orders?unbilled=1')); if (!r) return;
    const os = r.orders.filter((o) => o.tableId === id); S.loaded = { orders: os, ids: os.map((o) => o.id) }; S.type = 'dine-in'; S.tableId = id;
    const first = os.find((o) => o.customer && o.customer.name); if (first) { S.cname = first.customer.name; S.cphone = first.customer.phone || ''; }
  }
  const payload = () => ({ orderIds: S.loaded.ids, items: [...S.cart.values()].map((l) => ({ dishId: l.id, variant: l.vi, qty: l.qty })), type: S.type, tableId: S.tableId || undefined,
    customer: { name: S.cname, phone: S.cphone, address: S.caddr }, sendToKitchen: S.kitchen, discount: { type: S.dtype, value: Number(S.dval) || 0 }, taxEnabled: S.tax, note: S.note });
  function validate() {
    if (S.type === 'dine-in' && !S.tableId && !S.loaded.ids.length) { M.toast('Select a table for dine-in, or switch to Takeaway.', 'err'); return false; }
    if (S.type === 'delivery' && !S.caddr.trim()) { M.toast('Enter the delivery address.', 'err'); return false; }
    return true;
  }
  async function sendKitchen() {
    if (!validate() || (S.type === 'dine-in' && !S.tableId)) return;
    const b = payload(); delete b.orderIds;
    const r = await M.act(() => M.post('/api/orders', { type: S.type, tableId: S.tableId || undefined, items: b.items, customer: b.customer, note: S.note }), 'Sent to kitchen');
    if (r) { resetBill(); drawPanel(); refreshCount(); }
  }
  async function generate(t) {
    if (S.busy || !validate()) return;
    if (S.pay === 'cash' && S.tendered !== '' && Number(S.tendered) < t.total) return M.toast('Cash received is less than the total.', 'err');
    S.busy = true; drawPanel();
    const body = { ...payload(), payment: { mode: S.pay, tendered: S.pay === 'cash' ? S.tendered : undefined, ref: S.ref } };
    try { const r = await M.post('/api/bills', body); resetBill(); S.busy = false; drawPanel(); showBill(r.bill, true); refreshCount(); }
    catch (e) { S.busy = false; M.toast(e.message, 'err'); drawPanel(); if (e.data && e.data.menuChanged) { await loadMenu(); drawDishes(); drawPanel(); } }
  }
  function showBill(b, fresh) {
    const dlg = M.dialog({ title: (fresh ? 'Bill generated · ' : '') + b.no, body: `<div style="background:#fff;border:1px solid var(--line);border-radius:10px;padding:6px"><iframe style="width:100%;height:min(62vh,520px);border:0" srcdoc="${esc(M.billHtml(b, false))}"></iframe></div>${b.status === 'VOID' ? `<p class="err">VOID: ${esc(b.voidReason)}</p>` : ''}<p class="mute sm">Printed ${b.printCount || 0} time(s). Reprints are marked DUPLICATE.</p>`,
      actions: [{ label: 'Close', cls: 'o', onclick: (c) => c() }].concat(canVoid && b.status === 'PAID' ? [{ label: 'Void bill', cls: 'danger', onclick: async (c) => { const why = await M.prompt('Reason for voiding ' + b.no + '?'); if (why) { const r = await M.act(() => M.post('/api/bills/' + b.id + '/void', { reason: why }), 'Bill voided'); if (r) { c(); if (S.mode === 'hist') loadHist(); } } } }] : []).concat([{ label: '🖨 Print' + (b.printCount ? ' (duplicate)' : ''), onclick: async () => { await M.printBill(b); } }]) });
    return dlg;
  }

  /* ------------------------------ open orders ---------------------------- */
  async function drawOpen() {
    $('#view').innerHTML = M.loading('Loading open orders…');
    let r; try { r = await M.get('/api/orders?unbilled=1'); } catch (e) { $('#view').innerHTML = `<div class="errbox">${esc(e.message)}</div>`; return; }
    $('#oc').textContent = r.orders.length;
    if (!r.orders.length) { $('#view').innerHTML = M.empty('No open orders', 'Website orders and table orders that are not billed yet show up here.'); return; }
    const groups = new Map();
    r.orders.forEach((o) => { const k = o.tableId ? 't:' + o.tableId : 'o:' + o.id; (groups.get(k) || groups.set(k, []).get(k)).push(o); });
    $('#view').innerHTML = `<div class="grid g2">` + [...groups.values()].map((os) => {
      const o = os[0], total = os.reduce((a, x) => a + x.total, 0);
      return `<div class="card"><div class="row" style="justify-content:space-between;flex-wrap:nowrap"><b>${o.tableId ? esc(o.tableName) : esc(os.map((x) => x.no).join(', '))} <span class="badge">${M.TYPE[o.type]}</span>${o.source === 'website' ? ' <span class="badge" style="background:#fde8ef;color:var(--ac)">Website</span>' : ''}</b><b>${money(total)}</b></div>
      <div class="mute sm" style="margin:4px 0 8px">${esc(o.customer.name || '')} ${esc(o.customer.phone || '')} ${o.customer.address ? '· ' + esc(o.customer.address) : ''}</div>
      ${os.map((x) => `<div style="padding:6px 0;border-top:1px solid var(--line)"><div class="row" style="justify-content:space-between"><span class="sm mute">${esc(x.no)} · ${M.time(x.createdAt)}</span><span class="badge b-${x.status}">${x.status}</span></div>${M.lines(x.items)}</div>`).join('')}
      <div class="row" style="margin-top:8px"><button class="btn" data-bill="${os.map((x) => x.id).join(',')}">Bill this</button></div></div>`;
    }).join('') + '</div>';
    $('#view').onclick = (e) => {
      const b = e.target.closest('[data-bill]'); if (!b) return; const ids = b.dataset.bill.split(',');
      const os = r.orders.filter((x) => ids.includes(x.id)), o = os[0];
      S.loaded = { orders: os, ids }; S.type = o.type; S.tableId = o.tableId || ''; S.cname = o.customer.name || ''; S.cphone = o.customer.phone || ''; S.caddr = o.customer.address || '';
      setMode('new');
    };
  }
  async function refreshCount() { try { const r = await M.get('/api/orders?unbilled=1'); const e = $('#oc'); if (e) e.textContent = r.orders.length; } catch (_) {} }

  /* ------------------------------ bill history --------------------------- */
  function drawHist() {
    $('#view').innerHTML = `<div class="bar"><input type="date" id="hd" value="${S.date}" style="width:170px" max="${M.today()}"><input id="hq" placeholder="Search bill no, name, table, phone" value="${esc(S.bq)}" style="flex:1;min-width:200px"><span class="mute sm" id="hs"></span></div><div id="hl">${M.loading()}</div>`;
    $('#hd').onchange = (e) => { S.date = e.target.value || M.today(); loadHist(); };
    $('#hq').oninput = M.debounce((e) => { S.bq = e.target.value; loadHist(); }, 250);
    loadHist();
  }
  async function loadHist() {
    let r; try { r = await M.get('/api/bills?date=' + S.date + (S.bq ? '&q=' + encodeURIComponent(S.bq) : '')); } catch (e) { $('#hl').innerHTML = `<div class="errbox">${esc(e.message)}</div>`; return; }
    S.bills = r.bills; const paid = r.bills.filter((b) => b.status === 'PAID');
    $('#hs').textContent = paid.length + ' bills · ' + money(paid.reduce((a, b) => a + b.total, 0));
    $('#hl').innerHTML = r.bills.length ? `<div class="tw"><table><thead><tr><th>Bill</th><th>Time</th><th>Type / table</th><th>Customer</th><th>Pay</th><th class="n">Total</th><th></th></tr></thead><tbody>` + r.bills.map((b) => `<tr><td class="mono">${esc(b.no)} ${b.status === 'VOID' ? '<span class="badge b-VOID">VOID</span>' : ''}</td><td>${M.time(b.createdAt)}</td><td>${M.TYPE[b.type]}${b.table ? ' · ' + esc(b.table) : ''}</td><td>${esc(b.customer.name || '–')}</td><td>${esc(b.payment.mode.toUpperCase())}</td><td class="n"><b>${money2(b.total)}</b></td><td class="r nowrap"><button class="btn sm o" data-v="${b.id}">View</button> <button class="btn sm" data-p="${b.id}">Reprint</button></td></tr>`).join('') + '</tbody></table></div>' : M.empty('No bills', S.bq ? 'Nothing matches your search.' : 'No bills for this date yet.');
    $('#hl').onclick = async (e) => { const v = e.target.closest('[data-v]'), p = e.target.closest('[data-p]'); const id = (v || p || {}).dataset ? (v ? v.dataset.v : p.dataset.p) : null; if (!id) return; const b = S.bills.find((x) => x.id === id); if (v) showBill(b); if (p) { p.disabled = true; await M.printBill(b); p.disabled = false; } };
  }

  /* --------------------------------- start ------------------------------- */
  shell();
  const tid = new URLSearchParams(location.search).get('table');
  if (tid) { await loadTable(tid); history.replaceState(null, '', '/billing'); }
  setMode('new'); refreshCount();
  M.live(['menu'], async () => { try { await loadMenu(); if (S.mode === 'new') { drawDishes(); drawPanel(); } } catch (_) {} });
  M.live(['order', 'tables'], () => { refreshCount(); if (S.mode === 'open') drawOpen(); });
})();
