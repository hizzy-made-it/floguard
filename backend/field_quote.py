"""Preliminary estimates only. Rates are integer cents imported from Rates!H5:H34."""
import base64
import io
import json
import math
import re
from pathlib import Path
from decimal import Decimal, ROUND_HALF_UP
from reportlab.pdfgen.canvas import Canvas
from reportlab.lib.colors import HexColor
from reportlab.lib.utils import ImageReader
from reportlab.lib.utils import simpleSplit

BOOK = json.loads(Path(__file__).with_name('volusia_rates.json').read_text())
RATES = BOOK['rates']
BUNDLES = {'SUMPSYS-EA': {'PUMP-EA','SUMPB-EA','CV-EA'},
           'FRENCH-LF': {'TRENCH-LF','STONE57-CY','FABRIC-SY','PERF4-LF'}}
def calculate(lines):
    rows, used = [], set()
    for l in lines:
        code = l['code']
        if code in used or code not in RATES:
            raise ValueError('Duplicate or unknown item')
        used.add(code)
        rate = RATES[code]
        q = Decimal(str(l['qty']))
        if not q.is_finite() or not 0 < q <= 10000 or q.as_tuple().exponent < -2:
            raise ValueError('Invalid quantity')
        if rate['unit']=='LS' and q!=1 or rate['unit']=='EA' and q!=int(q):
            raise ValueError('Invalid unit')
        rows.append(dict(code=code,qty=float(q),basis=str(l.get('basis',''))[:250],**rate,
                         extended=int((q*rate['cents']).quantize(Decimal('1'),rounding=ROUND_HALF_UP))))
    if any(k in used and used & v for k,v in BUNDLES.items()):
        raise ValueError('Overlapping bundled items')
    return rows, sum(r['extended'] for r in rows)

def measured_budget(doc,geo,rows):
    """Non-site-specific price illustration only. Never infer a drain length from a lot."""
    if geo.get('reason') not in ('parcel unavailable','imagery unavailable','elevation unavailable'):
        return False
    note=str(doc.get('message') or '').lower()
    lengths=re.findall(r'(?<![\d.,/-])\b(\d{1,3})\s*(?:linear\s+)?(?:feet|ft|lf)\b',note)
    if len(lengths)!=1 or not 10<=int(lengths[0])<=100:return False
    if not re.search(r'\b(?:feet|ft|lf)\s+(?:of\s+)?(?:a\s+)?french drain\b',note):return False
    if not re.search(r'\bgravity\b.{0,40}\blower lawn\b',note) or not re.search(r'\bsame (?:lot|property)\b',note):return False
    if not re.search(r'\bopen access\b',note) or re.search(r'\b(?:unknown|uncertain|maybe|easement|street|neighbor|canal|ditch|septic|retaining|slope failure|basin|blocked)\b',note):return False
    if not re.fullmatch(r'single[- ]family(?: home)?',str(doc.get('property_type','')),re.I):return False
    if not doc.get('damages') or any(str(x).lower() not in ('none','none yet') for x in doc['damages']):return False
    if not doc.get('existing_drainage') or any(str(x).lower()!='none' for x in doc['existing_drainage']):return False
    return {r['code']:r['qty'] for r in rows}=={'MOB-LS':1,'LOC-LS':1,'ELEV-LS':1,'FRENCH-LF':int(lengths[0])}

def assess(doc, geo, plan, state):
    flags = list(plan.get('flags') or [])
    try:
        rows,total=calculate(plan.get('lines',[]))
    except (ValueError,KeyError,TypeError,ArithmeticError):
        rows,total=[],0
        flags.append('Check quantities and bundled items')
    if plan.get('ready') is not True or not rows or any(not r['basis'].strip() for r in rows):
        flags.append('Scope needs review')
    if any(len(str(plan.get(k,'')))>limit for k,limit in [('summary',390),('plan',560),('assumptions',390)]):
        flags.append('Review long scope before sending')
    if not doc.get('address') or not geo.get('verified') or not geo.get('aerial') or len(geo.get('boundary') or [])<3:
        if not doc.get('address') or geo.get('verified') or not measured_budget(doc,geo,rows):
            flags.append('Verify parcel, street and elevation')
    if not re.search('single.family',doc.get('property_type') or '',re.I):
        flags.append('Confirm property type')
    if not doc.get('issues') or not doc.get('water_location'):
        flags.append('Missing assessment answers')
    if re.search(r'foundation|interior|inside|seepage|slab|basement|crawl.?space|bedroom|seawall|\bhoa\b|commercial|garage|structural|electrical',
                 ' '.join(str(doc.get(k,'')) for k in ['issues','damages','message','water_location']),re.I):
        flags.append('Complex drainage or building issue')
    if any(r['code'] in ['OUTFALL-LS','GFCI-LS','PERMIT-LS'] for r in rows):
        flags.append('Trade or permit review')
    if any(re.search(r'https?://|www\.|\$|\bguarantee[d]?\b',str(plan.get(k,'')),re.I) for k in ['summary','plan','assumptions']):
        flags.append('Check proposed wording')
    if total>1200000: flags.append('Review high-value estimate')
    if not state.get('email') or state['email'].lower().strip()!=doc.get('email','').lower().strip():
        flags.append('Confirm recipient')
    if not state.get('address'):flags.append('Confirm CRM address')
    if state.get('address') and doc.get('address') and state['address'].strip().lower()!=doc['address'].strip().lower():
        flags.append('Confirm job address')
    if not flags and not geo.get('verified'):
        length=next(r['qty'] for r in rows if r['code']=='FRENCH-LF')
        plan.update(summary=f'Customer requested pricing for {length:g} linear feet of exterior French drain.',
            plan='This is a price illustration using the supplied length. No route, outlet, installation or drainage performance has been approved.',
            assumptions='Site conditions are unverified. The budget assumes open access and a suitable gravity outlet on the same lot. A walkthrough must confirm property limits, utilities, slope, permits and discharge before any work.',
            budget_only=True)
    return rows,total,list(dict.fromkeys(flags))

def money(cents):
    return f'${cents/100:,.2f}'

def pdf(job):
    doc,geo,plan=job['answers'],job['geo'],job['plan']
    out=io.BytesIO()
    c=Canvas(out,pagesize=(612,792),pageCompression=1)
    c.setTitle('FloGuard | Preliminary estimate '+job['_id'][:12])
    navy,teal,grey,pale='#102D42','#006F70','#476375','#EDF6F5'
    page=0
    def rect(x,y,w,h,col):
        c.setFillColor(HexColor(col)); c.rect(x,y,w,h,stroke=0,fill=1)
    def put(x,y,s,size=10,color=navy,b=False,right=False,maxw=520):
        s=' '.join(str(s).split()).encode('cp1252','replace').decode('cp1252')
        font='Helvetica-Bold' if b else 'Helvetica'
        if c.stringWidth(s,font,size)>maxw:
            while s and c.stringWidth(s+'...',font,size)>maxw:s=s[:-1]
            s+='...'
        c.setFont(font,size); c.setFillColor(HexColor(color))
        (c.drawRightString if right else c.drawString)(x,y,s)
    def para(y,s,limit=6):
        lines=simpleSplit(' '.join(str(s).split()),'Helvetica',11,503)
        for i,line in enumerate(lines[:limit]):
            put(48,y,line+('...' if i==limit-1 and len(lines)>limit else ''),11,maxw=514)
            y-=16
        return y-12
    def start(title):
        nonlocal page
        if page:c.showPage()
        page+=1
        rect(0,717,612,75,navy);rect(0,713,612,4,'#26BDA9')
        put(44,746,'FloGuard',23,'#FFFFFF',True)
        put(566,750,'PRELIMINARY   /   '+job['_id'][:12].upper(),10,'#FFFFFF',True,True)
        put(46,665,title,25,navy,True)
        put(46,643,doc.get('name','')+'   /   '+', '.join(filter(None,[doc.get('address'),None if str(doc.get('location') or '').lower() in str(doc.get('address') or '').lower() else doc.get('location')])) ,10,grey)
        rect(46,48,520,1,'#C4DAD9')
        put(46,30,'FloGuard, LLC    /    (386) 259-0023    /    floguardfl.com',9,grey)
        put(566,30,job['date']+'    /    '+str(page).zfill(2),9,grey,True,True)
    start('Preliminary pricing only' if plan.get('budget_only') else 'Drainage assessment')
    rect(46,541,520,78,pale)
    put(60,593,'PRELIMINARY BUDGET',10,teal,True)
    put(60,558,money(job['total']) if job['total'] else 'Assessment needed',22,navy,True)
    put(548,567,'Subject to a free site visit',11,teal,True,True,maxw=210)
    y=502
    for title,key,n in [('Reported conditions','summary',5),('Recommended approach','plan',7),('Assumptions to confirm','assumptions',5)]:
        put(48,y,title,13,teal,True);y=para(y-21,plan.get(key,''),n)-14
    para(104,'This preliminary budget is based on submitted information. It is not a contract or engineering design. Final scope and pricing require on-site verification.',3)
    start('Property overview')
    if not plan.get('budget_only') and geo.get('aerial') and len(geo.get('boundary') or [])>=3:
        x,y,w,h=46,331,520,292
        c.drawImage(ImageReader(io.BytesIO(base64.b64decode(geo['aerial']))),x,y,w,h)
        path=c.beginPath()
        for i,(u,v) in enumerate(geo.get('boundary',[])):
            (path.lineTo if i else path.moveTo)(x+u*w,y+v*h)
        path.close()
        for color,width in [(navy,4),('#57FFE3',2)]:
            c.setLineWidth(width);c.setStrokeColor(HexColor(color));c.drawPath(path)
        put(46,312,str(geo.get('credit') or 'County imagery')+'   /   '+str(geo.get('source') or 'Approximate parcel boundary'),9,grey)
        put(46,276,'Terrain screening',14,teal,True)
        para(252,'Parcel area: '+str(geo.get('lot') or 'unconfirmed')+' sq ft. '+(
            f"USGS terrain samples range from {geo['low']:.1f} to {geo['high']:.1f} ft across {geo['samples']} points." if geo.get('samples') else 'Elevation unavailable.'))
    else:
        para(587,'No verified aerial was available. Confirm the property location before relying on this draft.')
    para(171,'Field checks include drainage routes, outlet permission, grade, utilities, access and landscape restoration. Map data does not establish pipe slope, buried conditions or survey boundaries.')
    if job.get('concept') and not plan.get('budget_only'):
        start('Illustrative concept')
        c.drawImage(ImageReader(io.BytesIO(base64.b64decode(job['concept']))),46,248,520,360,preserveAspectRatio=True)
        para(209,'AI-generated illustration of a possible finished appearance. This is not a photograph of completed work or a measured installation plan.')
    for off in range(0,max(1,len(job['rows'])),12):
        start('Estimated project costs')
        rect(46,591,520,28,teal)
        for x,label in [(56,'WORK ITEM'),(362,'QTY'),(450,'UNIT RATE'),(554,'AMOUNT')]:
            put(x,601,label,9,'#FFFFFF',True,x!=56)
        y=570
        for i,r in enumerate(job['rows'][off:off+12]):
            if i%2==0:rect(46,y-9,520,28,pale)
            put(56,y,r['label'],9,maxw=235)
            put(362,y,f"{r['qty']:g} "+r['unit'],9,navy,False,True)
            put(450,y,money(r['cents']),9,navy,False,True)
            put(554,y,money(r['extended']),10,navy,True,True)
            y-=30
        if off+12>=len(job['rows']):
            rect(46,y-26,520,43,navy);put(58,y-10,'Preliminary total',13,'#FFFFFF',True)
            put(554,y-10,money(job['total']) if job['total'] else 'Pending',15,'#FFFFFF',True,True)
            para(y-58,'Quantities are allowances pending a site visit. Reply to your estimate email or call (386) 259-0023 to arrange your free walkthrough.',4)
        else:put(46,y,'Continued on next page',10,teal)
    c.save()
    return out.getvalue()
