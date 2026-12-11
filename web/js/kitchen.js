(async function () {
  const { $, $$, esc } = M;
  await M.boot('kitchen');
  const COLS = [['NEW', 'New', 'Accept', 'ACCEPTED'], ['ACCEPTED', 'Accepted', 'Start preparing', 'PREPARING'], ['PREPARING', 'Preparing', 'Mark ready', 'READY'], ['READY', 'Ready', 'Complete', 'COMPLETED']];
  const st = { orders: [], type: '', done: false, sound: false, seen: null, err: null, loaded: false };
  const app = $('#app');
  app.innerHTML = `<div class="bar"><h2>Kitchen</h2><div class="tabs" id="ft" style="margin:0"></div><button class="btn o sm" id="snd" type="button">🔇 Sound off</button><button class="btn o sm" id="stk" type="button">Stock</button><label class="chk"><input type="checkbox" id="dn"> Show completed</label></div><div id="err"></div><div id="board"></div>`;
  const ft = [['', 'All'], ['dine-in', 'Dine-in'], ['takeaway', 'Takeaway'], ['delivery', 'Delivery']];
  $('#ft').innerHTML = ft.map((f) => `<button class="tab" data-t="${f[0]}" type="button">${f[1]}</button>`).join('');
  $('#ft').onclick = (e) => { const b = e.target.closest('.tab'); if (b) { st.type = b.dataset.t; draw(); } };
  $('#dn').onchange = (e) => { st.done = e.target.checked; draw(); };
  let ctx = null;
  const beep = () => { if (!st.sound) return; try { const o = ctx.createOscillator(), g = ctx.createGain(); o.connect(g); g.connect(ctx.destination); o.frequency.value = 880; g.gain.setValueAtTime(.25, ctx.currentTime); g.gain.exponentialRampToValueAtTime(.001, ctx.currentTime + .6); o.start(); o.stop(ctx.currentTime + .6); setTimeout(() => { const o2 = ctx.createOscillator(); o2.connect(g); o2.frequency.value = 1100; o2.start(); o2.stop(ctx.currentTime + .3); }, 250); } catch (_) {} };
  $('#snd').onclick = () => { st.sound = !st.sound; if (st.sound) { ctx = ctx || new (window.AudioContext || window.webkitAudioContext)(); ctx.resume(); beep(); } $('#snd').textContent = st.sound ? '🔔 Sound on' : '🔇 Sound off'; };

  async function load() {
    try {
      const r = await M.get('/api/pos/kots'); st.orders = Array.isArray(r.kots) ? r.kots : []; st.err = null;
      const news = new Set(st.orders.filter((o) => o.status === 'NEW').map((o) => o.id));
      if (st.seen && [...news].some((id) => !st.seen.has(id))) { beep(); document.title = '● New order · Mishhh'; setTimeout(() => (document.title = 'Kitchen · Mishhh'), 4000); }
      st.seen = news; st.loaded = true;
    } catch (e) { st.err = e.message; }
    draw();
  }
  function card(o, col) {
    const mins = Math.floor((Date.now() - new Date(o.createdAt)) / 60000), late = o.status !== 'READY' && o.status !== 'COMPLETED' ? (mins >= 25 ? 'err' : mins >= 15 ? 'warn' : '') : '';
    const who = o.type === 'dine-in' ? (o.tableName || 'Dine-in') : ((o.customer && o.customer.name) || M.TYPE[o.type] || o.type || 'Order');
    const mgr = ['owner', 'admin'].includes(M.user.role), prev = COLS[COLS.findIndex((c) => c[0] === o.status) - 1];
    return `<div class="card" data-id="${o.id}" style="padding:12px;margin:0 0 10px;${late === 'err' ? 'border-color:var(--err)' : late === 'warn' ? 'border-color:var(--warn)' : ''}">
      <div class="row" style="justify-content:space-between;gap:6px;flex-wrap:nowrap"><b style="font-size:17px">${esc(o.kotNo || o.no)} · ${esc(who)}</b><span class="nowrap ${late === 'err' ? 'err' : 'mute'} sm" style="flex:none;min-width:0">${mins}m</span></div>
      <div class="sm mute" style="margin-bottom:6px"><span class="badge">${M.TYPE[o.type]}</span> ${o.course ? '<span class="badge">' + esc(o.course) + '</span> ' : ''} ${o.time ? '· for ' + esc(o.time) : ''}</div>
      ${M.lines(o.items)}${o.note ? `<div class="sm" style="margin-top:6px;padding:6px 8px;background:#fff1d6;border-radius:6px">📝 ${esc(o.note)}</div>` : ''}
      ${o.type === 'delivery' ? `<div class="sm mute" style="margin-top:6px">📍 ${esc(o.customer.address)} · ${esc(o.customer.phone)}</div>` : ''}
      <div class="row" style="margin-top:10px;gap:6px">${col[3] ? `<button class="btn sm ${col[0] === 'READY' ? 'ok' : ''}" data-a="next" style="flex:2">${col[2]}</button>` : ''}
      ${o.status === 'COMPLETED' ? '' : `<button class="btn sm danger" data-a="cancel" style="flex:1;min-width:70px">Cancel</button>`}${mgr && prev && o.status !== 'COMPLETED' ? `<button class="btn sm o" data-a="back" title="Move back" style="flex:0 0 40px;min-width:40px">↩</button>` : ''}</div></div>`;
  }
  function draw() {
    $$('#ft .tab').forEach((b) => b.classList.toggle('on', b.dataset.t === st.type));
    $('#err').innerHTML = st.err ? `<div class="errbox">${esc(st.err)} <button class="btn sm o" onclick="location.reload()">Retry</button></div>` : '';
    if (!st.loaded) { $('#board').innerHTML = M.loading('Loading orders…'); return; }
    const list = st.orders.filter((o) => !st.type || o.type === st.type);
    const cols = COLS.concat(st.done ? [['COMPLETED', 'Completed', null, null]] : []);
    $('#board').innerHTML = `<div class="kb" style="display:grid;gap:12px;grid-template-columns:repeat(${cols.length},minmax(250px,1fr));overflow-x:auto;scroll-snap-type:x mandatory;padding-bottom:8px">` + cols.map((c) => {
      const items = list.filter((o) => o.status === c[0]).sort((a, b) => a.createdAt.localeCompare(b.createdAt));
      return `<section style="scroll-snap-align:start;min-width:250px"><div class="row" style="justify-content:space-between;margin-bottom:8px;flex-wrap:nowrap"><b>${c[1]}</b><span class="badge b-${c[0]}">${items.length}</span></div>${items.map((o) => card(o, c)).join('') || '<div class="empty sm" style="padding:22px 8px;border:1px dashed var(--line);border-radius:10px">Nothing here</div>'}</section>`;
    }).join('') + '</div>';
    if (!st.orders.some((o) => o.status !== 'COMPLETED') && !st.err) $('#board').insertAdjacentHTML('afterbegin', '<p class="mute sm">No live KOTs. Confirmed table and counter orders appear here automatically.</p>');
  }
  $('#board').onclick = async (e) => {
    const b = e.target.closest('[data-a]'); if (!b) return;
    const o = st.orders.find((x) => x.id === b.closest('[data-id]').dataset.id); if (!o) return;
    const col = COLS.find((c) => c[0] === o.status), i = COLS.indexOf(col);
    b.disabled = true;
    if (b.dataset.a === 'next') await M.act(() => M.patch('/api/pos/kots/' + o.id + '/status', { status: col[3] }));
    if (b.dataset.a === 'back') await M.act(() => M.patch('/api/pos/kots/' + o.id + '/status', { status: COLS[i - 1][0] }));
    if (b.dataset.a === 'cancel') { const why = o.status === 'NEW' ? '' : await M.prompt('Reason for cancelling ' + o.no + '?', 'e.g. out of stock'); if (why !== null) { if (o.status === 'NEW' && !(await M.confirm('Cancel order ' + o.no + '?', 'Cancel order', 'danger'))) { b.disabled = false; return; } await M.act(() => M.post('/api/orders/' + o.id + '/cancel', { reason: why })); } }
    load();
  };
  $('#stk').onclick = async () => {
    let data; try { data = await M.get('/api/bootstrap'); } catch (e) { return M.toast(e.message, 'err'); }
    const dlg = M.dialog({ title: 'Stock: mark dishes unavailable', body: '<input id="sq" placeholder="Search dish or code" style="margin-bottom:10px"><div id="sl"></div>' });
    const draw2 = () => {
      const q = $('#sq', dlg.body).value.toLowerCase();
      $('#sl', dlg.body).innerHTML = data.categories.map((c) => {
        const ds = data.dishes.filter((d) => d.categoryId === c.id && (!q || (d.name + ' ' + d.code).toLowerCase().includes(q)));
        return ds.length ? `<h3 style="margin:12px 0 4px;font-size:16px">${esc(c.title)}</h3>` + ds.map((d) => `<div class="row" style="justify-content:space-between;align-items:center;flex-wrap:nowrap;padding:6px 0;border-bottom:1px solid var(--line)"><span>${esc(d.name)} <span class="mute mono">${esc(d.code)}</span></span><label class="sw"><input type="checkbox" data-d="${d.id}" ${d.available ? 'checked' : ''}><i></i></label></div>`).join('') : '';
      }).join('') || M.empty('No match');
    };
    draw2(); $('#sq', dlg.body).oninput = draw2;
    dlg.body.onchange = async (e) => { const d = e.target.dataset.d; if (!d) return; const on = e.target.checked; const r = await M.act(() => M.patch('/api/dishes/' + d + '/availability', { available: on }), on ? 'Available again' : 'Marked unavailable'); if (!r) e.target.checked = !on; };
  };
  M.live(['order', 'kitchen', 'pos'], load); setInterval(load, 30000); setInterval(draw, 30000);
  load();
})();
