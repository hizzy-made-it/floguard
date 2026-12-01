/* ================= LEAD ALERTS (Web Push) =================
 * Registers sw.js, adds the "Lead alerts" card to Settings, and opens a lead from a
 * notification tap (/crm/?lead=<uuid>). Server side: api/push.js + server/lib/push.js. */
(function(){
'use strict';
const API='/crm/api/push';
const supported=('serviceWorker' in navigator)&&('PushManager' in window)&&('Notification' in window);
const isIOS=/iphone|ipad|ipod/i.test(navigator.userAgent)||(navigator.platform==='MacIntel'&&navigator.maxTouchPoints>1);
const standalone=window.matchMedia('(display-mode: standalone)').matches||navigator.standalone===true;
let reg=null;

function tok(){ try{ return typeof getToken==='function'?getToken():''; }catch(e){ return ''; } }
function post(body){
 return fetch(API,{method:'POST',headers:{'Content-Type':'application/json','Authorization':'Bearer '+tok()},body:JSON.stringify(body)})
  .then(function(r){ return r.json().catch(function(){return {};}).then(function(j){ if(!r.ok) throw new Error(j.error||('HTTP '+r.status)); return j; }); });
}
function b64ToU8(s){ const p='='.repeat((4-s.length%4)%4); const b=atob((s+p).replace(/-/g,'+').replace(/_/g,'/')); const a=new Uint8Array(b.length); for(let i=0;i<b.length;i++) a[i]=b.charCodeAt(i); return a; }

if(supported){
 navigator.serviceWorker.register('/crm/sw.js',{scope:'/crm/'}).then(function(r){ reg=r; paint(); }).catch(function(e){ console.warn('[push] sw register failed', e); });
 navigator.serviceWorker.addEventListener('message', function(e){ if(e.data&&e.data.type==='fg-open-lead') openFromUrl(e.data.url); });
}

/* ---- Settings card ---- */
function card(){
 let c=document.getElementById('leadAlertsCard'); if(c) return c;
 const panel=document.getElementById('p-settings'); if(!panel) return null;
 c=document.createElement('div'); c.className='card kv narrow'; c.id='leadAlertsCard';
 c.innerHTML='<h2 style="margin:0 0 6px;font-size:1.05rem">Lead alerts</h2>'+
  '<p class="hint" style="margin:0 0 10px">Get a FloGuard push notification the moment a website form, voicemail, missed call or text comes in. Tap it to open the lead.</p>'+
  '<div class="hint" id="laStatus" role="status"></div>'+
  '<div class="btn-row"><button class="btn p" id="laOn" type="button">Turn on lead alerts</button>'+
  '<button class="btn" id="laTest" type="button">Send test alert</button>'+
  '<button class="btn" id="laOff" type="button">Turn off on this device</button></div>';
 const head=panel.querySelector('.page-head');
 if(head&&head.nextSibling) panel.insertBefore(c, head.nextSibling); else panel.appendChild(c);
 c.querySelector('#laOn').addEventListener('click', enable);
 c.querySelector('#laTest').addEventListener('click', test);
 c.querySelector('#laOff').addEventListener('click', disable);
 return c;
}
function setStatus(t){ const el=document.getElementById('laStatus'); if(el) el.textContent=t; }
function show(id, on){ const el=document.getElementById(id); if(el) el.style.display=on?'':'none'; }

async function paint(){
 if(!card()) return;
 if(!supported){
  show('laOn',false); show('laTest',false); show('laOff',false);
  setStatus(isIOS&&!standalone
   ? 'On iPhone: tap Share → Add to Home Screen, open FloGuard from your home screen, then come back here and tap Turn on.'
   : 'This browser does not support push notifications.');
  return;
 }
 if(isIOS&&!standalone){
  show('laOn',false); show('laTest',false); show('laOff',false);
  setStatus('On iPhone: tap Share → Add to Home Screen, open FloGuard from your home screen, then come back here and tap Turn on.');
  return;
 }
 const sub=reg?await reg.pushManager.getSubscription():null;
 const perm=Notification.permission;
 show('laOn',!sub); show('laTest',!!sub); show('laOff',!!sub);
 if(perm==='denied') setStatus('Notifications are blocked for this site. Allow them in your browser/phone settings, then tap Turn on.');
 else setStatus(sub?'On for this device. New leads will buzz here.':'Off on this device.');
}

async function enable(){
 try{
  if(!tok()){ setStatus('Sign in first.'); return; }
  setStatus('Turning on…');
  const cfg=await fetch(API).then(function(r){ return r.json(); });
  if(!cfg.configured||!cfg.publicKey){ setStatus('Push is not configured on the server yet (VAPID keys missing).'); return; }
  const perm=await Notification.requestPermission();
  if(perm!=='granted'){ setStatus('Permission not granted.'); return paint(); }
  reg=reg||await navigator.serviceWorker.ready;
  let sub=await reg.pushManager.getSubscription();
  if(!sub) sub=await reg.pushManager.subscribe({userVisibleOnly:true, applicationServerKey:b64ToU8(cfg.publicKey)});
  await post({action:'subscribe', subscription:sub.toJSON()});
  await paint();
  await test();
 }catch(e){ setStatus('Could not turn on alerts: '+(e&&e.message||e)); }
}
async function test(){
 try{
  const sub=reg&&await reg.pushManager.getSubscription();
  const r=await post({action:'test', endpoint:sub?sub.endpoint:undefined});
  setStatus(r.sent?'Test alert sent. Check your notifications.':'Test not delivered ('+(r.status||'unknown')+').');
 }catch(e){ setStatus('Test failed: '+(e&&e.message||e)); }
}
async function disable(){
 try{
  const sub=reg&&await reg.pushManager.getSubscription();
  if(sub){ await post({action:'unsubscribe', endpoint:sub.endpoint}).catch(function(){}); await sub.unsubscribe(); }
 }finally{ paint(); }
}

/* ---- Open a lead from a notification ---- */
function d10(p){ const d=String(p||'').replace(/\D/g,''); return d.length===11&&d[0]==='1'?d.slice(1):d; }
function findLead(u, ph){
 const FG=window.FG; if(!FG) return null;
 if(u&&FG.leadByUuid){ const l=FG.leadByUuid(u); if(l) return l; }
 const all=(typeof state!=='undefined'&&Array.isArray(state))?state:[];
 if(ph) return all.find(function(x){ return d10(x.phone)===ph||(Array.isArray(x.phones)&&x.phones.some(function(p){ return d10(p)===ph; })); })||null;
 return null;
}
function openFromUrl(url){
 let u='', ph='';
 try{ const q=new URL(url, location.origin).searchParams; u=q.get('lead')||''; ph=d10(q.get('phone')||''); }catch(e){}
 if(!u&&!ph) return;
 let tries=0;
 (function attempt(){
  const l=findLead(u, ph);
  if(l&&typeof openProfile==='function'){
   const nb=document.querySelector('#nav button[data-p="leads"]'); if(nb) nb.click();
   openProfile(l.id);
   try{ history.replaceState(null,'',location.pathname); }catch(e){}
   return;
  }
  // The lead is new, so local state is usually stale: pull from the server (every ~5 s).
  const FG=window.FG;
  if(tries%10===0&&FG&&FG.sync&&typeof FG.sync.refresh==='function'&&FG.isServer&&FG.isServer()){ try{ FG.sync.refresh(); }catch(e){} }
  if(++tries<90) setTimeout(attempt, 500);
 })();
}
if(/[?&](lead|phone)=/.test(location.search)) openFromUrl(location.href);
if(document.readyState==='loading') document.addEventListener('DOMContentLoaded', paint); else paint();
})();
