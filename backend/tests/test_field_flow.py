import asyncio, base64, io, os, unittest
from unittest.mock import AsyncMock, patch
from PIL import Image
from field_quote import BOOK, RATES, assess, calculate, pdf
from field_flow import LAYOUT, Flow, ProviderError, lead_fingerprint
from estimate_pdf import Page, content, stages
from field_inbox import OWN, STOP, inbound, voice, voice_text
from field_routes import microsoft_scope, routes
from types import SimpleNamespace
from fastapi import FastAPI
from fastapi.testclient import TestClient

doc={'name':'Example Homeowner','address':'123 Test Way','email':'example@example.org','location':'Daytona Beach',
     'issues':['Water on lawn'],'water_location':['Side yard'],'property_type':'Single-family home'}
plan={'ready':True,'summary':'Water collects beside the home after rain. The owner reported standing water near the lawn.',
      'plan':'Assess a shallow drainage route and confirm the discharge point during the walkthrough.',
      'assumptions':'Verify surface grades, utility locations and access before any work.',
      'lines':[{'code':c,'qty':q,'basis':'Illustrative allowance'} for c,q in [('MOB-LS',1),('LOC-LS',1),('FRENCH-LF',120),('SUMPSYS-EA',1),('SOLID4-LF',40),('GFCI-LS',1),('SOD-SF',200)]]}
brand={'title':'Your Side Yard Plan','start_note':'Check the ground','full_note':'Move water to the pump','intro':'you reported water beside the home. We will check levels first.',
       'told_us':['Water sits on the lawn.','It shows up in the side yard.'],'found':'The lot is nearly level.','found_note':'Maps cannot show buried pipe.',
       'callout_title':'Why levels come first','callout':'Heights show which way water can leave.','excluded':'Interior repairs are not included.',
       'steps':[{'title':'Check levels','body':'We measure the wet area.','phase':'start'},{'title':'Build the drain','body':'We install the drain.','phase':'full'}],
       'changes':['Tree roots','Buried pipe'],'storm':['Take photos','Clear leaves']}
buf=io.BytesIO()
Image.new('RGB',(700,400),'#D4E6E4').save(buf,'JPEG')
geo={'verified':True,'boundary':[[.2,.2],[.65,.27],[.51,.8],[.17,.77]],'credit':'Synthetic test map','aerial':base64.b64encode(buf.getvalue()).decode(),'samples':18,'low':14,'high':16,'lot':8500}
rows,total,flags=assess(doc,geo,plan,doc)
job={'_id':'abcd123456789abc','lead':'1234','geo':geo,'answers':doc,'rows':rows,'plan':plan,'total':total,'date':'2026-12-16','rate_hash':BOOK['sha256'],'step':'deliver','keys':[],'flags':[]}
class Pricing(unittest.TestCase):
 def test_workbook(self):
    self.assertEqual(len(RATES),30)
    self.assertEqual(RATES['SUMPSYS-EA']['cents'],118500)
    self.assertEqual(total,875500)
    self.assertIn('Trade or permit review',flags)
 def test_guards(self):
    for code in ('FRENCH-LF','PUMP-EA','TRENCH-LF','OTHER'):
        with self.assertRaises(ValueError):calculate(plan['lines']+[{'code':code,'qty':1}])
    for q in (0,-1,1.3,float('nan')):
        with self.assertRaises(ValueError):calculate([{'code':'CV-EA','qty':q}])
    self.assertTrue(assess(doc,{},plan,doc)[2])
    self.assertTrue(assess(doc,geo,plan,{'email':'wrong'})[2])
 def test_pdf(self):
    self.assertTrue(pdf(job).startswith(b'%PDF'))
 def test_header_and_footer_on_every_page(self):
    long={**job,'plan':{**plan,'brand':brand},'concept':geo['aerial']}
    codes=[c for c in RATES if c not in ('PUMP-EA','SUMPB-EA','CV-EA','TRENCH-LF','STONE57-CY','FABRIC-SY','PERF4-LF')]
    long['rows'],long['total']=calculate([{'code':c,'qty':1,'basis':'Test','phase':'full'} for c in codes])
    old={**job,'plan':{**plan,'budget_only':True},'geo':{'verified':False}}
    for sample,pages in ((job,3),({**job,'plan':{**plan,'brand':brand}},3),(old,3),(long,None)):
        drawn,put=[],Page.put
        def record(page,x,y,text,*args,**kw):
            drawn.append((page.pages,page.number,text))
            return put(page,x,y,text,*args,**kw)
        with patch.object(Page,'put',record):pdf(sample)
        count=max(p for p,_,_ in drawn)
        self.assertEqual(count,pages or count)
        self.assertGreaterEqual(count,3)
        for n in range(1,count+1):
            texts=[t for p,at,t in drawn if p==count and at==n]
            self.assertEqual(texts.count('PLAN + ESTIMATE'),1)
            self.assertEqual(texts.count('FLOOD SOLUTIONS & MANAGEMENT'),1)
            self.assertIn(f'Page {n} of {count}',texts)
 def test_first_step_keeps_the_total(self):
    for phases in ({},{'ELEV-LS':'start'},{'MOB-LS':'start','LOC-LS':'start','SOLID4-LF':'start'},dict.fromkeys(['MOB-LS','LOC-LS','ELEV-LS','SOLID4-LF','SOD-SF'],'start')):
        priced,amount=calculate([{'code':c,'qty':1,'basis':'Test','phase':phases.get(c)} for c in ['MOB-LS','LOC-LS','ELEV-LS','SOLID4-LF','SOD-SF']])
        start,full,_=stages(priced,{})
        self.assertTrue(start)
        self.assertEqual(sum(r['extended'] for r in start+full),amount)
        self.assertEqual(sorted(r['code'] for r in start+full),sorted(r['code'] for r in priced))
 def test_one_job_has_one_price(self):
    priced,_=calculate([{'code':c,'qty':1,'basis':'Test','phase':'start'} for c in ['MOB-LS','LOC-LS','ELEV-LS','FRENCH-LF']])
    start,full,kind=stages(priced,{})
    self.assertEqual((start,full,kind),(priced,[],'fast_fix'))
    self.assertTrue(content({**job,'rows':priced})['whole'])
 def test_assumptions_reach_the_customer(self):
    text=content({**job,'plan':{**plan,'brand':brand}})
    self.assertEqual(text['callout'],brand['callout'])
    self.assertIn(plan['assumptions'],text['fine'])
    self.assertEqual(content(job)['callout'],plan['assumptions'])
 def test_customer_wording_is_checked(self):
    for change,flag in (({'intro':'We guarantee a dry yard'},'Check proposed wording'),({'storm':['Pay $20']},'Check proposed wording'),
                        ({'steps':[{'title':'Dig','body':'See https://example.org','phase':'full'}]},'Check proposed wording'),
                        ({'title':'x'*60},'Review long scope before sending')):
        self.assertIn(flag,assess(doc,geo,{**plan,'brand':{**brand,**change}},doc)[2])
    self.assertEqual(assess(doc,geo,{**plan,'brand':brand},doc)[2],flags)
 def test_voice(self):
    self.assertEqual(voice('New voicemail from (386) 555-0111','voice-noreply@google.com')['phone'],'3865550111')
    self.assertIsNone(voice('New voicemail from (386) 555-0111','x@example.org'))
    missed=voice('New missed call from (386) 555-0111.','voice-noreply@google.com')
    self.assertEqual((missed['phone'],missed['channel']),('3865550111','call'))
 def test_voice_text(self):
    foot=' To respond to this text message, reply to this email or visit Google Voice. YOUR ACCOUNT HELP CENTER'
    self.assertEqual(voice_text('Google Voice I&#39;m home today'+foot),"I'm home today")
    self.assertEqual(voice_text('Google Voice I need a French drain play message YOUR ACCOUNT'),'I need a French drain')
    self.assertEqual(voice_text('Google Voice Hello pat, You missed a call from (386) 555-0111. call back YOUR ACCOUNT'),'Missed call, no voicemail')
 def test_opt_out(self):
    for text in ('STOP','Stop.','stop please','Please stop','STOP texting me','Please cancel','Unsubscribe','Not interested, thanks',
                 'We are cancelling the visit','quit','Stop the calls'):
        self.assertTrue(STOP.search(text),text)
    for text in ('Can you stop by Thursday?','Stop by anytime','I need to stop the water','Stop the flooding in my garage',
                 'My sump pump quit working','The leak will not stop','When does the crew end?'):
        self.assertFalse(STOP.search(text),text)
 def test_own_replies(self):
    self.assertTrue(OWN.search('Your call is a priority to us. Heath will return your call asap. - HD Connex'))
    self.assertFalse(OWN.search('Your call yesterday was helpful'))
 def test_calendar_scope(self):
    with patch.dict(os.environ,{'FG_VISIT_TIMES_ET':''}):self.assertNotIn('Calendars',microsoft_scope())
    with patch.dict(os.environ,{'FG_VISIT_TIMES_ET':'09:00'}):self.assertIn('Calendars.ReadWrite',microsoft_scope())
 def test_retry(self):
    self.assertEqual(lead_fingerprint(doc),lead_fingerprint({**doc,'email':'EXAMPLE@EXAMPLE.ORG'}))
    self.assertNotEqual(lead_fingerprint(doc),lead_fingerprint({**doc,'message':'Other issue'}))
 def test_access(self):
    app=FastAPI()
    flow=Flow(SimpleNamespace(prelim_jobs=AsyncMock()),None,'','')
    app.include_router(routes(flow))
    client=TestClient(app)
    self.assertEqual(client.post('/flow/crm',json={}).status_code,401)
    self.assertEqual(client.get('/flow/proposal/1/wrong').status_code,404)
    self.assertEqual(client.post('/flow/twilio',data={}).status_code,401)

class Pipeline(unittest.IsolatedAsyncioTestCase):
 async def test_simulation(self):
    db=SimpleNamespace(prelim_jobs=AsyncMock(),flow_blocks=AsyncMock())
    flow=Flow(db,None,'sender','reply')
    flow.send=AsyncMock(return_value='email-id')
    flow.set=AsyncMock()
    db.prelim_jobs.find_one.return_value=None
    db.prelim_jobs.count_documents.return_value=0
    db.flow_blocks.find_one.return_value=None
    safe={**plan,'lines':plan['lines'][:3]}
    import json
    async def service(op,**kw):
        return {'state':doc,'map':geo,'start':{'id':'resp_mock'},'poll':{'text':json.dumps(safe)}}[op]
    j={**job,'step':'prepare'}
    with patch.dict(os.environ,{'RESEND_API_KEY':'test'}),patch('field_flow.crm',side_effect=service),patch('field_flow.http',return_value={'id':'email-id','last_event':'delivered'}):
        for step in ['astra','poll','visual','render','deliver','track','follow']:
            await flow.process(j)
            # A confirmed receipt moves the job straight from track to follow.
            changes=db.prelim_jobs.update_one.await_args.args[1]['$set'] if j['step']=='track' else {**flow.set.await_args.kwargs,'step':flow.set.await_args.args[1]}
            self.assertEqual(changes['step'],step)
            j={**j,**changes}
        self.assertEqual(flow.send.await_count,1)
        self.assertTrue(j['pdf'].startswith(b'%PDF'))
        self.assertTrue(j['delivered'])
    with patch('field_flow.crm',return_value={'stage':'won',**doc}):
        await flow.process({**j,'step':'deliver'})
        self.assertEqual(flow.send.await_count,1)

class Review(unittest.IsolatedAsyncioTestCase):
 async def test_high_risk_stops(self):
    flow=Flow(SimpleNamespace(prelim_jobs=AsyncMock()),None,'','')
    flow.set=AsyncMock()
    await flow.process({**job,'step':'render','flags':['Check property']})
    self.assertEqual(flow.set.await_args.args[1],'review')
 async def test_mailbox_down(self):
    flow=Flow(SimpleNamespace(prelim_jobs=AsyncMock()),None,'','')
    flow.send=AsyncMock()
    flow.set=AsyncMock()
    import time
    await flow.process({**job,'step':'follow','sent':time.time()-3*86400,'follow_index':0})
    self.assertEqual(flow.send.await_count,0)
 async def test_paused(self):
    flow=Flow(SimpleNamespace(prelim_jobs=AsyncMock()),None,'','')
    flow.send=AsyncMock()
    flow.set=AsyncMock()
    await flow.process({**job,'stop':True})
    self.assertEqual(flow.send.await_count,0)

 async def test_redraw_keeps_the_price_and_waits(self):
    import json
    flow=Flow(SimpleNamespace(prelim_jobs=AsyncMock(),files=AsyncMock()),None,'','')
    flow.set=AsyncMock();flow.send=AsyncMock();flow.jobs.count_documents.return_value=0
    changed={**plan,'brand':brand,'lines':[{'code':'MOB-LS','qty':1,'basis':'Other','phase':'full'},{'code':'FRENCH-LF','qty':900,'basis':'Other','phase':'start'}]}
    seen={}
    async def service(op,**kw):
        seen[op]=kw
        return {'state':doc,'start':{'id':'resp_mock'},'poll':{'text':json.dumps(changed)}}[op]
    draft={**job,'redraw':True,'images':[]}
    with patch('field_flow.crm',side_effect=service):
        await flow.process({**draft,'step':'astra'})
        self.assertEqual(seen['start']['lines'],[{'code':r['code'],'qty':r['qty']} for r in rows])
        await flow.process({**draft,'step':'poll','response':'resp_mock','started':0})
    result=flow.set.await_args.kwargs
    self.assertEqual(result['total'],total)
    self.assertEqual([(r['code'],r['qty']) for r in result['rows']],[(r['code'],r['qty']) for r in rows])
    await flow.process({**draft,**result,'flags':[],'step':'render'})
    self.assertEqual(flow.set.await_args.args[1],'review')
    self.assertEqual(flow.set.await_args.kwargs['layout'],LAYOUT)
    self.assertFalse(flow.set.await_args.kwargs['notify_owner'])
    flow.send.assert_not_awaited()
 async def test_removed_lead_ends_its_estimate(self):
    flow=Flow(SimpleNamespace(prelim_jobs=AsyncMock()),None,'','')
    draft=job|{'status':'Review required'}
    with patch('field_flow.crm',side_effect=ProviderError(404,'{"error":"Unknown lead"}')) as crm:await flow.sync(draft)
    self.assertEqual((crm.call_args.args,crm.call_args.kwargs['lead_id']),(('record',),job['lead']))
    flow.jobs.update_one.assert_awaited_once_with({'_id':job['_id']},
        {'$set':{'step':'done','stop':True,'superseded':True},'$unset':{'dirty':'','notify_owner':''}})
    flow.jobs.update_one.reset_mock()
    for error in [ProviderError(409),ProviderError(404,'The deployment could not be found')]:
        with patch('field_flow.crm',side_effect=error),self.assertRaises(ProviderError):await flow.sync(draft)
    flow.jobs.update_one.assert_not_awaited()
 async def test_redraw_picks_only_unsent_drafts_once(self):
    flow=Flow(SimpleNamespace(prelim_jobs=AsyncMock()),None,'','')
    flow.jobs.update_many.return_value=SimpleNamespace(modified_count=0)
    await flow.redraw_drafts()
    query=flow.jobs.update_many.await_args.args[0]
    self.assertEqual((query['step'],query['mail'],query['redraw'],query['layout']),('review',{'$exists':False},{'$ne':LAYOUT},{'$ne':LAYOUT}))
 def test_crm_reports_the_same_layout(self):
    # The worker redraws waiting drafts only when the CRM reports this layout.
    crm=os.path.join(os.path.dirname(__file__),'../../floguard-crm/server/lib/preliminary.js')
    with open(crm) as f:self.assertIn("layout:'"+LAYOUT+"'",f.read())

class Inbox(unittest.IsolatedAsyncioTestCase):
 def flow(self,active=None,prior=None):
    db=SimpleNamespace(prelim_jobs=AsyncMock(),flow_blocks=AsyncMock(),form_requests=AsyncMock())
    db.prelim_jobs.find_one.return_value=active
    db.flow_blocks.find_one.return_value=None
    db.form_requests.find_one.return_value=prior
    flow=Flow(db,None,'sender','owner@example.org')
    flow.send=AsyncMock(return_value='id')
    return flow
 async def run_inbound(self,flow,message,state=None,**contact):
    calls=[]
    async def service(op,**kw):
        calls.append((op,kw))
        return {'id':'lead-1'} if op=='inquiry' else (state or {})
    with patch('field_inbox.crm',side_effect=service):
        await inbound(flow,'event-1',{'phone':'3865550111','channel':'text','message':message,**contact})
    return calls
 async def test_second_message_is_saved(self):
    flow=self.flow(prior={'_id':'event-0','status':'callback'})
    calls=await self.run_inbound(flow,'This is Pat, I need a French drain at 12 Test Way')
    self.assertEqual([c[0] for c in calls],['inquiry'])
    self.assertIn('French drain',calls[0][1]['contact']['message'])
    flow.send.assert_not_awaited()
 async def test_reply_keeps_unsent_estimate(self):
    flow=self.flow(active={'_id':'job'})
    calls=await self.run_inbound(flow,'I just sent the form')
    self.assertEqual([c[0] for c in calls],['inquiry'])
    self.assertEqual(flow.jobs.update_many.await_args.args[0]['mail'],{'$exists':True})
 async def test_form_only_for_new_leads(self):
    known={'phone':'3865550111','email':'pat@example.org'}
    for stage,to,subject in (('new','pat@example.org','Your FloGuard assessment form'),
                             ('contacted','owner@example.org','FloGuard callback needed'),
                             ('estimate_sent','owner@example.org','FloGuard callback needed')):
        flow=self.flow()
        await self.run_inbound(flow,'Any news?',{**known,'stage':stage})
        self.assertEqual(flow.send.await_args.args[:2],(to,subject),stage)
 async def test_opt_out_tells_owner(self):
    flow=self.flow()
    calls=await self.run_inbound(flow,'Please cancel')
    self.assertEqual(calls,[])
    self.assertTrue(flow.db.flow_blocks.update_one.await_count)
    self.assertEqual([c.args[0] for c in flow.send.await_args_list],['owner@example.org'])
 async def test_own_reply_ignored(self):
    flow=self.flow()
    self.assertEqual(await self.run_inbound(flow,'Your call is a priority to us. Thank you. - HD Connex'),[])
    flow.send.assert_not_awaited()

class Receipts(unittest.TestCase):
 def test_signed_delivery_starts_follow_ups(self):
    import hashlib,hmac,json,time
    db=SimpleNamespace(prelim_jobs=AsyncMock(),flow_blocks=AsyncMock())
    mid='00000000-0000-4000-8000-000000000001'
    db.prelim_jobs.find_one.return_value={'_id':'job','step':'track','status':'Submitted to email provider','keys':[]}
    app=FastAPI();app.include_router(routes(Flow(db,None,'','')))
    raw=base64.b64encode(b'k'*24).decode()
    body=json.dumps({'type':'email.delivered','data':{'email_id':mid}})
    stamp=str(int(time.time()))
    good='v1,'+base64.b64encode(hmac.new(b'k'*24,f'evt.{stamp}.{body}'.encode(),hashlib.sha256).digest()).decode()
    with patch.dict(os.environ,{'RESEND_WEBHOOK_SECRET':'whsec_'+raw}):
        client=TestClient(app)
        head={'svix-id':'evt','svix-timestamp':stamp}
        self.assertEqual(client.post('/flow/resend',content=body,headers={**head,'svix-signature':'v1,bad'}).status_code,401)
        self.assertEqual(client.post('/flow/resend',content=body,headers={**head,'svix-signature':good}).status_code,200)
    patch_sent=db.prelim_jobs.update_one.await_args.args[1]['$set']
    self.assertEqual((patch_sent['step'],patch_sent['follow_index']),('follow',0))

class Calendar(unittest.IsolatedAsyncioTestCase):
 async def test_disabled_and_busy(self):
    import field_calendar as cal
    import time
    flow=SimpleNamespace(calendar_token='test',mailbox_live=lambda:True)
    with patch.dict(os.environ,{'FG_VISIT_TIMES_ET':''}):
        self.assertFalse(await cal.openings(flow))
    with patch.dict(os.environ,{'FG_VISIT_TIMES_ET':'09:00,14:00'}):
        slots=cal.candidates(time.time())
        first=min(slots)
        event={'start':{'dateTime':cal.iso(first)},'end':{'dateTime':cal.iso(first+3600)},'showAs':'busy'}
        with patch('field_calendar.http',return_value={'value':[event]}):
            free=await cal.openings(flow)
            self.assertNotIn(first,free)
            self.assertEqual(len(free),len(slots)-1)
