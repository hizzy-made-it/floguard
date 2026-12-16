"""Restart-safe preliminary quote worker. All customer sends originate in the outbox."""
import asyncio, base64, hashlib, hmac, io, json, logging, os, re, secrets, time
from datetime import datetime, timezone
from urllib.parse import urlparse
import requests
from PIL import Image, ImageOps
from field_quote import assess, BOOK, money, pdf, RATES
from lead_pages import DEFAULT_URL, FIELDS

log=logging.getLogger('fieldflow')
ROOT='https://api-production-7170c0a5.up.railway.app/api/flow'
DAY=86400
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

async def http(method,url,**kw):
    def call():
        r=requests.request(method,url,timeout=kw.pop('timeout',35),allow_redirects=False,**kw)
        if not 200<=r.status_code<300: raise RuntimeError('provider '+str(r.status_code))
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

class Flow:
    def __init__(self,db,fetch_image,sender,reply):
        self.db=db; self.jobs=db.prelim_jobs; self.fetch_image=fetch_image
        self.sender=sender; self.reply=reply; self.model='checking'; self.inbox={}
    async def enqueue(self,lead_id,d):
        data={k:d.get(k) for k in FIELDS}
        data['location']=data.get('location') or d.get('city','')
        version=key(lead_id+'|'+lead_fingerprint(data))
        ids=contact_keys(data)
        await self.db.form_requests.update_many({'keys':{'$in':ids}},{'$set':{'closed':True}})
        job={'lead':lead_id,'answers':data,'keys':ids,'due':now(),'created':now(),
             'date':datetime.now(timezone.utc).date().isoformat(),'step':'prepare','status':'Queued',
             'rate_version':BOOK['version'],'rate_hash':BOOK['sha256'],'retry':0}
        result=await self.jobs.update_one({'_id':version},{'$setOnInsert':job},upsert=True)
        if result.upserted_id:
            await self.jobs.update_many({'lead':lead_id,'created':{'$lt':job['created']}},
                {'$set':{'superseded':True,'stop':True}})
        return version

    async def set(self,j,step,delay=0,**changes):
        changes.update(step=step,retry=0,due=now()+delay,dirty=True)
        await self.jobs.update_one({'_id':j['_id'],'step':j['step']},{'$set':changes})
    async def sync(self,j):
        info={k:j[k] for k in ['status','date','total','flags','delivered','opened','accepted','booking','rate_version'] if k in j}
        info['version']=j['_id']
        await crm('record',lead_id=j['lead'],info=info)
        await self.jobs.update_one({'_id':j['_id'],'status':j['status']},{'$unset':{'dirty':''}})

    async def process(self,j):
        d=j['answers']; step=j['step']; v=j['_id']
        if j.get('superseded') or j.get('stop'):
            return await self.set(j,'done',status='Superseded' if j.get('superseded') else 'Paused')
        if step=='prepare':
            if await self.jobs.count_documents({'created':{'$gt':now()-DAY},'response':{'$exists':True}})>=int(os.getenv('FG_DAILY_LIMIT','50')):
                return await self.set(j,'prepare',3600,status='Daily analysis limit')
            geo=await crm('map',address=d['address'],city=d['location']) if d.get('address') else {'verified':False}
            images=[]
            for photo in (d.get('photos') or [])[:3]:
                ref=str(photo).split('/')[-1]
                if not re.fullmatch('[a-fA-F0-9]{24}',ref):continue
                if not await self.db.files.find_one({'storage_path':ref,'is_deleted':False}):continue
                try:
                    raw,_=await self.fetch_image(ref)
                    images.append(encode(await asyncio.to_thread(jpeg,raw)))
                except Exception:continue
            if geo.get('aerial'):geo['aerial']=encode(jpeg(base64.b64decode(geo['aerial'])))
            return await self.set(j,'astra',geo=geo,images=images,status='Analyzing')
        if step=='astra':
            g=j['geo']
            facts={k:str(d.get(k) or '')[:1500] for k in FIELDS if k not in ['name','address','email','phone','photos','source']}
            images=['data:image/jpeg;base64,'+x for x in [g.get('aerial'),*j['images']] if x]
            while sum(map(len,images))>2900000:images.pop()
            items={k:r['label']+' ('+r['unit']+')' for k,r in RATES.items()}
            ai=await crm('start',answers=facts,map={k:x for k,x in g.items() if k not in ['aerial','matched']},items=items,images=images)
            if not ai.get('id'):
                return await self.set(j,'review',status='Review required',flags=['Astra unavailable: '+str(ai.get('error'))[:70]],notify_owner=True)
            return await self.set(j,'poll',15,response=ai['id'],started=now(),status='Astra processing')
        if step=='poll':
            r=await crm('poll',id=j['response'])
            if r.get('status') in ['queued','in_progress'] and now()-j['started']<1800:
                return await self.set(j,'poll',15)
            if not r.get('text'):
                return await self.set(j,'review',status='Review required',flags=['No completed Astra response'])
            plan=json.loads(r['text'])
            state=await crm('state',lead_id=j['lead'])
            rows,total,flags=assess(d,j['geo'],plan,state)
            if d.get('photos') and not j['images']:flags.append('Customer photos unavailable')
            return await self.set(j,'visual',plan=plan,rows=rows,total=total,flags=flags,status='Pricing complete')
        if step=='visual':
            creds=os.getenv('HF_CREDENTIALS')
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
            hold=bool(j['flags']) or os.getenv('FG_REVIEW_ALL')=='1'
            await self.set(j,'review' if hold else 'deliver',pdf=content,status='Review required' if hold else 'PDF saved',notify_owner=hold)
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
            if not j.get('approved') and os.getenv('FG_REVIEW_ALL')=='1':
                return await self.set(j,'review',status='Review required',notify_owner=True)
            if not j.get('approved') and await self.jobs.find_one({'lead':j['lead'],'_id':{'$ne':v},'mail':{'$exists':True},'created':{'$gte':now()-DAY}}):
                return await self.set(j,'review',status='Review required',flags=['Another estimate was recently sent'])
            text=('Thanks for completing your FloGuard assessment. Your preliminary budget is '+money(j['total'])+
                  '. The attached PDF outlines the work and estimated quantities. Final scope and pricing require a free on-site walkthrough.\n\nReview your estimate and request a visit: '+self.link(j))
            mail=await self.send(d['email'],'Your FloGuard preliminary drainage estimate',text,v,j['pdf'])
            return await self.set(j,'track',60,mail=mail,status='Submitted to email provider',sent=now())
        if step=='track':
            r=await http('GET','https://api.resend.com/emails/'+j['mail'],headers=self.email_headers())
            status=r.get('last_event','')
            if status in ['bounced','complained','failed','suppressed','canceled']:
                await self.block(j['keys'])
                return await self.set(j,'done',status='Delivery failed',stop=True)
            if status in ['delivered','opened','clicked']:
                return await self.set(j,'follow',3600,status='Delivered',delivered=now(),follow_index=0)
            if now()-j['sent']>DAY:return await self.set(j,'done',status='Delivery unconfirmed')
            return await self.set(j,'track',600)
        if step=='follow':
            await self.follow(j)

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
