import asyncio, base64, io, os, unittest
from unittest.mock import AsyncMock, patch
from PIL import Image
from field_quote import RATES, assess, calculate, pdf
from field_flow import Flow, lead_fingerprint
from field_inbox import voice
from field_routes import routes
from types import SimpleNamespace
from fastapi import FastAPI
from fastapi.testclient import TestClient

doc={'name':'Example Homeowner','address':'123 Test Way','email':'example@example.org','location':'Daytona Beach',
     'issues':['Water on lawn'],'water_location':['Side yard'],'property_type':'Single-family home'}
plan={'ready':True,'summary':'Water collects beside the home after rain. The owner reported standing water near the lawn.',
      'plan':'Assess a shallow drainage route and confirm the discharge point during the walkthrough.',
      'assumptions':'Verify surface grades, utility locations and access before any work.',
      'lines':[{'code':c,'qty':q,'basis':'Illustrative allowance'} for c,q in [('MOB-LS',1),('LOC-LS',1),('FRENCH-LF',120),('SUMPSYS-EA',1),('SOLID4-LF',40),('GFCI-LS',1),('SOD-SF',200)]]}
buf=io.BytesIO()
Image.new('RGB',(700,400),'#D4E6E4').save(buf,'JPEG')
geo={'verified':True,'boundary':[[.2,.2],[.65,.27],[.51,.8],[.17,.77]],'credit':'Synthetic test map','aerial':base64.b64encode(buf.getvalue()).decode(),'samples':18,'low':14,'high':16,'lot':8500}
rows,total,flags=assess(doc,geo,plan,doc)
job={'_id':'abcd123456789abc','lead':'1234','geo':geo,'answers':doc,'rows':rows,'plan':plan,'total':total,'date':'2026-12-16','step':'deliver','keys':[],'flags':[]}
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
 def test_voice(self):
    self.assertEqual(voice('New voicemail from (386) 555-0111','voice-noreply@google.com')['phone'],'3865550111')
    self.assertIsNone(voice('New voicemail from (386) 555-0111','x@example.org'))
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
    with patch.dict(os.environ,{'RESEND_API_KEY':'test'}),patch('field_flow.crm',side_effect=service),patch('field_flow.http',return_value={'last_event':'delivered'}):
        for step in ['astra','poll','visual','render','deliver','track','follow']:
            await flow.process(j)
            self.assertEqual(flow.set.await_args.args[1],step)
            j={**j,**flow.set.await_args.kwargs,'step':step}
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
