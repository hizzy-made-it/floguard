"""Poll only new Google Voice notifications and Outlook service inquiries."""
import asyncio, html, os, re, time
from datetime import datetime, timezone
from email.utils import parseaddr
from urllib.parse import quote
from field_flow import address, blocked, contact_keys, crm, digits, http, key, now, DAY, log

FORM='https://floguardfl.com/contact'
SMS='FloGuard: Thanks for reaching out. Please share your drainage issue and photos at '+FORM+' so we can prepare a preliminary estimate. Reply STOP to unsubscribe.'
INVITE='Thanks for reaching out to FloGuard. Please complete our short assessment and add photos of the affected areas. We will use those details to prepare a preliminary estimate.\n\n'+FORM+'\n\nHeath | FloGuard\n(386) 259-0023'
# "Stop by Thursday", "stop the water" and "my pump quit" are service requests, not opt-outs.
STOP=re.compile(r"""^\W*(?:please\s+)?(?:quit|stopall|end)\W*$
    |^\W*stop\b(?!\s+(?:by|in|over|at|off|out|(?:the\s+)?(?:water|rain\w*|flood\w*|leak\w*|erosion))\b)
    |\bplease\W+stop\W*$
    |\bstop\s+(?:all\b|calling|texting|e-?mailing|messaging|contacting|sending|following|(?:the|these|your)\s+(?:calls|texts|e-?mails|messages|follow))
    |\b(?:unsubscribe|opt(?:ing)?[ -]out|remove\ me|do\ not\ contact|don.t\ contact|not\ interested|no\ longer\ interested|cancel(?:s|l?ed|l?ing)?)\b""",re.I|re.X)
# Our own auto-replies come back as inbound texts when two of our numbers reach each other.
OWN=re.compile(r'^\W*(?:Your call is a priority to us\b.*HD Connex|FloGuard: Thanks for reaching out|Hi, it.s Heath with FloGuard\. Sorry we missed your call)',re.I|re.S)
SERVICE=re.compile(r'drainage|french drain|standing water|sump pump|flooding|water intrusion|floguard',re.I)
def sms_enabled():
    return bool(os.getenv('FG_SMS_ENABLED')=='1' and
                re.fullmatch(r'AC[0-9a-fA-F]{32}',os.getenv('TWILIO_ACCOUNT_SID','')) and
                os.getenv('TWILIO_AUTH_TOKEN','').strip() and
                re.fullmatch(r'\+1[2-9]\d{9}',os.getenv('TWILIO_FROM_NUMBER','')))

def invitation_target(contact,state):
    msg=contact.get('message') or ''
    if re.search(r'\b(only text|text only|call only|no e-?mail|do not e-?mail|don.t e-?mail)\b',msg,re.I):
        return ''
    target=address(state.get('email'))
    if not re.fullmatch(r'[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+',target):
        return ''
    if contact['channel']=='email':
        return target if target==address(contact.get('email')) else ''
    phone=digits(contact.get('phone'))
    return target if len(phone)==10 and phone==digits(state.get('phone')) else ''

def voice(subject,sender):
    sender=parseaddr(sender)[1].lower()
    if sender!='voice-noreply@google.com' and not sender.endswith(('@voice.google.com','@txt.voice.google.com')):return None
    if not re.match(r'^(?:new )?(?:missed call|voicemail|call|text message) from\b',subject,re.I):return None
    match=re.search(r'(?:\+?1[ .-]*)?\(?([2-9]\d{2})\)?[ .-]*(\d{3})[ .-]*(\d{4})',subject)
    if not match:return None
    return {'phone':''.join(match.groups()),'channel':'text' if 'text message' in subject.lower() else 'call'}

def voice_text(snippet):
    """Keep only what the caller said from a Google Voice alert."""
    text=re.sub(r'^Google Voice\s*','',html.unescape(snippet or ''),flags=re.I).split('YOUR ACCOUNT')[0]
    text=re.sub(r'To respond to this text message,.*$','',text,flags=re.I|re.S)
    text=re.sub(r'\s*play message\s*$','',text,flags=re.I).strip()
    if re.match(r'Hello\b.{0,80}\bYou missed a call from\b',text,re.I|re.S):return 'Missed call, no voicemail'
    return text[:500]

def wants_form(state):
    """The form is for new inquiries. Anyone already contacted or quoted gets a person instead."""
    return not blocked(state) and not state.get('form_at') and (state.get('stage') or 'new')=='new'

async def inbound(flow,event,contact):
    ids=contact_keys(contact)
    msg=contact.get('message') or ''
    if not ids or OWN.search(msg):return
    store=flow.db.form_requests
    active=await flow.jobs.find_one({'keys':{'$in':ids},'created':{'$gt':now()-30*DAY}})
    if active:
        # A reply ends follow-ups. An estimate that has not gone out yet must stay approvable.
        await flow.jobs.update_many({'keys':{'$in':ids},'mail':{'$exists':True}},{'$set':{'stop':True,'status':'Customer replied','dirty':True}})
    if STOP.search(msg.splitlines()[0] if msg else ''):
        await flow.block(ids)
        await flow.send(flow.reply,'FloGuard | A customer asked to stop or cancel','Automatic messages to this contact are off. Contact: '+(contact.get('phone') or contact.get('email') or '')+'\nMessage: '+msg[:300],event+'-stop')
        return
    # Save every message first, so a second call or a reply is never lost.
    lead=await crm('inquiry',contact=contact,message_id=event)
    if active or await flow.db.flow_blocks.find_one({'_id':{'$in':ids}}):return
    prior=await store.find_one({'keys':{'$in':ids},'created':{'$gt':now()-DAY}})
    retry=prior and not prior.get('sms') and prior['_id']==event and prior.get('status')=='reserved' and not prior.get('closed')
    if prior and not retry and not (prior.get('status')=='callback' and contact['channel']=='sms' and sms_enabled()):
        if prior['_id']!=event:await store.update_one({'_id':prior['_id']},{'$set':{'closed':True}})
        return
    state=await crm('state',lead_id=lead['id'])
    if blocked(state) or state.get('form_at'):return
    channel=contact['channel']
    allow_sms=channel=='sms' and sms_enabled() and not state.get('phone_dnc') and wants_form(state)
    target=invitation_target(contact,state) if wants_form(state) else ''
    if target and await flow.db.flow_blocks.find_one({'_id':'e:'+key(address(target))}):return
    status='callback'
    if retry:
        if prior.get('lead')!=lead['id'] or prior.get('target')!=target or prior.get('sms')!=allow_sms:return
    elif not (await store.update_one({'_id':event},{'$setOnInsert':{'keys':list(set(ids+contact_keys({'email':target}))),'created':now(),'lead':lead['id'],'status':'reserved','target':target,'sms':allow_sms,'contact':contact}},upsert=True)).upserted_id:return
    if allow_sms:
        await send_sms(contact['phone'],SMS)
        status='sms'
    elif target:
        await flow.send(target,'Your FloGuard assessment form',INVITE,event)
        status='email'
    else:
        await flow.send(flow.reply,'FloGuard callback needed','A new inquiry needs a callback. Review the CRM before responding. Contact: '+(contact.get('phone') or contact.get('email') or ''),event+'-owner')
    await store.update_one({'_id':event},{'$set':{'status':status,'target':target,'remind':now()+DAY}})

async def send_sms(phone,body):
    if not sms_enabled():raise RuntimeError('SMS disabled')
    sid=os.environ['TWILIO_ACCOUNT_SID']
    return await http('POST','https://api.twilio.com/2010-04-01/Accounts/'+sid+'/Messages.json',
        auth=(sid,os.environ['TWILIO_AUTH_TOKEN']),
        data={'From':os.environ['TWILIO_FROM_NUMBER'],'To':'+1'+digits(phone),'Body':body})

async def poll(flow,provider):
    gmail=provider=='gmail'
    prefix='GOOGLE_' if gmail else 'MS_'
    env=lambda s:os.getenv(prefix+s,'')
    if not os.getenv('RESEND_API_KEY') or not all(env(x) for x in ('CLIENT_ID','CLIENT_SECRET')):return
    start=await flow.db.flow_sync.find_one({'_id':provider}) or {}
    if not (start.get('refresh') or env('REFRESH_TOKEN')):return
    if 'cursor' not in start:
        await flow.db.flow_sync.update_one({'_id':provider},{'$set':{'cursor':int(now())}},upsert=True)
        start=await flow.db.flow_sync.find_one({'_id':provider})
    cutoff=start['cursor']
    token_url='https://oauth2.googleapis.com/token' if gmail else 'https://login.microsoftonline.com/'+(env('TENANT_ID') or 'common')+'/oauth2/v2.0/token'
    token=await http('POST',token_url,data={'client_id':env('CLIENT_ID'),'client_secret':env('CLIENT_SECRET'),
        'refresh_token':start.get('refresh') or env('REFRESH_TOKEN'),'grant_type':'refresh_token'})
    if token.get('refresh_token'):
        # Keep rotation in the provider integration, never log credentials.
        await flow.db.flow_sync.update_one({'_id':provider},{'$set':{'refresh':token['refresh_token']}},upsert=True)
    headers={'Authorization':'Bearer '+token['access_token']}
    stop=int(now())
    events=[]
    if gmail:
        base='https://gmail.googleapis.com/gmail/v1/users/me/messages'
        params={'q':f'after:{cutoff} {{from:voice-noreply@google.com from:voice.google.com from:txt.voice.google.com}}','maxResults':100}
        while True:
            data=await http('GET',base,headers=headers,params=params)
            for m in data.get('messages',[]):
                event=key('gmail:'+m['id'])
                if await flow.db.flow_events.find_one({'_id':event}):continue
                item=await http('GET',base+'/'+m['id'],headers=headers,params={'format':'full'})
                h={x['name'].lower():x['value'] for x in item['payload']['headers']}
                contact=voice(h.get('subject',''),h.get('from',''))
                if contact:
                    events.append((event,{**contact,'message':voice_text(item.get('snippet'))}))
            if not data.get('nextPageToken'):break
            params['pageToken']=data['nextPageToken']
    else:
        since=datetime.fromtimestamp(cutoff,timezone.utc).strftime('%Y-%m-%dT%H:%M:%SZ')
        url='https://graph.microsoft.com/v1.0/me/mailFolders/inbox/messages'
        params={'$filter':'receivedDateTime ge '+since,'$select':'id,subject,from,bodyPreview,internetMessageHeaders','$top':50}
        while url:
            if not url.startswith('https://graph.microsoft.com/'):raise ValueError()
            data=await http('GET',url,headers=headers,params=params)
            for m in data.get('value',[]):
                sender=address(m.get('from',{}).get('emailAddress',{}).get('address'))
                subj=m.get('subject') or ''
                detail=m.get('bodyPreview') or ''
                headers_in={h['name'].lower():h['value'] for h in m.get('internetMessageHeaders',[])}
                if not sender or sender==address(flow.reply) or re.search(r'noreply|no-reply|mailer-daemon|@(hdconnex|floguardfl)\.com$',sender):continue
                if headers_in.get('auto-submitted','no')!='no' or 'list-unsubscribe' in headers_in:continue
                known=await flow.db.form_requests.find_one({'keys':'e:'+key(sender)}) or await flow.jobs.find_one({'keys':'e:'+key(sender)})
                if not known and re.match(r'^\s*(re|fw|fwd):',subj,re.I):continue
                if not known and (not SERVICE.search(subj+' '+detail) or not re.search(r'floguard|french drain|sump pump|drainage (?:estimate|problem|system|assessment)',subj+' '+detail,re.I) or not re.search(r'\b(estimate|quote|need|help|assessment|request|visit|looking for)\b',subj+' '+detail,re.I)):continue
                events.append((key('ms:'+m['id']),{'email':sender,'name':m['from']['emailAddress'].get('name') or sender,'message':detail,'channel':'email'}))
            url=data.get('@odata.nextLink')
            params=None
    for event,contact in reversed(events):
        if await flow.db.flow_events.find_one({'_id':event}):continue
        await inbound(flow,event,contact)
        await flow.db.flow_events.update_one({'_id':event},{'$set':{'at':now()}},upsert=True)
    await flow.db.flow_sync.update_one({'_id':provider},{'$set':{'cursor':max(cutoff,stop-60)}},upsert=True)
    if not gmail:flow.calendar_token=token['access_token']
    if not flow.inbox.get(provider):log.info('MAIL_POLL_READY %s',provider)
    flow.inbox[provider]=now()

async def reminders(flow):
    if not flow.mailbox_live():return
    row=await flow.db.form_requests.find_one({'closed':{'$ne':True},'status':'email','remind':{'$lte':now()},'created':{'$gt':now()-2*DAY}})
    if row:
        state=await crm('state',lead_id=row['lead'])
        if address(row['target'])==address(state.get('email')) and not await flow.db.flow_blocks.find_one({'_id':{'$in':row['keys']}}) and wants_form(state) and not await flow.jobs.find_one({'keys':{'$in':row['keys']}}):
            await flow.send(row['target'],'A reminder about your FloGuard assessment',INVITE,row['_id']+'-reminder')
        await flow.db.form_requests.update_one({'_id':row['_id']},{'$set':{'closed':True}})
