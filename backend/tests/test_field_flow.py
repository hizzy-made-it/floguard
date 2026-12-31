import asyncio, base64, io, os, unittest
from unittest.mock import AsyncMock, patch
from PIL import Image
from field_quote import BOOK, RATES, assess, calculate, measured_budget, pdf
from field_flow import kept_lines, LAYOUT, Flow, ProviderError, lead_fingerprint, letter
from estimate_map import check_map, drawn_feet, survey, work_map
from estimate_pdf import Page, content, price_lines, prices, stages, work_rows
from field_inbox import OWN, STOP, inbound, voice, voice_text
from field_routes import microsoft_scope, owner_note, routes, summary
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
    self.assertEqual(len(RATES),31)
    self.assertEqual([c for c,r in RATES.items() if not r['cell']],['CHANNEL-LF'])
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
 def test_budget_exception_takes_one_drain_length(self):
    asked={'message':'50 ft French drain. Open access. Gravity outlet to lower lawn on the same lot.','property_type':'Single-family home','damages':['None'],'existing_drainage':['None']}
    away={'verified':False,'reason':'parcel unavailable'}
    basic=[{'code':c,'qty':1} for c in ('MOB-LS','LOC-LS','ELEV-LS')]
    once,_=calculate(basic+[{'code':'FRENCH-LF','qty':50}])
    twice,_=calculate(basic+[{'code':'FRENCH-LF','qty':20,'phase':'start'},{'code':'FRENCH-LF','qty':50,'phase':'full'}])
    self.assertTrue(measured_budget(asked,away,once))
    self.assertFalse(measured_budget(asked,away,twice))
 def test_pdf(self):
    self.assertTrue(pdf(job).startswith(b'%PDF'))
 def test_the_town_is_named_once(self):
    for address,town,want in (('12 Example Trail, New Smyrna FL. 32168, New Smyrna','New Smyrna Beach',('12 Example Trail','New Smyrna Beach, FL 32168')),
                              ('12 Example St, D, DeLand','DeLand',('12 Example St','D, DeLand')),('12 DeLand Ave, DeLand, FL','DeLand',('12 DeLand Ave','DeLand')),
                              ('12 Example Ave, St Example','St. Example',('12 Example Ave','St. Example')),
                              ('12 Example Ct, Port Orange, FL','Port Orange',('12 Example Ct','Port Orange')),('12 Example Dr','Ormond Beach',('12 Example Dr','Ormond Beach')),
                              ('12 Example Ave, Unit 4, DeLand','DeLand',('12 Example Ave','Unit 4, DeLand')),('12 EXAMPLE CIR PORT ORANGE FL 32128','Port Orange',('12 EXAMPLE CIR PORT ORANGE FL 32128','')),
                              ('12 Example Ave, DeLand, FL','',('12 Example Ave','DeLand, FL'))):
        page=content({**job,'answers':{**doc,'address':address,'location':town}})
        self.assertEqual((page['street'],page['rest']),want)
 def test_a_question_in_the_callout_keeps_its_own_mark(self):
    for title,want in (('Why check first?','Why check first?'),('Why levels come first.','Why levels come first.')):
        put,seen=Page.put,[]
        with patch.object(Page,'put',lambda self,x,y,text,*a,**k:(seen.append(text),put(self,x,y,text,*a,**k))[1]):
            pdf({**job,'plan':{**plan,'brand':{**brand,'callout_title':title}}})
        self.assertIn(want,seen)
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
        # A redraw fills in missing stages without moving either price.
        redrawn,_=calculate(kept_lines(priced))
        self.assertEqual(prices(redrawn),prices(priced))
        self.assertTrue(all(r['phase'] for r in redrawn))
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

class Drawing(unittest.TestCase):
 site={**geo,'width_ft':200,'boundary':[[.1,.1],[.9,.1],[.9,.9],[.1,.9]],'grid':{'nx':2,'ny':2,'z':[12,12,10,10]}}
 def test_keeps_what_is_on_the_lot(self):
    at=lambda x,y:{'x':x,'y':y}
    spots,marks=survey(self.site,[{'name':n,**at(50,y)} for n,y in [('Rear yard',20),('Patio',50),('Front lawn',80),('Road',97)]],
        [{'kind':'drain','label':'Check drain route','points':[at(20,20),at(20,80)]},{'kind':'drain','label':'Off the lot','points':[at(20,20),at(2,20)]},
         {'kind':'check','label':'Check the $ corner','points':[at(30,30)]},{'kind':'channel','label':'One point','points':[at(30,30)]}])
    # North is up, so the first row of heights is the rear yard.
    self.assertEqual([(s['name'],s['z']) for s in spots],[('Rear yard',12),('Patio',11),('Front lawn',10)])
    self.assertEqual([m['label'] for m in marks],['Check drain route','Check the corner'])
    # 60% of a picture that is 400 high for 700 wide, at 200 ft across.
    self.assertAlmostEqual(drawn_feet(self.site,marks[0]['points']),200*.6*400/700,places=1)
    self.assertEqual(survey({**self.site,'verified':False},[],[]),([],[]))
 def test_long_price_lists_share_lines_and_keep_the_sum(self):
    codes=[('MOB-LS',1),('LOC-LS',1),('FRENCH-LF',110),('CO-EA',2),('SUMPSYS-EA',2),('ALARM-EA',2),('GFCI-LS',1),('SOLID4-LF',100),('POPUP-EA',2),('HAUL-CY',9),('SOD-SF',430),('BED-LS',1)]
    priced,amount=calculate([{'code':c,'qty':q,'basis':'Test','phase':'full'} for c,q in codes])
    lines=work_rows(priced)
    self.assertEqual(sum(cents for _,cents in lines),amount)
    self.assertLessEqual(len(lines),7)
    self.assertIn('Haul excess soil (~9 cu yd) and restore sod (~430 sq ft)',[text for text,_ in lines])
    self.assertIn('Sump basin and pump (2), high-water alarm (2) and GFCI circuit',[text for text,_ in lines])
    short=work_rows([r for r in priced if r['code'] in ('SOLID4-LF','POPUP-EA')])
    self.assertEqual(len(short),2)
 def test_drops_a_run_that_leaves_a_notched_lot(self):
    lot={**self.site,'boundary':[[.1,.1],[.9,.1],[.9,.9],[.6,.9],[.6,.3],[.4,.3],[.4,.9],[.1,.9]]}
    runs=[{'kind':'pipe','label':label,'points':[{'x':x,'y':y} for x,y in at]} for label,at in
          [('Across the notch',[(20,20),(80,20)]),('Around it',[(20,20),(20,80),(80,80),(80,20)])]]
    self.assertEqual([m['label'] for m in survey(lot,[],runs)[1]],['Around it'])
 def test_drops_a_run_across_a_narrow_notch(self):
    lot={**self.site,'boundary':[[.1,.1],[.9,.1],[.9,.9],[.4825,.9],[.4825,.3],[.4425,.3],[.4425,.9],[.1,.9]]}
    run=[{'kind':'pipe','label':'Pipe','points':[{'x':20,'y':20},{'x':80,'y':20}]}]
    self.assertEqual(survey(lot,[],run)[1],[])
    self.assertEqual(len(survey(self.site,[],run)[1]),1)
 def test_both_maps_use_the_same_spots(self):
    spots=[{'name':n,'u':.4,'v':v,'z':10.4} for n,v in (('Front bed',.2),('Patio',.5),('Rear yard',.8))]
    seen=[]
    def draws(geo,*rest):
        seen.append(rest[0] if rest else geo['spots']);return check_map(self.site)
    with patch('estimate_pdf.ground_map',side_effect=draws),patch('estimate_pdf.check_map',side_effect=draws):
        pdf({**job,'geo':{**self.site,'spots':[{'name':'Old spot','u':.5,'v':.5,'z':11}]},'plan':{**plan,'brand':brand,'marks':[],'spots':spots}})
    self.assertEqual(seen,[spots,spots])
 def test_flags_a_run_longer_than_its_price(self):
    marks=[{'kind':'drain','label':'French drain','points':[{'x':20,'y':20},{'x':20,'y':80}]}]
    for feet,more in ((40,1),(80,0)):
        drawn={**plan,'marks':marks,'lines':[{'code':'FRENCH-LF','qty':feet,'basis':'Test'}]}
        flags=assess(doc,self.site,drawn,doc)[2]
        self.assertIn('Check the drawn work and lengths on the map',flags)
        self.assertEqual(sum('is priced' in f for f in flags),more)
 def test_map_and_page_use_the_drawing(self):
    marks=[{'kind':k,'label':k.title(),'points':p} for k,p in [('drain',[[.2,.2],[.2,.8]]),('pipe',[[.3,.3],[.6,.3],[.6,.6]]),('channel',[[.4,.5],[.5,.5]]),
                                                             ('grade',[[.5,.2],[.8,.2]]),('check',[[.7,.7]]),('outlet',[[.3,.15]])]]
    drawn={**job,'geo':self.site,'plan':{**plan,'brand':brand,'marks':marks,'spots':[{'name':'Front bed','u':.4,'v':.2,'z':10.4}]}}
    self.assertEqual([s['name'] for s in content(drawn)['spots']],['Front bed'])
    self.assertIn('route allowances',content(drawn)['check_caption'])
    self.assertNotEqual(work_map(self.site,marks).read(),check_map(self.site).read())
    self.assertTrue(pdf(drawn).startswith(b'%PDF'))
 def test_same_item_in_both_stages(self):
    line=lambda code,qty,phase:{'code':code,'qty':qty,'basis':'Test','phase':phase}
    priced,amount=calculate([line('MOB-LS',1,'start'),line('LOC-LS',1,'start'),line('ELEV-LS',1,'start'),line('SOLID4-LF',85,'start'),line('SOLID4-LF',30,'full'),line('FRENCH-LF',95,'full')])
    start,full,kind=stages(priced,{})
    self.assertEqual(([r['qty'] for r in start],[r['qty'] for r in full],kind),([1,1,1,85],[30,95],'fast_fix'))
    self.assertEqual(sum(r['extended'] for r in start+full),amount)
    self.assertEqual([w for w,_ in work_rows(start)][0],'Site setup, utility coordination and laser level checks')
    for twice in ('MOB-LS','SOLID4-LF'):
        phases=('start','full') if twice=='MOB-LS' else ('start','start')
        with self.assertRaises(ValueError):calculate([line(twice,1,p) for p in phases])

class Prices(unittest.IsolatedAsyncioTestCase):
 def cases(self):
    line=lambda code,qty,phase:{'code':code,'qty':qty,'basis':'Test','phase':phase}
    basic=[line(c,1,'start') for c in ('MOB-LS','LOC-LS','ELEV-LS')]
    for lines,want in (([*basic,line('SOLID4-LF',85,'start'),line('FRENCH-LF',95,'full')],['Fast fix','Full system']),
                       ([line('ELEV-LS',1,'start'),line('MOB-LS',1,'full'),line('SOD-SF',200,'full')],['Site assessment','Full system']),
                       ([line('ELEV-LS',1,'start')],['Site assessment','Full system']),
                       ([*basic,line('FRENCH-LF',40,'start')],['Full job'])):
        priced,amount=calculate(lines)
        yield {**job,'rows':priced,'total':amount},want
 async def test_pdf_email_page_and_crm_show_the_same_prices(self):
    for sample,labels in self.cases():
        flow=Flow(SimpleNamespace(prelim_jobs=AsyncMock()),None,'','')
        flow.set=AsyncMock()
        drawn,put=[],Page.put
        def record(page,x,y,text,*args,**kw):
            drawn.append(text);return put(page,x,y,text,*args,**kw)
        with patch.object(Page,'put',record):await flow.process({**sample,'step':'render'})
        done={**sample,**flow.set.await_args.kwargs}
        shown=done['prices']
        self.assertEqual(shown,prices(sample['rows']))
        self.assertIn(shown['full'],(sample['total'],None))
        self.assertEqual([a for a,_ in price_lines(shown)],labels)
        with patch('field_flow.crm') as crm:await flow.sync(done)
        self.assertEqual(crm.call_args.kwargs['info']['prices'],shown)
        self.assertEqual(summary(done)['prices'],shown)
        app=FastAPI();flow.jobs.find_one.return_value={**done,'status':'Delivered'}
        app.include_router(routes(flow))
        with patch.dict(os.environ,{'LEAD_FORWARD_SECRET':'x'*32}):page=TestClient(app).get(flow.link(done).split('.app/api')[1]).text
        email=letter(done,'https://example.org')
        amounts=[text for _,text in price_lines(shown) if text!='After review']
        self.assertTrue(amounts)
        for text in amounts:
            self.assertIn(text,drawn)
            self.assertIn(text,page)
            self.assertIn(text,email)
 def test_new_price_drops_the_old_ones(self):
    self.assertIsNone(summary({**job,'status':'Queued','pdf':None,'prices':{'first':1}})['prices'])
 def test_letter_greets_people_by_name(self):
    for name,hello in (('Pat Example','Hi Pat,'),('Pat & Sam Example','Hi Pat & Sam Example,'),('','Hi,')):
        self.assertTrue(letter({**job,'answers':{**doc,'name':name}},'').startswith(hello+'\n'))
 async def test_emailing_unreviewed_estimates_is_off_until_switched_on(self):
    on={'FG_EMAIL_UNREVIEWED':'1'}
    for env,change,step in (({},{},'review'),(on,{},'deliver'),({**on,'FG_REVIEW_ALL':'1'},{},'review'),(on,{'hold':True},'review'),(on,{'redraw':LAYOUT},'review'),
                            (on,{'flags':['Check proposed wording']},'review'),(on,{'flags':['Confirm recipient']},'review')):
        flow=Flow(SimpleNamespace(prelim_jobs=AsyncMock()),None,'','')
        flow.set=AsyncMock()
        with patch.dict(os.environ,env):await flow.process({**job,'flags':['Check the drawn work and lengths on the map'],**change,'step':'render'})
        self.assertEqual(flow.set.await_args.args[1],step,(env,change))
    self.assertEqual(flow.set.await_args.kwargs['approval_mode'],'Review')
 async def test_an_unreviewed_send_still_checks_the_person(self):
    for env,state,sent in (({},doc,0),({'FG_EMAIL_UNREVIEWED':'1'},doc,1),({'FG_EMAIL_UNREVIEWED':'1'},{**doc,'email':'other@example.org'},0)):
        flow=Flow(SimpleNamespace(prelim_jobs=AsyncMock(),flow_blocks=AsyncMock()),None,'','')
        flow.set=AsyncMock();flow.send=AsyncMock(return_value='m')
        flow.jobs.find_one.return_value=None;flow.db.flow_blocks.find_one.return_value=None
        with patch.dict(os.environ,env),patch('field_flow.crm',return_value=state):
            await flow.process({**job,'flags':['Check the drawn work and lengths on the map'],'pdf':b'%PDF','step':'deliver'})
        self.assertEqual(flow.send.await_count,sent)

class Renew(unittest.IsolatedAsyncioTestCase):
 sent={**job,'mail':'m1','sent':1,'status':'Customer replied','stop':True,'step':'done','pdf':b'%PDF'}
 async def test_only_a_sent_older_estimate_gets_a_new_version(self):
    for change,want in (({},True),({'layout':LAYOUT},False),({'mail':None},False),({'superseded':True},False),({'status':'Declined'},False)):
        self.assertEqual(summary({**self.sent,**change})['renew'],want,change)
    flow=Flow(SimpleNamespace(prelim_jobs=AsyncMock()),None,'','')
    version=await flow.renew(self.sent)
    flow.jobs.update_many.assert_not_awaited()
    where,change=flow.jobs.update_one.await_args.args
    self.assertNotEqual(version,self.sent['_id'])
    self.assertEqual((where,set(change)),({'_id':version},{'$setOnInsert'}))
    new=change['$setOnInsert']
    self.assertEqual((new['beside'],new['hold'],new['lead'],'stop' in new,'mail' in new),(self.sent['_id'],True,job['lead'],False,False))
 async def test_the_sent_one_stays_until_the_new_one_is_emailed(self):
    new={**job,'_id':'new','beside':'old','hold':True,'status':'Review required','pdf':b'%PDF','stop':False}
    flow=Flow(SimpleNamespace(prelim_jobs=AsyncMock(),flow_blocks=AsyncMock()),None,'','')
    flow.send=AsyncMock(return_value='m2');flow.jobs.find_one.return_value=None;flow.db.flow_blocks.find_one.return_value=None
    with patch('field_flow.crm',return_value=doc) as crm:
        await flow.sync(new)
        crm.assert_not_called()
        await flow.process({**new,'step':'render'})
        self.assertEqual(flow.jobs.update_one.await_args_list[1].args[1]['$set']['step'],'review')
        flow.jobs.update_one.reset_mock()
        await flow.process({**new,'step':'deliver','approved':'Test'})
        flow.jobs.update_one.assert_any_await({'_id':'old'},{'$set':{'superseded':True,'stop':True}})
        await flow.sync({**new,'approved':'Test'})
        self.assertEqual(crm.call_args.args,('record',))
    self.assertIn('It replaces the one we sent you before',flow.send.await_args.args[2])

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
        return {'state':doc,'map':{**geo,'grid':{'nx':16,'ny':12,'z':[5+i/100 for i in range(192)]}},'start':{'id':'resp_mock'},'poll':{'text':json.dumps(safe)}}[op]
    j={**job,'step':'prepare'}
    with patch.dict(os.environ,{'RESEND_API_KEY':'test'}),patch('field_flow.crm',side_effect=service),patch('field_flow.http',return_value={'id':'email-id','last_event':'delivered'}):
        for step in ['astra','poll','visual','render','review','track','follow']:
            if j['step']=='review':
                # Lengths read from a map wait for a person, however simple the job.
                self.assertEqual((flow.send.await_count,len(j['flags'])),(0,1))
                j={**j,'step':'deliver','approved':'Test'}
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
        self.assertEqual(seen['start']['lines'],[{k:r[k] for k in ('code','qty','phase')} for r in kept_lines(rows)])
        self.assertTrue(all(l['phase'] for l in seen['start']['lines']))
        await flow.process({**draft,'step':'poll','response':'resp_mock','started':0})
    result=flow.set.await_args.kwargs
    self.assertEqual(result['total'],total)
    self.assertEqual(prices(result['rows']),prices(rows))
    self.assertNotIn('pdf',result)
    self.assertEqual([(r['code'],r['qty']) for r in result['rows']],[(r['code'],r['qty']) for r in rows])
    await flow.process({**draft,**result,'flags':[],'step':'render'})
    self.assertEqual(flow.set.await_args.args[1],'review')
    self.assertEqual(flow.set.await_args.kwargs['layout'],LAYOUT)
    self.assertFalse(flow.set.await_args.kwargs['notify_owner'])
    flow.send.assert_not_awaited()
    # A draft marked for a new plan is priced again, and still waits.
    with patch('field_flow.crm',side_effect=service):
        await flow.process({**draft,'replan':True,'step':'astra'})
        self.assertIsNone(seen['start']['lines'])
        await flow.process({**draft,'replan':True,'step':'poll','response':'msgbatch_mock','started':0})
    again=flow.set.await_args.kwargs
    # The old PDF shows the old price, so it goes until the new one is drawn.
    self.assertIn('pdf',again);self.assertIsNone(again['pdf'])
    self.assertEqual([(r['code'],r['qty']) for r in again['rows']],[('MOB-LS',1),('FRENCH-LF',900)])
    await flow.process({**draft,**again,'replan':True,'flags':[],'step':'render'})
    self.assertEqual(flow.set.await_args.args[1],'review')
    flow.send.assert_not_awaited()
 async def test_long_wait_for_a_background_answer(self):
    import time
    flow=Flow(SimpleNamespace(prelim_jobs=AsyncMock()),None,'','')
    flow.set=AsyncMock()
    with patch('field_flow.crm',return_value={'status':'in_progress'}):
        for answer,hours,step in [('resp_a',1,'review'),('msgbatch_a',1,'poll'),('msgbatch_a',7,'review')]:
            await flow.process({**job,'step':'poll','response':answer,'started':time.time()-hours*3600})
            self.assertEqual(flow.set.await_args.args[1],step)
 async def test_a_map_service_that_is_down_gets_more_time(self):
    for reason,tries in (('elevation unavailable',6),('parcel unavailable',2),('multiple parcels or units',0),(None,4)):
        flow=Flow(SimpleNamespace(prelim_jobs=AsyncMock()),None,'','')
        flow.set=AsyncMock();flow.jobs.count_documents.return_value=0
        with patch('field_flow.crm',return_value={'verified':not reason,'reason':reason}):
            for attempt in range(tries+1):
                await flow.process({**job,'geo':None,'step':'prepare','map_attempt':attempt})
                self.assertEqual(flow.set.await_args.args[1],'prepare' if attempt<tries else 'astra',(reason,attempt))
 async def test_a_lot_found_once_is_kept_while_its_colors_are_asked_for(self):
    flow=Flow(SimpleNamespace(prelim_jobs=AsyncMock()),None,'','')
    flow.set=AsyncMock();flow.jobs.count_documents.return_value=0
    found={'verified':True,'source':'Volusia County','aerial':geo['aerial']}
    with patch('field_flow.crm',return_value=dict(found)):
        await flow.process({**job,'geo':None,'step':'prepare'})
    self.assertEqual((flow.set.await_args.args[1],flow.set.await_args.kwargs['geo']['verified'],flow.set.await_args.kwargs['map_reason']),('prepare',True,'height colors unavailable'))
    with patch('field_flow.crm',return_value={'verified':False,'reason':'elevation unavailable'}):
        await flow.process({**job,'geo':dict(found),'step':'prepare','map_attempt':4})
    self.assertEqual((flow.set.await_args.args[1],flow.set.await_args.kwargs['geo']['verified']),('astra',True))
 async def test_reviewers_see_which_lot_was_used(self):
    flow=Flow(SimpleNamespace(prelim_jobs=AsyncMock()),None,'','')
    flow.set=AsyncMock();flow.jobs.count_documents.return_value=0
    with patch('field_flow.crm',return_value={'verified':True,'source':'Volusia County','matched':'12 EXAMPLE TR, ORMOND BEACH','grid':{'nx':1}}):
        await flow.process({**job,'step':'prepare'})
    self.assertEqual(flow.set.await_args.kwargs['map_source'],'Volusia County, 12 EXAMPLE TR, ORMOND BEACH')
 async def test_held_estimate_waits(self):
    flow=Flow(SimpleNamespace(prelim_jobs=AsyncMock()),None,'','')
    flow.set=AsyncMock()
    await flow.process({**job,'step':'render','hold':True})
    self.assertEqual(flow.set.await_args.args[1],'review')
 async def test_heights_reach_the_writer(self):
    flow=Flow(SimpleNamespace(prelim_jobs=AsyncMock()),None,'','')
    flow.set=AsyncMock()
    with patch('field_flow.crm',return_value={'id':'resp_mock'}) as crm:
        await flow.process({**job,'step':'astra','images':[],'geo':{**geo,'boundary':[[.1,.2],[.9,.2],[.9,.7]],'grid':{'nx':3,'ny':2,'z':[1,2,3,4.04,5,6]}}})
    self.assertEqual(crm.call_args.kwargs['map']['boundary'],[[10.0,80.0],[90.0,80.0],[90.0,30.0]])
    self.assertEqual(crm.call_args.kwargs['map']['heights']['rows'],[[1,2,3],[4,5,6]])
    self.assertNotIn('grid',crm.call_args.kwargs['map'])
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
 async def test_failed_estimate_can_be_tried_again(self):
    failed={'_id':'v1','lead':'1234','step':'review','status':'Review required','flags':['The estimate was not written: claude_429']}
    old={**failed,'pdf':b'%PDF','layout':'old'}
    for j,again in ((failed,True),(old,True),({**failed,'pdf':None},True),({**old,'layout':LAYOUT},True),({**failed,'mail':'m'},False),
                    ({**failed,'stop':True},False),({**failed,'superseded':True},False),({**failed,'step':'poll'},False)):
        self.assertEqual(summary(j)['retry'],again,j)
    flow=Flow(SimpleNamespace(prelim_jobs=AsyncMock()),None,'','')
    flow.jobs.update_one.return_value=SimpleNamespace(matched_count=1)
    self.assertTrue(await flow.again(old))
    query,change=flow.jobs.update_one.await_args.args
    self.assertEqual((query['_id'],query['step'],query['mail']),('v1','review',{'$exists':False}))
    self.assertEqual((change['$set']['step'],change['$set']['hold'],change['$set']['replan'],change['$set']['flags']),('prepare',True,True,[]))
    self.assertIn('response',change['$unset'])
    flow.jobs.update_one.reset_mock()
    self.assertFalse(await flow.again({**failed,'mail':'m'}))
    flow.jobs.update_one.assert_not_awaited()
 def test_owner_note_without_contact_details(self):
    note=owner_note({'answers':{'name':None,'email':None},'lead':'1234'})
    self.assertIn('No email',note);self.assertIn('lead=1234',note)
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
