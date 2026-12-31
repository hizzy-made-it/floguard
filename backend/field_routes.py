import asyncio, base64, hashlib, hmac, html, logging, os, re, secrets
from datetime import datetime, timezone
from fastapi import APIRouter, Request, HTTPException
from fastapi.responses import HTMLResponse, Response, RedirectResponse
from estimate_pdf import price_lines
from field_flow import Flow, LAYOUT, ROOT, SUBJECT, now, sig, secret, key, money, crm, encode, DAY
import field_calendar
from field_inbox import inbound, reminders, poll

log=logging.getLogger('fieldroutes')
NO_CACHE={'Cache-Control':'private, no-store','X-Robots-Tag':'noindex, nofollow','Referrer-Policy':'no-referrer'}
def summary(j):
    return {**{k:j[k] for k in ['_id','date','status','flags','total','visual','opened','delivered','rate_version','booking','accepted','step','superseded','approved','sent','tracking','approval_mode','map_source','map_reason','beside'] if k in j},'prices':j.get('prices') if j.get('pdf') else None,'pdf':bool(j.get('pdf')),'retry':Flow.can_retry(j),'renew':Flow.can_renew(j)}

def owner_note(event):
    # Older leads can lack a name or an email. One gap must not block every later alert.
    a=event['answers']
    return ((a.get('name') or 'No name')+' • '+(a.get('email') or 'No email')+'\nPreferred time: '+(event.get('booking') or '')+
            '\nhttps://crm.floguardfl.com/crm/?lead='+event['lead'])

class HideAuthQuery(logging.Filter):
    def filter(self,record):
        if isinstance(record.args,tuple) and len(record.args)==5 and '/flow/oauth/' in str(record.args[2]):
            args=list(record.args)
            args[2]=str(args[2]).split('?')[0]
            record.args=tuple(args)
        return True

logging.getLogger('uvicorn.access').addFilter(HideAuthQuery())

def microsoft_scope():
    # Booking writes to the calendar, so ask for it only once visit times are set.
    scope='offline_access https://graph.microsoft.com/User.Read https://graph.microsoft.com/Mail.Read'
    return scope+(' https://graph.microsoft.com/Calendars.ReadWrite' if os.getenv('FG_VISIT_TIMES_ET','').strip() else '')

def routes(flow):
    r=APIRouter(prefix='/flow')
    jobs=flow.jobs
    # Bind the one-time authorization to this browser and the configured mailbox.
    from urllib.parse import urlencode
    from field_flow import http
    from fastapi.responses import PlainTextResponse

    def provider_settings(provider):
        if provider not in ('google','microsoft'):
            raise HTTPException(404)
        google = provider == 'google'
        prefix = 'GOOGLE_' if google else 'MS_'
        client = os.getenv(prefix+'CLIENT_ID','').strip()
        password = os.getenv(prefix+'CLIENT_SECRET','').strip()
        if not client or not password or len(secret()) < 24:
            raise HTTPException(503,'Mailbox client is not configured')
        tenant = os.getenv('MS_TENANT_ID') or 'organizations'
        ms = 'https://login.microsoftonline.com/'+tenant+'/oauth2/v2.0/'
        return dict(client=client, password=password, redirect=ROOT+'/oauth/'+provider+'/callback',
                    auth='https://accounts.google.com/o/oauth2/v2/auth' if google else ms+'authorize',
                    token='https://oauth2.googleapis.com/token' if google else ms+'token',
                    scope='https://www.googleapis.com/auth/gmail.readonly' if google else microsoft_scope(),
                    account='heathtroutman3@gmail.com' if google else 'heath@hdconnex.com',
                    dbid='gmail' if google else 'outlook')

    @r.get('/oauth/{provider}/start',include_in_schema=False)
    async def connect(provider:str):
        cfg=provider_settings(provider)
        verifier=secrets.token_urlsafe(48)
        state=sig(provider+verifier)
        params=dict(client_id=cfg['client'],redirect_uri=cfg['redirect'],response_type='code',
                    scope=cfg['scope'],state=state,code_challenge_method='S256',
                    code_challenge=base64.urlsafe_b64encode(hashlib.sha256(verifier.encode()).digest()).decode().rstrip('='),
                    prompt='consent')
        if provider=='google':
            params['access_type']='offline'
        result=RedirectResponse(cfg['auth']+'?'+urlencode(params),303,headers=NO_CACHE)
        result.set_cookie('__Host-fg-'+provider,verifier,max_age=600,secure=True,httponly=True,samesite='lax',path='/')
        return result

    @r.get('/oauth/{provider}/callback',include_in_schema=False)
    async def callback(provider:str,req:Request):
        cfg=provider_settings(provider)
        cookie='__Host-fg-'+provider
        verifier=req.cookies.get(cookie,'')
        state=req.query_params.get('state','')
        if not re.fullmatch('[A-Za-z0-9_-]{64}',verifier) or not hmac.compare_digest(sig(provider+verifier).encode(),state.encode()):
            raise HTTPException(400,'Restart mailbox authorization in the same browser')
        code=req.query_params.get('code')
        if not code:
            raise HTTPException(400,'Mailbox permission was not granted')
        try:
            tokens=await http('POST',cfg['token'],data=dict(client_id=cfg['client'],client_secret=cfg['password'],
                code=code,code_verifier=verifier,redirect_uri=cfg['redirect'],grant_type='authorization_code'))
            headers={'Authorization':'Bearer '+tokens['access_token']}
            if provider=='google':
                info=await http('GET','https://gmail.googleapis.com/gmail/v1/users/me/profile',headers=headers)
                email=info.get('emailAddress')
            else:
                info=await http('GET','https://graph.microsoft.com/v1.0/me?$select=mail,userPrincipalName',headers=headers)
                email=info.get('mail') or info.get('userPrincipalName')
                await http('GET','https://graph.microsoft.com/v1.0/me/mailFolders/inbox/messages?$top=1&$select=id',headers=headers)
            if (email or '').strip().lower()!=cfg['account']:
                raise HTTPException(403,'Incorrect mailbox. No connection saved. Restart with the designated account.')
            if not tokens.get('refresh_token'):
                raise HTTPException(400,'No offline access granted. Restart authorization.')
            await flow.db.flow_sync.update_one({'_id':cfg['dbid']},{'$set':{'refresh':tokens['refresh_token'],
                'connected_at':now()},'$setOnInsert':{'cursor':int(now())+1}},upsert=True)
        except HTTPException:
            raise
        except Exception as exc:
            log.warning('MAIL_CONNECT %s %s',provider,type(exc).__name__)
            raise HTTPException(502,'Mailbox authorization failed. Check client credentials and permissions.') from None
        log.info('MAIL_CONNECTED %s',provider)
        result=PlainTextResponse('FloGuard mailbox connected. You may close this tab.',headers=NO_CACHE)
        result.delete_cookie(cookie,secure=True,httponly=True,samesite='lax')
        return result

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
        if op=='make':
            # For older form leads that never had an estimate. It always waits for review.
            if await jobs.find_one({'lead':lead},{'_id':1}):raise HTTPException(409)
            return {'version':await flow.enqueue(lead,b['answers'],hold=True)}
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
        if op=='retry':
            if not await flow.again(j):raise HTTPException(409)
            return {'ok':True}
        if op=='renew':
            version=await flow.renew(j)
            if not version:raise HTTPException(409)
            return {'version':version}
        actor=str(b.get('actor'))[:80]
        patch={'dirty':True,'updated_by':actor}
        if op in ('recheck','receipt') and j.get('mail') and not j.get('delivered') and j.get('status')!='Delivery failed':
            if op=='recheck':
                return {'tracking':await flow.track(j,manual=True)}
            # A manual receipt never restarts a paused sequence.
            result=await jobs.update_one({'_id':v,'mail':j['mail'],'step':j['step'],'status':j['status'],
                'delivered':{'$exists':False},'superseded':{'$ne':True}}, {'$set':{
                **patch,'tracking':'Recipient confirmed by '+actor,'delivered':now(),'step':'done',
                'status':j['status'] if j.get('stop') else 'Delivery confirmed'}})
            if not result.matched_count:raise HTTPException(409)
            return {'ok':True}
        if op=='approve' and j['step']=='review' and j.get('pdf') and j.get('total') and not j.get('mail') and not j.get('stop'):
            patch.update(step='deliver',approval_mode='Administrator',approved=actor,due=now(),status='Approved')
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

    @r.post('/resend',include_in_schema=False)
    async def resend_event(req:Request):
        import json
        signing=os.getenv('RESEND_WEBHOOK_SECRET','').strip()
        if not signing.startswith('whsec_') or len(signing)<20:
            raise HTTPException(503,'Webhook not configured')
        event_id=req.headers.get('svix-id','')
        stamp=req.headers.get('svix-timestamp','')
        signatures=req.headers.get('svix-signature','').split()
        if not event_id or not re.fullmatch('[0-9]{10}',stamp) or abs(now()-int(stamp))>300:
            raise HTTPException(401)
        raw=await req.body()
        if len(raw)>262144:raise HTTPException(413)
        try:
            secret_bytes=base64.b64decode(signing[6:],validate=True)
        except ValueError:
            raise HTTPException(503,'Invalid webhook configuration') from None
        payload=(event_id+'.'+stamp+'.').encode()+raw
        expected=b'v1,'+base64.b64encode(hmac.new(secret_bytes,payload,hashlib.sha256).digest())
        if not any(hmac.compare_digest(expected,s.encode()) for s in signatures):raise HTTPException(401)
        try:
            event=json.loads(raw)
            data=event['data']
            mid=data['email_id']
            kind=event['type']
        except (ValueError,TypeError,KeyError):
            raise HTTPException(400) from None
        if not isinstance(mid,str) or not re.fullmatch('[0-9a-fA-F-]{36}',mid):raise HTTPException(400)
        failed=kind in ('email.bounced','email.complained','email.failed','email.suppressed')
        if kind!='email.delivered' and not failed:return {'ok':True}
        job=await jobs.find_one({'mail':mid},{'_id':1,'step':1,'stop':1,'status':1,'keys':1,'superseded':1,'delivered':1})
        if not job:
            # A fast provider may notify before send() has persisted the message ID.
            if data.get('subject')==SUBJECT and abs(now()-int(stamp))<120:
                raise HTTPException(503,'Receipt not linked yet')
            return {'ok':True}
        if job.get('status')=='Delivery failed' or (not failed and job.get('delivered')):return {'ok':True}
        where={'_id':job['_id'],'mail':mid,'step':job['step'],'status':job['status']}
        patch={'tracking':'Signed event: '+kind,'dirty':True,'checked_at':now()}
        if failed:
            patch.update(step='done',stop=True,status='Delivery failed')
        else:
            where['delivered']={'$exists':False}
            patch['delivered']=now()
            if not job.get('stop') and not job.get('superseded') and job['step']=='track':
                where.update(stop={'$ne':True},superseded={'$ne':True})
                patch.update(step='follow',status='Delivered',follow_index=0,due=now()+3600)
        result=await jobs.update_one(where,{'$set':patch})
        if not result.matched_count:raise HTTPException(503,'Retry receipt')
        if failed:await flow.block(job['keys'])
        return {'ok':True}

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
        # An estimate from before both prices were kept shows its one total, as it was sent.
        shown=''.join(f'<h2>{html.escape(a)}: {b}</h2>' for a,b in price_lines(j.get('prices'))) or f"<h2>{money(j['total'])}</h2>"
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
<main><b>FloGuard</b><h1>Preliminary estimate</h1>{shown}<p>{title}</p>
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
        await jobs.create_index('mail',sparse=True)
    except Exception:
        log.warning('Workflow index setup deferred')
    next_check=0
    while True:
        try:
            if now()>next_check:
                next_check=now()+900
                check=await crm('check')
                flow.model=check.get('model','unknown')
                # The CRM deploys on its own. Redraw waiting drafts only once it writes for this design.
                if check.get('layout')==LAYOUT:await flow.redraw_drafts()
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
                    if j['step']=='track':
                        await flow.set(j,'done' if now()-j.get('sent',0)>DAY else 'track',600,status='Sent • receipt unavailable')
                    elif retry>=5:await flow.set(j,'review',status='Review required',notify_owner=True,flags=['Check '+j['step']+' provider or input'])
                    else:await jobs.update_one({'_id':j['_id'],'step':j['step']},{'$set':{'due':now()+15*2**retry,'retry':retry}})
            dirty=await jobs.find_one_and_update({'dirty':True,'superseded':{'$ne':True},'$or':[{'sync_at':{'$exists':False}},{'sync_at':{'$lt':now()}}]},
                {'$set':{'sync_at':now()+30}})
            if dirty:await flow.sync(dirty)
            event=await jobs.find_one({'notify_owner':True})
            if event:
                await flow.send(flow.reply,'FloGuard | '+event['status'],owner_note(event),key(event['_id']+event['status']+event.get('booking','')))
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
