import test from 'node:test';
import assert from 'node:assert/strict';
import { assessment, saveForm } from '../../server/lib/form-sync.js';

const input={name:'Test Example', phone:'+1 386 555 0123', email:'Test@example.org', address:'1 Test St',
 location:'Daytona Beach', issues:['Standing water'], water_location:['Front yard'],
 damages:['Water inside the home'], frequency:"It's constant", timeline:'ASAP',
 affected_size:'Multiple areas', water_duration:'Several days', existing_drainage:['Gutters'], message:'Check driveway'};
function memory(rows=[]){
 return {rows,organization:async()=>null,
  async get(table,q){assert.equal(table,'leads');const id=q.match(/&id=eq\.([^&]+)/)?.[1];
    return structuredClone(id?rows.filter(x=>x.id===id):rows);},
  async insert(table,[r]){if(rows.some(x=>x.id===r.id))throw Object.assign(Error(),{status:409}); rows.push(r); return [r];},
  async patch(table,q,p){const r=rows.find(x=>q.startsWith('id=eq.'+x.id));Object.assign(r,p);return [r];}};
}
test('concurrent submission, duplicate delivery and changed scope',async()=>{
 const db=memory();
 await Promise.all([saveForm(input,'a',db),saveForm(input,'a',db)]);
 assert.equal(db.rows.length,1);
 const row=db.rows[0];
 assert.equal(row.email,'test@example.org');
 assert.equal(row.address,'1 Test St');
 assert.equal(row.data.website_score.total,100);
 assert.match(row.data.job_scope,/Gutters/);
 assert.equal((await saveForm({...input,phone:'(386) 555-0123'},'b',db)).duplicate,true);
 row.notes+='\nAppointment Thursday';row.phone_dnc=true;row.stage='contacted';
 await saveForm({...input,message:'Also check garage'},'c',db);
 assert.equal(row.data.form_receipts.length,2);
 assert.match(row.data.job_scope,/garage/);
 assert.match(row.notes,/Appointment Thursday/);
 assert.equal(row.phone_dnc,true);assert.equal(row.stage,'contacted');
});
test('secondary phone, email only, alternate data and ambiguous identity',async()=>{
 const db=memory([{id:'x',phones:[{number:'3865550123'}],name:'Caller 123',address:'Confirmed',data:{}}]);
 await saveForm(input,'a',db);
 assert.equal(db.rows[0].address,'Confirmed');
 assert.equal(db.rows[0].name,input.name);
 await saveForm({...input,phone:'',email:'TEST@EXAMPLE.ORG'},'b',db);
 assert.equal(db.rows.length,1);
 db.rows.push({id:'y',email:'alternate@example.org'});
 await assert.rejects(saveForm({...input,email:'alternate@example.org'},'c',db), /Conflicting/);
 assert.equal(db.rows.length,2);
});
test('no missing data assumed',()=>{
 const a=assessment({});assert.equal(a.score.total,10);assert.match(a.scope,/not supplied/);
});
