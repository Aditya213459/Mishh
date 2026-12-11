(async function () {
  const { $, $$, esc, money } = M;
  await M.boot('waiter');
  const app = $('#app');
  const S = { tables: [], requests: [], kots: [], menu: null, loaded: false, err: null, q: '', cat: '', filter: '' };

  app.innerHTML = `
    <div class="staff-workspace waiter-workspace">
      <header class="workspace-head">
        <div>
          <div class="eyebrow">Operations</div>
          <h1>Waiter POS</h1>
          <p>Floor control, QR requests and table rounds in one calm workspace.</p>
        </div>
        <div class="workspace-actions">
          <span class="live-dot"><i></i> Live</span>
          <button class="btn o" id="rf">Refresh</button>
        </div>
      </header>
      <div id="err"></div>
      <section id="stats" class="grid g4"></section>
      <section class="waiter-grid">
        <div class="waiter-floor card">
          <div class="section-head">
            <div><div class="eyebrow">Floor</div><h2>Tables</h2></div>
            <div class="tabs compact-tabs" id="tf"></div>
          </div>
          <div id="floor"></div>
        </div>
        <aside class="waiter-requests card">
          <div class="section-head">
            <div><div class="eyebrow">Customer → waiter</div><h2>Requests</h2></div>
            <span class="count-pill" id="rqcount">0</span>
          </div>
          <div id="requests"></div>
        </aside>
      </section>
    </div>`;

  $('#rf').onclick = load;
  const filters = [['','All'],['AVAILABLE','Available'],['DINING','Dining'],['NEW REQUEST','New requests'],['BILL REQUESTED','Bill requested']];
  $('#tf').innerHTML = filters.map((x) => '<button class="tab" data-f="' + esc(x[0]) + '">' + esc(x[1]) + '</button>').join('');
  $('#tf').onclick = (e) => { const b = e.target.closest('[data-f]'); if (b) { S.filter = b.dataset.f; draw(); } };

  async function load() {
    try {
      const r = await M.get('/api/pos/board');
      S.tables = Array.isArray(r.tables) ? r.tables : [];
      S.requests = Array.isArray(r.requests) ? r.requests : [];
      S.kots = Array.isArray(r.kots) ? r.kots : [];
      S.loaded = true; S.err = null;
    } catch (e) { S.err = e.message; }
    draw();
  }

  const stat = (label, value, sub, accent) =>
    '<div class="stat op-stat ' + (accent ? 'has-accent' : '') + '"><span>' + esc(label) +
    '</span><b>' + esc(value) + '</b><i>' + esc(sub || '') + '</i></div>';

  function draw() {
    $('#err').innerHTML = S.err ? '<div class="errbox">' + esc(S.err) + ' <button class="btn sm o" onclick="location.reload()">Retry</button></div>' : '';
    if (!S.loaded) { $('#floor').innerHTML = M.loading('Loading floor…'); return; }

    const available = S.tables.filter((t) => t.status === 'AVAILABLE').length;
    const dining = S.tables.filter((t) => t.status === 'DINING').length;
    const ready = S.kots.filter((k) => k.status === 'READY').length;
    $('#stats').innerHTML =
      stat('Tables', S.tables.length, available + ' available') +
      stat('Dining now', dining, 'active table sessions') +
      stat('New requests', S.requests.length, 'awaiting waiter confirmation', S.requests.length > 0) +
      stat('Kitchen ready', ready, 'tickets ready to serve', ready > 0);
    drawFloor(); drawRequests();
  }

  function tableCard(t) {
    const state = t.status === 'AVAILABLE' ? 'available' : t.status === 'BILL REQUESTED' ? 'bill' : t.status === 'NEW REQUEST' ? 'request' : 'busy';
    return `
      <button class="table-tile ${state}" data-table="${esc(t.id)}">
        <div class="table-tile-top"><span class="table-no">${esc(t.name)}</span><span class="state-dot"></span></div>
        <div class="table-meta">${esc(t.area || 'Dining')} · ${t.seats} seats${t.guests ? ' · ' + t.guests + ' guests' : ''}</div>
        <div class="table-tile-foot">
          ${t.sessionNo ? '<span class="mono sm">' + esc(t.sessionNo) + '</span>' : '<span class="sm mute">Ready to open</span>'}
          ${t.orderCount ? '<strong>' + money(t.amount) + '</strong>' : ''}
        </div>
        <div class="table-tile-status">${esc(t.status)}${t.readyCount ? ' · ' + t.readyCount + ' ready' : ''}${t.requestCount ? ' · ' + t.requestCount + ' request' + (t.requestCount > 1 ? 's' : '') : ''}</div>
      </button>`;
  }

  function drawFloor() {
    $$('#tf .tab').forEach((b) => b.classList.toggle('on', b.dataset.f === S.filter));
    const list = S.tables.filter((t) => !S.filter || t.status === S.filter);
    $('#floor').innerHTML = list.length
      ? '<div class="table-grid">' + list.map(tableCard).join('') + '</div>'
      : M.empty('No tables here', 'Change the filter or add tables from Admin.');
  }

  function requestCard(r) {
    return `
      <article class="request-card">
        <div class="request-head"><div><b>${esc(r.no)}</b><span class="table-tag">${esc(r.tableName)}</span></div><span class="sm mute">${M.ago(r.createdAt)}</span></div>
        <div class="request-course"><strong>${esc(r.course)}</strong>${r.customerName ? ' · ' + esc(r.customerName) : ''}${r.hold ? ' · <span class="badge">HOLD</span>' : ''}</div>
        <div class="request-items">${M.lines(r.items)}</div>
        ${r.note ? '<div class="request-note">' + esc(r.note) + '</div>' : ''}
        <div class="request-actions">
          <button class="btn ac sm" data-rq="${r.id}" data-action="confirm">Confirm + KOT</button>
          <button class="btn o sm" data-rq="${r.id}" data-action="hold">Confirm &amp; Hold</button>
          <button class="btn danger sm icon-action" title="Reject request" data-rq="${r.id}" data-action="reject">Reject</button>
        </div>
      </article>`;
  }

  function drawRequests() {
    $('#rqcount').textContent = S.requests.length;
    $('#requests').innerHTML = S.requests.length
      ? S.requests.map(requestCard).join('')
      : M.empty('No pending requests', 'QR requests appear here in real time and never go directly to the kitchen.');
  }

  $('#floor').onclick = async (e) => {
    const b = e.target.closest('[data-table]');
    if (b) await openTable(b.dataset.table);
  };

  $('#requests').onclick = async (e) => {
    const b = e.target.closest('[data-rq]'); if (!b) return;
    const id = b.dataset.rq, action = b.dataset.action;
    b.disabled = true;
    if (action === 'confirm' || action === 'hold') {
      await M.act(() => M.post('/api/pos/requests/' + id + '/confirm', { hold: action === 'hold' }),
        action === 'hold' ? 'Request confirmed and held' : 'Request confirmed · KOT sent');
    } else if (action === 'reject') {
      const why = await M.prompt('Reason for rejecting this request', 'Optional reason');
      if (why !== null) await M.act(() => M.post('/api/pos/requests/' + id + '/reject', { reason: why }), 'Request rejected');
    }
    load();
  };

  async function openTable(id) {
    const t = S.tables.find((x) => x.id === id); if (!t) return;
    if (!t.sessionId) {
      const dlg = M.dialog({
        title: 'Open ' + t.name,
        body: '<p class="mute">Start the dining session first. This activates the table QR and creates one continuous session for all courses.</p><div class="f"><label>Guests</label><input id="gu" type="number" min="1" max="' + t.seats + '" value="' + Math.max(1, Math.min(t.seats, 2)) + '"></div><div class="banner">Customer QR requests stay pending until you confirm them. Starters, mains, drinks and desserts remain in the same table session.</div>',
        actions: [
          { label: 'Cancel', cls: 'o', onclick: (c) => c() },
          { label: 'Open table', onclick: async (c, d) => {
            const n = Math.max(1, Math.min(t.seats, Math.floor(Number(d.querySelector('#gu').value) || 1)));
            const r = await M.act(() => M.post('/api/pos/sessions', { tableId: t.id, guests: n }), 'Table opened');
            if (r) { c(); load(); }
          }}
        ]
      });
      return dlg;
    }
    const r = await M.act(() => M.get('/api/pos/sessions/' + t.sessionId));
    if (r) sessionDialog(t, r);
  }

  function sessionDialog(t, r) {
    const s = r.session, orders = Array.isArray(r.orders) ? r.orders : [];
    const openOrders = orders.filter((o) => !o.billId && o.status !== 'CANCELLED');
    const body = document.createElement('div');
    const grouped = new Map();
    openOrders.forEach((o) => { const key = o.round || 1; (grouped.get(key) || grouped.set(key, []).get(key)).push(o); });

    body.innerHTML = `
      <div class="session-hero">
        <div><div class="eyebrow">Table session</div><b class="mono">${esc(s.no)}</b><div class="sm mute">${s.guests} guests · opened ${M.ago(s.openedAt)}</div></div>
        <div class="session-total"><span>${s.status}</span><strong>${money(openOrders.reduce((n, o) => n + Number(o.total || 0), 0))}</strong></div>
      </div>
      <div class="dialog-actions-primary"><button class="btn" id="add">+ Add order</button><button class="btn o" id="qr">Table QR</button></div>
      <div class="round-list">
        ${[...grouped.entries()].sort((a,b) => a[0]-b[0]).map(([round, os]) => '<section class="round-block"><div class="round-head"><strong>Round ' + round + '</strong><span>' + os.length + ' KOT' + (os.length > 1 ? 's' : '') + '</span></div>' + os.map((o) => `
          <article class="session-order">
            <div class="session-order-head"><div><strong>${esc(o.kotNo || o.no)}</strong><span class="table-tag">${esc(o.course || 'Order')}</span></div><span class="badge b-${esc(o.status)}">${esc(o.status)}</span></div>
            ${M.lines(o.items)}
            ${o.note ? '<div class="request-note">' + esc(o.note) + '</div>' : ''}
            ${o.status === 'HOLD' ? '<button class="btn ac sm" data-fire="' + o.id + '">Fire this course</button>' : ''}
          </article>`).join('') + '</section>').join('') || M.empty('No rounds yet', 'Add the first course or let the guest order from the table QR.')}
      </div>
      <div class="dialog-actions-secondary"><button class="btn o" id="bill">Request bill</button><button class="btn danger" id="close">Close session</button></div>
      <p class="sm mute">Payment closes the session automatically after every non-cancelled round is billed.</p>`;

    const dlg = M.dialog({ title: t.name + ' · Table service', body, actions: [{ label: 'Done', cls: 'o', onclick: (c) => c() }] });
    body.querySelector('#add').onclick = () => addOrder(t, dlg);
    body.querySelector('#qr').onclick = () => showQR(t.id);
    body.querySelector('#bill').onclick = async () => await M.act(() => M.post('/api/pos/sessions/' + s.id + '/request-bill'), 'Bill requested');
    body.querySelector('#close').onclick = async () => {
      const ok = await M.confirm('Close ' + t.name + '? Any unbilled items will block closing.', 'Close session', 'danger');
      if (ok) await M.act(() => M.post('/api/pos/sessions/' + s.id + '/close'), 'Session closed');
    };
    body.querySelectorAll('[data-fire]').forEach((b) => b.onclick = async () => {
      await M.act(() => M.post('/api/pos/orders/' + b.dataset.fire + '/fire'), 'Course fired');
    });
    return dlg;
  }

  async function addOrder(t, parent) {
    if (!S.menu) { const r = await M.act(() => M.get('/api/bootstrap')); if (!r) return; S.menu = r; }
    const cats = (S.menu.categories || []).filter((c) => c.active);
    const cart = new Map(); let q = '', cat = '', course = 'Main Course', hold = false;
    const body = document.createElement('div');
    body.innerHTML = '<div class="row"><div class="f" style="flex:1"><label>Course</label><select id="course"><option>Starter</option><option selected>Main Course</option><option>Side</option><option>Beverage</option><option>Dessert</option></select></div><label class="chk" style="align-self:end"><input id="hold" type="checkbox"> Hold this course</label></div><input id="sq" placeholder="Search dish or billing code" style="margin-bottom:8px"><div class="tabs" id="cats"></div><div id="list" style="max-height:40vh;overflow:auto"></div><div id="sel" style="margin-top:10px"></div><div class="f" style="margin-top:8px"><label>Kitchen note</label><input id="note" placeholder="Less spicy, no onion…"></div>';
    const draw = () => {
      body.querySelector('#cats').innerHTML = '<button class="tab ' + (!cat ? 'on' : '') + '" data-cat="">All</button>' + cats.map((c) => '<button class="tab ' + (cat === c.id ? 'on' : '') + '" data-cat="' + esc(c.id) + '">' + esc(c.title) + '</button>').join('');
      const ql = q.toLowerCase();
      const ds = (S.menu.dishes || []).filter((d) => d.available && cats.some((c) => c.id === d.categoryId) && (!ql || (d.name + ' ' + d.code + ' ' + d.uniqueCode).toLowerCase().includes(ql)) && (!cat || d.categoryId === cat));
      body.querySelector('#list').innerHTML = ds.map((d) => {
        const c = cats.find((x) => x.id === d.categoryId), v = c.variants || [];
        return '<div class="picker-row"><span><b>' + esc(d.name) + '</b><span class="mono mute"> ' + esc(d.code) + '</span></span>' +
          d.prices.map((p, i) => p == null ? '' : '<button class="btn sm o" data-add="' + d.id + '" data-vi="' + i + '">' + (v.length > 1 ? esc(v[i]) + ' ' : '') + money(p) + ' +</button>').join('') + '</div>';
      }).join('') || M.empty('No dishes found');
      body.querySelector('#sel').innerHTML = [...cart.values()].map((l) => '<div class="picker-selected"><span>' + esc(l.name) + '</span><button class="btn sm o" data-dec="' + l.key + '">−</button><b>' + l.qty + '</b><button class="btn sm o" data-inc="' + l.key + '">+</button></div>').join('');
    };
    body.querySelector('#sq').oninput = (e) => { q = e.target.value; draw(); };
    body.onclick = (e) => {
      const c = e.target.closest('[data-cat]'), a = e.target.closest('[data-add]'), inc = e.target.closest('[data-inc]'), dec = e.target.closest('[data-dec]');
      if (c) { cat = c.dataset.cat; draw(); }
      if (a) {
        const d = S.menu.dishes.find((x) => x.id === a.dataset.add), i = Number(a.dataset.vi);
        const cat = cats.find((x) => x.id === d.categoryId), key = d.id + '|' + i;
        const l = cart.get(key) || { key, name: d.name + ' ' + ((cat.variants || [])[i] || ''), dishId: d.id, vi: i, qty: 0 };
        l.qty++; cart.set(key, l); draw();
      }
      if (inc) { cart.get(inc.dataset.inc).qty++; draw(); }
      if (dec) { const l = cart.get(dec.dataset.dec); l.qty--; if (l.qty < 1) cart.delete(dec.dataset.dec); draw(); }
    };
    body.querySelector('#course').onchange = (e) => { course = e.target.value; };
    body.querySelector('#hold').onchange = (e) => { hold = e.target.checked; };
    draw();

    const dlg = M.dialog({
      title: 'Add order · ' + t.name,
      body,
      actions: [
        { label: 'Cancel', cls: 'o', onclick: (c) => c() },
        { label: 'Send', onclick: async (c, d) => {
          if (!cart.size) return M.toast('Add at least one dish.', 'err');
          const r = await M.act(() => M.post('/api/pos/tables/' + t.id + '/manual-order', {
            items: [...cart.values()].map((l) => ({ dishId: l.dishId, variant: l.vi, qty: l.qty })),
            course, hold, note: d.querySelector('#note').value
          }), hold ? 'Order held' : 'KOT sent');
          if (r) { c(); parent.close(); load(); }
        }}
      ]
    });
    return dlg;
  }

  async function showQR(id) {
    const r = await M.act(() => M.get('/api/pos/tables/' + id + '/qr')); if (!r) return;
    const w = window.open('', '_blank', 'width=480,height=720');
    if (!w) return M.toast('Pop-ups are blocked. Allow pop-ups to print the table QR.', 'err');
    w.document.write('<!doctype html><html><head><title>' + esc(r.table.name) + ' · Mishhh</title><meta name="viewport" content="width=device-width,initial-scale=1"><style>body{font-family:system-ui;text-align:center;padding:28px;color:#17231b;background:#f4f5f1}img{width:300px;max-width:80vw}h1{font:400 38px Georgia;margin:0 0 6px}.url{word-break:break-all;color:#66746b;font-size:12px}button{margin-top:18px;padding:12px 22px;font-size:16px}</style></head><body><h1>Mishhh</h1><h2>' + esc(r.table.name) + '</h2><p>Scan to order from your table</p><img src="' + esc(r.qrUrl) + '"><p class="url">' + esc(r.tableUrl) + '</p><button onclick="print()">Print table card</button></body></html>');
    w.document.close();
  }

  M.live(['tables','order','requests','pos','kitchen'], load);
  setInterval(() => { if (S.loaded) load(); }, 15000);
  load();
})();