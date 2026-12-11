(async function () {
  const { $, $$, esc, money } = M;
  await M.boot('waiter');
  const app = $('#app');
  const S = { tables: [], requests: [], kots: [], menu: null, loaded: false, err: null, q: '', cat: '' };

  app.innerHTML = '<div class="bar"><div><h1>Dine-in POS</h1><div class="mute sm">Table service · QR requests · courses · KOT flow</div></div><div class="grow"></div><button class="btn o" id="rf">Refresh</button></div><div id="err"></div><div id="stats" class="grid g4"></div><div class="grid" style="grid-template-columns:minmax(0,1.6fr) minmax(320px,.8fr);align-items:start"><section class="card"><div class="bar" style="margin-bottom:8px"><h2 style="font-size:20px">Floor</h2><div class="grow"></div><div class="tabs" id="tf" style="margin:0"></div></div><div id="floor"></div></section><aside class="card"><div class="bar" style="margin-bottom:8px"><h2 style="font-size:20px">Order requests</h2><span class="badge" id="rqcount">0</span></div><div id="requests"></div></aside></div>';

  $('#rf').onclick = load;
  const filters = [['','All'],['AVAILABLE','Available'],['DINING','Dining'],['NEW REQUEST','New requests'],['BILL REQUESTED','Bill requested']];
  $('#tf').innerHTML = filters.map(function (x) { return '<button class="tab" data-f="' + esc(x[0]) + '">' + esc(x[1]) + '</button>'; }).join('');
  let filter = '';
  $('#tf').onclick = function (e) { const b = e.target.closest('[data-f]'); if (b) { filter = b.dataset.f; draw(); } };

  async function load() {
    try {
      const r = await M.get('/api/pos/board');
      S.tables = r.tables || []; S.requests = r.requests || []; S.kots = r.kots || []; S.loaded = true; S.err = null;
    } catch (e) { S.err = e.message; }
    draw();
  }

  function stat(label, value, sub) {
    return '<div class="stat"><span>' + esc(label) + '</span><b>' + esc(value) + '</b><i>' + esc(sub || '') + '</i></div>';
  }

  function draw() {
    $('#err').innerHTML = S.err ? '<div class="errbox">' + esc(S.err) + ' <button class="btn sm o" onclick="location.reload()">Retry</button></div>' : '';
    if (!S.loaded) { $('#floor').innerHTML = M.loading('Loading floor…'); return; }
    const available = S.tables.filter(function(t){return t.status === 'AVAILABLE';}).length;
    const active = S.tables.length - available;
    const ready = S.kots.filter(function(k){return k.status === 'READY';}).length;
    $('#stats').innerHTML = stat('Tables', S.tables.length, available + ' available') +
      stat('Active tables', active, S.tables.filter(function(t){return t.status === 'DINING';}).length + ' dining') +
      stat('New requests', S.requests.length, 'waiting for confirmation') +
      stat('Kitchen ready', ready, 'tickets ready to serve');
    drawFloor(); drawRequests();
  }

  function tableCard(t) {
    const colors = {
      'AVAILABLE':'var(--sage)',
      'DINING':'#fff',
      'NEW REQUEST':'#fff1d6',
      'BILL REQUESTED':'#fde8ef',
      'LEGACY ORDER':'#fff'
    };
    return '<button class="card" data-table="' + esc(t.id) + '" style="text-align:left;cursor:pointer;padding:14px;margin:0;background:' + (colors[t.status] || '#fff') + ';border-width:2px;border-color:' + (t.status === 'AVAILABLE' ? 'var(--line)' : (t.status === 'BILL REQUESTED' ? 'var(--ac)' : 'var(--ink)')) + '">' +
      '<div class="row" style="align-items:center;justify-content:space-between;flex-wrap:nowrap"><b style="font:400 28px var(--d)">' + esc(t.name) + '</b><span class="badge">' + esc(t.status) + '</span></div>' +
      '<div class="sm mute">' + esc(t.area || 'Dining') + ' · ' + t.seats + ' seats' + (t.guests ? ' · ' + t.guests + ' guests' : '') + '</div>' +
      (t.sessionNo ? '<div class="mono sm" style="margin-top:7px">' + esc(t.sessionNo) + '</div>' : '') +
      (t.orderCount ? '<div style="margin-top:8px"><b>' + money(t.amount) + '</b> <span class="mute sm">· ' + t.orderCount + ' rounds · ' + (t.readyCount || 0) + ' ready</span></div>' : '<div class="sm mute" style="margin-top:8px">' + (t.status === 'AVAILABLE' ? 'Tap to open the table' : 'No unbilled items yet') + '</div>') +
      '</button>';
  }

  function drawFloor() {
    $$('#tf .tab').forEach(function(b){b.classList.toggle('on', b.dataset.f === filter);});
    const list = S.tables.filter(function(t){return !filter || t.status === filter;});
    $('#floor').innerHTML = list.length ? '<div style="display:grid;gap:12px;grid-template-columns:repeat(auto-fill,minmax(190px,1fr))">' + list.map(tableCard).join('') + '</div>' : M.empty('No tables', 'There are no tables matching this filter.');
  }

  function requestCard(r) {
    return '<div class="card" style="padding:12px;margin:0 0 10px;border-left:4px solid var(--ac)">' +
      '<div class="row" style="justify-content:space-between;align-items:center;flex-wrap:nowrap"><div><b>' + esc(r.no) + '</b> <span class="badge">' + esc(r.tableName) + '</span></div><span class="sm mute">' + M.ago(r.createdAt) + '</span></div>' +
      '<div class="sm" style="margin:7px 0"><b>' + esc(r.course) + '</b>' + (r.customerName ? ' · ' + esc(r.customerName) : '') + (r.hold ? ' · <span class="badge">HOLD</span>' : '') + '</div>' +
      M.lines(r.items) +
      (r.note ? '<div class="sm" style="margin-top:7px;padding:7px 9px;background:#fff1d6;border-radius:7px">📝 ' + esc(r.note) + '</div>' : '') +
      '<div class="row" style="margin-top:10px;gap:6px"><button class="btn sm ac" data-rq="' + r.id + '" data-action="confirm" style="flex:1">Confirm</button><button class="btn sm o" data-rq="' + r.id + '" data-action="hold" style="flex:1">Confirm + Hold</button><button class="btn sm danger" data-rq="' + r.id + '" data-action="reject" style="flex:0 0 84px">Reject</button></div>' +
      '</div>';
  }

  function drawRequests() {
    $('#rqcount').textContent = S.requests.length;
    $('#requests').innerHTML = S.requests.length ? S.requests.map(requestCard).join('') : M.empty('No pending requests', 'Customer QR requests will appear here instantly.');
  }

  $('#floor').onclick = async function(e) {
    const b = e.target.closest('[data-table]'); if (!b) return;
    await openTable(b.dataset.table);
  };

  $('#requests').onclick = async function(e) {
    const b = e.target.closest('[data-rq]'); if (!b) return;
    const id = b.dataset.rq, action = b.dataset.action;
    b.disabled = true;
    if (action === 'confirm' || action === 'hold') {
      await M.act(function(){ return M.post('/api/pos/requests/' + id + '/confirm', { hold: action === 'hold' }); }, action === 'hold' ? 'Request confirmed and held' : 'Request confirmed · KOT sent');
    } else if (action === 'reject') {
      const why = await M.prompt('Reason for rejecting this request', 'Optional reason');
      if (why !== null) await M.act(function(){ return M.post('/api/pos/requests/' + id + '/reject', { reason: why }); }, 'Request rejected');
    }
    load();
  };

  async function openTable(id) {
    const t = S.tables.find(function(x){return x.id === id;}); if (!t) return;
    if (!t.sessionId) {
      const dlg = M.dialog({
        title: 'Open ' + t.name,
        body: '<p class="mute">Start a new dining session. The table QR will become active immediately.</p><div class="f"><label>Guests</label><input id="gu" type="number" min="1" max="' + t.seats + '" value="' + Math.max(1, Math.min(t.seats, 2)) + '"></div><div class="banner">Customers can submit QR requests only after the session is opened. Every request still needs waiter confirmation.</div>',
        actions: [
          { label: 'Cancel', cls: 'o', onclick: function(c){c();} },
          { label: 'Open table', onclick: async function(c,d){ const n=Math.max(1,Math.min(t.seats,Math.floor(Number(d.querySelector('#gu').value)||1))); const r=await M.act(function(){return M.post('/api/pos/sessions',{tableId:t.id,guests:n});},'Table opened'); if(r){c(); load();} } }
        ]
      });
      return;
    }
    const r = await M.act(function(){return M.get('/api/pos/sessions/' + t.sessionId);}); if (!r) return;
    sessionDialog(t,r);
  }

  function sessionDialog(t,r) {
    const s=r.session, orders=r.orders||[];
    const body = document.createElement('div');
    body.innerHTML = '<div class="grid g2">' +
      '<div class="card" style="padding:12px"><div class="mute sm">SESSION</div><b class="mono">' + esc(s.no) + '</b><div class="sm mute" style="margin-top:6px">' + s.guests + ' guests · opened ' + M.ago(s.openedAt) + '</div></div>' +
      '<div class="card" style="padding:12px"><div class="mute sm">STATUS</div><b>' + esc(s.status) + '</b><div class="sm mute" style="margin-top:6px">' + orders.filter(function(o){return !o.billId && o.status !== 'CANCELLED';}).length + ' open rounds</div></div></div>' +
      '<div class="bar" style="margin-top:14px"><h3>Rounds</h3><div class="grow"></div><button class="btn sm" id="add">+ Add waiter order</button><button class="btn sm o" id="qr">QR</button></div>' +
      '<div id="ords">' + (orders.length ? orders.slice().reverse().map(function(o){
        return '<div class="card" style="padding:11px;margin:0 0 8px"><div class="row" style="justify-content:space-between;align-items:center;flex-wrap:nowrap"><div><b>' + esc(o.kotNo || o.no) + '</b> <span class="badge">' + esc(o.course || 'Order') + '</span></div><span class="badge b-' + esc(o.status) + '">' + esc(o.status) + '</span></div>' +
          M.lines(o.items) + (o.note ? '<div class="sm mute" style="margin-top:6px">📝 ' + esc(o.note) + '</div>' : '') +
          (o.status === 'HOLD' ? '<button class="btn sm ac" data-fire="' + o.id + '" style="margin-top:7px">Fire course</button>' : '') + '</div>';
      }).join('') : M.empty('No orders yet','The customer can now scan the table QR.')) + '</div>' +
      '<div class="row" style="margin-top:12px"><button class="btn o" id="bill">Request bill</button><button class="btn o" id="close">Close session</button></div>' +
      '<div class="sm mute" style="margin-top:8px">The billing station closes the session automatically after all session orders are paid.</div>';

    const dlg=M.dialog({title:t.name + ' · ' + s.no, body:body, actions:[{label:'Done',cls:'o',onclick:function(c){c();}}]});
    body.querySelector('#add').onclick=function(){addOrder(t,dlg);};
    body.querySelector('#qr').onclick=function(){showQR(t.id);};
    body.querySelector('#bill').onclick=async function(){await M.act(function(){return M.post('/api/pos/sessions/'+s.id+'/request-bill');},'Bill requested');};
    body.querySelector('#close').onclick=async function(){await M.act(function(){return M.post('/api/pos/sessions/'+s.id+'/close');},'Session closed');};
    body.querySelectorAll('[data-fire]').forEach(function(b){b.onclick=async function(){await M.act(function(){return M.post('/api/pos/orders/'+b.dataset.fire+'/fire');},'Course fired');}});
  }

  async function addOrder(t,parent) {
    if (!S.menu) { const r=await M.act(function(){return M.get('/api/bootstrap');}); if(!r)return; S.menu=r; }
    const cats=S.menu.categories.filter(function(c){return c.active;});
    const cart=new Map(); let q='',cat='',course='Main Course',hold=false;
    const body=document.createElement('div');
    body.innerHTML='<div class="row"><div class="f" style="flex:1"><label>Course</label><select id="course"><option>Starter</option><option selected>Main Course</option><option>Side</option><option>Beverage</option><option>Dessert</option></select></div><label class="chk" style="align-self:end"><input id="hold" type="checkbox"> Hold this course</label></div>' +
      '<input id="sq" placeholder="Search dish or billing code" style="margin-bottom:8px"><div class="tabs" id="cats"></div><div id="list" style="max-height:40vh;overflow:auto"></div><div id="sel" style="margin-top:10px"></div><div class="f" style="margin-top:8px"><label>Kitchen note</label><input id="note" placeholder="Less spicy, no onion…"></div>';
    const draw=function(){
      body.querySelector('#cats').innerHTML='<button class="tab '+(!cat?'on':'')+'" data-cat="">All</button>'+cats.map(function(c){return '<button class="tab '+(cat===c.id?'on':'')+'" data-cat="'+esc(c.id)+'">'+esc(c.title)+'</button>';}).join('');
      const ql=q.toLowerCase();
      const ds=S.menu.dishes.filter(function(d){return d.available&&cats.some(function(c){return c.id===d.categoryId;})&&(!ql||((d.name+' '+d.code+' '+d.uniqueCode).toLowerCase().includes(ql)))&&(!cat||d.categoryId===cat);});
      body.querySelector('#list').innerHTML=ds.map(function(d){
        const c=cats.find(function(x){return x.id===d.categoryId;}); const v=c.variants||[];
        return '<div class="row" style="align-items:center;flex-wrap:nowrap;padding:7px 0;border-bottom:1px solid var(--line)"><span style="flex:1"><b class="sm">'+esc(d.name)+'</b> <span class="mono mute">'+esc(d.code)+'</span></span>'+d.prices.map(function(p,i){return p==null?'':'<button class="btn sm o" data-add="'+d.id+'" data-vi="'+i+'">'+(v.length>1?esc(v[i])+' ':'')+money(p)+' +</button>';}).join('')+'</div>';
      }).join('')||M.empty('No dishes found');
      body.querySelector('#sel').innerHTML=[...cart.values()].map(function(l){return '<div class="row" style="align-items:center;flex-wrap:nowrap;padding:4px 0"><span style="flex:1" class="sm">'+esc(l.name)+'</span><button class="btn sm o" data-dec="'+l.key+'">−</button><b>'+l.qty+'</b><button class="btn sm o" data-inc="'+l.key+'">+</button></div>';}).join('');
    };
    body.querySelector('#sq').oninput=function(e){q=e.target.value;draw();};
    body.onclick=function(e){
      const c=e.target.closest('[data-cat]'), a=e.target.closest('[data-add]'), inc=e.target.closest('[data-inc]'), dec=e.target.closest('[data-dec]');
      if(c){cat=c.dataset.cat;draw();}
      if(a){const d=S.menu.dishes.find(function(x){return x.id===a.dataset.add;}),i=Number(a.dataset.vi),key=d.id+'|'+i,l=cart.get(key)||{key:key,name:d.name+' '+((cats.find(function(x){return x.id===d.categoryId;}).variants||[])[i]||''),dishId:d.id,vi:i,qty:0};l.qty++;cart.set(key,l);draw();}
      if(inc){cart.get(inc.dataset.inc).qty++;draw();}
      if(dec){const l=cart.get(dec.dataset.dec);l.qty--;if(l.qty<1)cart.delete(dec.dataset.dec);draw();}
    };
    body.querySelector('#course').onchange=function(e){course=e.target.value;};
    body.querySelector('#hold').onchange=function(e){hold=e.target.checked;};
    draw();
    const dlg=M.dialog({title:'Add order · '+t.name,body:body,actions:[
      {label:'Cancel',cls:'o',onclick:function(c){c();}},
      {label:'Send',onclick:async function(c,d){if(!cart.size)return M.toast('Add at least one dish.','err');const r=await M.act(function(){return M.post('/api/pos/tables/'+t.id+'/manual-order',{items:[...cart.values()].map(function(l){return {dishId:l.dishId,variant:l.vi,qty:l.qty};}),course:course,hold:hold,note:d.querySelector('#note').value});},hold?'Order held':'KOT sent');if(r){c();parent.close();load();}}}
    ]});
  }

  async function showQR(id) {
    const r=await M.act(function(){return M.get('/api/pos/tables/'+id+'/qr');}); if(!r)return;
    const w=window.open('','_blank','width=480,height=720'); if(!w)return M.toast('Pop-ups are blocked. Allow pop-ups to print the table QR.','err');
    w.document.write('<!doctype html><html><head><title>'+esc(r.table.name)+' · Mishhh</title><meta name="viewport" content="width=device-width,initial-scale=1"><style>body{font-family:system-ui;text-align:center;padding:28px}img{width:300px;max-width:80vw}h1{font-size:32px;margin:0 0 6px}.url{word-break:break-all;color:#555;font-size:12px}button{margin-top:18px;padding:12px 22px;font-size:16px}</style></head><body><h1>Mishhh</h1><h2>'+esc(r.table.name)+'</h2><p>Scan to order from your table</p><img src="'+esc(r.qrUrl)+'"><p class="url">'+esc(r.tableUrl)+'</p><button onclick="print()">Print table card</button><script>window.onload=function(){setTimeout(function(){window.focus();},300)};</script></body></html>');
    w.document.close();
  }

  M.live(['tables','order','requests','pos','kitchen'], load);
  setInterval(function(){if(S.loaded)load();}, 15000);
  load();
})();