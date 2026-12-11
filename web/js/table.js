(function(){
  const $=(s,r)=> (r||document).querySelector(s);
  const esc=v=>String(v==null?'':v).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const money=n=>'₹'+Number(n||0).toLocaleString('en-IN',{maximumFractionDigits:2});
  const ago=iso=>{const m=Math.max(0,Math.floor((Date.now()-new Date(iso))/60000));return m<1?'just now':m+' min ago';};
  const id=decodeURIComponent(location.pathname.split('/').filter(Boolean).pop()||'');
  const S={table:null,token:null,menu:[],cart:new Map(),cat:'',q:'',requests:[],loaded:false};

  function parseMD(md){
    const cats=[];let cur=null;
    String(md||'').split(/\r?\n/).forEach(line=>{
      if(!line.trim())return;
      if(line[0]==='#'){
        const p=line.slice(1).split('|');
        cur={group:p[0],title:p[1]||'',note:p[2]||'',variants:(p[2]||'').includes('·')?p[2].split('·').map(x=>x.trim()):[],items:[]};
        cats.push(cur);
      }else if(cur){
        const p=line.split('|');cur.items.push({name:p[0],prices:(p[1]||'').split('/').map(x=>x==='–'?null:Number(x)),flags:p[2]||'',id:p[3]});
      }
    });
    return cats;
  }
  async function api(url,opts){
    const r=await fetch(url,Object.assign({credentials:'same-origin',cache:'no-store'},opts||{}));
    let j=null;try{j=await r.json()}catch(_){}
    if(!r.ok||!j||j.ok===false)throw new Error((j&&j.error)||('Request failed ('+r.status+')'));
    return j;
  }
  function findDish(key){return S.menu.flatMap(c=>c.items).find(d=>d.id===key)}
  function cartCount(){let n=0;S.cart.forEach(x=>n+=x.qty);return n}
  function cartTotal(){let n=0;S.cart.forEach(x=>n+=Number(x.price||0)*x.qty);return n}
  function add(did,vi){const d=findDish(did);if(!d)return;const key=did+'|'+vi,l=S.cart.get(key)||{key,id:did,name:d.name,vi,price:d.prices[vi],qty:0};l.qty=Math.min(99,l.qty+1);S.cart.set(key,l);drawCart()}
  function change(key,delta){const l=S.cart.get(key);if(!l)return;l.qty+=delta;if(l.qty<1)S.cart.delete(key);if(l.qty>99)l.qty=99;drawCart();if($('#cartDialog').open)drawCartDialog()}
  function drawCart(){
    const n=cartCount();$('#cartBar').style.display=n?'block':'none';$('#cartCount').textContent=n;$('#cartTotal').textContent=money(cartTotal());
    if($('#cartDialog').open)drawCartDialog();
  }
  function drawCartDialog(){
    const course=$('#course').value;
    $('#cartItems').innerHTML=[...S.cart.values()].map(l=>'<div class="cart-item"><div class="cart-info"><b>'+esc(l.name)+'</b><span>'+money(l.price)+' · '+esc(course)+'</span></div><div class="stepper"><button type="button" data-dec="'+esc(l.key)+'">−</button><b>'+l.qty+'</b><button type="button" data-inc="'+esc(l.key)+'">+</button></div></div>').join('');
  }
  function flags(f){return {popular:f.includes('p'),chef:f.includes('c'),spicy:f.includes('s'),sold:f.includes('x')}}
  function dishCard(d,c){
    const f=flags(d.flags);const v=c.variants||[];
    const priceButtons=d.prices.map((p,i)=>{
      if(p==null)return '';
      const key=d.id+'|'+i,qty=S.cart.get(key)?.qty||0;
      return '<button class="price-btn" type="button" data-add="'+esc(d.id)+'" data-vi="'+i+'"><span>'+(v.length>1?esc(v[i]):'Add to order')+'</span><strong>'+money(p)+(qty?' · '+qty:' +')+'</strong></button>';
    }).join('');
    const badges=(f.chef?'<span class="badge green">Chef pick</span>':'')+(f.popular?'<span class="badge">Popular</span>':'')+(f.spicy?'<span class="badge">Spicy</span>':'');
    return '<article class="dish '+(f.chef?'chef ':'')+(f.popular?'popular':'')+'"><h3>'+esc(d.name)+'</h3><div class="dish-meta">'+badges+'</div><div class="prices">'+priceButtons+'</div></article>';
  }
  function drawMenu(){
    const all=S.menu.flatMap(c=>c.items.map(i=>({d:i,c})));
    const q=S.q.toLowerCase();
    const cats='<button class="'+(!S.cat?'on':'')+'" data-cat="">All</button>'+S.menu.map(c=>'<button class="'+(S.cat===c.title?'on':'')+'" data-cat="'+esc(c.title)+'">'+esc(c.title)+'</button>').join('');
    $('#cats').innerHTML=cats;
    const list=all.filter(x=>(!S.cat||x.c.title===S.cat)&&(!q||((x.d.name+' '+x.c.title).toLowerCase().includes(q))));
    const fav=list.filter(x=>x.d.flags.includes('p')||x.d.flags.includes('c'));
    const shown=list;
    $('#menuCount').textContent=shown.length+' dishes';
    $('#menuGrid').innerHTML=shown.length?shown.map(x=>dishCard(x.d,x.c)).join(''):'<div class="empty"><b>No dishes found</b><div>Try another search or category.</div></div>';
    $('#heroTitle').textContent=S.table?S.table.name+' · eat well, take your time.':'Your table. Your pace.';
    $('#tablePill').textContent=S.table?S.table.name:'Table';
  }
  function requestLine(r){
    const active=['CONFIRMED','NEW','ACCEPTED','PREPARING','READY'].includes(r.status)||['NEW','ACCEPTED','PREPARING','READY'].includes(r.orderStatus||'');
    const label=r.status==='PENDING'?'Waiting for waiter':r.status==='REJECTED'?'Rejected':(r.orderStatus||'CONFIRMED');
    const sub=r.status==='PENDING'?'Request received':r.status==='REJECTED'?(r.reason||'The waiter rejected this request'):(r.kotNo?'Kitchen ticket '+r.kotNo:'Request confirmed');
    return '<div class="status-line"><span class="status-dot '+(active?'live':'')+'"></span><div class="status-copy"><b>'+esc(r.course||'Order')+' · '+esc(r.no)+'</b><span>'+esc(sub)+' · '+ago(r.createdAt)+'</span></div><span class="status-pill '+(active?'live':'')+'">'+esc(label)+'</span></div>';
  }
  function drawRequests(){
    $('#requests').innerHTML=S.requests.length?S.requests.slice().reverse().map(requestLine).join(''):'<div class="empty" style="padding:24px 8px">Your requests will appear here as the waiter confirms each round.</div>';
  }
  async function loadRequests(){if(!S.token)return;try{const r=await api('/api/public/tables/'+encodeURIComponent(id)+'/requests?token='+encodeURIComponent(S.token));S.requests=r.requests||[];drawRequests()}catch(_){}}
  async function load(){
    try{
      const [t,m]=await Promise.all([api('/api/public/tables/'+encodeURIComponent(id)),api('/api/public/menu')]);
      S.table=t.table;S.token=t.customerToken;S.menu=parseMD(m.md);S.loaded=true;
      $('#billBtn').style.display=S.table&&S.active?'block':'none';
      if(S.token){$('#hero').classList.add('active');await loadRequests()}else{$('#hero').classList.remove('active')}
      drawMenu();drawCart();drawRequests();
      if(!S.token)showWaiting();
    }catch(e){$('#menuGrid').innerHTML='<div class="empty"><b>Table unavailable</b><div>'+esc(e.message)+'</div><button id="retry" class="price-btn" style="margin-top:12px">Refresh</button></div>';$('#retry')?.addEventListener('click',load)}
  }
  function showWaiting(){
    $('#menuGrid').innerHTML='<div class="empty"><b>Your table is not open yet</b><div>Please ask your waiter to open the table session. The QR will start working immediately.</div></div>';
    $('#menuCount').textContent='Waiting for table';
    $('#cartBar').style.display='none';
  }
  $('#search').addEventListener('input',e=>{S.q=e.target.value;drawMenu()});
  $('#cats').addEventListener('click',e=>{const b=e.target.closest('[data-cat]');if(!b)return;S.cat=b.dataset.cat;drawMenu()});
  $('#menuGrid').addEventListener('click',e=>{const b=e.target.closest('[data-add]');if(b)add(b.dataset.add,Number(b.dataset.vi||0))});
  $('#cartOpen').addEventListener('click',()=>{if(!cartCount())return;drawCartDialog();$('#cartDialog').showModal()});
  $('#cartClose').addEventListener('click',()=>$('#cartDialog').close());
  $('#cartDialog').addEventListener('click',e=>{const inc=e.target.closest('[data-inc]'),dec=e.target.closest('[data-dec]');if(inc)change(inc.dataset.inc,1);if(dec)change(dec.dataset.dec,-1)});
  $('#course').addEventListener('change',drawCartDialog);
  $('#scrollMenu').addEventListener('click',()=>$('#menuTop').scrollIntoView({behavior:'smooth',block:'start'}));
  $('#scrollStatus').addEventListener('click',()=>$('#statusSection').scrollIntoView({behavior:'smooth',block:'start'}));
  $('#billBtn').addEventListener('click',async()=>{try{await api('/api/public/tables/'+encodeURIComponent(id)+'/bill-request',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({customerToken:S.token})});alert('Bill requested. Your waiter has been notified.')}catch(e){alert(e.message)}});
  $('#sendOrder').addEventListener('click',async()=>{
    if(!cartCount())return;
    const btn=$('#sendOrder');btn.disabled=true;btn.textContent='Sending request…';
    try{
      const key=crypto.randomUUID();
      const body={customerToken:S.token,customerName:$('#cust').value.trim(),note:$('#note').value.trim(),course:$('#course').value,hold:false,idempotencyKey:key,items:[...S.cart.values()].map(l=>({dishId:l.id,variant:l.vi,qty:l.qty}))};
      const r=await api('/api/public/tables/'+encodeURIComponent(id)+'/order-requests',{method:'POST',headers:{'Content-Type':'application/json','Idempotency-Key':key},body:JSON.stringify(body)});
      S.cart.clear();$('#cartDialog').close();$('#cust').value='';$('#note').value='';await loadRequests();drawMenu();drawCart();alert('Request '+r.request.no+' sent to your waiter.');
    }catch(e){alert(e.message)}finally{btn.disabled=false;btn.textContent='Send request to waiter'}
  });
  setInterval(async()=>{if(S.token){await loadRequests();drawRequests()}},6000);
  load();
})();