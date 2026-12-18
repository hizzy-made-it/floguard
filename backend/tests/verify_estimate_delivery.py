import asyncio,sys,os
from unittest.mock import MagicMock,AsyncMock
from types import SimpleNamespace as NS
from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
try: import requests
except ImportError: sys.modules.setdefault('requests',MagicMock())
import field_flow as f
from field_quote import assess,pdf
d=dict(name='QA',address='400 Test Ave',location='Daytona Beach',property_type='Single-family home',damages=['None yet'],existing_drainage=['None'],email='qa@example.com',issues=['standing water'],water_location=['side yard'],message='40 linear feet of French drain. Open access. Gravity outlet to lower lawn on the same lot.')
g=dict(verified=False,reason='parcel unavailable')
p=dict(summary='sample',plan='sample',assumptions='sample',ready=True,flags=[],lines=[dict(code=c,qty=q,basis='test') for c,q in [('MOB-LS',1),('LOC-LS',1),('ELEV-LS',1),('FRENCH-LF',40)]])
rows,total,flags=assess(d,g,p,d)
assert not flags and total==277000 and p['budget_only']
assert pdf(dict(answers=d,geo=g,plan=p,rows=rows,total=total,date='2026-12-18',_id='qa')).startswith(b'%PDF')
for patch in [{'message':'Please estimate drainage'}, {'message':d['message']+' HOA'}, {'property_type':'Commercial'}, {'message':d['message'].replace('40','75')},{'message':d['message'].replace('gravity','pump').replace('Gravity','Pump')},{'damages':['Mold']}]:
    assert assess({**d,**patch},g,p.copy(),d)[2],patch
for geo,plan,state in [(dict(g,reason='multiple parcels or units'),p,d),(dict(g,reason='parcel mismatch or multipart'),p,d),(g,dict(p,ready=False),d),(g,dict(p,flags=['unclear outlet']),d),(g,p,dict(d,address='other'))]:
    assert assess(d,geo,plan.copy(),state)[2]
async def run():
    os.environ['RESEND_API_KEY']='test'
    db=NS(prelim_jobs=AsyncMock())
    flow=f.Flow(db,None,'from','reply')
    flow.block=AsyncMock()
    job={'status':'Submitted','_id':'a','mail':'abc','step':'track','sent':f.now(),'keys':[]}
    for result,expected in [(f.ProviderError(403),'track'),(f.ProviderError(429),'track'),({'id':'abc','last_event':'delivered'},'follow'),({'id':'abc','last_event':'bounced'},'done'),({'id':'different','last_event':'delivered'},'track')]:
        f.http=AsyncMock(side_effect=[result])
        await flow.track(job)
        patch=flow.jobs.update_one.await_args.args[1]['$set']
        assert patch.get('step','track')==expected and f.http.await_args.args[0]=='GET'
    f.http=AsyncMock(return_value={'id':'abc','last_event':'delivered'})
    await flow.track(dict(job,step='done',stop=True))
    patch=flow.jobs.update_one.await_args.args[1]['$set']
    assert 'step' not in patch and 'delivered' in patch
asyncio.run(run())
print('Price-only, risk holds, receipt errors and pause checks passed')
async def webhook_check():
    import base64,hmac,hashlib,json
    from fastapi import HTTPException
    import field_routes as r
    flow=NS(jobs=AsyncMock(),block=AsyncMock())
    fn=next(route.endpoint for route in r.routes(flow).routes if route.path.endswith('/resend'))
    secret=os.urandom(32)
    os.environ['RESEND_WEBHOOK_SECRET']='whsec_'+base64.b64encode(secret).decode()
    mid='00000000-0000-4000-8000-000000000000'
    def request(kind,offset=0):
        raw=json.dumps({'type':kind,'data':{'email_id':mid}}).encode()
        stamp=str(int(f.now())+offset)
        mac=hmac.new(secret,('event.'+stamp+'.').encode()+raw,hashlib.sha256).digest()
        return NS(headers={'svix-timestamp':stamp,'svix-id':'event','svix-signature':'v1,'+base64.b64encode(mac).decode()},body=AsyncMock(return_value=raw))
    tampered=request('email.delivered')
    tampered.body.return_value=b'{}'
    for req in [tampered,request('email.delivered',-500)]:
        try:await fn(req)
        except HTTPException as e:assert e.status_code==401
        else:raise AssertionError('Unverified webhook')
    flow.jobs.find_one.assert_not_awaited()
    job=dict(_id='test',status='Submitted',step='track',keys=['test'])
    flow.jobs.find_one.return_value=job
    await fn(request('email.delivered'))
    assert flow.jobs.update_one.await_args.args[1]['$set']['step']=='follow'
    job.update(delivered=f.now())
    await fn(request('email.delivered'))
    flow.jobs.update_one.assert_awaited_once()
    await fn(request('email.bounced'))
    flow.block.assert_awaited_once()
    job.pop('delivered')
    job.update(step='done',status='Paused',stop=True)
    await fn(request('email.delivered'))
    assert 'step' not in flow.jobs.update_one.await_args.args[1]['$set']
    print('Signed webhook, tamper, stale, replay, bounce and paused receipt checks passed')
asyncio.run(webhook_check())
