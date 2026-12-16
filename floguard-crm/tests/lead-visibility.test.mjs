import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

const src = readFileSync(new URL('../public/crm/js/06-leads.js', import.meta.url), 'utf8');
const rules = src.slice(src.indexOf('const contactIds'), src.indexOf('function industries'));
const eligible = runInNewContext(rules + '\nrefreshContactIndex(); isWorkspaceLead', {
  loadActivities: () => [{lead_id: 100, type:'visit'}, {lead_id: 101, type:'note'}],
  leadKeyOf: l => l.name
});

test('a contact channel or prior outreach is enough on its own', () => {
  for (const row of [
    {phone:'(386) 555-0123'}, {phones:[{number:'+13865550123'}]}, {email:'a@example.org'},
    {stage:'contacted'}, {list_status:{YardDrainage:'Quoted'}}, {id:100},
    {has_contact_history:true}, {stage:'assessment_booked'}
  ]) assert.equal(eligible(row), true, JSON.stringify(row));
});

test('map-only records, notes and system events stay off Leads', () => {
  for (const row of [
    {phone:' ', email:'—', stage:'new', parcel_id:'123'}, {phones:[{}], email:'N/A'},
    {id:101, last_activity_at:'2026-12-15'}, {status:'Archived'}, {status:'Do not contact'}
  ]) assert.equal(eligible(row), false, JSON.stringify(row));
});
