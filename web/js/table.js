(function(){
  const $=function(s,r){return (r||document).querySelector(s);};
  const esc=function(v){return String(v==null?'':v).replace(/[&<>"']/g,function(c){return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c];});};
  const money=function(n){return '₹'+Number(n||0).toLocaleString('en-IN',{maximumFractionDigits:2});};
  const id=decodeURIComponent(location.pathname.split('/').filter(Boolean).pop()||'');
  const S={table:null,token:null,menu:null,cats:[],cart:new Map(),cat:'',q:'',requests:[],loaded:false};

  function parseMD(md){
    const cats=[];let cur=null;
    String(md||'').split(/\r?\n/).forEach(function(line){
      if(!line.trim())return;
      if(line[0]==='#'){const p=line.slice(1).split('|');cur={group:p[0],title:p[1]||'',note:p[2]||'',variants:(p[2]&&p[2].indexOf('·')>-1?p[2].split('·').map(function(x){return x.trim();}):[]),items:[]};cats.push(cur);}
      else if(cur){const p=line.split('|');cur.items.push({name:p[0],prices:(p[1]||'').split('/').map(function(x){return x==='–'?null:Number(x);}),flags:p[2]||'',id:p[3]});}
    });return cats;
  }

  async function api(url,opts){
    const r=await fetch(url,Object.assign({credentials:'same-origin'},opts||{}));
    let j=null;try{j=await r.json();}catch(_){}
    if(!r.ok||!j||j.ok===false)throw new Error((j&&j.error)||('Request failed ('+r.status+')'));
    return j;
  }

  async function load(){
    try{
      const [t,m]=await Promise.all([api('/api/public/tables/'+encodeURIComponent(id)),api('/api/public/menu')]);
      S.table=t.table;S.token=t.customerToken;S.menu=parseMD(m.md);S.cats=S.menu;S.loaded=true;
      $('#tableLabel').textContent=S.table.name+(S.table.area?' · '+S.table.area:'');
      $('#billBtn').style.display=S.table&&S.active?'block':'none';
      if(S.token) await loadRequests();
      draw();
    }catch(e){$('#app').innerHTML='<div class="card"><h2>Table unavailable</h2><p>'+esc(e.message)+'</p><button class="add" onclick="location.reload()">Refresh</button></div>';S.loaded=true;}
  }

  async function loadRequests(){
    if(!S.token)return;
    try{const r=await api('/api/public/tables/'+encodeURIComponent(id)+'/requests?token='+encodeURIComponent(S.token));S.requests=r.requests||[];}catch(e){}
  }

  function cartCount(){let n=0;S.cart.forEach(function(x){n+=x.qty;});return n;}

  function draw(){
    if(!S.loaded)return;
    if(!S.table||!S.table.name)return;
    if(!S.token){
      $('#app').innerHTML='<div class="banner"><b>Welcome to Mishhh.</b><br>Your waiter has not opened this table yet. Please ask the waiter to open the table session.</div><div class="card"><h2>'+esc(S.table.name)+'</h2><p class="muted">This QR belongs to this table. Once the table is opened, the live menu and ordering controls will appear here.</p></div>';
      $('#cartBar').style.display='none';return;
    }
    const all=S.cats.flatMap(function(c){return c.items.map(function(i){return Object.assign({},i,{cat:c});});});
    const q=S.q.toLowerCase();
    const list=all.filter(function(d){return (!S.cat||d.cat.title===S.cat)&&(!q||((d.name+' '+d.cat.title).toLowerCase().includes(q)));});
    const cats=S.cats.map(function(c){return '<button class="'+(S.cat===c.title?'on':'')+'" data-cat="'+esc(c.title)+'">'+esc(c.title)+'</button>';}).join('');
    $('#app').innerHTML='<div class="banner"><b>'+esc(S.table.name)+'</b> · Table ordering is request-based. A waiter confirms every request before the kitchen receives it.</div>' +
      '<input id="search" placeholder="Search menu…" value="'+esc(S.q)+'" style="width:100%;min-height:44px;border:1px solid var(--line);border-radius:10px;padding:0 12px;margin-bottom:8px">' +
      '<div class="cat"><button class="'+(!S.cat?'on':'')+'" data-cat="">All</button>'+cats+'</div>' +
      '<div class="grid">'+(list.length?list.map(dish).join(''):'<div class="empty" style="grid-column:1/-1">No dishes found.</div>')+'</div>' +
      '<div class="status"><h3>Recent requests</h3>'+(S.requests.length?S.requests.slice().reverse().map(requestLine).join(''):'<div class="empty card">Your requests will appear here.</div>')+'</div>';
    $('#search').oninput=function(e){S.q=e.target.value;draw();};
    $('#app').onclick=function(e){
      const c=e.target.closest('[data-cat]'),a=e.target.closest('[data-add]'),inc=e.target.closest('[data-inc]'),dec=e.target.closest('[data-dec]'),cart=e.target.closest('[data-cart]');
      if(c){S.cat=c.dataset.cat;draw();}
      if(a){add(a.dataset.add,Number(a.dataset.vi));}
      if(inc){const l=S.cart.get(inc.dataset.inc);if(l){l.qty=Math.min(99,l.qty+1);drawCart();}}
      if(dec){const l=S.cart.get(dec.dataset.dec);if(l){l.qty--;if(l.qty<1)S.cart.delete(dec.dataset.dec);drawCart();}}
      if(cart)openCart();
    };
    drawCart();
  }

  function dish(d){
    const v=d.cat.variants||[];
    const buttons=d.prices.map(function(p,i){if(p==null)return '';const key=d.id+'|'+i,l=S.cart.get(key);return '<div class="row" style="display:flex;align-items:center;gap:5px;margin-top:5px"><button class="add" data-add="'+esc(d.id)+'" data-vi="'+i+'" style="flex:1">'+(v.length>1?esc(v[i])+' ':'')+money(p)+(l?' · '+l.qty:'')+'</button></div>';}).join('');
    return '<div class="card dish"><b>'+esc(d.name)+'</b><div class="muted">'+esc(d.cat.title)+'</div><div class="price">'+buttons+'</div></div>';
  }

  function add(did,vi){
    const d=S.cats.flatMap(function(c){return c.items;}).find(function(x){return x.id===did;});if(!d)return;
    const key=did+'|'+vi,l=S.cart.get(key)||{key:key,id:did,name:d.name,vi:vi,price:d.prices[vi],qty:0};l.qty=Math.min(99,l.qty+1);S.cart.set(key,l);drawCart();
  }

  function drawCart(){
    const n=cartCount();$('#cartBar').style.display=n?'block':'none';$('#cartCount').textContent=n;
  }

  function openCart(){
    if(!cartCount())return;
    const body=document.createElement('div');
    let course='Main Course',hold=false;
    function render(){
      body.innerHTML='<div class="f"><label>Course</label><select id="course"><option>Starter</option><option selected>Main Course</option><option>Side</option><option>Beverage</option><option>Dessert</option></select></div>' +
        '<label style="display:flex;gap:8px;align-items:center;margin-bottom:12px"><input id="hold" type="checkbox" style="width:18px;height:18px"> Ask waiter to hold this course</label>' +
        [...S.cart.values()].map(function(l){return '<div class="row" style="display:flex;align-items:center;gap:7px;border-bottom:1px solid var(--line);padding:8px 0"><div style="flex:1"><b>'+esc(l.name)+'</b><div class="muted">'+money(l.price)+' × '+l.qty+'</div></div><button class="qty" data-dec="'+l.key+'">−</button><b>'+l.qty+'</b><button class="qty" data-inc="'+l.key+'">+</button></div>';}).join('') +
        '<div class="f" style="margin-top:12px"><label>Your name (optional)</label><input id="cust" placeholder="Asha"></div><div class="f"><label>Note for waiter/kitchen</label><input id="note" placeholder="Less spicy, no onion…"></div>';
      body.querySelector('#course').value=course;body.querySelector('#hold').checked=hold;
      body.onclick=function(e){
        const inc=e.target.closest('[data-inc]'),dec=e.target.closest('[data-dec]');
        if(inc){const l=S.cart.get(inc.dataset.inc);if(l){l.qty++;render();}}
        if(dec){const l=S.cart.get(dec.dataset.dec);if(l){l.qty--;if(l.qty<1)S.cart.delete(dec.dataset.dec);render();}}
      };
      body.querySelector('#course').onchange=function(e){course=e.target.value;};
      body.querySelector('#hold').onchange=function(e){hold=e.target.checked;};
    }
    render();
    const dlg=document.createElement('dialog');dlg.innerHTML='<div class="dh"><h3>Your table order</h3><button id="x" style="border:0;background:none;font-size:24px">×</button></div><div class="db"></div><div class="da"><button class="btn o" id="cancel">Cancel</button><button class="btn" id="send">Send request</button></div>';dlg.querySelector('.db').appendChild(body);document.body.appendChild(dlg);dlg.showModal();
    const close=function(){dlg.close();dlg.remove();};
    dlg.querySelector('#x').onclick=close;dlg.querySelector('#cancel').onclick=close;
    dlg.querySelector('#send').onclick=async function(){
      if(!cartCount())return;
      const btn=this;btn.disabled=true;
      try{
        const key=crypto.randomUUID();
        const r=await api('/api/public/tables/'+encodeURIComponent(id)+'/order-requests',{method:'POST',headers:{'Content-Type':'application/json','Idempotency-Key':key},body:JSON.stringify({customerToken:S.token,customerName:body.querySelector('#cust').value.trim(),note:body.querySelector('#note').value.trim(),course:course,hold:hold,idempotencyKey:key,items:[...S.cart.values()].map(function(l){return {dishId:l.id,variant:l.vi,qty:l.qty};})})});
        S.cart.clear();await loadRequests();close();draw();alert('Request '+r.request.no+' sent to your waiter.');
      }catch(e){alert(e.message);}finally{btn.disabled=false;}
    };
  }

  function requestLine(r){
    const status=r.orderStatus||r.status;let text=r.status==='PENDING'?'Waiting for waiter confirmation':r.status==='REJECTED'?'Rejected · '+(r.reason||''):(r.kotNo||r.orderNo||'Confirmed');
    return '<div class="row" style="display:flex;justify-content:space-between;gap:8px;align-items:center;padding:9px 0;border-bottom:1px solid var(--line)"><div><b>'+esc(r.course)+'</b><div class="muted">'+esc(text)+' · '+Mago(r.createdAt)+'</div></div><span class="pill">'+esc(status)+'</span></div>';
  }
  function Mago(iso){const m=Math.max(0,Math.floor((Date.now()-new Date(iso))/60000));return m<1?'just now':m+' min';}

  $('#billBtn').onclick=async function(){
    try{await api('/api/public/tables/'+encodeURIComponent(id)+'/bill-request',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({customerToken:S.token})});alert('Bill requested. Your waiter has been notified.');}
    catch(e){alert(e.message);}
  };

  load();
  setInterval(async function(){if(!S.token)return;await loadRequests();draw();},6000);
})();