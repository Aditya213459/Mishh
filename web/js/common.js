/* Shared helpers for every staff screen. */
(function () {
  const M = window.M = {};
  M.$ = (s, r) => (r || document).querySelector(s);
  M.$$ = (s, r) => [...(r || document).querySelectorAll(s)];
  M.esc = (v) => String(v == null ? '' : v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const nf = new Intl.NumberFormat('en-IN', { minimumFractionDigits: 0, maximumFractionDigits: 2 });
  M.money = (n) => '₹' + nf.format(Number(n) || 0);
  M.money2 = (n) => '₹' + (Number(n) || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  M.today = () => { const d = new Date(); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); };
  M.time = (iso) => new Date(iso).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' });
  M.dt = (iso) => new Date(iso).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
  M.ago = (iso) => { const m = Math.max(0, Math.floor((Date.now() - new Date(iso)) / 60000)); return m < 1 ? 'just now' : m < 60 ? m + ' min' : Math.floor(m / 60) + 'h ' + (m % 60) + 'm'; };
  M.debounce = (fn, ms) => { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; };

  M.toast = (msg, kind) => {
    let box = M.$('#toasts'); if (!box) { box = document.createElement('div'); box.id = 'toasts'; box.setAttribute('role', 'status'); document.body.appendChild(box); }
    const t = document.createElement('div'); t.className = 'toast ' + (kind || ''); t.textContent = msg; box.appendChild(t);
    setTimeout(() => t.remove(), kind === 'err' ? 6000 : 3000);
  };

  M.api = async (method, url, body) => {
    let r;
    try { r = await fetch(url, { method, headers: body ? { 'Content-Type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined, credentials: 'same-origin' }); }
    catch (e) { throw new Error('Cannot reach the server. Check the Wi-Fi / that the server is running.'); }
    let j = null; try { j = await r.json(); } catch (_) {}
    if (r.status === 401 && !url.startsWith('/api/auth/login')) { location.href = '/login?next=' + encodeURIComponent(location.pathname); throw new Error('Please sign in again.'); }
    if (!r.ok || !j || j.ok === false) { const msg = j && j.error && typeof j.error === 'object' ? j.error.message : (j && (j.error || j.message)); const e = new Error(msg || 'Request failed (' + r.status + ')'); e.code = j && j.error && typeof j.error === 'object' ? j.error.code : undefined; e.requestId = j && j.requestId; e.data = j; throw e; }
    return j;
  };
  M.get = (u) => M.api('GET', u); M.post = (u, b) => M.api('POST', u, b || {}); M.put = (u, b) => M.api('PUT', u, b || {}); M.del = (u) => M.api('DELETE', u); M.patch = (u, b) => M.api('PATCH', u, b || {});
  M.act = async (fn, okMsg) => { try { const r = await fn(); if (okMsg) M.toast(okMsg, 'ok'); return r; } catch (e) { M.toast(e.message, 'err'); return null; } };

  /* modal dialog: M.dialog({title, body: html|Node, actions:[{label,cls,onclick(close)}], onclose}) */
  M.dialog = (o) => {
    const d = document.createElement('dialog');
    d.innerHTML = `<div class="dh"><h3>${M.esc(o.title || '')}</h3><button type="button" aria-label="Close">×</button></div><div class="db"></div><div class="da"></div>`;
    const body = d.querySelector('.db'); typeof o.body === 'string' ? body.innerHTML = o.body : body.appendChild(o.body);
    const close = () => { d.close(); d.remove(); o.onclose && o.onclose(); };
    d.querySelector('.dh button').onclick = close; d.addEventListener('cancel', (e) => { e.preventDefault(); close(); });
    const da = d.querySelector('.da');
    (o.actions || []).forEach((a) => { const b = document.createElement('button'); b.type = 'button'; b.className = 'btn ' + (a.cls || ''); b.textContent = a.label; b.onclick = async () => { b.disabled = true; try { await a.onclick(close, d); } finally { b.disabled = false; } }; da.appendChild(b); });
    if (!o.actions || !o.actions.length) da.remove();
    document.body.appendChild(d); d.showModal(); return { el: d, close, body };
  };
  M.confirm = (msg, label, cls) => new Promise((res) => {
    let done = false; const fin = (v) => { if (!done) { done = true; res(v); } };
    M.dialog({ title: 'Please confirm', body: '<p style="margin:0">' + M.esc(msg) + '</p>', onclose: () => fin(false), actions: [{ label: 'Cancel', cls: 'o', onclick: (c) => c() }, { label: label || 'Yes', cls: cls || '', onclick: (c) => { fin(true); c(); } }] });
  });
  M.prompt = (msg, ph) => new Promise((res) => {
    let done = false; const fin = (v) => { if (!done) { done = true; res(v); } };
    const dlg = M.dialog({ title: msg, body: '<input id="pm" placeholder="' + M.esc(ph || '') + '" maxlength="100">', onclose: () => fin(null), actions: [{ label: 'Cancel', cls: 'o', onclick: (c) => c() }, { label: 'OK', onclick: (c, d) => { fin(d.querySelector('#pm').value.trim()); c(); } }] });
    setTimeout(() => dlg.body.querySelector('#pm').focus(), 50);
  });

  /* live updates (SSE) with auto-reconnect and an online indicator */
  /* one shared stream per page; returns an unsubscribe function */
  M.live = (types, fn) => {
    if (!M._es) {
      M._es = new EventSource('/api/events');
      M._es.onopen = () => { const d = M.$('.dot'); d && d.classList.remove('off'); };
      M._es.onerror = () => { const d = M.$('.dot'); d && d.classList.add('off'); };
    }
    const run = M.debounce(fn, 250);
    types.forEach((t) => M._es.addEventListener(t, run));
    return () => types.forEach((t) => M._es.removeEventListener(t, run));
  };

  const NAV = [['admin', '/admin', 'Admin', ['owner', 'admin']], ['waiter', '/waiter', 'Waiter POS', ['owner', 'admin', 'waiter']], ['billing', '/billing', 'Billing', ['owner', 'admin', 'billing']], ['tables', '/tables', 'Tables', ['owner', 'admin', 'billing', 'waiter']], ['kitchen', '/kitchen', 'Kitchen', ['owner', 'admin', 'kitchen', 'waiter']]];
  /* boot(page): checks login, draws top bar, forces first-time password change. Returns the user. */
  M.boot = async (page) => {
    let me;
    try { me = (await M.get('/api/auth/me')).user; } catch (e) { document.body.innerHTML = '<div class="lock"><div class="card"><h2>Cannot reach the server</h2><p class="mute">' + M.esc(e.message) + '</p><button class="btn" onclick="location.reload()">Try again</button></div></div>'; throw e; }
    if (!me) { location.href = '/login?next=' + encodeURIComponent(location.pathname); throw new Error('redirect'); }
    M.user = me;
    const links = NAV.filter((n) => n[3].includes(me.role)).map((n) => `<a href="${n[1]}" class="${n[0] === page ? 'on' : ''}">${n[2]}</a>`).join('');
    document.body.insertAdjacentHTML('afterbegin', `<header class="top"><div class="brand">Mishhh<small>${M.esc(page)}</small></div><nav class="nav">${links}<a href="/" target="_blank" rel="noopener">Website ↗</a></nav><div class="who"><i class="dot" title="Live connection"></i><span>${M.esc(me.name)} · ${M.esc(me.role)}</span><button id="pw" type="button">Password</button><button id="lo" type="button">Sign out</button></div></header>`);
    M.$('#lo').onclick = async () => { await M.post('/api/auth/logout').catch(() => {}); location.href = '/login'; };
    M.$('#pw').onclick = () => M.changePassword(false);
    if (me.mustChange) M.changePassword(true);
    return me;
  };
  M.changePassword = (forced) => {
    M.dialog({
      title: forced ? 'Set a new password to continue' : 'Change password',
      body: `${forced ? '<p class="mute">You are using the starting password. Choose your own before using the system.</p>' : ''}<div class="f"><label>Current password</label><input id="p0" type="password" autocomplete="current-password"></div><div class="f"><label>New password (6+ characters)</label><input id="p1" type="password" autocomplete="new-password"></div><div class="f"><label>Repeat new password</label><input id="p2" type="password" autocomplete="new-password"></div>`,
      onclose: () => { if (forced && M.user.mustChange) setTimeout(() => M.changePassword(true), 0); },
      actions: [{ label: 'Save password', onclick: async (close, d) => {
        const v = (id) => d.querySelector(id).value;
        if (v('#p1') !== v('#p2')) return M.toast('The two new passwords do not match.', 'err');
        const r = await M.act(() => M.post('/api/auth/password', { current: v('#p0'), next: v('#p1') }), 'Password changed');
        if (r) { M.user.mustChange = false; close(); }
      } }]
    });
  };

  /* polished application shell */
  M.navPage = (page) => { const p = document.body; p.dataset.page = page; };

  /* ---------- printable bill (80 mm thermal friendly) ---------- */
  M.billHtml = (b, dup) => {
    const e = M.esc, m = M.money2, sh = b.shop || {};
    const rows = b.items.map((i) => `<tr><td>${e(i.name)}${i.variant ? ' (' + e(i.variant) + ')' : ''}<br><small>${e(i.code)} · ${i.qty} × ${M.money2(i.price)}</small></td><td class="r">${m(i.amount)}</td></tr>`).join('');
    const line = (l, v, bold) => v || bold ? `<tr class="${bold ? 'b' : ''}"><td>${l}</td><td class="r">${v}</td></tr>` : '';
    return `<!doctype html><html><head><meta charset="utf-8"><title>${e(b.no)}</title><style>
@page{margin:4mm;size:80mm auto}body{font:12px/1.35 "Courier New",monospace;width:72mm;margin:0 auto;color:#000}h1{font:700 16px "Courier New",monospace;text-align:center;margin:0}.c{text-align:center}.r{text-align:right}table{width:100%;border-collapse:collapse}td{vertical-align:top;padding:2px 0}small{font-size:10px}hr{border:0;border-top:1px dashed #000;margin:6px 0}.b td{font-weight:700;font-size:14px}.dup{border:1px solid #000;text-align:center;font-weight:700;margin:4px 0;padding:2px}</style></head><body>
<h1>${e(sh.name || 'Mishhh')}</h1><div class="c">${e(sh.address || '')}${sh.phone ? '<br>Ph: ' + e(sh.phone) : ''}${sh.gstin ? '<br>GSTIN: ' + e(sh.gstin) : ''}${sh.fssai ? '<br>FSSAI: ' + e(sh.fssai) : ''}${sh.header ? '<br>' + e(sh.header) : ''}</div>
${dup ? '<div class="dup">DUPLICATE COPY</div>' : ''}${b.status === 'VOID' ? '<div class="dup">VOID</div>' : ''}<hr>
<table><tr><td>Bill: <b>${e(b.no)}</b></td><td class="r">${new Date(b.createdAt).toLocaleDateString('en-IN')}</td></tr><tr><td>${e(b.type)}${b.table ? ' · ' + e(b.table) : ''}</td><td class="r">${M.time(b.createdAt)}</td></tr>${b.customer && b.customer.name ? `<tr><td colspan="2">Customer: ${e(b.customer.name)} ${e(b.customer.phone || '')}</td></tr>` : ''}</table><hr>
<table>${rows}</table><hr><table>
${line('Subtotal', m(b.subtotal))}${line('Discount' + (b.discountType === 'percent' ? ' (' + b.discountValue + '%)' : ''), b.discount ? '-' + m(b.discount) : '')}${line('Service charge', b.serviceCharge ? m(b.serviceCharge) : '')}${b.tax ? line('CGST ' + b.taxPct / 2 + '%', m(b.cgst)) + line('SGST ' + b.taxPct / 2 + '%', m(b.sgst)) : ''}${line('Round off', b.roundOff ? m(b.roundOff) : '')}</table><hr><table>${line('TOTAL', m(b.total), true)}</table><hr>
<table>${line('Paid by', e(String(b.payment.mode).toUpperCase()))}${b.payment.tendered != null ? line('Cash received', m(b.payment.tendered)) + line('Change', m(b.payment.change)) : ''}${b.payment.ref ? line('Ref', e(b.payment.ref)) : ''}</table>
<hr><div class="c">${e(sh.footer || 'Thank you!')}</div></body></html>`;
  };
  M.printBill = async (b) => {
    let dup = (b.printCount || 0) > 0;
    try { const r = await M.post('/api/bills/' + b.id + '/print'); b.printCount = r.bill.printCount; } catch (e) { M.toast('Could not record the print: ' + e.message, 'err'); }
    const f = document.createElement('iframe'); f.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0';
    document.body.appendChild(f); f.srcdoc = M.billHtml(b, dup);
    f.onload = () => { try { f.contentWindow.focus(); f.contentWindow.print(); } catch (e) { M.toast('Printing is not available in this browser.', 'err'); } setTimeout(() => f.remove(), 60000); };
  };

  /* order-line summary used by kitchen + tables */
  M.lines = (items) => (Array.isArray(items) ? items : []).map((i) => `<div class="sm order-line"><b>${Number(i.qty)||0}×</b> ${M.esc(i.name || 'Item')}${i.variant ? ' <span class="mute">(' + M.esc(i.variant) + ')</span>' : ''}${i.note ? ' <i class="mute">– ' + M.esc(i.note) + '</i>' : ''}</div>`).join('');
  M.empty = (title, text) => `<div class="empty"><b>${M.esc(title)}</b>${M.esc(text || '')}</div>`;
  M.loading = (t) => `<div class="load"><span class="spin"></span>${M.esc(t || 'Loading…')}</div>`;
  M.TYPE = { 'dine-in': 'Dine-in', takeaway: 'Takeaway', delivery: 'Delivery' };
})();
