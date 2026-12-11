'use strict';
/* Customer website: your original Mishhh HTML, kept as the design source.
   1. build(): one-off optimisation. The 8 MB of base64 photos/videos are moved to /media
      files (cached by the browser) and a few small patches wire up live menu + ordering.
   2. render(): on every request the menu/offers/contact details come from the database. */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const store = require('./store');
const { ORIGINAL } = require('./seed');

const MEDIA = path.join(store.DATA_DIR, 'media');
const TEMPLATE = path.join(store.DATA_DIR, 'site-template.html');
const BUILD = 'mishhh-build-4';
let template = null;

function patch(html, find, repl, label) {
  const i = typeof find === 'string' ? html.indexOf(find) : html.search(find);
  if (i < 0) { console.warn('  [site] patch skipped (original changed): ' + label); return html; }
  return typeof find === 'string' ? html.slice(0, i) + repl + html.slice(i + find.length) : html.replace(find, () => repl);
}
function between(html, start, end, repl, label) {
  const a = html.indexOf(start);
  const b = a < 0 ? -1 : html.indexOf(end, a);
  if (a < 0 || b < 0) { console.warn('  [site] patch skipped (original changed): ' + label); return html; }
  return html.slice(0, a) + repl + html.slice(b);
}

const MENU_JS = `const MS=[];
function loadMD(md){MS.length=0;md.split('\\n').forEach(l=>{if(!l.trim())return;if(l[0]==='#'){const[g,t,n]=l.slice(1).split('|');MS.push({g,t,n:n||'',w:(n&&n.indexOf('·')>-1)?n.split('·').map(s=>s.trim()):null,i:[]})}else{const[n,p,f='',id='']=l.split('|');MS[MS.length-1].i.push({n,p,id,w:MS[MS.length-1].w,s:f.includes('s'),c:f.includes('c'),p2:f.includes('p'),x:f.includes('x')})}})}
loadMD(MD);
`;
const AD_JS = `const ad=i=>{if(!SITE.orders)return '';if(i.x)return '<span class="ad"><span class="so">Sold out</span></span>';const v=i.p.split('/'),nm=encodeURIComponent(i.n),W=i.w||['Lite','Strong'];const bt=(k,p,lb,t)=>'<button type="button" class="add" data-id="'+i.id+'" data-vi="'+k+'" data-n="'+nm+'" data-v="'+lb+'" data-p="'+p+'" aria-label="Add '+esc(i.n)+(lb?' ('+lb+')':'')+' to your order">'+t+'<b class="qb"></b></button>';return '<span class="ad">'+(v.length>1?v.map((p,k)=>p==='–'?'':bt(k,p,W[k]||'',(W[k]||'')+' +')).join(''):bt(0,v[0],'','+ Add'))+'</span>'};
function paintCart(){const q=window.__cartQty||{};$$('#ms .add').forEach(b=>{const n=q[b.dataset.id+'|'+(b.dataset.vi||0)]||0,e=b.querySelector('.qb');if(e){e.textContent=n||'';e.classList.toggle('on',n>0)}})}
addEventListener('mishhh-cart',paintCart);
`;
const META_JS = `function refreshMeta(){$('#mc').textContent=MS.reduce((a,x)=>a+x.i.length,0);$('#cs').textContent='Chef’s specials: '+MS.flatMap(x=>x.i.filter(i=>i.c)).map(i=>i.n+' (₹'+i.p+')').join(', ')+'.'}
refreshMeta();
window.__mishhhMenu=function(md){loadMD(md);render();refreshMeta();window.__cartSync&&window.__cartSync(MS)};
`;
const ORDER_DIALOG = `<dialog id="od" aria-label="Table ordering"><div class="odi"><h3 class="oh">Dine-in ordering</h3><p class="mu" style="opacity:.85;font-size:14px">Mishhh no longer accepts public website orders. For dine-in, scan the QR code placed on your table. Your request goes to a waiter for confirmation before anything reaches the kitchen.</p><div class="acts"><button class="btn o" type="button" id="oclose">Close</button></div><p id="ost" role="status" style="font-size:15px;margin-top:12px;opacity:.95"></p></div></dialog>`;


const CSS = `<style id="mish-extra">
.add{position:relative}.add .qb{display:none;margin-left:7px;min-width:20px;height:20px;padding:0 6px;border-radius:10px;background:var(--ac);color:#fff;font:600 12px/20px var(--b);text-align:center}.add .qb.on{display:inline-block}
.so{font:500 13px var(--b);color:var(--ac);border:1px solid var(--ac);padding:5px 10px;white-space:nowrap}
#oplace[disabled]{opacity:.55;cursor:wait}#od .ofm .f[hidden]{display:none}
#mtoast{position:fixed;left:50%;top:max(12px,env(safe-area-inset-top));transform:translateX(-50%);z-index:80;background:var(--ink);color:var(--paper);padding:12px 18px;font:500 14px var(--b);box-shadow:0 10px 30px rgba(0,0,0,.3);max-width:92vw}
#mtrack{position:fixed;right:12px;bottom:calc(84px + env(safe-area-inset-bottom,0px));z-index:45;background:var(--paper);color:var(--ink);border:1px solid var(--ink);padding:10px 14px;font:500 14px var(--b);box-shadow:0 8px 24px rgba(0,0,0,.2);cursor:pointer}
.mishhh-offer-rail{position:relative;z-index:18;margin-top:68px;overflow:hidden;background:var(--ink);color:var(--paper);border-top:1px solid rgba(255,255,255,.14);border-bottom:1px solid rgba(255,255,255,.14)}
.mishhh-offer-track{display:flex;width:max-content;animation:mishhh-marquee 28s linear infinite;will-change:transform}
.mishhh-offer-set{display:flex;flex:none}
.mishhh-offer-item{display:flex;align-items:center;gap:14px;padding:12px 26px;white-space:nowrap;border-right:1px solid rgba(246,247,243,.18);font-size:14px}
.mishhh-offer-item strong{font-family:var(--d);font-size:18px;font-weight:400}
.mishhh-offer-item span{opacity:.72}
.mishhh-offer-dot{width:7px;height:7px;border-radius:50%;background:#ff8fb3;flex:none}
@keyframes mishhh-marquee{from{transform:translateX(0)}to{transform:translateX(-50%)}}
.mishhh-offer-rail:hover .mishhh-offer-track{animation-play-state:paused}
@media(prefers-reduced-motion:reduce){.mishhh-offer-track{animation:none}.mishhh-offer-item{white-space:normal}}
@media(max-width:899px){.ad{flex-wrap:wrap}.mishhh-offer-item{padding:10px 18px}.mishhh-offer-item strong{font-size:16px}}
</style>`;

const CLIENT_JS = `<script>
(function(){
const $=s=>document.querySelector(s),rs=n=>'₹'+Number(n).toLocaleString('en-IN');
const toast=(t,ms)=>{let e=$('#mtoast');if(!e){e=document.createElement('div');e.id='mtoast';e.setAttribute('role','status');document.body.appendChild(e)}e.textContent=t;e.hidden=false;clearTimeout(e._t);e._t=setTimeout(()=>e.hidden=true,ms||5000)};
const od=$('#od'),om=$('#om');if(!od||!om)return;
function mountOfferRail(){
  if(document.querySelector('.mishhh-offer-rail'))return;
  const offers=(window.SITE&&Array.isArray(SITE.offers)&&SITE.offers.length)?SITE.offers:[];
  const fallback=[
    {title:'Today at Mishhh',text:'Fresh vegetarian favourites, made to order',note:''},
    {title:'Dine in',text:'Scan the QR at your table for easy ordering',note:''},
    {title:'Chef’s picks',text:'Ask your waiter what is hot from the kitchen',note:''}
  ];
  const data=offers.length?offers:fallback;
  const item=d=>'<div class="mishhh-offer-item"><i class="mishhh-offer-dot"></i><strong>'+esc(d.title||'Today at Mishhh')+'</strong><span>'+esc(d.text||'')+(d.note?' · '+esc(d.note):'')+'</span></div>';
  const set=data.map(item).join('');
  const rail=document.createElement('div');
  rail.className='mishhh-offer-rail';
  rail.setAttribute('aria-label',"Today's offers");
  rail.innerHTML='<div class="mishhh-offer-track"><div class="mishhh-offer-set">'+set+'</div><div class="mishhh-offer-set">'+set+'</div></div>';
  const hero=document.querySelector('.hero');
  if(hero&&hero.parentNode)hero.parentNode.insertBefore(rail,hero);
  else document.body.insertBefore(rail,document.body.firstChild);
}
mountOfferRail();
const LS='mishhh_track';
function sync(){const m=om.value;$('#otbw').hidden=m!=='Dine-in';$('#oadw').hidden=m!=='Delivery'}
om.addEventListener('change',sync);sync();
try{const p=JSON.parse(localStorage.getItem('mishhh_cust')||'{}');if(p.n)$('#on').value=p.n;if(p.p)$('#oph').value=p.p;if(p.a)$('#oad').value=p.a}catch(_){}
window.__cartSync=function(ms){const c=window.__cart;if(!c)return;let ch=false;
  c.items().forEach(x=>{let f=null;ms.forEach(s=>s.i.forEach(i=>{if(i.id===x.id)f=i}));
    if(!f||f.x){c.drop(x);ch=true;return}
    const np=Number(f.p.split('/')[x.vi||0]);if(np&&np!==x.p){c.reprice(x,np);ch=true}});
  if(ch){c.refresh();toast('The menu was just updated. We adjusted prices or removed unavailable dishes in your order.',7000)}};
let es;
function live(){try{es=new EventSource('/api/public/events');
  es.addEventListener('menu',async()=>{try{const r=await fetch('/api/public/menu',{cache:'no-store'});const j=await r.json();if(j.ok&&window.__mishhhMenu)window.__mishhhMenu(j.md)}catch(_){}});
  es.addEventListener('site',()=>{const c=window.__cart;if(c&&c.items().length)toast('Restaurant details changed. Refresh the page to see them.',8000);else location.reload()});
  es.addEventListener('order',()=>{if(tok)poll()})}catch(_){}}
live();
let tok=localStorage.getItem(LS),timer=null;
const ST={NEW:'Received. Waiting for the restaurant to accept.',ACCEPTED:'Accepted by the restaurant.',PREPARING:'Being prepared in our kitchen.',READY:'Ready! Please collect or it is on its way.',COMPLETED:'Completed. Thank you for ordering!',CANCELLED:'Cancelled by the restaurant. Please call us.'};
function chip(o){let e=$('#mtrack');if(!o){e&&e.remove();return}if(!e){e=document.createElement('button');e.id='mtrack';e.type='button';e.onclick=()=>{toast('Order '+e._o.no+': '+(ST[e._o.status]||e._o.status),7000)};document.body.appendChild(e)}e._o=o;e.textContent='Order '+o.no+' · '+o.status.charAt(0)+o.status.slice(1).toLowerCase()}
async function poll(){if(!tok)return;try{const r=await fetch('/api/public/orders/'+tok,{cache:'no-store'});if(r.status===404){localStorage.removeItem(LS);tok=null;chip(null);return}const j=await r.json();if(!j.ok)return;const o=j.order;chip(o);
  if(od.open)$('#ost').textContent='Order '+o.no+': '+(ST[o.status]||o.status);
  if(o.status==='COMPLETED'||o.status==='CANCELLED'){setTimeout(()=>{localStorage.removeItem(LS);tok=null;chip(null)},60000)}}catch(_){}}
if(tok){poll();timer=setInterval(poll,10000)}
$('#oplace').onclick=async function(){
  const c=window.__cart,st=$('#ost'),b=this;if(!c||!c.items().length){st.textContent='Your order is empty.';return}
  const name=$('#on').value.trim(),ph=$('#oph').value.replace(/[^0-9+]/g,''),mode=om.value;
  if(!name){st.textContent='Please add your name.';$('#on').focus();return}
  if(ph.replace(/\\D/g,'').length<10){st.textContent='Please enter a valid phone number so we can reach you.';$('#oph').focus();return}
  if(mode==='Delivery'&&!$('#oad').value.trim()){st.textContent='Please add your delivery address.';$('#oad').focus();return}
  b.disabled=true;st.textContent='Placing your order…';
  try{const r=await fetch('/api/public/orders',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({
      name,phone:ph,type:mode==='Pickup'?'takeaway':mode==='Delivery'?'delivery':'dine-in',table:$('#otb').value.trim(),address:$('#oad').value.trim(),time:$('#otm').value.trim(),note:$('#onote').value.trim(),
      items:c.items().map(x=>({dishId:x.id,variant:x.vi||0,qty:x.q,name:x.n}))})});
    const j=await r.json();
    if(!r.ok||!j.ok){st.textContent=j.error||'Could not place the order. Please try again or use WhatsApp.';if(j.menuChanged&&window.__mishhhMenu)fetch('/api/public/menu').then(x=>x.json()).then(m=>window.__mishhhMenu(m.md));b.disabled=false;return}
    try{localStorage.setItem('mishhh_cust',JSON.stringify({n:name,p:ph,a:$('#oad').value.trim()}))}catch(_){}
    tok=j.token;localStorage.setItem(LS,tok);c.clear();
    if(od.open)od.close();toast('Thank you! Order '+j.order.no+' placed. Estimated total '+rs(j.order.total)+' incl. GST. Tap the order chip at the bottom to follow progress.',10000);
    chip(j.order);clearInterval(timer);timer=setInterval(poll,10000)
  }catch(e){st.textContent='No connection. Your order was not sent. Please try again or use WhatsApp.'}
  b.disabled=false};
})();
</script>`;

function build() {
  let html = fs.readFileSync(ORIGINAL, 'utf8');
  fs.mkdirSync(MEDIA, { recursive: true });
  const seen = new Map();
  html = html.replace(/data:image\/webp;base64,([A-Za-z0-9+/=]+)/g, (m, b64) => {
    const h = crypto.createHash('md5').update(b64).digest('hex').slice(0, 10);
    const f = 'img-' + h + '.webp';
    if (!seen.has(h)) { fs.writeFileSync(path.join(MEDIA, f), Buffer.from(b64, 'base64')); seen.set(h, f); }
    return '/media/' + f;
  });
  const vids = {};
  html = html.replace(/<script type="text\/plain" id="vd-(hero|tour)" data-type="video\/mp4">([A-Za-z0-9+/=\s]+)<\/script>/g, (m, k, b64) => {
    const f = k + '-scroll.mp4';
    fs.writeFileSync(path.join(MEDIA, f), Buffer.from(b64.replace(/\s+/g, ''), 'base64'));
    vids[k] = f;
    return '';
  });
  html = between(html, 'const MS=[];', "const cap=", MENU_JS, 'menu parser');
  html = patch(html, /const ad=i=>\{[\s\S]*?\n(?=let tab=)/, AD_JS, 'add buttons');
  html = patch(html, 'function render(){', 'function render(){render0();paintCart()}\nfunction render0(){', 'render hook');
  html = patch(html, /\$\('#mc'\)\.textContent=MS\.reduce[^\n]*\n/, META_JS, 'menu meta');
  html = patch(html, 'function draw(){', "window.__cart={items:()=>L(),clear:()=>{B.clear();upd();$('#ost').textContent=''},drop:x=>{B.delete(x.n+'|'+x.v)},reprice:(x,p)=>{x.p=p},refresh:()=>{upd();if(od.open&&B.size)draw()}};\n  function draw(){", 'cart bridge');
  html = patch(html, 'function add(n,v,p,d){const k=n+\'|\'+v,x=B.get(k)||{n,v,p,q:0};', "function add(n,v,p,d,id,vi){const k=n+'|'+v,x=B.get(k)||{n,v,p,q:0,id,vi};", 'cart add');
  html = patch(html, "add(decodeURIComponent(b.dataset.n),b.dataset.v,+b.dataset.p,1)", "add(decodeURIComponent(b.dataset.n),b.dataset.v,+b.dataset.p,1,b.dataset.id,+(b.dataset.vi||0))", 'cart click');
  html = patch(html, "$('#otl').textContent=rs(sum());", "$('#otl').textContent=rs(sum());window.__cartQty={};L().forEach(x=>{const k=x.id+'|'+(x.vi||0);window.__cartQty[k]=(window.__cartQty[k]||0)+x.q});dispatchEvent(new Event('mishhh-cart'));", 'cart badges');
  html = patch(html, /'\\nName: '\+\(\$\('#on'\)\.value\.trim\(\)\|\|'\(your name\)'\)/, "'\\nName: '+($('#on').value.trim()||'(your name)')+($('#oph')&&$('#oph').value.trim()?'\\nPhone: '+$('#oph').value.trim():'')+($('#otb')&&$('#om').value==='Dine-in'&&$('#otb').value.trim()?'\\nTable: '+$('#otb').value.trim():'')+($('#oad')&&$('#om').value==='Delivery'&&$('#oad').value.trim()?'\\nAddress: '+$('#oad').value.trim():'')", 'whatsapp extras');
  html = patch(html, /<dialog id="od"[\s\S]*?<\/dialog>/, ORDER_DIALOG, 'order dialog');
  html = patch(html, '</head>', CSS + '</head>', 'css');
  html = patch(html, /<\/body>/, CLIENT_JS + '</body>', 'client js');
  html = '<!-- ' + BUILD + ' -->\n' + html;
  fs.writeFileSync(TEMPLATE, html);
  console.log('  [site] optimised page: ' + (fs.statSync(ORIGINAL).size / 1048576).toFixed(1) + ' MB -> ' + (html.length / 1048576).toFixed(2) + ' MB, ' + seen.size + ' images + ' + Object.keys(vids).length + ' videos moved to /media');
  return vids;
}
function ensure() {
  const stale = !fs.existsSync(TEMPLATE) || fs.statSync(TEMPLATE).mtimeMs < fs.statSync(ORIGINAL).mtimeMs;
  if (stale || !fs.readFileSync(TEMPLATE, 'utf8').startsWith('<!-- ' + BUILD)) build();
  template = fs.readFileSync(TEMPLATE, 'utf8');
}

const flags = (d) => (d.spicy ? 's' : '') + (d.chef ? 'c' : '') + (d.popular ? 'p' : '') + (d.available ? '' : 'x');
const clean = (s) => String(s).replace(/[|`\\\r\n]/g, ' ').replace(/\$\{/g, '$ {').trim();
function buildMD(db) {
  const out = [];
  db.categories.filter((c) => c.active).forEach((c) => {
    out.push('#' + c.group + '|' + clean(c.title) + (c.note ? '|' + clean(c.note) : ''));
    db.dishes.filter((d) => !d.deleted && d.categoryId === c.id).forEach((d) => {
      const f = flags(d);
      out.push(clean(d.name) + '|' + d.prices.map((p) => (p == null ? '–' : p)).join('/') + '|' + f + '|' + d.id);
    });
  });
  return out.join('\n');
}
const safeJson = (o) => JSON.stringify(o).replace(/</g, '\\u003c').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');

function siteObject(db) {
  const s = Object.assign({}, db.site);
  const st = db.settings;
  s.phoneDisplay = st.phone || s.phoneDisplay;
  s.address = st.address || s.address;
  s.orders = false;
  if (fs.existsSync(path.join(MEDIA, 'hero-scroll.mp4'))) s.heroVideo = '/media/hero-scroll.mp4';
  if (fs.existsSync(path.join(MEDIA, 'tour-scroll.mp4'))) s.tourVideo = '/media/tour-scroll.mp4';
  const today = store.dateKey();
  s.offers = db.offers.filter((o) => o.active && (!o.from || o.from <= today) && (!o.to || o.to >= today))
    .map((o) => ({ title: o.title, text: o.text, note: o.note || '' }));
  return s;
}
function render() {
  if (!template) ensure();
  const db = store.get();
  let html = template;
  html = html.replace(/const\s+SITE\s*=\s*\{[\s\S]*?\n\};/, () => 'const SITE = ' + safeJson(siteObject(db)) + ';');
  html = html.replace(/const\s+MD\s*=\s*`[\s\S]*?`;/, () => 'const MD = `' + buildMD(db).replace(/\\/g, '\\\\').replace(/`/g, '\\`') + '`;');
  return html;
}
module.exports = { ensure, build, render, buildMD, MEDIA };
