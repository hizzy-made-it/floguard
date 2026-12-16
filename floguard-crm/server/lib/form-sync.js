import { createHash } from 'node:crypto';
import { restGet, restInsert, restPatch } from './supabase-rest.js';
import { resolveOrgId } from './academy-pg.js';

const text = (x, max = 350) => String(Array.isArray(x) ? x.join(', ') : x ?? '').replace(/\s+/g,' ').trim().slice(0,max);
const norm = x => text(x).toLowerCase();
const phoneKey = v => {
  const d = String(v?.number || v || '').replace(/\D/g,'').replace(/^1(?=\d{10}$)/,'');
  return d.length === 10 ? d : '';
};
const hash = s => createHash('sha256').update(s).digest('hex');
function stableId(key) {
  const h = hash(key);
  return [h.slice(0,8),h.slice(8,12),'8'+h.slice(13,16),'a'+h.slice(17,20),h.slice(20,32)].join('-');
}

// Sales triage only. Missing answers never imply damage or high urgency.
export function assessment(input) {
  const l = {...input.quiz, ...input};
  const fields = [
    ['Property', l.property_type || l.propertyType], ['Issues', l.issues || l.services],
    ['Areas', l.water_location], ['Duration', l.water_duration], ['Frequency', l.frequency],
    ['Extent', l.affected_size], ['Drainage', l.existing_drainage], ['Damage', l.damages],
    ['Timing', l.timeline], ['Photos', Array.isArray(l.photos) && l.photos.length || ''],
    ['Message', text(l.message,4000)]
  ];
  const scope = fields.filter(([,v])=>text(v)).map(([k,v])=>k+': '+text(v,k==='Message'?4000:500)).join(' • ') || 'Scope not supplied. Confirm on callback.';
  let total = 10;
  const gaps = [];
  const add = (n,label) => { total += n; gaps.push(label+' (+'+n+')'); };
  const issue = norm([l.issues,l.water_location,l.message]);
  if (/water inside|interior flooding|water entering|water intrusion/.test(norm([l.damages,l.message]))) add(30,'Interior water reported');
  else if (/foundation|basement|crawl ?space|garage|slab/.test(issue)) add(20,'Structure affected');
  else if (text(l.issues) || text(l.water_location) || text(l.message)) add(10,'Problem described');
  if (/constant|every time|every rain/.test(norm(l.frequency))) add(20,'Recurring water');
  else if (text(l.frequency)) add(8,'Intermittent water');
  if (/never|several|more than|week|2\+/.test(norm(l.water_duration))) add(20,'Persistent water');
  else if (/day|24 hour/.test(norm(l.water_duration))) add(10,'Day-long water');
  if (/asap|urgent|immediate/.test(norm(l.timeline))) add(15,'Urgent request');
  else if (/next month|30 days/.test(norm(l.timeline))) add(8,'Within a month');
  if (/multiple|most|entire/.test(norm(l.affected_size))) add(5,'Multiple areas');
  const grade = total>=85?'A':total>=70?'B':total>=50?'C':total>=30?'D':'F';
  const band = total>=75?'urgent':total>=50?'priority':'monitor';
  const score = {total,grade,band,gaps,source:'form-v1'};
  return {scope,score};
}

const cols = 'id,phone,phones,email,name,address,city';
export async function organization(){
  try { return await resolveOrgId(); }
  catch(e) {
    // The original single-tenant schema has no organizations table.
    if(e.status===404 || e.body?.code==='PGRST205' || e.body?.code==='42P01') return null;
    throw e;
  }
}
export async function checkFormStore(){
  const org = await organization();
  await restGet('leads','select='+cols+',data,notes,updated_at&deleted_at=is.null&limit=1'+(org?'&org_id=eq.'+org:''));
  return true;
}
const live = {get:restGet, insert:restInsert, patch:restPatch, organization};

async function match(db, n, filter) {
  const found = new Set(), addressHits = [];
  const key = phoneKey(n.phone);
  for(let offset=0;;offset+=500){
    const rows = await db.get('leads','select='+cols+filter+'&order=id.asc&limit=500&offset='+offset);
    for(const row of rows){
      if ((n.email && norm(row.email)===n.email) ||
          (key && [row.phone,...(Array.isArray(row.phones)?row.phones:[])].some(p=>phoneKey(p)===key))) found.add(row.id);
      else if(n.address && norm(row.address)===norm(n.address) && norm(row.name)===norm(n.name)
        && (!n.city || !row.city || norm(row.city)===norm(n.city)) && !row.phone && !row.email) addressHits.push(row.id);
    }
    if(rows.length<500) break;
  }
  if(found.size>1) throw new Error('Conflicting CRM identities require review');
  const id = [...found][0] || (addressHits.length===1 && addressHits[0]);
  if(!id) return null;
  const [row] = await db.get('leads','select=*'+filter+'&id=eq.'+id);
  if(!row) throw new Error('Lead changed during form match');
  return row;
}

export async function saveForm(input, sourceId='', db=live, inquiry=false){
  const org = await db.organization();
  const filter = '&deleted_at=is.null'+(org?'&org_id=eq.'+org:'');
  const n = {name:text(input.name,150), email:norm(input.email), phone:text(input.phone,50),
    address:text(input.address,300), city:text(input.city || input.location,100), zip:text(input.zip,15)};
  if(!phoneKey(n.phone) && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(n.email)) throw new Error('Contact required');
  const {scope,score} = assessment(input);
  const at = new Date(Date.parse(input.submitted_at || input.created_at) || Date.now()).toISOString();
  const fingerprint = hash(JSON.stringify([n.email,phoneKey(n.phone),norm(n.address),scope]));
  const event = hash(sourceId || fingerprint+at.slice(0,13));
  const id = stableId((org||'floguard')+'|'+(n.email||phoneKey(n.phone)));
  for(let attempt=0;attempt<4;attempt++){
    const row = await match(db,n,filter);
    const prior = row?.data || {};
    const receipts = prior.form_receipts || [];
    if(receipts.some(r=>r.event===event || (r.fingerprint===fingerprint && Math.abs(Date.parse(r.at)-Date.parse(at))<600000)))
      return {id:row.id, duplicate:true, created:false, score:score.total};
    const latest = !prior.form_at || (at>=prior.form_at && (Date.parse(at)-Date.parse(prior.form_at)>600000 || input.issues?.length || input.frequency || input.timeline || !prior.form_detailed));
    const data = {...prior, form_receipts:[...receipts,{event,fingerprint,at}].slice(-100)};
    if(!inquiry && latest) Object.assign(data,{job_scope:scope,website_score:score,form_at:at,form_contact:n,form_detailed:!!(input.issues?.length || input.frequency || input.timeline)});
    const note = inquiry ? 'Inbound '+text(input.channel,20)+' '+at.slice(0,10)+' | '+text(input.message,500) : ['Website form '+at.slice(0,10), n.name,n.address,n.city,n.phone,n.email,
      'Job scope: '+scope,'Form score '+score.total+'/100 ('+score.band+')',input.page_url].filter(Boolean).join(' | ');
    if(row){
      const patch = {data,notes:[row.notes,note].filter(Boolean).join('\n')};
      for(const [k,v] of Object.entries(n)) if(v && (!text(row[k]) || (k==='name' && !inquiry && (/^(unknown|caller |missed call )/i.test(row.name)||row.name===row.email)))) patch[k]=v;
      const where = 'id=eq.'+row.id+filter+(row.updated_at?'&updated_at=eq.'+encodeURIComponent(row.updated_at):'');
      if(!(await db.patch('leads',where,patch))?.length) continue;
      return {id:row.id,created:false,duplicate:false,score:score.total};
    }
    const list = /hoa|association|condo|property manag/i.test(scope)?'PropertyMgmt':
      /crawl ?space|sump|basement/i.test(scope)?'SumpPump':/foundation|french drain|garage/i.test(scope)?'FrenchDrain':'YardDrainage';
    const commercial = list==='PropertyMgmt' || /commercial/i.test(input.property_type||'');
    try {
      await db.insert('leads',[{id,...(org?{org_id:org}:{}),...n,name:n.name||n.email||n.phone,
        phones:phoneKey(n.phone)?[{number:n.phone,source:'website'}]:[], source:inquiry?'inquiry':'website',
        lead_type:commercial?'commercial':'residential',industry:commercial?'Commercial':'Residential',
        list,lists:[list],notes:note,status:'New',stage:'new',pipeline_status:'new',created_at:at,
        data:{...data,list_status:{[list]:'New'}}}]);
      return {id,created:true,duplicate:false,score:score.total};
    } catch(e){ if(e.status!==409) throw e; }
  }
  throw new Error('Form write conflict');
}
