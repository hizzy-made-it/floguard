import assert from 'node:assert/strict';
import {enrichAddress,findParcel,geocode,lotSpots,planFrame,sampleFrame} from '../../server/lib/lead-pages/geo.js';
import {map} from '../../server/lib/preliminary.js';
import {storageGetJson} from '../../server/lib/supabase-rest.js';
const ring=[[-81,29],[-80.999,29],[-80.999,29.001],[-81,29.001],[-81,29]];
const pt={lon:-81,lat:29,matched:'415 N HALIFAX AVE, DAYTONA BEACH, FL, 32118'};
const addr='415 N Halifax Avenue, Daytona Beach, FL 32118';
const calls=[];
let state='415 N HALIFAX AVE';
const mock=async (url,options)=>{
  calls.push(url);
  if(url.includes('census.gov'))return Response.json({result:{addressMatches:[{coordinates:{x:-81,y:29},matchedAddress:pt.matched}]}});
  if(url.includes('maps2.vcgov.org'))return new Promise((_,reject)=>options.signal.addEventListener('abort',()=>reject(Error('timeout'))));
  if(url.includes('ca.dep.state.fl.us'))return Response.json({features:[{attributes:{PHY_ADDR1:state,PHY_ZIPCD:32118},geometry:{rings:[ring]}}]});
  if(url.includes('getSamples'))return Response.json({samples:Array.from({length:20},(_,i)=>({locationId:i,value:4+i/100}))});
  if(url.includes('export?')){const [xmin,ymin,xmax,ymax]=new URL(url).searchParams.get('bbox').split(',').map(Number);return Response.json({href:'https://basemap.nationalmap.gov/example.jpg',extent:{xmin,ymin,xmax,ymax}})}
  return new Response(Buffer.concat([Buffer.from([255,216]),Buffer.alloc(3000)]),{headers:{'content-type':'image/jpeg'}});
};
const options={fetchImpl:mock,timeoutMs:30};
const g=await enrichAddress(addr,'Daytona Beach',options);
assert.equal(g.parcel.source,'Florida DEP 2023');
assert.equal(g.parcel.streetMatch,true);
assert.equal(g.elev.points.length,20);
assert.match(g.aerial.credit,/USGS/);
assert.equal(decodeURIComponent(calls[0]).split('Daytona Beach').length,2);
// The estimate PDF asks for a closer picture and a height for every part of it.
const frame=planFrame(ring);
assert.ok(Math.abs((frame.xmax-frame.xmin)/(frame.ymax-frame.ymin)-1.25)<1e-9);
assert.equal(g.grid,null);
const full=async (url,o)=>{
  if(!url.includes('getSamples'))return mock(url,o);
  const pts=JSON.parse(new URLSearchParams(o.body).get('geometry')).points;
  return Response.json({samples:pts.map((p,i)=>({locationId:i,value:i%50===49?'NoData':4+(p[1]-29)*1000}))});
};
const grid=await sampleFrame(frame,{fetchImpl:full,timeoutMs:300});
assert.equal(grid.z.length,grid.nx*grid.ny);
assert.ok(grid.z.every(Number.isFinite));
assert.ok(grid.z[0]>grid.z.at(-1),'north row first');
assert.equal(await sampleFrame(frame,options),null);
const plan=await map({address:addr,city:'Daytona Beach'},{fetchImpl:full,timeoutMs:300});
assert.deepEqual(plan.spots.map(s=>s.name),['North side','East side','South side','West side']);
assert.ok(plan.spots.every(s=>s.u>0&&s.u<1&&s.v>0&&s.v<1));
assert.ok(plan.spots[0].v>plan.spots[2].v&&plan.spots[0].z>plan.spots[2].z);
assert.ok(plan.grid&&plan.width_ft>0);
assert.deepEqual(lotSpots(null),[]);
// The picture's heights wait for the lot's, and losing them leaves the map verified.
let open=0,asked=0;
const single=async (url,o)=>{
  if(!url.includes('getSamples'))return mock(url,o);
  assert.equal(open++,0,'one height request at a time');
  await new Promise(r=>setTimeout(r,20));
  open--;
  return ++asked>1?new Response('busy',{status:503}):full(url,o);
};
const noGrid=await map({address:addr,city:'Daytona Beach'},{fetchImpl:single,timeoutMs:300,heightsMs:300});
assert.equal(asked,3);
assert.equal(noGrid.grid,null);
assert.equal(noGrid.verified,plan.verified);
assert.ok(noGrid.samples>=12);
// One busy answer for the picture's heights is asked again.
let tries=0;
const busyOnce=async (url,o)=>url.includes('getSamples')&&++tries===2?new Response('busy',{status:504}):full(url,o);
const again=await map({address:addr,city:'Daytona Beach'},{fetchImpl:busyOnce,timeoutMs:300,heightsMs:300});
assert.equal(tries,3);
assert.deepEqual(again.grid,plan.grid);
state='415 S HALIFAX AVE';assert.equal(await findParcel(pt,addr,options),null);
state='417 N HALIFAX AVE';assert.equal(await findParcel(pt,addr,options),null);
state='415 N HALIFAX AVE UNIT 216';const units=await enrichAddress(addr,'Daytona Beach',options);assert.equal(units.ambiguous,true);assert.equal(units.parcel,null);
process.env.SUPABASE_URL='https://example.invalid';process.env.SUPABASE_SERVICE_ROLE_KEY='mock';
const oldFetch=global.fetch;
global.fetch=async()=>Response.json({code:'NoSuchKey',statusCode:'404'},{status:400});
assert.equal(await storageGetJson('test','missing'),null);
global.fetch=async()=>Response.json({code:'AccessDenied',statusCode:'403'},{status:400});
await assert.rejects(storageGetJson('test','private'),/AccessDenied/);
console.log('GIS fallback, address, and storage checks passed');
global.fetch=oldFetch;
