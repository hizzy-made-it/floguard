import asyncio, base64, hashlib, hmac, html, logging, os, re, secrets
from datetime import datetime, timezone
from fastapi import APIRouter, Request, HTTPException
from fastapi.responses import HTMLResponse, Response, RedirectResponse
from field_flow import Flow, ROOT, now, sig, secret, key, money, crm, encode, DAY
import field_calendar
from field_inbox import inbound, reminders, poll

log=logging.getLogger('fieldroutes')
NO_CACHE={'Cache-Control':'private, no-store','X-Robots-Tag':'noindex, nofollow','Referrer-Policy':'no-referrer'}
def summary(j):
    return {**{k:j[k] for k in ['_id','date','status','flags','total','visual','opened','delivered','rate_version','booking','accepted','step','superseded','approved'] if k in j},'pdf':bool(j.get('pdf'))}

def routes(flow):
    r=APIRouter(prefix='/flow')
    jobs=flow.jobs
    @r.post('/crm')
    async def internal(req:Request):
        if len(secret())<24 or not hmac.compare_digest(secret(),req.headers.get('X-Lead-Forward-Secret','')):
            raise HTTPException(401)
        b=await req.json()
        lead=b.get('lead_id')
        op=b.get('op')
        if not isinstance(lead,str) or not re.fullmatch('[a-fA-F0-9-]{36}',lead):raise HTTPException(400)
        if op=='enqueue':
            a=b['answers']
            return {'version':await flow.enqueue(lead,{**(a.get('quiz') or {}),**a})}
        if op=='list':
            rows=await jobs.find({'lead':lead},{'images':0,'geo':0,'concept':0}).sort('created',-1).to_list(15)
            contact=await flow.db.form_requests.find_one({'lead':lead},sort=[('created',-1)])
            return {'versions':[summary(x) for x in rows],'inquiry':contact.get('status') if contact else None}
        v=b.get('version')
        if not isinstance(v,str):raise HTTPException(400)
        j=await jobs.find_one({'lead':lead,'_id':v})
        if not j:raise HTTPException(404)
        if op=='download' and j.get('pdf'):return {'pdf':encode(j['pdf'])}
        if j.get('superseded'):raise HTTPException(409)
        actor=str(b.get('actor'))[:80]
        patch={'dirty':True,'updated_by':actor}
        if op=='approve' and j['step']=='review' and j.get('pdf') and j.get('total') and not j.get('mail') and not j.get('stop'):
            patch.update(step='deliver',approved=actor,due=now(),status='Approved')
        elif op in ('booked','pause','decline'):
            patch.update(step='done',stop=True,status={'pause':'Paused','booked':'Walkthrough booked','decline':'Declined'}[op])
        else:raise HTTPException(409)
        u=await jobs.update_one({'_id':v,'step':j['step'],'superseded':{'$ne':True}},{'$set':patch})
        if not u.matched_count:raise HTTPException(409)
        return {'ok':True}

    @r.get('/image/{version}/{expires}/{token}')
    async def image(version:str,expires:int,token:str):
        if expires<now() or not hmac.compare_digest(sig(version+str(expires)),token):raise HTTPException(404)
        j=await jobs.find_one({'_id':version,'step':'visual'})
        if not j or not j.get('images'):raise HTTPException(404)
        return Response(base64.b64decode(j['images'][0]),media_type='image/jpeg',headers=NO_CACHE)

    @r.post('/twilio')
    async def twilio(req:Request):
        form=dict(await req.form())
        auth=os.getenv('TWILIO_AUTH_TOKEN','')
        raw=ROOT+'/twilio'+''.join(k+form[k] for k in sorted(form))
        signature=encode(hmac.new(auth.encode(),raw.encode(),hashlib.sha1).digest())
        if not auth or not hmac.compare_digest(req.headers.get('X-Twilio-Signature',''),signature):raise HTTPException(401)
        if form.get('To')!=os.getenv('TWILIO_FROM_NUMBER'):raise HTTPException(400)
        if form.get('MessageSid'):
            await inbound(flow,key('sms:'+form['MessageSid']),{'phone':form['From'],'message':form.get('Body',''),'channel':'sms'})
        return Response('<Response/>',media_type='application/xml')

    @r.api_route('/proposal/{version}/{token}',methods=['GET','POST'])
    async def proposal(version:str,token:str,req:Request):
        if not hmac.compare_digest(sig(version),token):raise HTTPException(404)
        j=await jobs.find_one({'_id':version,'pdf':{'$exists':True},'superseded':{'$ne':True},'sent':{'$gte':now()-30*DAY}})
        if not j:raise HTTPException(410)
        if req.method=='POST':
            f=await req.form()
            action=f.get('action')
            if (j.get('confirmed') or j.get('status') in ('Opted out','Walkthrough booked','Declined')) and action!='stop':raise HTTPException(409)
            if action=='reserve':
                try:
                    booked=await field_calendar.book(flow,j,str(f.get('slot','')))
                except Exception:
                    log.warning('Calendar confirmation unavailable')
                    raise HTTPException(503,'Verify your email invitation or call FloGuard before retrying.')
                if not booked:raise HTTPException(409,'Time no longer available. Refresh the estimate for updated times.')
                return RedirectResponse(flow.link(j),303,headers=NO_CACHE)
            if action not in ('accept','book','stop','decline'):raise HTTPException(400)
            patch={'stop':True,'dirty':True,'step':'done'}
            if action=='book':
                slot=' '.join(str(f.get('slot','')).split())[:140]
                if not slot:raise HTTPException(400)
                patch.update(booking=slot,status='Walkthrough requested')
            elif action=='accept':
                patch.update(accepted=now(),status='Budget acknowledged')
            elif action=='decline':patch['status']='Declined'
            else:
                await flow.block(j['keys'])
                patch['status']='Opted out'
            await jobs.update_one({'_id':version},{'$set':{**patch,'notify_owner':True}})
            return RedirectResponse(flow.link(j),303,headers=NO_CACHE)
        if req.query_params.get('file')=='pdf':
            await jobs.update_one({'_id':version,'opened':{'$exists':False}},{'$set':{'opened':now(),'dirty':True}})
            return Response(j['pdf'],media_type='application/pdf',headers={**NO_CACHE,'Content-Disposition':'inline; filename="FloGuard-estimate.pdf"'})
        title=html.escape(j['status'])
        schedule=os.getenv('FLOGUARD_BOOKING_URL','')
        calendar=('<p><a href="'+html.escape(schedule,quote=True)+'">Choose an appointment</a></p>' if schedule.startswith('https://') else '')
        if j.get('confirmed'):
            calendar='<p>Confirmed for '+html.escape(j['booking'])+'</p>'
        elif os.getenv('FG_VISIT_TIMES_ET') and j['status'] not in ('Opted out','Declined','Walkthrough booked'):
            try:
                slots=await field_calendar.openings(flow)
                if slots:
                    options=''.join(f'<option value="{t}">{label}</option>' for t,label in sorted(slots.items())[:15])
                    calendar='<form method="post"><label>Available visits <select name="slot">'+options+'</select></label><button name="action" value="reserve">Book this time and email my invitation</button></form>'
            except Exception:log.warning('Calendar unavailable, request only')
        if j.get('confirmed') or j['status'] in ('Walkthrough booked','Opted out','Declined'):
            when=html.escape(j.get('booking','')) if j.get('confirmed') else ''
            return HTMLResponse(f'<meta name="viewport" content="width=device-width,initial-scale=1"><title>FloGuard</title><main style="max-width:560px;margin:10vh auto;font:18px system-ui;padding:24px"><h1>FloGuard</h1><p>{title} {when}</p><a href="?file=pdf">View preliminary estimate</a><p>Questions or changes? Call (386) 259-0023.</p></main>',headers=NO_CACHE)
        return HTMLResponse(f"""<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1">
<title>FloGuard | Preliminary estimate</title><style>body{{background:#eef6f5;color:#102d42;font:17px/1.5 system-ui;margin:6vh auto;padding:20px;max-width:580px}}main{{background:white;padding:30px;border-radius:14px}}button,input,a{{font:inherit;padding:12px;margin:6px 0;display:block;box-sizing:border-box;width:100%;border-radius:6px}}button,a{{background:#006f70;color:white;border:none;cursor:pointer;text-align:center}}input{{border:1px solid #799}}small{{color:#476375}}</style>
<main><b>FloGuard</b><h1>Preliminary estimate</h1><h2>{money(j['total'])}</h2><p>{title}</p>
<a href="?file=pdf">View estimate PDF</a><p>Final scope and pricing require a free visit. Acknowledgment does not authorize work or take payment.</p>
<form method="post"><button name="action" value="accept">Acknowledge budget</button></form>
<h3>Schedule your free walkthrough</h3>{calendar}<form method="post"><label>Preferred day and time<input name="slot" required maxlength="140" placeholder="Thursday after 2 pm"></label><button name="action" value="book">Request a visit</button></form>
<small>FloGuard will confirm availability directly. Call (386) 259-0023.</small>
<form method="post"><button name="action" value="decline">Decline estimate</button><button name="action" value="stop">Stop follow-ups</button></form></main>""",headers=NO_CACHE)
    return r

async def run(flow):
    jobs=flow.jobs
    try:
        await jobs.create_index([('step',1),('due',1)])
        await jobs.create_index([('lead',1),('created',-1)])
        await jobs.create_index('keys')
    except Exception:
        log.warning('Workflow index setup deferred')
    next_check=0
    while True:
        try:
            if now()>next_check:
                next_check=now()+900
                check=await crm('check')
                flow.model=check.get('model','unknown')
                log.info('FIELD_FLOW model=%s higgsfield=%s delivery=%s',flow.model,bool(os.getenv('HF_CREDENTIALS')),bool(os.getenv('RESEND_API_KEY')))
            # Recover forms saved before a process restart between CRM ack and queue insertion.
            doc=await flow.db.leads.find_one({'prelim_pending':True,'crm_lead_id':{'$exists':True}})
            if doc:
                version=await flow.enqueue(doc['crm_lead_id'],doc)
                await flow.db.leads.update_one({'_id':doc['_id']},{'$unset':{'prelim_pending':''},'$set':{'prelim_version':version}})
            j=await jobs.find_one_and_update({'step':{'$nin':['done','review']},'due':{'$lte':now()}},
               {'$set':{'due':now()+180}},sort=[('due',1)])
            if j:
                try:await flow.process(j)
                except Exception as exc:
                    retry=j.get('retry',0)+1
                    log.error('FLOW_RETRY step=%s attempt=%s error=%s',j['step'],retry,type(exc).__name__)
                    if retry>=5:await flow.set(j,'review',status='Review required',notify_owner=True,flags=['Check '+j['step']+' provider or input'])
                    else:await jobs.update_one({'_id':j['_id'],'step':j['step']},{'$set':{'due':now()+15*2**retry,'retry':retry}})
            dirty=await jobs.find_one_and_update({'dirty':True,'superseded':{'$ne':True},'$or':[{'sync_at':{'$exists':False}},{'sync_at':{'$lt':now()}}]},
                {'$set':{'sync_at':now()+30}})
            if dirty:await flow.sync(dirty)
            event=await jobs.find_one({'notify_owner':True})
            if event:
                await flow.send(flow.reply,'FloGuard | '+event['status'],event['answers']['name']+' • '+event['answers']['email']+'\nPreferred time: '+event.get('booking','')+'\nhttps://crm.floguardfl.com/crm/?lead='+event['lead'],key(event['_id']+event['status']+event.get('booking','')))
                await jobs.update_one({'_id':event['_id'],'status':event['status']},{'$unset':{'notify_owner':''}})
            if j:continue
        except Exception as e:log.warning('FIELD_FLOW_WORKER %s',type(e).__name__)
        await asyncio.sleep(5)

async def monitor(flow):
    while True:
        for provider in ('gmail','outlook'):
            try:await poll(flow,provider)
            except Exception as e:log.warning('FLOW_INBOX %s %s',provider,type(e).__name__)
        try:await reminders(flow)
        except Exception as e:log.warning('FLOW_REMINDER %s',type(e).__name__)
        await asyncio.sleep(60)
