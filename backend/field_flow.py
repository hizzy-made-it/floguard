"""Restart-safe preliminary quote worker. All customer sends originate in the outbox."""
import asyncio, base64, hashlib, hmac, io, json, logging, os, re, secrets, time
from datetime import datetime, timezone
from urllib.parse import urlparse
import requests
from PIL import Image, ImageOps
from estimate_pdf import dollars, prices, stages
from field_quote import assess, BOOK, money, pdf, RATES
from lead_pages import DEFAULT_URL, FIELDS

log=logging.getLogger('fieldflow')
ROOT='https://api-production-7170c0a5.up.railway.app/api/flow'
DAY=86400
LAYOUT='branded-5'
# Unsent drafts keep their priced items when the design changes. True prices them again.
REPLAN=False
SERVICE_DOWN=('elevation unavailable','imagery unavailable','map service unavailable')
NO_COLORS='height colors unavailable'
SUBJECT='Your FloGuard drainage estimate'
# These hold an estimate even when new ones are emailed without review: no price, unsafe wording or the wrong person.
NEVER_UNREVIEWED={'Check quantities and bundled items','Check proposed wording','Confirm recipient','Confirm job address'}
def unreviewed():
    """Off unless the owner turns it on. New estimates are then emailed before anyone has checked them."""
    return os.getenv('FG_EMAIL_UNREVIEWED')=='1' and os.getenv('FG_REVIEW_ALL')!='1'
def needs_review(flags):
    return bool(NEVER_UNREVIEWED&set(flags) if unreviewed() else flags)
def letter(j,link):
    """The email a customer gets with their estimate. Its prices are the ones on the PDF."""
    name=' '.join(str(j['answers'].get('name') or '').split())
    if not re.search(r'&|,| and ',name,re.I):name=name.split(' ')[0]
    p=j.get('prices') or prices(j['rows'])
    first,full=dollars(p['first']),p['full'] and dollars(p['full'])
    if j.get('plan',{}).get('budget_only'):
        cost=f'Based on what you told us, the budget is about {dollars(j["total"])}. We haven\u2019t checked the site or where the water can go yet, so treat it as a price guide.'
    elif not full:
        cost=f'The first step is a site assessment at {first}, to find where the water is coming from. If it needs a repair, we\u2019ll price that separately once we know the cause.'
    elif full==first:
        cost=f'The whole job comes to {full}.'
    elif p['first_label']=='Fast fix':
        cost=f'The fast fix comes to {first}. The full system comes to {full}, and that includes the fast fix. You may only need the first part.'
    else:
        cost=f'The site assessment comes to {first}. If it shows you need the repairs, the full price is {full}, and that includes the assessment.'
    opening=('Here\u2019s an updated version of your drainage estimate. It replaces the one we sent you before.' if j.get('beside') else
             'Thanks for telling us about the water at your place. Your estimate is attached, with a plan of what we\u2019d do and why.')
    return (f'Hi {name},' if name else 'Hi,')+f'''

{opening}

{cost}

These are early numbers from maps and what you told us. We\u2019ll walk the property with you and confirm the price before you decide anything.

You can look it over and pick a time for the visit here: {link}

If something looks wrong, just reply and tell us.

FloGuard
(386) 259-0023'''
def key(s): return hashlib.sha256(s.encode()).hexdigest()
def encode(data): return base64.b64encode(data).decode()
def secret(): return os.getenv('LEAD_FORWARD_SECRET','').strip()
def sig(s): return hmac.new(secret().encode(),('flow-v1:'+s).encode(),'sha256').hexdigest()
def now(): return time.time()
def address(x): return str(x or '').strip().lower()
def digits(x): return re.sub(r'\D','',str(x or ''))[-10:]
def contact_keys(d):
    out=[]
    if d.get('email'):out.append('e:'+key(address(d['email'])))
    if len(digits(d.get('phone')))==10:out.append('p:'+key(digits(d['phone'])))
    return out

def jpeg(data):
    with Image.open(io.BytesIO(data)) as im:
        if im.width*im.height>32000000:raise ValueError('Oversized image')
        im.thumbnail((1350,1100))
        out=io.BytesIO()
        ImageOps.exif_transpose(im).convert('RGB').save(out,'JPEG',quality=78)
        return out.getvalue()

class ProviderError(RuntimeError):
    def __init__(self,status,body=''):
        self.status=status; self.body=body
        super().__init__('provider '+str(status))

async def http(method,url,**kw):
    def call():
        r=requests.request(method,url,timeout=kw.pop('timeout',35),allow_redirects=False,**kw)
        if not 200<=r.status_code<300: raise ProviderError(r.status_code,r.text[:200])
        return r.json()
    return await asyncio.to_thread(call)

async def crm(op,**kw):
    return await http('POST',DEFAULT_URL,headers={'X-Lead-Forward-Secret':secret()},
                      json={'action':'preliminary','op':op,**kw},timeout=58)

def lead_fingerprint(d):
    parts=[address(d.get('email')),digits(d.get('phone'))]
    parts.extend(' '.join(str(d.get(k) or '').lower().split()) for k in FIELDS
                 if k not in ('phone','email','name','source','photos'))
    return key(json.dumps(parts))

def blocked(state):
    return (state.get('hold') or state.get('stage') in ['lost','won','assessment_booked']
            or str(state.get('status','')).lower() in ['archived','do not contact','not interested','contract signed','deposit collected'])

def kept_lines(rows):
    """The priced lines for a redraw. Rows from before the two stages keep the split their prices already used."""
    first={id(r) for r in stages(rows,{})[0]}
    return [{**{k:r[k] for k in ('code','qty','basis')},'phase':r.get('phase') or ('start' if id(r) in first else 'full')} for r in rows]

class Flow:
    def __init__(self,db,fetch_image,sender,reply):
        self.db=db; self.jobs=db.prelim_jobs; self.fetch_image=fetch_image
        self.sender=sender; self.reply=reply; self.model='checking'; self.inbox={}
    async def enqueue(self,lead_id,d,hold=False):
        data={k:d.get(k) for k in FIELDS}
        data['location']=data.get('location') or d.get('city','')
        version=key(lead_id+'|'+lead_fingerprint(data))
        ids=contact_keys(data)
        await self.db.form_requests.update_many({'keys':{'$in':ids}},{'$set':{'closed':True}})
        job={'lead':lead_id,'answers':data,'keys':ids,'due':now(),'created':now(),
             'date':datetime.now(timezone.utc).date().isoformat(),'step':'prepare','status':'Queued',
             'rate_version':BOOK['version'],'rate_hash':BOOK['sha256'],'retry':0}
        if hold:job['hold']=True
        result=await self.jobs.update_one({'_id':version},{'$setOnInsert':job},upsert=True)
        if result.upserted_id:
            await self.jobs.update_many({'lead':lead_id,'created':{'$lt':job['created']}},
                {'$set':{'superseded':True,'stop':True}})
        return version

    async def set(self,j,step,delay=0,**changes):
        changes.update(step=step,retry=0,due=now()+delay,dirty=True)
        await self.jobs.update_one({'_id':j['_id'],'step':j['step']},{'$set':changes})
    async def sync(self,j):
        if j.get('beside') and not j.get('approved'):
            # The lead keeps showing the estimate its customer has until this one is approved.
            await self.jobs.update_one({'_id':j['_id'],'status':j['status']},{'$unset':{'dirty':''}})
            return
        info={k:j[k] for k in ['status','date','total','flags','delivered','opened','accepted','booking','rate_version','sent','tracking','approval_mode','map_source','map_reason'] if k in j}
        info['version']=j['_id']
        if j.get('pdf') and j.get('prices'):info['prices']=j['prices']
        try:await crm('record',lead_id=j['lead'],info=info)
        except ProviderError as exc:
            # Only the CRM's own answer counts: a 404 from a broken deploy must not end a live estimate.
            if exc.status!=404 or 'Unknown lead' not in exc.body:raise
            # The lead was removed from the CRM, so its estimate has nowhere to go.
            await self.jobs.update_one({'_id':j['_id']},{'$set':{'step':'done','stop':True,'superseded':True},'$unset':{'dirty':'','notify_owner':''}})
            return
        await self.jobs.update_one({'_id':j['_id'],'status':j['status']},{'$unset':{'dirty':''}})

    async def redraw_drafts(self):
        """Give unsent drafts that wait for review the current design. Each is tried once per design, stays in review and emails no customer."""
        result=await self.jobs.update_many({'step':'review','pdf':{'$exists':True},'layout':{'$ne':LAYOUT},'mail':{'$exists':False},
            'stop':{'$ne':True},'superseded':{'$ne':True},'redraw':{'$ne':LAYOUT},'created':{'$gte':now()-30*DAY}},
            {'$set':{'step':'prepare','redraw':LAYOUT,'replan':REPLAN,'due':now(),'retry':0,'map_attempt':0,'status':'Updating PDF design','dirty':True},
             '$unset':{'response':'','hf_url':'','hf_started':''}})
        if result.modified_count:log.info('FG_REDRAW drafts=%s',result.modified_count)

    @staticmethod
    def can_retry(j):
        """An unsent estimate that waits for review can always be made again."""
        return bool(j.get('step')=='review' and not j.get('mail') and not j.get('stop') and not j.get('superseded'))
    async def again(self,j):
        """Start an unsent estimate over. It is priced again, waits for review and emails no customer."""
        if not self.can_retry(j):return False
        result=await self.jobs.update_one({'_id':j['_id'],'step':'review','mail':{'$exists':False},'stop':{'$ne':True},'superseded':{'$ne':True}},
            {'$set':{'step':'prepare','hold':True,'replan':True,'due':now(),'retry':0,'map_attempt':0,'flags':[],'status':'Queued','dirty':True},
             '$unset':{'response':'','hf_url':'','hf_started':'','notify_owner':''}})
        return bool(result.matched_count)

    @staticmethod
    def can_renew(j):
        """A sent estimate in an older design, whose customer hasn't booked, declined or opted out."""
        return bool(j.get('mail') and not j.get('superseded') and j.get('layout')!=LAYOUT
                    and j.get('status') not in ('Walkthrough booked','Declined','Opted out'))
    async def renew(self,j):
        """Write a new version beside a sent estimate. The sent one and its page stay as they are until the new one is approved and emailed."""
        if not self.can_renew(j):return None
        version=key(j['_id']+'|'+LAYOUT)
        await self.jobs.update_one({'_id':version},{'$setOnInsert':{**{k:j[k] for k in ('lead','answers','keys')},'beside':j['_id'],'hold':True,
            'due':now(),'created':now(),'date':datetime.now(timezone.utc).date().isoformat(),'step':'prepare','status':'Queued',
            'rate_version':BOOK['version'],'rate_hash':BOOK['sha256'],'retry':0}},upsert=True)
        return version

    @staticmethod
    def priced(j):
        return bool(j.get('redraw') and j.get('rows') and not j.get('replan'))

    async def process(self,j):
        d=j['answers']; step=j['step']; v=j['_id']
        if j.get('mail') and not j.get('superseded') and not j.get('stop') and step in ('deliver','render'):
            return await self.set(j,'track',status='Sent • checking receipt')
        if j.get('superseded') or j.get('stop'):
            return await self.set(j,'done',status='Superseded' if j.get('superseded') else 'Paused')
        if step=='prepare':
            if await self.jobs.count_documents({'created':{'$gt':now()-DAY},'response':{'$exists':True}})>=int(os.getenv('FG_DAILY_LIMIT','50')):
                return await self.set(j,'prepare',3600,status='Daily analysis limit')
            try:
                geo=await crm('map',address=d['address'],city=d['location']) if d.get('address') else {'verified':False}
            except (RuntimeError,requests.RequestException,ValueError):
                geo={'verified':False,'reason':'map service unavailable'}
            kept=j.get('geo') or {}
            # An earlier try in this round found the lot. Asking again for its colors must not lose that.
            if not geo.get('verified') and kept.get('verified') and kept.get('aerial'):geo=kept
            reason=geo.get('reason') or (NO_COLORS if geo.get('verified') and not geo.get('grid') else None)
            attempt=j.get('map_attempt',0)
            # A map service that is down gets most of an hour. Without the map there is nothing to draw the work on.
            waits=[8,25]+([90,300,900,1800] if reason in SERVICE_DOWN else [90,300] if reason==NO_COLORS else [])
            if d.get('address') and (reason or not geo.get('verified')) and attempt<len(waits) and reason not in ('parcel mismatch or multipart','multiple parcels or units'):
                return await self.set(j,'prepare',waits[attempt],map_attempt=attempt+1,status='Retrying map lookup',map_reason=reason,**({'geo':geo} if geo.get('verified') else {}))
            log.info('FG_MAP verified=%s source=%s samples=%s',bool(geo.get('verified')),geo.get('source','none'),geo.get('samples',0))
            images=[]
            for photo in (d.get('photos') or [])[:3]:
                ref=str(photo).split('/')[-1]
                if not re.fullmatch('[a-fA-F0-9]{24}',ref):continue
                if not await self.db.files.find_one({'storage_path':ref,'is_deleted':False}):continue
                try:
                    raw,_=await self.fetch_image(ref)
                    images.append(encode(await asyncio.to_thread(jpeg,raw)))
                except Exception:continue
            if geo.get('aerial'):
                try:geo['aerial']=encode(jpeg(base64.b64decode(geo['aerial'])))
                except (ValueError,OSError,Image.DecompressionBombError):
                    geo.update(verified=False,aerial=None,reason='invalid aerial')
                    reason='invalid aerial'
            return await self.set(j,'astra',geo=geo,images=images,status='Analyzing',map_source=', '.join(filter(None,[geo.get('source'),geo.get('matched')])) or None,map_reason=reason)
        if step=='astra':
            g=j['geo']
            facts={k:str(d.get(k) or '')[:1500] for k in FIELDS if k not in ['name','address','email','phone','photos','source']}
            images=['data:image/jpeg;base64,'+x for x in [g.get('aerial'),*j['images']] if x]
            while sum(map(len,images))>2900000:images.pop()
            items={k:r['label']+' ('+r['unit']+')' for k,r in RATES.items()}
            site={k:x for k,x in g.items() if k not in ['aerial','matched','grid','spots']}
            if g.get('boundary'):
                # The writer places work in percent from the top left of the aerial. The map counts up from the bottom.
                site['boundary']=[[round(u*100,1),round(100-v*100,1)] for u,v in g['boundary']]
            if g.get('grid'):
                n=g['grid']['nx']
                site['heights']={'note':'Ground height in feet. Rows run north to south, each from west to east, evenly over the aerial.',
                                 'rows':[[round(z,1) for z in g['grid']['z'][i:i+n]] for i in range(0,len(g['grid']['z']),n)]}
            ai=await crm('start',answers=facts,map=site,items=items,images=images,
                         lines=[{k:r[k] for k in ('code','qty','phase')} for r in kept_lines(j['rows'])] if self.priced(j) else None)
            if not ai.get('id'):
                return await self.set(j,'review',status='Review required',flags=['Estimate writer unavailable: '+str(ai.get('error'))[:70]],notify_owner=True)
            return await self.set(j,'poll',15,response=ai['id'],started=now(),status='Writing the estimate')
        if step=='poll':
            r=await crm('poll',id=j['response'])
            # Claude's background jobs usually end within an hour.
            batch=j['response'].startswith('msgbatch_')
            if r.get('status') in ['queued','in_progress'] and now()-j['started']<(21600 if batch else 1800):
                return await self.set(j,'poll',60 if batch else 15)
            if not r.get('text'):
                return await self.set(j,'review',status='Review required',flags=['The estimate was not written: '+str(r.get('error') or 'no answer')[:70]],notify_owner=True)
            plan=json.loads(r['text'])
            state=await crm('state',lead_id=j['lead'])
            if self.priced(j):
                # A new design never changes what was already priced.
                plan['lines']=kept_lines(j['rows'])
            rows,total,flags=assess(d,j['geo'],plan,state)
            if d.get('photos') and not j['images']:flags.append('Customer photos unavailable')
            # A redraw that is priced again drops its old PDF, so a new price can never go out with it.
            stale={'pdf':None,'prices':None} if j.get('replan') else {}
            return await self.set(j,'visual',plan=plan,rows=rows,total=total,flags=flags,status='Pricing complete',**stale)
        if step=='visual':
            creds=os.getenv('HF_CREDENTIALS')
            if j.get('plan',{}).get('budget_only'):return await self.set(j,'render',visual='Pricing only, site unverified')
            if not creds or not j.get('images'):
                return await self.set(j,'render',visual='No image credential or suitable photo')
            headers={'Authorization':'Key '+creds}
            try:
                if not j.get('hf_url'):
                    expires=int(now()+1800)
                    url=f"{ROOT}/image/{v}/{expires}/"+sig(v+str(expires))
                    prompt='Illustrative finished residential drainage improvements on @image_1. Keep house, boundaries and perspective intact. No text, dimensions, people or logos. '+j['plan']['plan'][:500]
                    r=await http('POST','https://api.higgsfield.ai/kling-image/v4.0/edit',headers=headers,
                                 json={'prompt':prompt,'image_urls':[url],'resolution':'2k','aspect_ratio':'16:9'})
                    return await self.set(j,'visual',15,hf_url=r['status_url'],hf_started=now(),status='Concept rendering')
                url=j['hf_url']
                if urlparse(url).hostname!='api.higgsfield.ai' or not url.startswith('https://'):raise ValueError()
                r=await http('GET',url,headers=headers)
                if r.get('images'):
                    src=r['images'][0]['url']
                    if not src.startswith('https://') or not (urlparse(src).hostname or '').endswith(('.higgsfield.ai','.higgsfield.com','.higgsfield.cloud','.cloudfront.net')):raise ValueError()
                    def fetch():
                        img=requests.get(src,timeout=20,allow_redirects=False)
                        return encode(jpeg(img.content))
                    return await self.set(j,'render',concept=await asyncio.to_thread(fetch),visual='Concept ready')
                if now()-j['hf_started']<360 and r.get('status') not in ['failed','cancelled']:
                    return await self.set(j,'visual',15)
            except Exception:pass
            return await self.set(j,'render',visual='Concept unavailable')
        if step=='render':
            content=await asyncio.to_thread(pdf,j)
            hold=needs_review(j['flags']) or bool(j.get('redraw')) or bool(j.get('hold')) or os.getenv('FG_REVIEW_ALL')=='1'
            mode='Review' if hold else 'Emailed without review' if j['flags'] else ('Automatic pricing only' if j['plan'].get('budget_only') else 'Automatic verified scope')
            await self.set(j,'review' if hold else 'deliver',pdf=content,prices=prices(j['rows']) if j['rows'] else None,layout=LAYOUT,approval_mode=mode,status='Review required' if hold else 'PDF saved',
                           notify_owner=hold and not j.get('redraw'))
            await self.jobs.update_one({'_id':v},{'$unset':{'images':'','geo.aerial':'','concept':''}})
            return
        if step=='deliver':
            if j.get('stop') or j.get('superseded'):return await self.set(j,'done',status='Paused')
            state=await crm('state',lead_id=j['lead'])
            if blocked(state) or address(state.get('email'))!=address(d['email']) or not j['total'] or not j['pdf']:
                return await self.set(j,'review',status='Review required',flags=['Check recipient, status or pricing'])
            if await self.db.flow_blocks.find_one({'_id':{'$in':j['keys']}}):
                return await self.set(j,'done',status='Opted out',stop=True)
            current=await self.jobs.find_one({'_id':v},{'stop':1,'step':1,'superseded':1})
            if current and (current.get('stop') or current.get('superseded') or current.get('step')!='deliver'):return
            if not j.get('approved') and (os.getenv('FG_REVIEW_ALL')=='1' or needs_review(j.get('flags') or []) or
                    address(state.get('address'))!=address(d.get('address')) or j.get('rate_hash')!=BOOK['sha256']):
                return await self.set(j,'review',status='Review required',notify_owner=True)
            if not j.get('approved') and await self.jobs.find_one({'lead':j['lead'],'_id':{'$ne':v},'mail':{'$exists':True},'created':{'$gte':now()-DAY}}):
                return await self.set(j,'review',status='Review required',flags=['Another estimate was recently sent'])
            mail=await self.send(d['email'],SUBJECT,letter(j,self.link(j)),v,j['pdf'])
            if j.get('beside'):
                await self.jobs.update_one({'_id':j['beside']},{'$set':{'superseded':True,'stop':True}})
            return await self.set(j,'track',60,mail=mail,status='Submitted to email provider',tracking='Accepted by Resend',sent=now())
        if step=='track':
            return await self.track(j)
        if step=='follow':
            await self.follow(j)

    async def track(self,j,manual=False):
        # A failed lookup may never transition back to delivery or price approval.
        if not manual and os.getenv('RESEND_WEBHOOK_SECRET') and not os.getenv('RESEND_TRACKING_API_KEY'):
            age=now()-j['sent']
            return await self.set(j,'done' if age>DAY else 'track',900,
                                  status='Sent • delivery unconfirmed',tracking='No signed receipt' if age>DAY else 'Awaiting signed receipt')
        patch={}
        status='unknown'
        try:
            token=os.getenv('RESEND_TRACKING_API_KEY') or os.environ['RESEND_API_KEY']
            r=await http('GET','https://api.resend.com/emails/'+j['mail'],
                         headers={'Authorization':'Bearer '+token},timeout=10)
            if r.get('id')!=j['mail']:raise ValueError('Receipt ID mismatch')
            status=r.get('last_event') or 'unknown'
            tracking='Resend: '+status
        except ProviderError as exc:
            tracking='Resend lookup HTTP '+str(exc.status)
            if exc.status in (401,403):tracking+=' (check read access)'
            log.warning('FG_TRACK_HTTP status=%s',exc.status)
        except Exception as exc:
            tracking='Receipt temporarily unavailable'
            log.warning('FG_TRACK_ERROR type=%s',type(exc).__name__)
        patch.update(tracking=tracking,dirty=True,checked_at=now())
        query={'_id':j['_id'],'mail':j['mail'],'step':j['step'],'delivered':{'$exists':False},'status':j['status']}
        if status in ('bounced','complained','failed','suppressed','canceled'):
            patch.update(step='done',status='Delivery failed',stop=True)
        elif status in ('delivered','opened','clicked'):
            patch.update(delivered=now())
            if not j.get('stop') and j['step']=='track':
                patch.update(step='follow',status='Delivered',follow_index=0,due=now()+3600)
            elif not j.get('stop'):
                patch.update(step='done',status='Delivered')
        elif j['step']=='track':
            count=j.get('track_attempt',0)+1
            delay=min(3600,60*2**min(count,6))
            patch.update(track_attempt=count,due=now()+delay,status='Sent • delivery unconfirmed')
            if now()-j['sent']>DAY:patch.update(step='done')
        if patch.get('step')=='follow':query.update(stop={'$ne':True},superseded={'$ne':True})
        result=await self.jobs.update_one(query,{'$set':patch})
        if result.matched_count and patch.get('status')=='Delivery failed':await self.block(j['keys'])
        return tracking

    def email_headers(self):
        return {'Authorization':'Bearer '+os.environ['RESEND_API_KEY']}
    async def send(self,to,subject,text,uid,attachment=None):
        payload={'from':self.sender,'to':[to],'reply_to':self.reply,'subject':subject,'text':text}
        if attachment:payload['attachments']=[{'filename':'FloGuard-'+uid[:12]+'.pdf','content':encode(attachment)}]
        r=await http('POST','https://api.resend.com/emails',headers={**self.email_headers(),'Idempotency-Key':'fg-'+uid},json=payload)
        return r['id']
    async def block(self,keys):
        for k in keys:
            await self.db.flow_blocks.update_one({'_id':k},{'$set':{'at':now()}},upsert=True)
        await self.jobs.update_many({'keys':{'$in':keys}},{'$set':{'stop':True}})
        await self.db.form_requests.update_many({'keys':{'$in':keys}},{'$set':{'closed':True}})
    def link(self,j):
        return ROOT+'/proposal/'+j['_id']+'/'+sig(j['_id'])
    async def follow(self,j):
        i=j['follow_index']
        if i>=3 or now()-j['sent']>16*DAY:return await self.set(j,'done')
        if now()-j['sent']<[2,5,14][i]*DAY or not self.mailbox_live():
            return await self.set(j,'follow',1800)
        state=await crm('state',lead_id=j['lead'])
        if await self.db.flow_blocks.find_one({'_id':{'$in':j['keys']}}):
            return await self.set(j,'done',stop=True)
        if blocked(state) or address(state.get('email'))!=address(j['answers']['email']) or j.get('accepted') or j.get('booking'):
            return await self.set(j,'done',stop=True)
        if await self.jobs.find_one({'_id':j['_id'],'stop':True}):return
        line=['Any questions about the proposed drainage work?', 'Would you like a free on-site walkthrough?', 'This is our final check-in about your drainage estimate.'][i]
        await self.send(j['answers']['email'],'FloGuard estimate follow-up',line+'\n\nReview your estimate or stop follow-ups: '+self.link(j),j['_id']+'-follow-'+str(i))
        return await self.set(j,'follow',DAY,follow_index=i+1)
    def mailbox_live(self):
        return now()-self.inbox.get('outlook',0)<180
