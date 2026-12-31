import test from 'node:test';
import assert from 'node:assert/strict';
import {enrichAddress,parcelByAddress,streetLine} from '../../server/lib/lead-pages/geo.js';

const lot=(x)=>[[[x,29],[x+.001,29],[x+.001,29.001],[x,29.001],[x,29]]];
const row=(ADDRFULL,CITYNAME,ZIP1,x=-81)=>({attributes:{ADDRFULL,CITYNAME,ZIP1,LANDSQFT:9000},geometry:{rings:lot(x)}});
const county=(...features)=>{const asked=[];return {asked,fetchImpl:async url=>{asked.push(new URL(url).searchParams.get('where'));return Response.json({features});}};};

test('takes the street out of an address with no commas',()=>{
  assert.equal(streetLine('12 EXAMPLE OAK CIRCLE PORT ORANGE FL 32128','Port Orange'),'12 EXAMPLE OAK CIRCLE');
  assert.equal(streetLine('12 Orange Ave','Orange'),'12 Orange Ave');
  assert.equal(streetLine('12 Example Trail, Ormond Beach, FL','Ormond Beach'),'12 Example Trail');
});
test('finds one lot by the county spelling',async()=>{
  const c=county(row('12 EXAMPLE TR','ORMOND BEACH','32174'),row('12 EXAMPLE OAK DR','ORMOND BEACH','32174'));
  const r=await parcelByAddress('12 Example Trail','Ormond Beach',c);
  assert.equal(c.asked[0],"ADDRFULL LIKE '12 %EXAMPLE%'");
  assert.equal(r.geo.matched,'12 EXAMPLE TR, ORMOND BEACH');
  assert.equal(r.parcel.streetMatch,true);
  assert.equal(r.parcel.ring.length,5);
});
test('takes a nearby town name when the street is the only one in the county',async()=>{
  const r=await parcelByAddress('12 Example Ct, Port Orange, FL','Port Orange',county(row('12 EXAMPLE CT','SOUTH DAYTONA','32119')));
  assert.equal(r.geo.matched,'12 EXAMPLE CT, SOUTH DAYTONA');
});
test('fills in a missing direction only in the same town, and only for one lot',async()=>{
  const east=row('12 E EXAMPLE BLVD','PORT ORANGE','32128'), west=row('12 W EXAMPLE BLVD','PORT ORANGE','32128',-81.1);
  assert.equal((await parcelByAddress('12 Example Blvd','Port Orange',county(east))).geo.matched,'12 E EXAMPLE BLVD, PORT ORANGE');
  assert.equal(await parcelByAddress('12 Example Blvd','Deltona',county(east)),null);
  let unclear=0;
  assert.equal(await parcelByAddress('12 Example Blvd','Port Orange',{...county(east,west),onAmbiguous:()=>unclear++}),null);
  assert.equal(unclear,1);
  assert.equal(await parcelByAddress('12 W Example Blvd','Deltona',county(east)),null);
});
test('the same street in two towns goes by town or zip, never by guess',async()=>{
  const both=[row('12 EXAMPLE AVE','DELAND','32720'),row('12 EXAMPLE AVE','DELTONA','32725',-81.2)];
  assert.equal((await parcelByAddress('12 Example Ave','DeLand',county(...both))).geo.matched,'12 EXAMPLE AVE, DELAND');
  assert.equal((await parcelByAddress('12 Example Ave, FL 32725','',county(...both))).geo.matched,'12 EXAMPLE AVE, DELTONA');
  assert.equal(await parcelByAddress('12 Example Ave','',county(...both)),null);
});
test('units and broken answers find nothing, and quotes never reach the query',async()=>{
  let unclear=0;
  assert.equal(await parcelByAddress('12 Example Ave Unit 4','DeLand',{...county(),onAmbiguous:()=>unclear++}),null);
  assert.equal(unclear,1);
  assert.equal(await parcelByAddress('12 Example Ave','DeLand',{fetchImpl:async()=>new Response('busy',{status:503})}),null);
  const c=county();await parcelByAddress("12 O'Example' OR 1=1 Ave",'DeLand',c);
  assert.equal(c.asked[0],"ADDRFULL LIKE '12 %O%EXAMPLE% OR 1%1%'");
});
test('a slow height service is asked again for an estimate',async()=>{
  let heights=0;
  const fetchImpl=async(url,o)=>{
    if(url.includes('vcgov')&&url.includes('query'))return Response.json({features:[row('12 EXAMPLE TR','ORMOND BEACH','32174')]});
    if(!url.includes('getSamples'))return new Response('no',{status:404});
    if(!heights++)return new Response('busy',{status:504});
    return Response.json({samples:JSON.parse(new URLSearchParams(o.body).get('geometry')).points.map((_,i)=>({locationId:i,value:4}))});
  };
  const r=await enrichAddress('12 Example Trail','Ormond Beach',{plan:true,fetchImpl});
  assert.ok(r.elev.points.length>=12);
  assert.ok(r.grid);
});
