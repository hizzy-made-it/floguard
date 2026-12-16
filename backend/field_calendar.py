"""Offer configured weekday starts in Eastern time against the connected Outlook calendar."""
import os, re, time
from datetime import datetime, timedelta, timezone
from zoneinfo import ZoneInfo
from field_flow import http, key

GRAPH='https://graph.microsoft.com/v1.0/me'
def candidates(clock):
    zone=ZoneInfo('America/New_York')
    start=datetime.fromtimestamp(clock,zone)
    times=os.getenv('FG_VISIT_TIMES_ET','').split(',')
    result={}
    for offset in range(1,15):
        day=start+timedelta(days=offset)
        if day.weekday()>=5:continue
        for stamp in times:
            if not re.fullmatch(r'([01]\d|2[0-3]):[0-5]\d',stamp.strip()):continue
            h,m=map(int,stamp.split(':'))
            dt=day.replace(hour=h,minute=m,second=0,microsecond=0)
            if dt.timestamp()<clock+86400:continue
            result[int(dt.timestamp())]=dt.strftime('%a %b %d, %I:%M %p ET')
    return result

def iso(epoch):
    return datetime.fromtimestamp(epoch,timezone.utc).strftime('%Y-%m-%dT%H:%M:%SZ')

async def openings(flow):
    token=getattr(flow,'calendar_token',None)
    if not token or not flow.mailbox_live():return {}
    slots=candidates(time.time())
    if not slots:return {}
    duration=int(os.getenv('FG_VISIT_MINUTES','90'))*60
    if not 900<=duration<=14400:return {}
    params={'startDateTime':iso(min(slots)),'endDateTime':iso(max(slots)+duration),
            '$select':'start,end,showAs,isCancelled','$top':500}
    data=await http('GET',GRAPH+'/calendarView',params=params,headers={'Authorization':'Bearer '+token,'Prefer':'outlook.timezone="UTC"'})
    if data.get('@odata.nextLink'):return {}
    def utc(v):return datetime.fromisoformat(v['dateTime'][:19]).replace(tzinfo=timezone.utc).timestamp()
    busy=[(utc(x['start']),utc(x['end'])) for x in data['value'] if x.get('showAs')!='free' and not x.get('isCancelled')]
    return {t:s for t,s in slots.items() if not any(t<b and t+duration>a for a,b in busy)}

async def book(flow,j,slot):
    version=j['_id']
    if j.get('confirmed') or not slot.isdigit() or int(slot) not in candidates(time.time()):return None
    start=int(slot)
    duration=int(os.getenv('FG_VISIT_MINUTES','90'))*60
    # Serialize final availability checks, including across multiple service replicas.
    lock=flow.db.flow_calendar
    await lock.update_one({'_id':'calendar'},{'$setOnInsert':{'until':0}},upsert=True)
    lease=await lock.find_one_and_update({'_id':'calendar','until':{'$lt':time.time()}},
        {'$set':{'until':time.time()+100,'job':version}})
    if not lease:return None
    try:
        free=await openings(flow)
        if start not in free:return None
        d=j['answers']
        match=await flow.jobs.find_one({'_id':version,'confirmed':{'$exists':False},'superseded':{'$ne':True}})
        if not match:return None
        event={'subject':'FloGuard drainage walkthrough','location':{'displayName':str(d.get('address',''))[:160]},
               'start':{'dateTime':iso(start)[:-1],'timeZone':'UTC'},
               'end':{'dateTime':iso(start+duration)[:-1],'timeZone':'UTC'},
               'transactionId':key(version+slot)[:32],
               'attendees':[{'emailAddress':{'address':d['email'],'name':str(d['name'])[:100]},'type':'required'}]}
        saved=await http('POST',GRAPH+'/events',json=event,headers={'Authorization':'Bearer '+flow.calendar_token})
        await flow.jobs.update_one({'_id':version},{'$set':{'confirmed':saved['id'],'stop':True,'step':'done',
             'status':'Walkthrough booked','booking':free[start],'dirty':True,'notify_owner':True}})
        return free[start]
    finally:
        await lock.update_one({'_id':'calendar','job':version},{'$set':{'until':0}})
