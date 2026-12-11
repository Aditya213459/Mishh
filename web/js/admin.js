(async function () {
  const { $, $$, esc, money, money2 } = M;
  const me = await M.boot('admin');
  const isOwner = me.role === 'owner';
  const app = $('#app');
  const TABS = [['dashboard', 'Dashboard'], ['menu', 'Menu'], ['categories', 'Categories'], ['offers', 'Offers'], ['orders', 'Orders'], ['tables', 'Tables'], ['reports', 'Sales & reports'], ['settings', 'Settings']].concat(isOwner ? [['users', 'Staff & backup']] : []);
  const GROUPS = [
    ['Overview', ['dashboard']],
    ['Catalog', ['menu', 'categories', 'offers']],
    ['Operations', ['orders', 'tables']],
    ['Insights', ['reports']],
    ['Configuration', ['settings', 'users']]
  ];
  const navHTML = GROUPS.map(([label, keys]) => {
    const links = keys.filter((k) => TABS.some((t) => t[0] === k)).map((k) => {
      const t = TABS.find((x) => x[0] === k);
      return '<a class="tab" data-t="' + t[0] + '" href="#' + t[0] + '">' + t[1] + '</a>';
    }).join('');
    return '<div class="side-group"><div class="side-label">' + label + '</div>' + links + '</div>';
  }).join('');
  app.innerHTML = '<div class="staff-shell admin-shell"><aside class="staff-sidebar"><div class="staff-brand"><span class="staff-mark">M</span><div><b>Mishhh</b><small>Control center</small></div></div><div id="nav">' + navHTML + '</div><div class="staff-sidebar-foot">One database · live POS</div></aside><section class="staff-main" id="v"></section></div>';
  let cache = null, cleanup = null;
  const loadMenu = async () => (cache = await M.get('/api/bootstrap'));
  const V = () => $('#v');
  const fail = (e) => (V().innerHTML = `<div class="errbox">${esc(e.message)} <button class="btn sm o" onclick="route()">Retry</button></div>`);
  const stat = (l, v, sub) => `<div class="stat"><span>${l}</span><b>${v}</b>${sub ? `<i>${sub}</i>` : ''}</div>`;
  const delta = (a, b) => (b ? (a >= b ? '▲ ' : '▼ ') + Math.abs(Math.round((a - b) / b * 100)) + '% vs yesterday' : 'No sales yesterday');
  const chart = (series, key) => { const mx = Math.max(1, ...series.map((s) => s[key])); return `<div class="chart">${series.map((s) => `<div style="height:${Math.max(2, s[key] / mx * 100)}%" title="${esc(s.key)}: ${key === 'revenue' ? money(s[key]) : s[key]}"></div>`).join('')}</div><div class="row mute sm" style="justify-content:space-between;margin-top:4px"><span>${esc(series[0] ? series[0].key : '')}</span><span>${esc(series.length ? series[series.length - 1].key : '')}</span></div>`; };
  const bars = (rows, lab, val, fmt) => { const mx = Math.max(1, ...rows.map((r) => r[val])); return rows.length ? rows.map((r) => `<div class="hbar"><span class="sm">${esc(lab(r))}</span><b class="sm">${fmt(r[val])}</b><div class="t"><i style="width:${r[val] / mx * 100}%"></i></div></div>`).join('') : '<p class="mute sm">No data yet.</p>'; };

  window.route = async function route() {
    cleanup && cleanup(); cleanup = null;
    const t = (location.hash || '#dashboard').slice(1), tab = TABS.find((x) => x[0] === t) ? t : 'dashboard';
    $$('#nav .tab').forEach((b) => b.classList.toggle('on', b.dataset.t === tab));
    V().innerHTML = M.loading();
    try { await ({ dashboard, menu, categories, offers, orders, tables, reports, settings, users })[tab](); } catch (e) { fail(e); }
  };
  addEventListener('hashchange', route);
  const liveReload = (types, fn) => { cleanup = M.live(types, fn); };

  /* ----------------------------- dashboard ----------------------------- */
  async function dashboard() {
    const draw = async () => {
      const d = await M.get('/api/dashboard'), s = d.today, a = d.active;
      V().innerHTML = `<div class="bar"><h2>Today</h2><span class="mute sm">${new Date().toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'long' })}</span></div>
      <div class="grid g4">${stat('Revenue', money(s.revenue), delta(s.revenue, d.yesterday.revenue))}${stat('Bills', s.bills, 'Avg ' + money(s.average))}${stat('Orders', s.orders, 'dine-in rounds today')}${stat('Tables', d.tables.occupied + ' / ' + d.tables.total, 'occupied')}</div>
      <div class="grid g2" style="margin-top:14px"><div class="card"><h3>Kitchen now</h3><div style="display:grid;grid-template-columns:repeat(4,1fr);gap:6px;margin-top:10px">${['NEW', 'ACCEPTED', 'PREPARING', 'READY'].map((k) => `<div style="text-align:center"><span class="badge b-${k}" style="font-size:10px;padding:2px 6px">${k}</span><div style="font:400 30px var(--d)">${a[k]}</div></div>`).join('')}</div><a class="btn o sm" href="/kitchen" style="margin-top:8px">Open kitchen</a></div>
      <div class="card"><h3>Last 7 days</h3>${chart(d.week, 'revenue')}</div>
      <div class="card"><h3>Best sellers today</h3>${bars(d.top, (r) => r.name, 'qty', (v) => v + ' sold')}</div>
      <div class="card"><h3>Payments today</h3>${bars(d.payments, (r) => r.key.toUpperCase(), 'amount', money)}</div></div>
      ${d.unavailable.length ? `<div class="card" style="margin-top:14px"><h3>Marked unavailable (${d.unavailable.length})</h3><p class="sm mute">${d.unavailable.map((x) => esc(x.name)).join(', ')}</p><a class="btn o sm" href="#menu">Manage menu</a></div>` : ''}`;
    };
    await draw(); liveReload(['bills', 'order', 'tables', 'menu'], () => draw().catch(() => {}));
  }

  /* -------------------------------- menu --------------------------------- */
  let mq = '', mc = '', mf = '';
  async function menu() {
    await loadMenu();
    const draw = () => {
      const q = mq.toLowerCase(), cats = cache.categories;
      const list = cache.dishes.filter((d) => (!mc || d.categoryId === mc) && (!mf || (mf === 'off' ? !d.available : d.available)) && (!q || (d.name + ' ' + d.code + ' ' + d.uniqueCode).toLowerCase().includes(q)));
      const catName = (id) => (cats.find((c) => c.id === id) || {}).title || '';
      $('#ml').innerHTML = list.length ? `<div class="tw"><table><thead><tr><th>Bill code</th><th class="hide-m">Unique code</th><th>Dish</th><th class="hide-m">Category</th><th class="n">Price</th><th>Available</th><th></th></tr></thead><tbody>` + list.map((d) => {
        const v = (cats.find((c) => c.id === d.categoryId) || {}).variants || [];
        return `<tr><td class="mono">${esc(d.code)}</td><td class="mono hide-m">${esc(d.uniqueCode)}</td><td><b>${esc(d.name)}</b> ${d.spicy ? '🌶' : ''}${d.chef ? '⭐' : ''}${d.popular ? '🔥' : ''}</td><td class="hide-m">${esc(catName(d.categoryId))}</td><td class="n nowrap">${d.prices.map((p, i) => (p == null ? '–' : (v.length > 1 ? esc(v[i][0]) + ' ' : '') + money(p))).join(' / ')}</td><td><label class="sw"><input type="checkbox" data-av="${d.id}" ${d.available ? 'checked' : ''}><i></i></label></td><td class="nowrap r"><button class="btn sm o" data-e="${d.id}">Edit</button> <button class="btn sm danger" data-x="${d.id}">Delete</button></td></tr>`;
      }).join('') + `</tbody></table></div><p class="mute sm">${list.length} of ${cache.dishes.length} dishes</p>` : M.empty('No dishes match', 'Try a different search or add a new dish.');
    };
    V().innerHTML = `<div class="bar"><h2>Menu</h2><input id="mqi" placeholder="Search name or code" value="${esc(mq)}" style="flex:1;min-width:170px;max-width:320px"><select id="mci" style="width:auto"><option value="">All categories</option>${cache.categories.map((c) => `<option value="${c.id}" ${mc === c.id ? 'selected' : ''}>${esc(c.title)}</option>`).join('')}</select><select id="mfi" style="width:auto"><option value="">All</option><option value="on" ${mf === 'on' ? 'selected' : ''}>Available</option><option value="off" ${mf === 'off' ? 'selected' : ''}>Unavailable</option></select><button class="btn" id="add">+ Add dish</button></div><div id="ml"></div>`;
    $('#mqi').oninput = (e) => { mq = e.target.value; draw(); }; $('#mci').onchange = (e) => { mc = e.target.value; draw(); }; $('#mfi').onchange = (e) => { mf = e.target.value; draw(); };
    $('#add').onclick = () => dishForm(null);
    $('#ml').onclick = async (e) => {
      const ed = e.target.closest('[data-e]'), x = e.target.closest('[data-x]');
      if (ed) dishForm(cache.dishes.find((d) => d.id === ed.dataset.e));
      if (x) { const d = cache.dishes.find((y) => y.id === x.dataset.x); if (await M.confirm('Delete "' + d.name + '" (' + d.code + ')? It disappears from the website and billing. Past bills keep it, and its codes are never reused.', 'Delete dish', 'danger')) { if (await M.act(() => M.del('/api/dishes/' + d.id), 'Dish deleted')) menu(); } }
    };
    $('#ml').onchange = async (e) => { const id = e.target.dataset.av; if (!id) return; const on = e.target.checked; const r = await M.act(() => M.patch('/api/dishes/' + id + '/availability', { available: on }), on ? 'Marked available' : 'Marked unavailable'); if (!r) e.target.checked = !on; else cache.dishes.find((d) => d.id === id).available = on; };
    draw(); liveReload(['menu'], () => loadMenu().then(draw));
  }
  function dishForm(d) {
    const cats = cache.categories; let cid = d ? d.categoryId : (mc || cats[0].id);
    const body = document.createElement('div');
    const render = () => {
      const c = cats.find((x) => x.id === cid), v = c.variants && c.variants.length ? c.variants : [''];
      body.innerHTML = `<div class="f"><label>Dish name *</label><input id="fn" value="${esc(d ? d.name : '')}" maxlength="80"></div>
      <div class="f"><label>Category *</label><select id="fc">${cats.map((x) => `<option value="${x.id}" ${x.id === cid ? 'selected' : ''}>${esc(x.title)}</option>`).join('')}</select></div>
      <div class="row">${v.map((l, i) => `<div class="f"><label>${l ? esc(l) + ' price' : 'Price'} (₹)${v.length === 1 ? ' *' : ''}</label><input class="pr" type="number" min="0" step="1" inputmode="decimal" value="${d && d.categoryId === cid && d.prices[i] != null ? d.prices[i] : ''}"></div>`).join('')}</div>
      <div class="row"><div class="f"><label>Billing code</label><input id="fcd" value="${esc(d ? d.code : '')}" placeholder="Auto (next M###)" style="text-transform:uppercase"></div><div class="f"><label>Unique code</label><input value="${esc(d ? d.uniqueCode : 'Generated on save')}" disabled></div></div>
      <div class="row"><label class="chk"><input type="checkbox" id="fs" ${d && d.spicy ? 'checked' : ''}> 🌶 Spicy</label><label class="chk"><input type="checkbox" id="fch" ${d && d.chef ? 'checked' : ''}> ⭐ Chef's special</label><label class="chk"><input type="checkbox" id="fp" ${d && d.popular ? 'checked' : ''}> 🔥 Popular</label><label class="chk"><input type="checkbox" id="fa" ${!d || d.available ? 'checked' : ''}> Available</label></div>
      <p class="mute sm" style="margin:6px 0 0">One price list for everything: the website, billing, tables and reports all read this dish.</p>`;
      $('#fc', body).onchange = (e) => { const keep = { n: $('#fn', body).value, c: $('#fcd', body).value }; cid = e.target.value; render(); $('#fn', body).value = keep.n; $('#fcd', body).value = keep.c; };
    };
    render();
    M.dialog({ title: d ? 'Edit dish' : 'Add dish', body, actions: [{ label: 'Cancel', cls: 'o', onclick: (c) => c() }, { label: d ? 'Save changes' : 'Add dish', cls: 'ac', onclick: async (close) => {
      const b = { name: $('#fn', body).value, categoryId: cid, prices: $$('.pr', body).map((i) => i.value), code: $('#fcd', body).value, spicy: $('#fs', body).checked, chef: $('#fch', body).checked, popular: $('#fp', body).checked, available: $('#fa', body).checked };
      const r = await M.act(() => (d ? M.put('/api/dishes/' + d.id, b) : M.post('/api/dishes', b)), d ? 'Saved. Website and billing updated.' : 'Dish added with codes');
      if (r) { close(); menu(); }
    } }] });
  }

  /* ------------------------------ categories ----------------------------- */
  async function categories() {
    await loadMenu();
    const n = (id) => cache.dishes.filter((d) => d.categoryId === id).length;
    V().innerHTML = `<div class="bar"><h2>Categories</h2><button class="btn" id="ac">+ Add category</button></div><p class="mute sm">Order here is the order on the website and billing. The group decides the Starters / Mains / Drinks tab on the website. “Sizes” (like Lite, Strong) give each dish one price per size.</p>
    <div class="tw"><table><thead><tr><th>Category</th><th>Tab</th><th>Sizes</th><th class="n">Dishes</th><th>Shown</th><th></th></tr></thead><tbody>${cache.categories.map((c, i) => `<tr><td><b>${esc(c.title)}</b></td><td>${{ S: 'Starters', M: 'Mains', D: 'Drinks' }[c.group]}</td><td>${esc((c.variants || []).join(' · ') || '–')}</td><td class="n">${n(c.id)}</td><td>${c.active ? 'Yes' : '<span class="badge b-CANCELLED">Hidden</span>'}</td><td class="nowrap r"><button class="btn sm o" data-m="up:${c.id}" ${i ? '' : 'disabled'}>↑</button> <button class="btn sm o" data-m="down:${c.id}" ${i < cache.categories.length - 1 ? '' : 'disabled'}>↓</button> <button class="btn sm o" data-e="${c.id}">Edit</button> <button class="btn sm danger" data-x="${c.id}">Delete</button></td></tr>`).join('')}</tbody></table></div>`;
    $('#ac').onclick = () => catForm(null);
    V().onclick = async (e) => {
      const m = e.target.closest('[data-m]'), ed = e.target.closest('[data-e]'), x = e.target.closest('[data-x]');
      if (m) { const [dir, id] = m.dataset.m.split(':'); await M.act(() => M.post('/api/categories/' + id + '/move', { dir })); categories(); }
      if (ed) catForm(cache.categories.find((c) => c.id === ed.dataset.e));
      if (x) { const c = cache.categories.find((y) => y.id === x.dataset.x); if (await M.confirm('Delete the category "' + c.title + '"?', 'Delete', 'danger') && await M.act(() => M.del('/api/categories/' + c.id), 'Category deleted')) categories(); }
    };
  }
  function catForm(c) {
    const body = document.createElement('div');
    body.innerHTML = `<div class="f"><label>Name *</label><input id="cn" value="${esc(c ? c.title : '')}"></div><div class="row"><div class="f"><label>Website tab</label><select id="cg">${[['S', 'Starters'], ['M', 'Mains'], ['D', 'Drinks']].map((g) => `<option value="${g[0]}" ${c && c.group === g[0] ? 'selected' : ''}>${g[1]}</option>`).join('')}</select></div><div class="f"><label>Sizes (comma separated, optional)</label><input id="cv" value="${esc(c ? (c.variants || []).join(', ') : '')}" placeholder="e.g. Lite, Strong"></div></div><div class="f"><label>Note shown on website (optional)</label><input id="cno" value="${esc(c ? c.note : '')}"></div><label class="chk"><input type="checkbox" id="ca" ${!c || c.active ? 'checked' : ''}> Show this category</label>`;
    M.dialog({ title: c ? 'Edit category' : 'Add category', body, actions: [{ label: 'Cancel', cls: 'o', onclick: (x) => x() }, { label: 'Save', cls: 'ac', onclick: async (close) => { const b = { title: $('#cn', body).value, group: $('#cg', body).value, variants: $('#cv', body).value, note: $('#cno', body).value || undefined, active: $('#ca', body).checked }; const r = await M.act(() => (c ? M.put('/api/categories/' + c.id, b) : M.post('/api/categories', b)), 'Saved'); if (r) { close(); categories(); } } }] });
  }

  /* -------------------------------- offers ------------------------------- */
  async function offers() {
    const { offers: list } = await M.get('/api/offers');
    V().innerHTML = `<div class="bar"><h2>Offers</h2><button class="btn" id="ao">+ Add offer</button></div><p class="mute sm">Active offers appear on the website automatically, inside its Offers section.</p>` + (list.length ? `<div class="grid g2">${list.map((o) => `<div class="card"><div class="row" style="justify-content:space-between;flex-wrap:nowrap"><h3>${esc(o.title)}</h3><span class="badge ${o.active ? 'b-READY' : 'b-COMPLETED'}">${o.active ? 'Active' : 'Paused'}</span></div><p>${esc(o.text)}</p><p class="mute sm">${esc(o.note)}${o.from || o.to ? ' · ' + esc(o.from || '…') + ' → ' + esc(o.to || '…') : ''}</p><button class="btn sm o" data-e="${o.id}">Edit</button> <button class="btn sm danger" data-x="${o.id}">Delete</button></div>`).join('')}</div>` : M.empty('No offers yet', 'Add a lunch deal or festival offer and it shows on the website instantly.'));
    $('#ao').onclick = () => offerForm(null, list);
    V().onclick = async (e) => { const ed = e.target.closest('[data-e]'), x = e.target.closest('[data-x]'); if (ed) offerForm(list.find((o) => o.id === ed.dataset.e), list); if (x && await M.confirm('Delete this offer?', 'Delete', 'danger') && await M.act(() => M.del('/api/offers/' + x.dataset.x), 'Offer deleted')) offers(); };
  }
  function offerForm(o) {
    const body = document.createElement('div');
    body.innerHTML = `<div class="f"><label>Title *</label><input id="ot" value="${esc(o ? o.title : '')}" placeholder="Weekday lunch"></div><div class="f"><label>Description *</label><textarea id="ox" placeholder="Any main plus a drink for ₹399.">${esc(o ? o.text : '')}</textarea></div><div class="f"><label>Small print (optional)</label><input id="on" value="${esc(o ? o.note : '')}" placeholder="Mon to Fri, 12 to 3 PM"></div><div class="row"><div class="f"><label>Starts (optional)</label><input type="date" id="of" value="${esc(o ? o.from : '')}"></div><div class="f"><label>Ends (optional)</label><input type="date" id="ot2" value="${esc(o ? o.to : '')}"></div></div><label class="chk"><input type="checkbox" id="oa" ${!o || o.active ? 'checked' : ''}> Active</label>`;
    M.dialog({ title: o ? 'Edit offer' : 'Add offer', body, actions: [{ label: 'Cancel', cls: 'o', onclick: (c) => c() }, { label: 'Save', cls: 'ac', onclick: async (close) => { const b = { title: $('#ot', body).value, text: $('#ox', body).value, note: $('#on', body).value, from: $('#of', body).value, to: $('#ot2', body).value, active: $('#oa', body).checked }; const r = await M.act(() => (o ? M.put('/api/offers/' + o.id, b) : M.post('/api/offers', b)), 'Saved. Live on the website.'); if (r) { close(); offers(); } } }] });
  }

  /* -------------------------------- orders ------------------------------- */
  let of = { date: M.today(), status: '', type: '', q: '' };
  async function orders() {
    V().innerHTML = `<div class="bar"><h2>Orders</h2><input type="date" id="od" value="${of.date}" style="width:160px"><select id="os" style="width:auto"><option value="">All statuses</option>${['NEW', 'ACCEPTED', 'PREPARING', 'READY', 'COMPLETED', 'CANCELLED'].map((s) => `<option ${of.status === s ? 'selected' : ''}>${s}</option>`).join('')}</select><select id="ot" style="width:auto"><option value="">All types</option>${Object.entries(M.TYPE).map(([k, v]) => `<option value="${k}" ${of.type === k ? 'selected' : ''}>${v}</option>`).join('')}</select><input id="oq" placeholder="Search no, name, phone" value="${esc(of.q)}" style="flex:1;min-width:150px"></div><div id="ol"></div>`;
    const draw = async () => {
      const qs = new URLSearchParams(Object.entries(of).filter(([, v]) => v)).toString();
      let r; try { r = await M.get('/api/orders?' + qs); } catch (e) { $('#ol').innerHTML = `<div class="errbox">${esc(e.message)}</div>`; return; }
      $('#ol').innerHTML = r.orders.length ? `<div class="tw"><table><thead><tr><th>Order</th><th>Time</th><th>Type</th><th class="hide-m">Customer</th><th class="hide-m">Items</th><th class="n">Total</th><th>Status</th></tr></thead><tbody>${r.orders.map((o) => `<tr data-o="${o.id}" style="cursor:pointer"><td><b>${esc(o.no)}</b> ${o.source === 'website' ? '🌐' : ''}</td><td>${M.time(o.createdAt)}</td><td>${M.TYPE[o.type]}${o.tableName ? ' · ' + esc(o.tableName) : ''}</td><td class="hide-m">${esc(o.customer.name || '–')}</td><td class="hide-m sm">${esc(o.items.map((i) => i.qty + '× ' + i.name).join(', ').slice(0, 70))}</td><td class="n">${money(o.total)}</td><td><span class="badge b-${o.status}">${o.status}</span>${o.billId ? ' <span class="badge b-PAID">Billed</span>' : ''}</td></tr>`).join('')}</tbody></table></div>` : M.empty('No orders', 'Nothing matches these filters.');
      $('#ol').onclick = (e) => { const tr = e.target.closest('[data-o]'); if (tr) orderDetail(r.orders.find((o) => o.id === tr.dataset.o), draw); };
    };
    const set = (k) => (e) => { of[k] = e.target.value; draw(); };
    $('#od').onchange = set('date'); $('#os').onchange = set('status'); $('#ot').onchange = set('type'); $('#oq').oninput = M.debounce(set('q'), 250);
    await draw(); liveReload(['order'], draw);
  }
  function orderDetail(o, reload) {
    const body = document.createElement('div');
    body.innerHTML = `<div class="row" style="justify-content:space-between"><b>${esc(o.no)} · ${M.TYPE[o.type]}${o.tableName ? ' · ' + esc(o.tableName) : ''}</b><span class="badge b-${o.status}">${o.status}</span></div><p class="mute sm">${esc(o.customer.name || '')} ${esc(o.customer.phone || '')} ${esc(o.customer.address || '')}<br>${o.source === 'website' ? 'Website order' : 'Staff order'} · ${M.dt(o.createdAt)}${o.note ? '<br>Note: ' + esc(o.note) : ''}</p>${M.lines(o.items)}<div class="row" style="justify-content:space-between;margin:10px 0;font-weight:600"><span>Total incl. GST</span><span>${money2(o.total)}</span></div>
    <details><summary class="sm mute">History</summary>${o.history.map((h) => `<div class="sm mute">${M.dt(h.at)} · ${h.status} · ${esc(h.by)}${h.note ? ' – ' + esc(h.note) : ''}</div>`).join('')}</details>
    ${o.status !== 'CANCELLED' && !o.billId ? `<div class="row" style="margin-top:12px;align-items:end"><div class="f" style="margin:0"><label>Change status</label><select id="ns">${['NEW', 'ACCEPTED', 'PREPARING', 'READY', 'COMPLETED'].map((s) => `<option ${s === o.status ? 'selected' : ''}>${s}</option>`).join('')}</select></div><button class="btn" id="sv" style="flex:none">Update</button><button class="btn danger" id="cx" style="flex:none">Cancel order</button></div>` : ''}`;
    const dlg = M.dialog({ title: 'Order ' + o.no, body });
    const sv = $('#sv', body); if (sv) { sv.onclick = async () => { if (await M.act(() => M.patch('/api/orders/' + o.id + '/status', { status: $('#ns', body).value }), 'Status updated')) { dlg.close(); reload(); } }; $('#cx', body).onclick = async () => { const why = await M.prompt('Reason for cancelling?'); if (why !== null && await M.act(() => M.post('/api/orders/' + o.id + '/cancel', { reason: why }), 'Order cancelled')) { dlg.close(); reload(); } }; }
  }

  async function printTableQR(id) {
    const r = await M.act(() => M.get('/api/pos/tables/' + id + '/qr')); if (!r) return;
    const w = window.open('', '_blank', 'width=480,height=720'); if (!w) return M.toast('Pop-ups are blocked. Allow pop-ups to print the QR.', 'err');
    w.document.write('<!doctype html><html><head><title>' + esc(r.table.name) + ' · Mishhh QR</title><meta name="viewport" content="width=device-width,initial-scale=1"><style>body{font-family:system-ui;text-align:center;padding:28px;color:#17231b;background:#f4f5f1}img{width:320px;max-width:82vw}h1{font:400 38px Georgia;margin:0 0 6px}.url{word-break:break-all;color:#66746b;font-size:12px}</style></head><body><h1>Mishhh</h1><h2>' + esc(r.table.name) + '</h2><p>Scan at this table to order.</p><img src="' + esc(r.qrUrl) + '"><p class="url">' + esc(r.tableUrl) + '</p><script>window.onload=function(){setTimeout(function(){window.print()},350)}</script></body></html>');
    w.document.close();
  }

  /* -------------------------------- tables ------------------------------- */
  async function tables() {
    const draw = async () => {
      const { tables: ts } = await M.get('/api/tables');
      V().innerHTML = `<div class="bar"><h2>Tables</h2><button class="btn" id="at">+ Add table</button></div>` + (ts.length ? `<div class="tw"><table><thead><tr><th>Table</th><th class="n">Seats</th><th>Area</th><th>Status</th><th></th></tr></thead><tbody>${ts.map((t) => `<tr><td><b>${esc(t.name)}</b></td><td class="n">${t.seats}</td><td>${esc(t.area || '–')}</td><td>${t.occupied ? `<span class="badge b-NEW">Occupied · ${money(t.amount)}</span>` : '<span class="badge b-READY">Free</span>'}</td><td class="r nowrap"><button class="btn sm o" data-qr="${t.id}">QR</button> <button class="btn sm o" data-e="${t.id}">Edit</button> <button class="btn sm danger" data-x="${t.id}">Delete</button></td></tr>`).join('')}</tbody></table></div><p class="mute sm">Staff run tables from the <a href="/tables">Tables screen</a>.</p>` : M.empty('No tables', 'Add your tables so waiters and billing can use them.'));
      $('#at').onclick = () => form(null);
      V().onclick = async (e) => {
        const qr = e.target.closest('[data-qr]'), ed = e.target.closest('[data-e]'), x = e.target.closest('[data-x]');
        if (qr) return printTableQR(qr.dataset.qr);
        if (ed) form(ts.find((t) => t.id === ed.dataset.e));
        if (x && await M.confirm('Delete this table?', 'Delete', 'danger') && await M.act(() => M.del('/api/tables/' + x.dataset.x), 'Table deleted')) draw();
      };
    };
    const form = (t) => { const body = document.createElement('div'); body.innerHTML = `<div class="row"><div class="f"><label>Name *</label><input id="tn" value="${esc(t ? t.name : '')}" placeholder="T11" maxlength="12"></div><div class="f"><label>Seats</label><input id="ts" type="number" min="1" max="50" value="${t ? t.seats : 4}"></div></div><div class="f"><label>Area</label><input id="ta" value="${esc(t ? t.area : '')}" placeholder="Dining, Play zone side…"></div>`; M.dialog({ title: t ? 'Edit table' : 'Add table', body, actions: [{ label: 'Cancel', cls: 'o', onclick: (c) => c() }, { label: 'Save', cls: 'ac', onclick: async (close) => { const b = { name: $('#tn', body).value, seats: $('#ts', body).value, area: $('#ta', body).value }; if (await M.act(() => (t ? M.put('/api/tables/' + t.id, b) : M.post('/api/tables', b)), 'Saved')) { close(); draw(); } } }] }); };
    await draw(); liveReload(['tables'], draw);
  }

  /* ------------------------------- reports ------------------------------- */
  let rp = { from: '', to: M.today(), group: 'day' };
  const addDays = (n) => { const d = new Date(); d.setDate(d.getDate() + n); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); };
  async function reports() {
    if (!rp.from) rp.from = addDays(-29);
    V().innerHTML = `<div class="bar"><h2>Sales &amp; reports</h2><div class="tabs" id="pr" style="margin:0"><button class="tab" data-p="0">Today</button><button class="tab" data-p="6">7 days</button><button class="tab" data-p="29">30 days</button><button class="tab" data-p="m">This month</button></div></div>
    <div class="bar"><input type="date" id="rf" value="${rp.from}" style="width:160px"><span>to</span><input type="date" id="rt" value="${rp.to}" style="width:160px"><select id="rg" style="width:auto"><option value="day" ${rp.group === 'day' ? 'selected' : ''}>By day</option><option value="month" ${rp.group === 'month' ? 'selected' : ''}>By month</option></select><span class="grow"></span><button class="btn o sm" id="csv">Download CSV</button></div><div id="rb"></div>`;
    let last = null;
    const draw = async () => {
      $('#rb').innerHTML = M.loading();
      try { last = await M.get(`/api/reports?from=${rp.from}&to=${rp.to}&group=${rp.group}`); } catch (e) { $('#rb').innerHTML = `<div class="errbox">${esc(e.message)}</div>`; return; }
      const s = last.summary;
      $('#rb').innerHTML = `<div class="grid g4">${stat('Revenue', money(s.revenue), 'incl. GST, after discounts')}${stat('Number of bills', s.bills, 'Average ' + money(s.average))}${stat('GST collected', money(s.tax), 'Discounts given ' + money(s.discount))}${stat('Items sold', s.itemsSold, s.voided + ' voided · ' + s.cancelled + ' cancelled orders')}</div>
      <div class="grid g2" style="margin-top:14px"><div class="card"><h3>${rp.group === 'month' ? 'Monthly' : 'Daily'} sales</h3>${last.series.length ? chart(last.series, 'revenue') : '<p class="mute">No sales in this period.</p>'}</div>
      <div class="card"><h3>Payment methods</h3>${bars(last.payments, (r) => r.key.toUpperCase() + ' · ' + r.count + ' bills', 'amount', money)}<h3 style="margin-top:16px">Order types</h3>${bars(last.types, (r) => M.TYPE[r.key] + ' · ' + r.count + ' bills', 'amount', money)}</div></div>
      <div class="card" style="margin-top:14px"><h3>Best-selling dishes</h3>${last.topDishes.length ? `<div class="tw" style="margin-top:8px"><table><thead><tr><th>#</th><th>Dish</th><th class="n">Qty</th><th class="n">Revenue</th></tr></thead><tbody>${last.topDishes.map((d, i) => `<tr><td>${i + 1}</td><td>${esc(d.name)} <span class="mono mute">${esc(d.code)}</span></td><td class="n">${d.qty}</td><td class="n">${money(d.revenue)}</td></tr>`).join('')}</tbody></table></div>` : '<p class="mute">No sales in this period.</p>'}</div>
      <div class="card" style="margin-top:14px"><h3>Sales by category</h3>${bars(last.categories, (r) => r.key + ' · ' + r.qty + ' sold', 'amount', money)}</div>
      ${last.series.length ? `<div class="card" style="margin-top:14px"><h3>${rp.group === 'month' ? 'Month' : 'Day'}-wise</h3><div class="tw" style="margin-top:8px;max-height:360px;overflow:auto"><table><thead><tr><th>${rp.group === 'month' ? 'Month' : 'Date'}</th><th class="n">Bills</th><th class="n">Revenue</th></tr></thead><tbody>${last.series.slice().reverse().map((x) => `<tr><td>${esc(x.key)}</td><td class="n">${x.bills}</td><td class="n">${money2(x.revenue)}</td></tr>`).join('')}</tbody></table></div></div>` : ''}`;
    };
    const set = (k) => (e) => { rp[k] = e.target.value; draw(); };
    $('#rf').onchange = set('from'); $('#rt').onchange = set('to'); $('#rg').onchange = set('group');
    $('#pr').onclick = (e) => { const b = e.target.closest('[data-p]'); if (!b) return; rp.to = M.today(); rp.from = b.dataset.p === 'm' ? M.today().slice(0, 8) + '01' : addDays(-Number(b.dataset.p)); $('#rf').value = rp.from; $('#rt').value = rp.to; draw(); };
    $('#csv').onclick = () => {
      if (!last) return; const q = (v) => '"' + String(v).replace(/"/g, '""') + '"';
      const rows = [['Period', 'Bills', 'Revenue']].concat(last.series.map((x) => [x.key, x.bills, x.revenue])).concat([[], ['Dish', 'Code', 'Qty', 'Revenue']], last.topDishes.map((d) => [d.name, d.code, d.qty, d.revenue]), [[], ['Payment', 'Bills', 'Amount']], last.payments.map((p) => [p.key, p.count, p.amount]));
      const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob(['\ufeff' + rows.map((r) => r.map(q).join(',')).join('\n')], { type: 'text/csv' })); a.download = `mishhh-sales-${rp.from}-to-${rp.to}.csv`; a.click();
    };
    await draw(); liveReload(['bills'], draw);
  }

  /* ------------------------------- settings ------------------------------ */
  async function settings() {
    const { settings: st, site } = await M.get('/api/settings');
    const inp = (id, label, v, extra) => `<div class="f"><label for="${id}">${label}</label><input id="${id}" value="${esc(v == null ? '' : v)}" ${extra || ''}></div>`;
    V().innerHTML = `<div class="bar"><h2>Restaurant settings</h2></div>
    <div class="card"><h3>Business &amp; billing</h3><div class="row" style="margin-top:10px">${inp('sn', 'Restaurant name', st.name)}${inp('sp', 'Phone on bills', st.phone)}</div>${inp('sa', 'Address on bills', st.address)}
    <div class="row">${inp('sg', 'GSTIN', st.gstin)}${inp('sf', 'FSSAI no.', st.fssai)}${inp('su', 'UPI ID (shown at billing)', st.upiId, 'placeholder="name@bank"')}</div>
    <div class="row">${inp('stx', 'GST % (menu prices exclude GST)', st.taxPct, 'type="number" min="0" max="28" step="0.5"')}${inp('ssc', 'Service charge %', st.serviceChargePct, 'type="number" min="0" max="25" step="0.5"')}${inp('smd', 'Max cashier discount %', st.maxBillingDiscountPct, 'type="number" min="0" max="100"')}${inp('smo', 'Min online order ₹', st.minOrderValue, 'type="number" min="0"')}</div>
    ${inp('sh', 'Line under the name on bills', st.billHeaderNote)}${inp('sfo', 'Bill footer', st.billFooter)}
    <div class="banner"><b>Website ordering is disabled.</b> Customers order only through table-specific QR codes, and every request requires waiter confirmation before a KOT is created.</div><button class="btn ac" id="s1" style="margin-top:12px">Save business settings</button></div>
    <div class="card"><h3>Website content</h3><p class="mute sm">Contact details, hours and text shown on the public website.</p>
    <div class="row">${inp('wp', 'Phone (for Call buttons)', site.phone)}${inp('wd', 'Phone as displayed', site.phoneDisplay)}${inp('ww', 'WhatsApp number (no +)', site.whatsapp)}${inp('we', 'Email', site.email)}</div>
    <div class="row">${inp('wi', 'Instagram link', site.instagram)}${inp('wih', 'Instagram handle', site.instagramHandle)}${inp('wz', 'Zomato link', site.zomato)}${inp('ws', 'Swiggy link', site.swiggy)}${inp('wf', 'Facebook link', site.facebook)}</div>
    <div class="row">${inp('wh', 'Opening hours text', site.hours)}${inp('wo', 'Opens at (hour, 24h)', site.openHour, 'type="number" min="0" max="24"')}${inp('wc', 'Closes at (hour, 24h)', site.closeHour, 'type="number" min="0" max="24"')}</div>
    <div class="f"><label>Amenities (comma separated)</label><input id="wa" value="${esc((site.amenities || []).join(', '))}" placeholder="Play zone, Parking, Air conditioned"></div>
    <div class="f"><label>“Our story” paragraphs (separate with a blank line)</label><textarea id="wst" rows="5">${esc(((site.story || {}).paragraphs || []).join('\n\n'))}</textarea></div>
    <h3 style="margin:14px 0 6px;font-size:17px">Questions &amp; answers</h3><div id="fq"></div><button class="btn o sm" id="afq">+ Add question</button>
    <h3 style="margin:14px 0 6px;font-size:17px">Guest reviews</h3><div id="rv"></div><button class="btn o sm" id="arv">+ Add review</button>
    <h3 style="margin:14px 0 6px;font-size:17px">Events</h3><div id="ev"></div><button class="btn o sm" id="aev">+ Add event</button><div><button class="btn ac" id="s2" style="margin-top:16px">Save website content</button></div></div>`;
    const lists = { faqs: [['q', 'Question'], ['a', 'Answer']], reviews: [['text', 'Review'], ['name', 'Name'], ['source', 'Source']], events: [['date', 'Date'], ['title', 'Title'], ['text', 'Details']] };
    const data = { faqs: (site.faqs || []).map((x) => ({ ...x })), reviews: (site.reviews || []).map((x) => ({ ...x })), events: (site.events || []).map((x) => ({ ...x })) };
    const ids = { faqs: 'fq', reviews: 'rv', events: 'ev' };
    const drawList = (k) => { $('#' + ids[k]).innerHTML = data[k].map((it, i) => `<div class="card" style="padding:10px;margin:0 0 8px"><div class="row">${lists[k].map(([f, l]) => `<div class="f" style="margin:0;flex:${f === 'a' || f === 'text' ? 3 : 1}"><label>${l}</label><input data-k="${k}" data-i="${i}" data-f="${f}" value="${esc(it[f] || '')}"></div>`).join('')}<button class="btn sm danger" data-rm="${k}:${i}" style="flex:none;min-width:0;align-self:end">Remove</button></div></div>`).join('') || '<p class="mute sm">None yet.</p>'; };
    Object.keys(lists).forEach(drawList);
    V().oninput = (e) => { const d = e.target.dataset; if (d.k) data[d.k][d.i][d.f] = e.target.value; };
    V().onclick = (e) => { const rm = e.target.closest('[data-rm]'); if (rm) { const [k, i] = rm.dataset.rm.split(':'); data[k].splice(+i, 1); drawList(k); } };
    [['afq', 'faqs'], ['arv', 'reviews'], ['aev', 'events']].forEach(([b, k]) => ($('#' + b).onclick = () => { data[k].push({}); drawList(k); }));
    const v = (id) => $('#' + id).value;
    $('#s1').onclick = () => M.act(() => M.put('/api/settings', { name: v('sn'), phone: v('sp'), address: v('sa'), gstin: v('sg'), fssai: v('sf'), upiId: v('su'), taxPct: v('stx'), serviceChargePct: v('ssc'), maxBillingDiscountPct: v('smd'), minOrderValue: v('smo'), billHeaderNote: v('sh'), billFooter: v('sfo'), onlineOrdering: false }), 'Settings saved');
    $('#s2').onclick = () => M.act(() => M.put('/api/site', { phone: v('wp'), phoneDisplay: v('wd'), whatsapp: v('ww').replace(/\D/g, ''), email: v('we'), instagram: v('wi'), instagramHandle: v('wih'), zomato: v('wz'), swiggy: v('ws'), facebook: v('wf'), hours: v('wh'), openHour: v('wo'), closeHour: v('wc'), amenities: v('wa').split(','), story: { title: (site.story || {}).title, paragraphs: v('wst').split(/\n\s*\n/) }, faqs: data.faqs, reviews: data.reviews, events: data.events }), 'Website content saved and live');
  }

  /* ------------------------------ staff (owner) -------------------------- */
  async function users() {
    const [{ users: us }, { audit }] = await Promise.all([M.get('/api/users'), M.get('/api/audit')]);
    V().innerHTML = `<div class="bar"><h2>Staff &amp; backup</h2><button class="btn" id="au">+ Add staff login</button><a class="btn o" href="/api/backup">Download backup</a></div>
    <div class="tw"><table><thead><tr><th>Name</th><th>Username</th><th>Role</th><th>Status</th><th></th></tr></thead><tbody>${us.map((u) => `<tr><td>${esc(u.name)}</td><td class="mono">${esc(u.username)}</td><td><span class="badge">${u.role}</span></td><td>${u.active ? 'Active' : '<span class="badge b-CANCELLED">Disabled</span>'}${u.mustChange ? ' <span class="badge b-PREPARING">default password</span>' : ''}</td><td class="r nowrap"><button class="btn sm o" data-e="${u.username}">Edit</button></td></tr>`).join('')}</tbody></table></div>
    <p class="mute sm">Roles: <b>Owner</b> everything · <b>Admin</b> manager: menu, offers, orders, reports, settings · <b>Waiter</b> tables, QR requests, KOT flow · <b>Billing</b> billing, bills &amp; tables · <b>Kitchen</b> kitchen board only. The database is also copied automatically to <span class="mono">data/backups/</span> every day (14 kept).</p>
    <div class="card"><h3>Recent activity</h3><div class="tw" style="margin-top:8px;max-height:320px;overflow:auto"><table><tbody>${audit.slice(0, 80).map((a) => `<tr><td class="nowrap sm">${M.dt(a.at)}</td><td class="sm">${esc(a.user)}</td><td class="sm">${esc(a.action)}</td><td class="sm mute">${esc(a.detail)}</td></tr>`).join('')}</tbody></table></div></div>`;
    const form = (u) => { const body = document.createElement('div'); body.innerHTML = `<div class="row"><div class="f"><label>Name</label><input id="un" value="${esc(u ? u.name : '')}"></div><div class="f"><label>Username</label><input id="uu" value="${esc(u ? u.username : '')}" ${u ? 'disabled' : ''} autocapitalize="none"></div></div><div class="row"><div class="f"><label>Role</label><select id="ur">${['owner', 'admin', 'waiter', 'billing', 'kitchen'].map((r) => `<option ${u && u.role === r ? 'selected' : ''}>${r}</option>`).join('')}</select></div><div class="f"><label>${u ? 'New password (leave empty to keep)' : 'Starting password'}</label><input id="up" type="text" autocomplete="off" placeholder="6+ characters"></div></div>${u ? `<label class="chk"><input type="checkbox" id="ua" ${u.active ? 'checked' : ''}> Active (can sign in)</label>` : ''}`; M.dialog({ title: u ? 'Edit ' + u.username : 'Add staff login', body, actions: [{ label: 'Cancel', cls: 'o', onclick: (c) => c() }, { label: 'Save', cls: 'ac', onclick: async (close) => { const b = { name: $('#un', body).value, role: $('#ur', body).value, password: $('#up', body).value || undefined }; if (u) b.active = $('#ua', body).checked; else b.username = $('#uu', body).value; if (await M.act(() => (u ? M.put('/api/users/' + u.username, b) : M.post('/api/users', b)), 'Saved')) { close(); users(); } } }] }); };
    $('#au').onclick = () => form(null);
    V().onclick = (e) => { const b = e.target.closest('[data-e]'); if (b) form(us.find((u) => u.username === b.dataset.e)); };
  }
  route();
})();
