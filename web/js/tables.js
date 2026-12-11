(async function () {
  const { $, $$, esc, money } = M;
  await M.boot('tables');
  const app = $('#app'); let tables = [], menu = null, filter = '', err = null, loaded = false;
  app.innerHTML = `<div class="bar"><h2>Tables</h2><div class="tabs" id="f" style="margin:0"></div></div><div id="err"></div><div id="g"></div>`;
  $('#f').innerHTML = [['', 'All'], ['free', 'Free'], ['occ', 'Occupied']].map((x) => `<button class="tab" data-f="${x[0]}">${x[1]}</button>`).join('');
  $('#f').onclick = (e) => { const b = e.target.closest('.tab'); if (b) { filter = b.dataset.f; draw(); } };

  async function load() { try { tables = (await M.get('/api/tables')).tables; err = null; loaded = true; } catch (e) { err = e.message; } draw(); if (current) refreshDetail(); }
  function draw() {
    $$('#f .tab').forEach((b) => b.classList.toggle('on', b.dataset.f === filter));
    $('#err').innerHTML = err ? `<div class="errbox">${esc(err)} <button class="btn sm o" onclick="location.reload()">Retry</button></div>` : '';
    if (!loaded) { $('#g').innerHTML = M.loading('Loading tables…'); return; }
    const occ = tables.filter((t) => t.occupied).length;
    const list = tables.filter((t) => !filter || (filter === 'free' ? !t.occupied : t.occupied));
    $('#g').innerHTML = (tables.length ? `<p class="mute sm" style="margin:0 0 10px">${occ} occupied · ${tables.length - occ} free · ${money(tables.reduce((a, t) => a + t.amount, 0))} running</p>` : '') +
      (list.length ? `<div style="display:grid;gap:12px;grid-template-columns:repeat(auto-fill,minmax(170px,1fr))">` + list.map((t) => `<button class="card" data-t="${t.id}" style="text-align:left;cursor:pointer;padding:14px;margin:0;border-width:2px;border-color:${t.occupied ? (t.ready ? 'var(--ok)' : 'var(--ac)') : 'var(--line)'};background:${t.occupied ? '#fff' : 'var(--sage)'}">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:6px"><b style="font:400 26px var(--d)">${esc(t.name)}</b><span class="badge ${t.occupied ? 'b-NEW' : 'b-READY'}" style="flex:none;font-size:11px">${t.occupied ? 'Occupied' : 'Free'}</span></div>
        <div class="mute sm">${t.seats} seats${t.area ? ' · ' + esc(t.area) : ''}</div>
        ${t.occupied ? `<div style="margin-top:8px"><b>${money(t.amount)}</b> <span class="mute sm">· ${t.itemCount} items</span></div><div class="sm mute">${M.ago(t.since)}${t.ready ? ' · <b style="color:var(--ok)">Ready to serve</b>' : t.pending ? ' · in kitchen' : ''}</div>` : '<div class="sm mute" style="margin-top:8px">Tap to add an order</div>'}</button>`).join('') + '</div>' : M.empty(tables.length ? 'No tables in this view' : 'No tables yet', tables.length ? '' : 'Ask the owner/admin to add tables in Admin → Tables.'));
  }
  $('#g').onclick = (e) => { const b = e.target.closest('[data-t]'); if (b) open(b.dataset.t); };

  /* table detail */
  let current = null, dlg = null;
  function open(id) { current = id; dlg && dlg.close(); dlg = M.dialog({ title: '', body: '<div id="td"></div>', onclose: () => { current = null; dlg = null; } }); refreshDetail(); }
  function refreshDetail() {
    const t = tables.find((x) => x.id === current); if (!dlg) return; if (!t) { dlg.close(); return; }
    dlg.el.querySelector('.dh h3').textContent = t.name + ' · ' + (t.occupied ? (t.sessionNo ? 'Session ' + t.sessionNo : 'Occupied') : 'Free');
    const box = dlg.el.querySelector('#td');
    box.innerHTML = `${t.orders.length ? t.orders.map((o) => `<div style="padding:8px 0;border-bottom:1px solid var(--line)"><div class="row" style="justify-content:space-between;flex-wrap:nowrap"><span class="sm mute">${esc(o.no)} · ${M.time(o.createdAt)}</span><span class="badge b-${o.status}">${o.status}</span></div>${M.lines(o.items)}${o.note ? `<div class="sm mute">📝 ${esc(o.note)}</div>` : ''}${o.status === 'NEW' ? `<button class="btn sm danger" data-cancel="${o.id}" style="margin-top:6px">Cancel order</button>` : ''}</div>`).join('') + `<div class="row" style="justify-content:space-between;font:400 24px var(--d);margin:12px 0"><span>Running total (incl. GST)</span><span>${money(t.amount)}</span></div>` : M.empty('No orders yet', 'Add items to open this table.')}
      <div class="row" style="gap:8px"><button class="btn o" data-a="qr">QR</button><button class="btn" data-a="add" style="flex:2">+ Add items</button>${t.occupied ? `<button class="btn ok" data-a="bill" style="flex:2">Close bill</button><button class="btn o" data-a="transfer">Transfer</button><button class="btn o" data-a="merge">Merge</button>` : ''}</div>`;
  }
  document.addEventListener('click', async (e) => {
    const c = e.target.closest('[data-cancel]'), a = e.target.closest('[data-a]');
    if (!dlg || !dlg.el.contains(e.target)) return;
    if (c && await M.confirm('Cancel this order? The kitchen will be told.', 'Cancel order', 'danger')) { await M.act(() => M.post('/api/orders/' + c.dataset.cancel + '/cancel', { reason: 'Cancelled at table' }), 'Cancelled'); load(); }
    if (!a) return; const t = tables.find((x) => x.id === current);
    if (a.dataset.a === 'qr') showQR(t.id);
    if (a.dataset.a === 'add') addItems(t);
    if (a.dataset.a === 'bill') location.href = '/billing?table=' + t.id;
    if (a.dataset.a === 'transfer' || a.dataset.a === 'merge') pick(t, a.dataset.a);
  });
  async function showQR(id) {
    const r = await M.act(() => M.get('/api/pos/tables/' + id + '/qr')); if (!r) return;
    const w = window.open('', '_blank', 'width=480,height=720');
    if (!w) return M.toast('Pop-ups are blocked. Allow pop-ups to print the table QR.', 'err');
    w.document.write('<!doctype html><html><head><title>' + esc(r.table.name) + ' · Mishhh</title><meta name="viewport" content="width=device-width,initial-scale=1"><style>body{font-family:system-ui;text-align:center;padding:28px;color:#12271a}img{width:300px;max-width:82vw}.card{display:inline-block;border:2px solid #12271a;border-radius:18px;padding:24px 22px;max-width:410px}h1{font-family:Georgia,serif;font-size:34px;margin:0 0 4px}button{margin-top:18px;padding:12px 22px;font-size:16px;border-radius:10px;border:1px solid #12271a;background:#12271a;color:#fff}.url{word-break:break-all;color:#666;font-size:11px}</style></head><body><div class="card"><h1>Mishhh</h1><h2>' + esc(r.table.name) + '</h2><p>Scan to view the menu and request from your table.</p><img src="' + esc(r.qrUrl) + '"><p class="url">' + esc(r.tableUrl) + '</p><button onclick="print()">Print table card</button></div></body></html>');
    w.document.close();
  }

  function pick(t, kind) {
    const targets = tables.filter((x) => x.id !== t.id && (kind === 'merge' ? x.occupied : !x.occupied));
    if (!targets.length) return M.toast(kind === 'merge' ? 'There is no other occupied table to merge with.' : 'No free table available.', 'err');
    M.dialog({ title: (kind === 'merge' ? 'Merge ' : 'Move ') + t.name + (kind === 'merge' ? ' into…' : ' to…'), body: `<p class="mute sm">${kind === 'merge' ? 'All orders from ' + esc(t.name) + ' join the other table’s bill. ' + esc(t.name) + ' becomes free.' : 'The whole bill moves; ' + esc(t.name) + ' becomes free.'}</p><div class="tabs" style="flex-wrap:wrap" id="pk">${targets.map((x) => `<button class="tab" data-to="${x.id}">${esc(x.name)}</button>`).join('')}</div>`,
      actions: [{ label: 'Cancel', cls: 'o', onclick: (c) => c() }, { label: kind === 'merge' ? 'Merge' : 'Transfer', onclick: async (c, d) => { const to = d.querySelector('#pk .on'); if (!to) return M.toast('Choose a table first.', 'err'); const r = await M.act(() => M.post('/api/tables/' + t.id + '/' + kind, { to: to.dataset.to }), 'Done'); if (r) { c(); current = to.dataset.to; load(); } } }] })
      .el.querySelector('#pk').onclick = (e) => { const b = e.target.closest('.tab'); if (b) { $$('#pk .tab').forEach((x) => x.classList.remove('on')); b.classList.add('on'); } };
  }

  /* add-items picker */
  async function addItems(t) {
    if (!menu) { try { menu = await M.get('/api/bootstrap'); } catch (e) { return M.toast(e.message, 'err'); } }
    const cart = new Map(); let q = '', cat = '';
    const body = document.createElement('div');
    body.innerHTML = `<input id="aq" placeholder="Search name or code (M001)" style="margin-bottom:8px"><div class="tabs" id="ac"></div><div id="al" style="max-height:38vh;overflow:auto"></div><div id="as" style="margin-top:10px"></div><div class="f" style="margin-top:8px"><input id="an" placeholder="Note for kitchen (optional)"></div>`;
    const cats = menu.categories.filter((c) => c.active);
    const draw2 = () => {
      $('#ac', body).innerHTML = `<button class="tab ${!cat ? 'on' : ''}" data-c="">All</button>` + cats.map((c) => `<button class="tab ${cat === c.id ? 'on' : ''}" data-c="${c.id}">${esc(c.title)}</button>`).join('');
      const s = q.toLowerCase();
      const ds = menu.dishes.filter((d) => d.available && cats.some((c) => c.id === d.categoryId) && (s ? (d.name + ' ' + d.code + ' ' + d.uniqueCode).toLowerCase().includes(s) : (!cat || d.categoryId === cat)));
      $('#al', body).innerHTML = ds.map((d) => { const v = cats.find((c) => c.id === d.categoryId).variants || []; return `<div class="row" style="align-items:center;flex-wrap:nowrap;padding:6px 0;border-bottom:1px solid var(--line)"><span style="flex:1"><b class="sm">${esc(d.name)}</b> <span class="mono mute">${esc(d.code)}</span></span>${d.prices.map((p, i) => p == null ? '' : `<button class="btn sm o" data-d="${d.id}" data-i="${i}" style="flex:none;min-width:0">${v.length > 1 ? esc(v[i]) + ' ' : ''}${money(p)} +</button>`).join('')}</div>`; }).join('') || M.empty('No dishes found');
      const lines = [...cart.values()];
      $('#as', body).innerHTML = lines.length ? `<b>Adding</b>` + lines.map((l) => `<div class="row" style="align-items:center;flex-wrap:nowrap;gap:8px;padding:4px 0"><span style="flex:1" class="sm">${esc(l.d.name)}${l.label ? ' (' + esc(l.label) + ')' : ''}</span><button class="btn sm o" data-m="${l.k}" style="min-width:34px;padding:0">−</button><b>${l.qty}</b><button class="btn sm o" data-p="${l.k}" style="min-width:34px;padding:0">+</button></div>`).join('') : '';
    };
    body.onclick = (e) => {
      const c = e.target.closest('[data-c]'), d = e.target.closest('[data-d]'), m = e.target.closest('[data-m]'), p = e.target.closest('[data-p]');
      if (c) { cat = c.dataset.c; q = ''; $('#aq', body).value = ''; }
      if (d) { const dish = menu.dishes.find((x) => x.id === d.dataset.d), i = +d.dataset.i, k = dish.id + '|' + i, l = cart.get(k) || { k, d: dish, i, qty: 0, label: ((cats.find((x) => x.id === dish.categoryId).variants || [])[i]) || '' }; l.qty++; cart.set(k, l); }
      if (m) { const l = cart.get(m.dataset.m); l.qty--; if (l.qty < 1) cart.delete(m.dataset.m); }
      if (p) cart.get(p.dataset.p).qty++;
      draw2();
    };
    $('#aq', body).oninput = (e) => { q = e.target.value; draw2(); };
    draw2();
    M.dialog({ title: 'Add items · ' + t.name, body, actions: [{ label: 'Cancel', cls: 'o', onclick: (c) => c() }, { label: 'Send to kitchen', cls: 'ac', onclick: async (c) => {
      if (!cart.size) return M.toast('Add at least one dish.', 'err');
      const r = await M.act(() => M.post('/api/tables/' + t.id + '/items', { items: [...cart.values()].map((l) => ({ dishId: l.d.id, variant: l.i, qty: l.qty })), note: $('#an', body).value }), 'Sent to kitchen');
      if (r) { c(); load(); }
    } }] });
  }
  M.live(['tables', 'order', 'menu'], () => { menu = null; load(); });
  setInterval(() => loaded && draw(), 30000);
  load();
})();
