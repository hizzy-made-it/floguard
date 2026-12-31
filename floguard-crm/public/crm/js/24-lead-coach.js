/* ================= LEAD COACH: one step at a time =================
 * FG.coach.open(lead, {step}) shows a full-screen coach on a phone and a side panel on a desktop.
 * Each step (call, visit, estimate, close, job, check back) is a short run of cards: what to do,
 * what to say, tap to record the answer, then "How did it end?" which moves the lead on through
 * the same helpers the rest of the CRM uses (FG.setStage, FG.tasks.setNext, FG.activity.log,
 * FG.dial.start). Nothing here sends a message to a customer: calls and texts open in the phone app.
 *
 * Saved on the lead as coach_log = {a:{answers}, t:{ticks}, done:{visit|job: iso}}.
 */
(function(){
'use strict';
const FG=window.FG; if(!FG || typeof COACH==='undefined') return;
const h=FG.h;
const C=FG.coach={};
const LS_RESUME='fg_coach_resume_v1';
const PHONE=window.matchMedia('(max-width:820px)');
let paused=null, pausedT=0; // where they were when they stepped out to the estimate or the AI chat
const PAUSE_MS=45*60000;
let S=null; // {id, step, i, dir, end, dialed, edits, dirty, busy, saveT, prev, result}
let saving=Promise.resolve(); // coach saves go one at a time, so an older one can never land last

/* ---------------- lead helpers ---------------- */
const lead=function(){ return S?FG.leadById(S.id):null; };
/** The saved answers with this session's own edits on top: a save that comes back replaces l.coach_log with what it sent. */
function logOf(l, s){ s=s||S; return COACH.withEdits(l&&l.coach_log, s&&l&&s.id===l.id?s.edits:null); }
const BIZ=/\b(llc|inc|corp|co|company|trust|assoc|association|hoa|condo|properties|property|management|rentals|church|estate|bank|group)\b|[&\d]/i;
function firstName(l){
 const full=String(l.contact||(l.form_contact&&l.form_contact.name)||l.name||'').trim();
 // Tax-roll names are upper case and last name first, so don't guess from those.
 if(!full || BIZ.test(full) || full===full.toUpperCase() || full.indexOf(',')>=0) return '';
 return full.split(/\s+/)[0];
}
function repName(){
 const u=String((typeof currentUserName==='function'&&currentUserName())||'').trim().split(/[\s._-]+/)[0];
 return /^[a-z]{2,14}$/i.test(u) && !/^(admin|owner|user|sales|crm|floguard|test|staff|demo|rep)$/i.test(u) ? u.charAt(0).toUpperCase()+u.slice(1).toLowerCase() : '';
}
function isInbound(l){ return !!(l.form_contact||l.job_scope||l.preliminary||l.intake==='auto'||/^(website|google_voice|form|quiz|call)$/i.test(l.source||'')); }
function isBlocked(l){
 const st=typeof getListStatus==='function'?getListStatus(l, activeCause(l)):l.status;
 if(st==='Do not contact') return true;
 return FG.phone.list(l).length>0 && !FG.phone.hasDialable(l) && FG.phone.anyDnc(l);
}
const HOLIDAYS={'1-1':1,'7-4':1,'12-25':1};
function workDays(n){
 const out=[]; const d=FG.startOfDay?FG.startOfDay():new Date();
 for(let k=1;out.length<n&&k<12;k++){
  const x=new Date(d); x.setDate(x.getDate()+k);
  if(x.getDay()===0||x.getDay()===6||HOLIDAYS[(x.getMonth()+1)+'-'+x.getDate()]) continue;
  out.push({off:k, date:x});
 }
 return out;
}
function ctxOf(l){
 const log=logOf(l);
 const days=workDays(2).map(function(d){ return d.date.toLocaleDateString('en-US', {weekday:'long'}); });
 return {first:firstName(l), rep:repName(), city:String(l.city||'').trim(), inbound:isInbound(l), variant:COACH.variantOf(activeCause(l)), a:log.a, blocked:isBlocked(l), days:days.length===2?days.join(' or '):''};
}
C.stepOf=function(l){ return COACH.stepOf(FG.stageOf(l), l&&l.coach_log); };
C.stepInfo=function(l){ return COACH.STEP[C.stepOf(l)]; };

/** "today 5:00 PM", "overdue 5:00 PM": the shared due label, worded to sit inside a sentence. */
function dueText(iso){ return FG.fmtDue(iso).replace(' · ', ' ').replace(/^(Today|Tomorrow|Overdue)/, function(m){ return m.toLowerCase(); }); }

/* ---------------- saving ---------------- */
function change(part, key, val){
 const l=lead(); if(!l) return;
 S.edits[part][key]=val; // undefined clears the answer
 l.coach_log=logOf(l); S.dirty=true;
 clearTimeout(S.saveT); S.saveT=setTimeout(function(){ flush(); }, 1500);
}
function queueSave(fn){ return saving=saving.then(fn).catch(function(e){ console.error(e); }); }
function flush(s){
 s=s||S; if(!s||!s.dirty) return saving;
 clearTimeout(s.saveT); FG.sync.persistLocal();
 return queueSave(async function(){
  const l=FG.leadById(s.id); if(!l||!s.dirty) return;
  s.dirty=false;
  const fields=function(from){ return {coach_log:COACH.withEdits(from.coach_log, s.edits)}; };
  await FG.sync.patch(l, fields(l), {rebase:fields}); // another device saved first: these edits go on top of its copy
 });
}
function remember(){
 const r=S?(S.result?null:{id:S.id, step:S.step, i:S.i, dialed:S.dialed, at:Date.now()}):paused;
 try{ if(r) sessionStorage.setItem(LS_RESUME, JSON.stringify(r)); else sessionStorage.removeItem(LS_RESUME); }catch(e){}
}
/** They never came back to say how a call went: keep it on the lead as an attempt, like Skip in the call log. */
function logAttempt(r){
 const l=r&&r.dialed?FG.leadById(r.id):null; if(!l) return;
 FG.activity.log(l, {type:'call', direction:'outbound', outcome:'attempted', body:'Called '+r.dialed.number, meta:{number:r.dialed.number}});
}
function dropPaused(){ clearTimeout(pausedT); const r=paused; paused=null; logAttempt(r); if(!S) remember(); }

/* ---------------- shell ---------------- */
const root=document.createElement('div');
root.className='lc'; root.id='leadCoach'; root.hidden=true;
root.innerHTML='<div class="lc-scrim" data-lc="close"></div><section class="lc-panel" role="dialog" aria-modal="true" aria-labelledby="lcTitle" tabindex="-1">'+
 '<header class="lc-head"><div class="lc-who"><b id="lcName"></b><span id="lcSub"></span></div>'+
 '<button type="button" class="btn btn--icon ghost" data-lc="close" aria-label="Close coach">'+FG.icon('x')+'</button></header>'+
 '<nav class="lc-steps" id="lcSteps" aria-label="Steps"></nav>'+
 '<div class="lc-body" id="lcBody"></div>'+
 '<footer class="lc-foot" id="lcFoot"></footer></section>';
document.body.appendChild(root);
const panel=root.querySelector('.lc-panel'), appRoot=document.getElementById('appRoot');
const body=root.querySelector('#lcBody');
const foot=root.querySelector('#lcFoot');

C.isOpen=function(){ return !!S; };
C.open=function(l, opts){
 opts=opts||{};
 l=l&&FG.leadById(l.id); if(!l) return;
 if(!opts.step && paused && paused.id===l.id && Date.now()-paused.at<PAUSE_MS){ opts=paused; paused=null; clearTimeout(pausedT); }
 else dropPaused();
 const step=opts.step||C.stepOf(l);
 S={id:l.id, step:step, i:opts.i||0, dir:1, end:null, dialed:opts.dialed||null, edits:{a:{}, t:{}, done:{}}, dirty:false, busy:false, prev:document.activeElement, result:null};
 root.hidden=false;
 panel.setAttribute('aria-busy', false);
 document.documentElement.classList.add('lc-open');
 if(appRoot) appRoot.inert=true;
 paint();
 setTimeout(function(){ panel.focus({preventScroll:true}); }, 0);
};
/** Step out without ending the call: opening the coach again on this lead picks up here. */
function pause(){
 if(!S) return;
 paused={id:S.id, step:S.step, i:S.i, dialed:S.dialed, at:Date.now(), paused:true};
 clearTimeout(pausedT); pausedT=setTimeout(dropPaused, PAUSE_MS);
 S.dialed=null; C.close();
}
C.close=function(){
 if(!S) return;
 // While the ending is being saved, finish() carries on by itself and logs the call.
 const l=lead(), dialed=S.busy?null:S.dialed, prev=S.prev;
 if(!S.busy) flush();
 S=null; remember();
 root.hidden=true;
 document.documentElement.classList.remove('lc-open');
 if(appRoot) appRoot.inert=false;
 if(prev&&prev.isConnected){ try{ prev.focus({preventScroll:true}); }catch(e){} }
 render();
 if(l&&FG.drawer) FG.drawer.refreshIfOpen(l);
 // A call that was started here still has to be logged.
 if(l&&dialed) FG.outcome.open(l, dialed.number, dialed.kind);
};

/* ---------------- painting ---------------- */
function paint(){
 const l=lead(); if(!l){ C.close(); return; }
 const ctx=ctxOf(l), cards=COACH.cards(S.step, ctx);
 S.i=Math.max(0, Math.min(S.i, cards.length-1));
 const card=cards[S.i], now=C.stepOf(l), info=COACH.STEP[S.step];
 root.querySelector('#lcName').textContent=l.name||'(no name)';
 root.querySelector('#lcSub').textContent=[l.address, l.city].filter(Boolean).filter(function(v,i,a){ return i===0||a[0].toLowerCase().indexOf(String(v).toLowerCase())<0; }).join(', ')||'No address yet';
 paintSteps(l, now);
 const n=cards.length;
 let html;
 if(S.result) html=resultHtml(l);
 else html='<div class="lc-prog"><span id="lcTitle">'+h(info.title)+'</span><span class="lc-bar" aria-hidden="true"><i style="transform:scaleX('+((S.i+1)/n).toFixed(3)+')"></i></span><span class="num" aria-label="Card '+(S.i+1)+' of '+n+'">'+(S.i+1)+'/'+n+'</span></div>'+
  '<article class="lc-card" data-dir="'+S.dir+'">'+cardHtml(card, l, ctx)+'</article>';
 body.innerHTML=html;
 body.scrollTop=0;
 foot.innerHTML=footHtml(card, cards, l);
 foot.hidden=!foot.innerHTML;
 remember();
}
function paintSteps(l, now){
 const box=root.querySelector('#lcSteps');
 if(S.step==='check'){ box.innerHTML='<p class="lc-goal">'+h(COACH.STEP.check.goal)+'</p>'; return; }
 const ni=COACH.STEPS.indexOf(now);
 box.innerHTML='<div class="lc-stepbar">'+COACH.STEPS.map(function(s, i){
  const st=s===S.step?' on':'', done=ni>i||(s==='job'&&(l.coach_log&&l.coach_log.done&&l.coach_log.done.job))?' done':'';
  return '<button type="button" class="lc-step'+st+done+'" data-lc-step="'+s+'"'+(s===S.step?' aria-current="step"':'')+'><i aria-hidden="true">'+(done?FG.icon('check'):(i+1))+'</i><span>'+h(COACH.STEP[s].label)+'</span></button>';
 }).join('')+'</div><p class="lc-goal">'+h(COACH.STEP[S.step].goal)+'</p>';
}
const EYE={say:'Say this', ask:'Ask this', do:'Do this', end:'Wrap up'};
function cardHtml(c, l, ctx){
 let out='<p class="lc-eye">'+h(S.end?S.end.label:EYE[c.say&&c.kind==='do'?'say':(c.kind==='ask'&&!c.say?'do':c.kind)])+'</p><h2>'+h(S.end?S.end.pick:c.title)+'</h2>';
 if(c.kind==='end') return out+(S.end?pickHtml(S.end, l, ctx):endsHtml());
 if(c.facts) out+=factsHtml(l);
 if(c.say) out+='<blockquote class="lc-say">'+h(c.say)+'</blockquote>';
 if(c.body) out+='<p class="lc-tip">'+h(c.body)+'</p>';
 if(c.acts) out+=actsHtml(c, l);
 if(c.missing) out+=missingHtml(c.missing, ctx.a);
 if(c.recap) out+=recapHtml(ctx.a);
 if(c.list) out+=ticksHtml(c, l);
 (c.ask||[]).forEach(function(id, i){ out+=askHtml(id, ctx.a[id], c.ask.length>1||c.askTitle?(c.askTitle&&i===c.ask.length-1?c.askTitle:COACH.Q[id].short):''); });
 if(c.answers){ const p=COACH.forStopper(ctx.a.stopper); if(p) out+='<div class="lc-answer"><p class="lc-eye">Say this back</p><blockquote class="lc-say">'+h(p.a)+'</blockquote></div>'; }
 if(c.vm) out+='<details class="lc-vm"><summary>No answer? Leave this voicemail</summary><blockquote class="lc-say">'+h(COACH.voicemail(ctx))+'</blockquote><button type="button" class="btn" data-lc="toend">Skip to the end</button></details>';
 return out;
}
function factsHtml(l){
 const rows=[]; const p=FG.phone.best(l)||FG.phone.primary(l); const t=FG.tasks.of(l);
 if(p){ const st=FG.phone.state(p, l); rows.push(['Phone', '<span class="num">'+h(p.number)+'</span>'+(st.blocked?' <span class="ph-chip bad">Don\'t call</span>':'')]); }
 else rows.push(['Phone', 'None yet']);
 if(t) rows.push(['Planned', h((t.note||FG.TASK_LABEL[t.type])+', '+dueText(t.due_at))]);
 if(l.job_scope) rows.push(['They wrote', h(l.job_scope)]);
 const notes=String(l.notes||'').trim();
 if(notes && notes!==String(l.job_scope||'').trim()) rows.push(['Notes', notes.length>220?'<details class="lc-long"><summary>'+h(notes.slice(0,200))+'… <b>More</b></summary>'+h(notes.slice(200))+'</details>':h(notes)]);
 return '<dl class="lc-facts">'+rows.map(function(r){ return '<div><dt>'+r[0]+'</dt><dd>'+r[1]+'</dd></div>'; }).join('')+'</dl>';
}
function recapHtml(a){
 const k=COACH.known(a);
 return k.length?'<dl class="lc-facts lc-known">'+k.map(function(r){ return '<div><dt>'+h(r.label)+'</dt><dd>'+h(r.value)+'</dd></div>'; }).join('')+'</dl>':'';
}
function missingHtml(ids, a){
 const have={}; COACH.known(a).forEach(function(r){ have[r.id]=1; });
 const miss=ids.filter(function(id){ return !have[id]; });
 return miss.length?'<div class="lc-miss">'+FG.icon('triangle-alert')+'<div><b>Not written down yet</b><span>'+h(miss.map(function(id){ return COACH.Q[id].short; }).join(', '))+'</span><button type="button" class="btn btn--sm" data-lc-step="visit">Fill it in</button></div></div>':'';
}
function actsHtml(c, l){
 const p=FG.phone.best(l), any=FG.phone.list(l).length>0;
 return '<div class="lc-acts">'+c.acts.map(function(a){
  if(a==='call'||a==='text'){
   const off=!p, ic=a==='call'?'phone':'message-square', label=a==='call'?(S.dialed&&S.dialed.kind==='call'?'Call again':'Call'):'Text';
   return '<button type="button" class="btn'+(a==='call'&&!off&&c.acts[0]==='call'&&!c.list?' p':'')+'" data-lc-act="'+a+'"'+(off?' aria-disabled="true"':'')+'>'+FG.icon(ic)+(off&&a==='call'?(any?'Can\'t call':'No phone yet'):label)+'</button>';
  }
  if(a==='maps') return '<button type="button" class="btn" data-lc-act="maps">'+FG.icon('map')+'Directions</button>';
  if(a==='estimates') return '<button type="button" class="btn" data-lc-act="estimates">'+FG.icon('folder-open')+'See estimates</button>';
  return '';
 }).join('')+'</div>';
}
function ticksHtml(c, l){
 const on=logOf(l).t[S.step+'.'+c.id]||[];
 return '<ul class="lc-ticks">'+c.list.map(function(t, i){ return '<li><label><input type="checkbox" data-lc-tick="'+h(c.id)+'" value="'+i+'"'+(on.indexOf(i)>=0?' checked':'')+'><span class="lc-box" aria-hidden="true">'+FG.icon('check')+'</span><span>'+h(t)+'</span></label></li>'; }).join('')+'</ul>';
}
function askHtml(id, v, title){
 const q=COACH.Q[id];
 const head=title?'<h3 id="lcq_'+id+'">'+h(title)+'</h3>':'';
 if(q.type==='text') return '<div class="lc-q">'+(title?'<label class="lc-ql" for="lcf_'+id+'">'+h(title)+'</label>':'')+'<textarea id="lcf_'+id+'" data-lc-field="'+id+'" rows="3" placeholder="'+h(q.placeholder)+'">'+h(v||'')+'</textarea></div>';
 if(q.type==='number') return '<div class="lc-q"><label class="lc-ql" for="lcf_'+id+'">'+h(q.short)+'</label><div class="lc-num"><input id="lcf_'+id+'" type="number" inputmode="numeric" min="0" step="1" data-lc-field="'+id+'" placeholder="'+h(q.placeholder)+'" value="'+h(v==null?'':v)+'"><span>'+h(q.unit)+'</span></div></div>';
 const many=q.type==='many', arr=Array.isArray(v)?v:(v?[v]:[]);
 return '<div class="lc-q" role="group" '+(title?'aria-labelledby="lcq_'+id+'"':'aria-label="'+h(q.short)+'"')+'>'+head+(many?'<p class="lc-many">Tap all that fit</p>':'')+'<div class="lc-opts'+(q.options.length>4?' two':'')+(many?' many':'')+'">'+
  q.options.map(function(o){ const on=arr.indexOf(o)>=0; return '<button type="button" class="lc-opt'+(on?' on':'')+'" aria-pressed="'+on+'" data-lc-q="'+id+'" data-v="'+h(o)+'">'+FG.icon('check')+'<span>'+h(o)+'</span></button>'; }).join('')+'</div></div>';
}
function endsHtml(){
 return '<div class="lc-ends">'+COACH.ends(S.step).map(function(e){ return '<button type="button" class="lc-end'+(e.main?' main':'')+(e.dnc?' danger':'')+'" data-lc-end="'+e.id+'"><span>'+h(e.label)+'</span>'+FG.icon('chevron-down')+'</button>'; }).join('')+'</div>';
}
/* ---- day and time ---- */
const HOURS=[8,9,10,11,12,13,14,15,16,17];
function hourLabel(x){ return (x%12||12)+(x<12?' AM':' PM'); }
function pickHtml(e, l, ctx){
 const due=new Date(S.due), days=[];
 const base=FG.startOfDay?FG.startOfDay():new Date(new Date().setHours(0,0,0,0));
 const far=e.next.days>45?'mo':e.next.days>7?'wk':'', offs=far==='mo'?[30,60,90,120]:far==='wk'?[7,14,21,28]:[0,1,2,3,4,5,6,7];
 const cur=Math.round((new Date(due.getFullYear(),due.getMonth(),due.getDate())-base)/864e5);
 offs.forEach(function(k){
  const d=new Date(base); d.setDate(d.getDate()+k);
  days.push('<button type="button" class="lc-day'+(k===cur?' on':'')+'" aria-pressed="'+(k===cur)+'" data-lc-day="'+k+'"><b>'+(far==='mo'?(k/30)+' mo':far==='wk'?(k/7)+' wk':k===0?'Today':d.toLocaleDateString('en-US',{weekday:'short'}))+'</b><span class="num">'+d.toLocaleDateString('en-US',{month:'short',day:'numeric'})+'</span></button>');
 });
 const clash=e.next.type==='visit'?clashOf(l, due):'';
 return '<div class="lc-days">'+days.join('')+'</div>'+
  '<div class="lc-hours">'+HOURS.map(function(x){ const on=due.getHours()===x&&due.getMinutes()===0; return '<button type="button" class="lc-hour num'+(on?' on':'')+'" aria-pressed="'+on+'" data-lc-hour="'+x+'">'+hourLabel(x)+'</button>'; }).join('')+'</div>'+
  '<label class="lc-ql" for="lcDue">Or pick another time</label><input id="lcDue" type="datetime-local" value="'+h(FG.toLocalInput(S.due))+'">'+
  (clash?'<div class="lc-miss">'+FG.icon('triangle-alert')+'<div><b>'+h(clash)+'</b></div></div>':'')+
  '<label class="lc-ql" for="lcNote">Anything to remember?</label><input id="lcNote" type="text" autocomplete="off" value="'+h(S.note||'')+'" placeholder="'+(e.next.type==='visit'?'Dog in the yard, use the side gate':'Best time to reach them')+'">'+
  (e.text?'<div class="lc-text"><p class="lc-eye">Send this text</p><blockquote class="lc-say">'+h(COACH.textFor(S.step, ctx))+'</blockquote><button type="button" class="btn" data-lc-act="text"'+(FG.phone.best(l)?'':' aria-disabled="true"')+'>'+FG.icon('message-square')+'Open in messages</button></div>':'');
}
/** Another visit within an hour of this time. */
function clashOf(l, due){
 const o=state.find(function(x){ if(x.id===l.id) return false; const t=FG.tasks.of(x); return t&&t.type==='visit'&&Math.abs(new Date(t.due_at)-due)<36e5; });
 return o?'You already have '+(o.name||'another visit')+' at '+FG.fmtTime(new Date(FG.tasks.of(o).due_at))+'.':'';
}
function footHtml(card, cards, l){
 if(S.result) return '';
 if(S.end) return '<button type="button" class="btn" data-lc="unend">Back</button><button type="button" class="btn p lc-go" data-lc="save">Save</button>';
 const back=S.i>0?'<button type="button" class="btn" data-lc="back">Back</button>':'';
 const push=COACH.pushback(S.step, ctxOf(l).variant).length&&cards[0].id!=='blocked'?'<button type="button" class="btn" data-lc="push">They push back</button>':'';
 if(S.i>=cards.length-1) return back;
 const nx=COACH.nextButton(card, {first:S.i===0, canCall:!!FG.phone.best(l), dialed:!!S.dialed});
 return back+push+'<button type="button" class="btn'+(nx.main?' p':'')+' lc-go" data-lc="next">'+nx.label+'</button>';
}
function resultHtml(l){
 const r=S.result, next=C.stepOf(l), t=FG.tasks.of(l);
 const go=r.step!==next&&next!=='check';
 return '<div class="lc-done" role="status"><span class="lc-tick">'+FG.icon('check')+'</span><h2 id="lcTitle">'+h(r.label)+'</h2>'+
  (t?'<p>'+h('Next: '+(t.note||FG.TASK_LABEL[t.type])+', '+dueText(t.due_at)+'.')+'</p>':'<p>Nothing left to do here.</p>')+
  (r.unsent?'<div class="lc-miss">'+FG.icon('triangle-alert')+'<div><b>Only saved on this device</b><span>The CRM could not take it just now.</span><button type="button" class="btn btn--sm" data-lc="resend">Try again</button></div></div>'
   :'<p class="lc-tip">Saved to this lead.'+(r.text?'':' Nothing was sent to the customer.')+'</p>')+
  '<div class="lc-acts"><button type="button" class="btn p" data-lc="close">Done</button>'+(go?'<button type="button" class="btn" data-lc-step="'+next+'">See '+h(COACH.STEP[next].title.toLowerCase())+'</button>':'')+'</div></div>';
}

/* ---------------- finishing a step ---------------- */
function defaultDue(e){
 const l=lead(), t=l&&FG.tasks.of(l);
 // Keep a visit time that is already set when they only confirm it.
 if(e.next.type==='visit'&&e.id!=='moved'&&t&&t.type==='visit'&&new Date(t.due_at)>new Date()) return t.due_at;
 let days=e.next.days;
 if(e.next.type==='visit'&&days===1){ const w=workDays(1)[0]; if(w) days=w.off; }
 if(days===0&&new Date().getHours()>=e.next.hour) return FG.at(1, 9);
 return FG.at(days, e.next.hour);
}
function setBusy(s, on){ s.busy=on; if(S===s||!S) panel.setAttribute('aria-busy', on); }
/**
 * Record how the step ended. The whole ending waits its turn in the save queue, and the log and the next
 * action go to the server together, so an earlier ending can never land on top of a later one.
 */
function finish(){
 const s=S, l=lead(), e=S.end; if(!l||!e||s.busy) return saving;
 // The coach can be closed, or opened on another lead, while this waits for the server: use s, not S, from here on.
 const step=s.step, dialed=s.dialed, note=(s.note||'').trim(), due=e.next?s.due||defaultDue(e):null;
 clearTimeout(s.saveT);
 setBusy(s, true);
 return queueSave(async function(){
  let saved=false;
  const unsaved={}; // stage, status or do not call changes the server has not confirmed: they go with the ending
  try{
   const ctx=ctxOf(l); ctx.a=logOf(l, s).a;
   const p=dialed?{number:dialed.number}:FG.phone.best(l)||FG.phone.primary(l);
   const number=p?p.number:'';
   if(e.dnc){
    const ok=await FG.confirm({title:'Mark as Do Not Call?', message:(number?number+' will':'This lead will')+' be blocked from calls and texts in the CRM for everyone.', confirmLabel:'Mark Do Not Call', danger:true});
    if(!ok) return;
    if(number) await FG.phone.markDnc(l, number, {unsaved:unsaved});
    else { // no number to mark, so block the lead itself, for a number that is added later
     setListStatus(l, activeCause(l), 'Do not contact');
     await FG.sync.patchKeep(l, {list_status:Object.assign({}, l.list_status), status:l.status}, {unsaved:unsaved});
    }
   }
   const move=e.stage&&(!e.from||e.from.indexOf(FG.stageOf(l))>=0)&&FG.stageOf(l)!==e.stage;
   if(move && !(await FG.setStage(l, e.stage, {via:'coach', quiet:true, unsaved:unsaved})) && FG.stageOf(l)!==e.stage) return;
   if(!e.stage && (e.outcome==='no_answer'||e.outcome==='left_vm')) await FG.outcome.applyEffects(l, e.outcome, number, {unsaved:unsaved});
   if(e.done) s.edits.done[e.done]=new Date().toISOString();
   if(e.undone) s.edits.done[e.undone]=undefined;
   s.dirty=false;
   let oldDate=false; // remembered, because the first try already clears it on this device
   const fields=function(from){
    const f=Object.assign({}, unsaved, {coach_log:COACH.withEdits(from.coach_log, s.edits), next_action:e.next?{type:e.next.type, due_at:due, note:e.next.note+(note?'. '+note:'')}:null});
    // The old follow-up date shows again as soon as there is no next action, so it goes with this ending.
    if(from.next_follow_up_at) oldDate=true;
    if(oldDate) f.next_follow_up_at='';
    return f;
   };
   const send=async function(){ const r=await FG.sync.patch(l, fields(l), {rebase:fields}); FG.tasks.reload(); return r.ok; };
   const ok=await send();
   const sum=COACH.summary(step, ctx);
   const type=(step==='visit')?'visit':(e.outcome?'call':'note');
   FG.activity.log(l, {type:type, direction:type==='call'?'outbound':undefined, outcome:type==='call'?e.outcome:'', body:[COACH.STEP[step].title+': '+e.label, sum, note].filter(Boolean).join(' · '), meta:number&&type==='call'?{number:number}:{}});
   saved=true;
   s.dialed=null; s.end=null; s.note=''; s.result={step:step, label:e.label, text:!!e.text, unsent:!ok, send:send};
   FG.repaint(); if(FG.drawer) FG.drawer.refreshIfOpen(l);
   if(S===s){ paint(); panel.focus({preventScroll:true}); }
   else if(ok) FG.toast(e.label+'. Saved to '+(l.name||'this lead')+'.', {kind:'ok'});
   else FG.toast('"'+e.label+'" for '+(l.name||'this lead')+' is only saved on this device so far.', {kind:'err'});
  } finally {
   setBusy(s, false);
   if(S!==s&&!saved){
    flush(s);
    FG.toast('"'+e.label+'" was not saved for '+(l.name||'this lead')+'. Open the coach and try again.', {kind:'err'});
    if(dialed&&!S) FG.outcome.open(l, dialed.number, dialed.kind);
   }
  }
 });
}
/** The server refused the ending: send the same log and next action again, without moving or logging the lead twice. */
function resend(){
 const s=S, r=s.result; if(!r||!r.unsent||s.busy) return;
 setBusy(s, true);
 queueSave(async function(){
  try{ r.unsent=!(await r.send()); }
  finally{ setBusy(s, false); if(S===s&&s.result===r){ paint(); panel.focus({preventScroll:true}); } }
 });
}

/* ---------------- "They push back" ---------------- */
function openPush(){
 const l=lead(), ctx=ctxOf(l), list=COACH.pushback(S.step, ctx.variant);
 const m=FG.modal({title:'They push back', size:'md', className:'lc-push', focus:'.fg-modal-x',
  body:'<div class="lc-pushes">'+list.map(function(p, i){ return '<details name="lcp"><summary>'+h(p.q)+FG.icon('chevron-down')+'</summary><blockquote class="lc-say">'+h(p.a)+'</blockquote></details>'; }).join('')+'</div>'+
   '<div class="lc-never"><b>Never say</b><ul>'+COACH.NEVER.map(function(n){ return '<li>'+FG.icon('ban')+h(n)+'</li>'; }).join('')+'</ul></div>',
  actions:[{label:'Ask the AI coach', icon:'sparkles', onClick:function(){ C.askAi(lead()); }}]});
 return m;
}
/** Leave the step coach for the AI chat, with this lead filled in. */
C.askAi=function(l){
 if(!l) return;
 const ctx=ctxOf(l), step=COACH.STEP[C.stepOf(l)], cat=categoryKey(activeCause(l));
 const known=COACH.known(ctx.a).map(function(r){ return r.label+': '+r.value; }).join('; ');
 pause();
 if(typeof closeProfile==='function') closeProfile();
 goTab('coach');
 lastCoachCategory=cat; lastCoachLeadId=l.id;
 const box=document.getElementById('in-coach');
 box.value='CATEGORY: '+cat+'. I am on '+step.title.toLowerCase()+' with '+(l.name||'a lead')+' in '+(l.city||'the Daytona area')+'. Goal: '+step.goal+(known?' What I know: '+known+'.':'')+(l.notes?' Notes: '+l.notes+'.':'')+' My question: ';
 box.focus(); try{ box.setSelectionRange(box.value.length, box.value.length); }catch(e){}
};

/* ---------------- events ---------------- */
function go(d){ S.dir=d; S.i+=d; flush(); paint(); panel.focus({preventScroll:true}); }
root.addEventListener('click', async function(e){
 if(!S) return;
 if(S.busy&&!e.target.closest('[data-lc="close"]')) return; // the ending is being saved
 const l=lead(); if(!l) return;
 const st=e.target.closest('[data-lc-step]');
 if(st){ flush(); S.step=st.dataset.lcStep; S.i=0; S.dir=1; S.end=null; S.result=null; paint(); return; }
 const act=e.target.closest('[data-lc-act]');
 if(act){ doAct(act.dataset.lcAct, l); return; }
 const opt=e.target.closest('[data-lc-q]');
 if(opt){
  const id=opt.dataset.lcQ, v=opt.dataset.v, many=COACH.Q[id].type==='many';
  const now=logOf(l).a[id];
  if(!many) change('a', id, now===v?undefined:v);
  else {
   const cur=Array.isArray(now)?now.slice():[], i=cur.indexOf(v);
   if(i>=0) cur.splice(i,1); else cur.push(v);
   change('a', id, cur.length?cur:undefined);
  }
  const val=logOf(l).a[id];
  opt.parentNode.querySelectorAll('[data-lc-q]').forEach(function(b){ const on=many?(val||[]).indexOf(b.dataset.v)>=0:val===b.dataset.v; b.classList.toggle('on', on); b.setAttribute('aria-pressed', on); });
  if(id==='stopper') paint();
  return;
 }
 const day=e.target.closest('[data-lc-day]'), hr=e.target.closest('[data-lc-hour]');
 if(day||hr){
  const d=new Date(S.due);
  S.due=day?FG.at(Number(day.dataset.lcDay), d.getHours(), d.getMinutes()):(function(){ d.setHours(Number(hr.dataset.lcHour),0,0,0); return d.toISOString(); })();
  repick(day?'[data-lc-day="'+day.dataset.lcDay+'"]':'[data-lc-hour="'+hr.dataset.lcHour+'"]'); return;
 }
 const end=e.target.closest('[data-lc-end]');
 if(end){
  S.end=COACH.ends(S.step).find(function(x){ return x.id===end.dataset.lcEnd; });
  S.due=S.end.next?defaultDue(S.end):null; S.note='';
  if(S.end.pick){ S.dir=1; paint(); panel.focus({preventScroll:true}); }
  else { const s=S; await finish(); s.end=null; }
  return;
 }
 const b=e.target.closest('[data-lc]'); if(!b) return;
 const k=b.dataset.lc;
 if(k==='close') C.close();
 else if(k==='next') go(1);
 else if(k==='back') go(-1);
 else if(k==='unend'){ S.end=null; S.dir=-1; paint(); }
 else if(k==='toend'){ S.i=99; S.dir=1; paint(); }
 else if(k==='push') openPush();
 else if(k==='save') finish();
 else if(k==='resend') resend();
});
/** Repaint the picker without losing the scroll position or the focused chip. */
function repick(sel){ const y=body.scrollTop; paint(); body.querySelector('.lc-card')?.removeAttribute('data-dir'); body.scrollTop=y; body.querySelector(sel)?.focus({preventScroll:true}); }
root.addEventListener('input', function(e){
 if(!S) return;
 const f=e.target.dataset.lcField;
 if(f){ const v=e.target.value.trim(); change('a', f, v===''?undefined:COACH.Q[f].type==='number'?Math.max(0, Number(v)||0):v); }
 if(e.target.id==='lcNote') S.note=e.target.value;
});
root.addEventListener('change', function(e){
 if(!S) return;
 const t=e.target.dataset.lcTick;
 if(t){ const key=S.step+'.'+t, on=[...body.querySelectorAll('[data-lc-tick="'+t+'"]:checked')].map(function(x){ return Number(x.value); }); change('t', key, on.length?on:undefined); }
 if(e.target.id==='lcDue'){ const v=FG.fromLocalInput(e.target.value); if(v){ S.due=v; repick('#lcDue'); } }
});
document.addEventListener('keydown', function(e){
 if(!S||FG.modalOpen()) return;
 if(e.key==='Escape'){ e.preventDefault(); e.stopPropagation(); C.close(); return; }
 // Shift+Tab from the panel itself goes round to the last button, not out behind the coach.
 if(e.key==='Tab'&&e.shiftKey&&document.activeElement===panel){ const f=FG.focusables(panel); if(f.length){ e.preventDefault(); f[f.length-1].focus(); } e.stopPropagation(); return; }
 FG.trapTab(panel, e);
 e.stopPropagation(); // the Leads page has its own one-key shortcuts behind this
}, true);
async function doAct(a, l){
 if(a==='maps'){ launchUri('https://www.google.com/maps/search/?api=1&query='+encodeURIComponent(l.address?[l.address,l.city].filter(Boolean).join(', '):(l.name||'')+' '+(l.city||'')+' FL')); return; }
 if(a==='estimates'){ const s=S, id=l.id; await flush(); if(S!==s||s.busy) return; pause(); openProfile(id); setTimeout(function(){ document.getElementById('pfEstimateFiles')?.scrollIntoView({block:'start'}); }, 60); return; }
 const p=FG.phone.best(l);
 if(!p){ const any=FG.phone.list(l)[0]; if(any) FG.dial.explainBlocked(l, any, a); else FG.toast('Add a phone number to this lead first.', {kind:'err'}); return; }
 const ok=await FG.dial.start(l, p.number, a, {quiet:true, text:COACH.textFor(S.step, ctxOf(l))});
 if(!ok||!S) return;
 if(a==='text'){ FG.activity.log(l, {type:'text', direction:'outbound', outcome:'attempted', body:'Opened a text to '+p.number, meta:{number:p.number}}); return; }
 S.dialed={number:p.number, kind:a};
 if(S.i===0) go(1); else paint();
}

/* ---------------- entry points: list card, drawer card, coach page ---------------- */
function nextLine(l){
 const t=FG.tasks.of(l), info=C.stepInfo(l);
 if(!t) return {text:'Next: '+info.title.toLowerCase(), cls:''};
 return {text:(t.note||FG.TASK_LABEL[t.type])+', '+dueText(t.due_at), cls:FG.dueBucket(t.due_at)||'', icon:FG.TASK_ICON[t.type]};
}
/** The phone card for one lead (the table cell is hidden on a desktop). */
C.cardCell=function(l){
 const n=nextLine(l), p=FG.phone.primary(l), best=FG.phone.best(l), info=C.stepInfo(l);
 const call=best?'<button type="button" class="btn" data-mb="call">'+FG.icon('phone')+'Call</button>'
  :'<button type="button" class="btn" data-mb="call" aria-disabled="true">'+FG.icon('phone-off')+(p?'Can\'t call':'No phone')+'</button>';
 return '<div class="mb-top"><button type="button" class="mb-open" data-mb="open"><b>'+h(l.name||'(no name)')+'</b><span>'+h(l.address||l.city||'No address yet')+'</span></button>'+FG.stageChip(FG.stageOf(l))+'</div>'+
  '<p class="mb-next '+h(n.cls)+'">'+FG.icon(n.icon||'arrow-down')+'<span>'+h(n.text)+'</span></p>'+
  '<div class="mb-acts">'+call+'<button type="button" class="btn p" data-mb="coach">'+FG.icon('headphones')+'Coach '+h(info.title.toLowerCase())+'</button></div>';
};
document.getElementById('tbody')?.addEventListener('click', function(e){
 const b=e.target.closest('[data-mb]'); if(!b) return;
 const l=FG.leadById(b.closest('tr')?.dataset.id); if(!l) return;
 if(b.dataset.mb==='open') openProfile(l.id);
 if(b.dataset.mb==='coach') C.open(l);
 if(b.dataset.mb==='call'){ const p=FG.phone.best(l); if(p) FG.dial.start(l, p.number, 'call'); else { const any=FG.phone.list(l)[0]; if(any) FG.dial.explainBlocked(l, any, 'call'); else openProfile(l.id); } }
});
/** Coach card at the top of the lead drawer. */
C.paintDrawer=function(l){
 const box=document.getElementById('pfCoach'); if(!box||!l) return;
 if(box.dataset.id!==String(l.id)){
  box.dataset.id=String(l.id);
  const d=box.closest('.drawer'); if(d.classList.contains('show-all')) document.getElementById('pfMore')?.click();
 }
 const step=C.stepOf(l), info=COACH.STEP[step], ni=COACH.STEPS.indexOf(step);
 box.innerHTML=(step==='check'?'':'<ol class="lc-mini" aria-label="Steps">'+COACH.STEPS.map(function(s,i){ return '<li class="'+(i<ni?'done':i===ni?'on':'')+'"'+(i===ni?' aria-current="step"':'')+'>'+h(COACH.STEP[s].label)+'</li>'; }).join('')+'</ol>')+
  '<div class="lc-cta"><div><b>'+h(info.title)+'</b><span>'+h(info.goal)+'</span></div><button type="button" class="btn p" id="pfCoachGo">'+FG.icon('headphones')+'Coach me</button></div>';
};
document.getElementById('pfCoach')?.addEventListener('click', function(e){ if(e.target.closest('#pfCoachGo')){ const l=FG.leadDrawer.current(); if(l) C.open(l); } });
document.getElementById('pfMore')?.addEventListener('click', function(e){
 const d=e.currentTarget.closest('.drawer'), on=d.classList.toggle('show-all');
 e.currentTarget.setAttribute('aria-expanded', on); e.currentTarget.firstChild.textContent=on?'Hide details':'All details';
});
C.showAll=function(){ const d=document.querySelector('#profileDrawer .drawer'); if(d&&!d.classList.contains('show-all')) document.getElementById('pfMore')?.click(); };

/** Coach page: the leads worth coaching now, due first, then new ones. */
C.paintPanel=function(){
 const box=document.getElementById('coachLeads'); if(!box) return;
 const seen={}, pick=[];
 const add=function(l){ if(l&&!seen[l.id]&&isWorkspaceLead(l)&&!isBlocked(l)&&pick.length<5){ seen[l.id]=1; pick.push(l); } };
 FG.tasks.due().forEach(function(t){ add(t.lead); });
 ['new','assessment_booked','estimate_sent','contacted'].forEach(function(s){ state.forEach(function(l){ if(pick.length<5&&FG.stageOf(l)===s) add(l); }); });
 box.innerHTML='<h2>Who are you working with?</h2>'+(pick.length?'<ul>'+pick.map(function(l){ const i=C.stepInfo(l), n=nextLine(l); return '<li><button type="button" data-coach-lead="'+h(String(l.id))+'"><span class="cl-main"><b>'+h(l.name||'(no name)')+'</b><span>'+h(n.text)+'</span></span><span class="cl-step">'+h(i.title)+'</span></button></li>'; }).join('')+'</ul>':'<p class="hint">Add a lead with a phone number and it shows up here.</p>')+
  '<button type="button" class="btn btn--sm" data-coach-all>Pick another lead</button>';
};
document.getElementById('coachLeads')?.addEventListener('click', function(e){
 const b=e.target.closest('[data-coach-lead]'); if(b){ const l=FG.leadById(b.dataset.coachLead); if(l) C.open(l); return; }
 if(e.target.closest('[data-coach-all]')) goTab('leads');
});

/* ---------------- phone list: filters behind one button ---------------- */
const leadsPanel=document.getElementById('p-leads'), fb=document.getElementById('mobFilters');
function filterCount(){
 let n=document.querySelectorAll('#filterChips .fchip[aria-pressed="true"]').length;
 ['industry','cityFilter','chipStage'].forEach(function(id){ if(document.getElementById(id)?.value) n++; });
 if(typeof view!=='undefined'&&view!=='All') n++;
 if(view==='Maintenance'&&document.getElementById('dueThisMonth')?.checked) n++;
 return n;
}
fb&&fb.addEventListener('click', function(){
 const y=fb.getBoundingClientRect().top, on=leadsPanel.classList.toggle('show-filters');
 fb.setAttribute('aria-expanded', on);
 const main=document.getElementById('main'); if(main) main.scrollTop+=fb.getBoundingClientRect().top-y; // the button stays under the thumb
});
/** Called at the end of render() in 06-leads.js. */
C.afterRender=function(){
 if(fb){ const n=filterCount(); fb.querySelector('.mf-n').textContent=n?String(n):''; fb.classList.toggle('has', n>0); fb.setAttribute('aria-label', 'Filters'+(n?', '+n+' on':'')); }
 if(document.getElementById('p-coach')?.classList.contains('on')) C.paintPanel();
};
document.addEventListener('click', function(e){ if(e.target.closest('[data-go="coach"],[data-tab="coach"],[data-p="coach"]')) setTimeout(C.paintPanel, 0); });
document.addEventListener('fg:tasks', function(){ C.paintPanel(); });

/* ---------------- come back to the same card after a phone call reloads the page ---------------- */
(function resume(){
 let r=null, tries=0; try{ r=JSON.parse(sessionStorage.getItem(LS_RESUME)||'null'); }catch(e){}
 if(!r) return;
 const old=Date.now()-r.at>PAUSE_MS;
 (function wait(){
  const l=typeof getToken==='function'&&getToken()?FG.leadById(r.id):null;
  if(!l){ if(++tries<40) setTimeout(wait, 250); return; }
  if(old||S||paused){ logAttempt(r); remember(); }
  else if(r.paused){ paused=r; pausedT=setTimeout(dropPaused, r.at+PAUSE_MS-Date.now()); }
  else C.open(l, {step:r.step, i:r.i, dialed:r.dialed});
 })();
})();
C.paintPanel();
// The list may have been drawn before this file loaded, with its phone cards still empty.
try{ render(); }catch(e){ console.error(e); }
})();
