// Read estimates through the CRM session. Never expose service keys or draft URLs.
(function(){
 const panel=document.getElementById('pfPreliminary');
 let current='', generation=0;
 async function request(op,lead_id,version,message){
  const r=await fetch('/crm/api/leads',{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+getToken()},
   body:JSON.stringify({action:'preliminary',op,lead_id,version,message})});
  if(!r.ok) throw Error(r.status===403?'An administrator must approve this action.':'Unable to complete this request. Refresh and try again.');
  return r.json();
 }
 function add(parent,tag,txt,css){
  const el=document.createElement(tag);el.textContent=txt;if(css)el.style.cssText=css;parent.append(el);return el;
 }
 function button(root,op,label,version){
  const b=add(root,'button',label);b.className='btn'+(op==='approve'?' p':'');b.type='button';
  b.dataset.op=op;b.dataset.version=version||'';
 }
 // The same two prices as the PDF and the customer's page. Older estimates only kept one total.
 function priceLines(v){
  const usd=cents=>new Intl.NumberFormat('en-US',{style:'currency',currency:'USD'}).format(cents/100), p=v.prices;
  if(!p?.first)return v.total?[usd(v.total)]:[];
  if(p.full===p.first)return ['Full job '+usd(p.full)];
  return [p.first_label+' '+usd(p.first),'Full system '+(p.full?usd(p.full):'after review')];
 }
 async function refresh(id){
  const turn=++generation;current=id;panel.hidden=!id;
  if(!id)return;
  panel.replaceChildren();const header=add(panel,'div','','display:flex;align-items:center;justify-content:space-between;gap:8px');
  add(header,'strong','Preliminary estimates');button(header,'list','Refresh');
  try{
   const data=await request('list',id);
   if(turn!==generation)return;
   if(data.inquiry)add(panel,'p','Form request · '+data.inquiry);
   if(!data.versions.length)add(panel,'p','No automated estimate yet. New assessments appear here after submission.','font-size:13px;opacity:.8');
   if(!data.versions.length)button(panel,'make','Make an estimate to review');
   for(const v of data.versions){
    const row=add(panel,'div','','padding:12px 0;border-top:1px solid #80808044;margin-top:10px');
    add(row,'b',(v.beside&&!v.sent?'New version, not sent · ':'')+v.status);
    for(const line of priceLines(v))add(row,'div',line,'font-weight:600;margin-top:4px');
    add(row,'div',[v.date,v.rate_version,v.visual,v.opened?'PDF link opened':'',v.booking?'Requested time '+v.booking:''].filter(Boolean).join(' · '),'font-size:12px;opacity:.82;margin:5px 0');
    add(row,'div',[v.approval_mode,v.map_source,v.map_reason,v.tracking,v.delivered?'Receipt recorded':''].filter(Boolean).join(' · '),'font-size:13px;margin:5px 0');
    if(v.flags?.length)add(row,'p',v.flags.join(' • '),'font-size:13px');
    const controls=add(row,'div','','display:flex;flex-wrap:wrap;gap:6px');
    if(v.pdf)button(controls,'download','Download PDF',v._id);
    if(v.superseded)continue;
    if(v.retry)button(controls,'retry','Try again',v._id);
    if(v.renew&&!data.versions.some(x=>x.beside===v._id))button(controls,'renew','Make a new version to review',v._id);
    if(v.sent&&!v.delivered&&v.status!=='Delivery failed'){
      button(controls,'recheck','Check delivery',v._id);
      button(controls,'receipt','Record confirmed receipt',v._id);
    }
    if(!v.sent && v.step==='review' && v.pdf && v.total && !v.delivered)button(controls,'approve','Approve and email',v._id);
    if(!['done','review'].includes(v.step))button(controls,'pause','Pause',v._id);
    if(v.delivered && !v.superseded)button(controls,'booked','Mark visit booked',v._id);
   }
  } catch(e){if(turn===generation)add(panel,'p',e.message);}
 }
 panel.addEventListener('click',async e=>{
  const b=e.target.closest('button[data-op]');if(!b)return;
  const id=current,{op,version}=b.dataset;
  if(op==='list')return refresh(id);
  if(op==='approve'&&!await FG.confirm({title:'Email this preliminary estimate?',message:'Confirm the scope, customer and price after reviewing the PDF. This queues a live customer email.',confirmLabel:'Approve and email'}))return;
  if(op==='receipt'&&!await FG.confirm({title:'Record verified delivery?',message:'Only confirm if the recipient has acknowledged this exact estimate or you have verified it in their inbox. This records your account and ends follow-ups for this version.',confirmLabel:'Record receipt'}))return;
  let message;
  if(op==='make'){
   message=await FG.prompt({title:'Make an estimate to review',label:'What the customer reported, in their words',confirmLabel:'Make estimate',hint:'It waits here for review. Nothing is sent to the customer.'});
   if(!message)return;
  }
  b.disabled=true;
  try{
   const result=await request(op,id,version,message);
   if(op==='download'){
    const a=document.createElement('a');
    a.href=URL.createObjectURL(new Blob([Uint8Array.from(atob(result.pdf),s=>s.charCodeAt(0))],{type:'application/pdf'}));
    a.download='FloGuard-'+version.slice(0,12)+'.pdf';a.click();setTimeout(()=>URL.revokeObjectURL(a.href),30000);
   }else if(current===id)await refresh(id);
  }catch(err){FG.toast(err.message,{kind:'bad'});}finally{b.disabled=false;}
 });
 window.showPreliminary=l=>refresh(l.uuid||'');
})();
