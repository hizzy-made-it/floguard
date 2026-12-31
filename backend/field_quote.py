"""Preliminary estimates only. Rates are integer cents imported from Rates!H5:H34."""
import json
import math
import re
from pathlib import Path
from decimal import Decimal, ROUND_HALF_UP
from estimate_map import drawn_feet, survey
from estimate_pdf import render

BOOK = json.loads(Path(__file__).with_name('volusia_rates.json').read_text())
RATES = BOOK['rates']
BUNDLES = {'SUMPSYS-EA': {'PUMP-EA','SUMPB-EA','CV-EA'},
           'FRENCH-LF': {'TRENCH-LF','STONE57-CY','FABRIC-SY','PERF4-LF'}}
# Which priced lengths a drawn run belongs to.
DRAWN = {'drain': ('FRENCH-LF','TRENCH-LF'), 'pipe': ('SOLID4-LF','DISCH2-LF'), 'channel': ('CHANNEL-LF',), 'grade': ('GRADE-LF','SWALE-LF')}
def calculate(lines):
    rows, used, placed = [], set(), set()
    for l in lines:
        code = l['code']
        if code not in RATES:
            raise ValueError('Unknown item')
        rate = RATES[code]
        # The full system can add more pipe or sod to the first step. A lump sum is charged once.
        place = (code, None if rate['unit']=='LS' else l.get('phase'))
        if place in placed:
            raise ValueError('Duplicate item')
        placed.add(place)
        used.add(code)
        q = Decimal(str(l['qty']))
        if not q.is_finite() or not 0 < q <= 10000 or q.as_tuple().exponent < -2:
            raise ValueError('Invalid quantity')
        if rate['unit']=='LS' and q!=1 or rate['unit']=='EA' and q!=int(q):
            raise ValueError('Invalid unit')
        rows.append(dict(code=code,qty=float(q),basis=str(l.get('basis',''))[:250],phase=l.get('phase'),**rate,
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
    return len(rows)==4 and {r['code']:r['qty'] for r in rows}=={'MOB-LS':1,'LOC-LS':1,'ELEV-LS':1,'FRENCH-LF':int(lengths[0])}

BRAND_LIMITS={'title':40,'start_note':45,'full_note':45,'intro':340,'told_us':140,'found':240,'found_note':170,'callout_title':45,
              'callout':300,'steps':290,'changes':80,'storm':90,'excluded':220}

def brand_text(brand):
    """Every customer-facing string in the plan's branded pages, with its field name."""
    for name,value in (brand or {}).items():
        for item in value if isinstance(value,list) else [value]:
            yield name,' '.join(str(item.get(k,'')) for k in ('title','body')) if isinstance(item,dict) else str(item or '')

def check_drawing(geo, plan, rows):
    """Keep the spots and marks that sit on the lot. Lengths read from a map always wait for a person."""
    asked = len(plan.get('marks') or []) if geo.get('verified') else 0
    plan['spots'], plan['marks'] = survey(geo, plan.get('spots'), plan.get('marks'))
    if not geo.get('verified'):
        return []
    if not plan['marks']:
        return ['No work could be drawn on the map']
    flags = ['Check the drawn work and lengths on the map']
    if len(plan['marks']) < asked:
        flags.append('Some drawn work fell outside the lot and was left off')
    for kind, codes in DRAWN.items():
        drawn = sum(drawn_feet(geo, m['points']) for m in plan['marks'] if m['kind']==kind)
        priced = sum(r['qty'] for r in rows if r['code'] in codes)
        if drawn > priced*1.1+2:
            flags.append(f'The map shows about {drawn:.0f} ft of {kind} but {priced:g} ft is priced')
    return flags

def assess(doc, geo, plan, state):
    flags = list(plan.get('flags') or [])
    try:
        rows,total=calculate(plan.get('lines',[]))
    except (ValueError,KeyError,TypeError,ArithmeticError):
        rows,total=[],0
        flags.append('Check quantities and bundled items')
    if plan.get('ready') is not True or not rows or any(not r['basis'].strip() for r in rows):
        flags.append('Scope needs review')
    if any(len(str(plan.get(k,'')))>limit for k,limit in [('summary',390),('plan',560),('assumptions',390)]) or any(len(text)>BRAND_LIMITS.get(name,400) for name,text in brand_text(plan.get('brand'))):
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
    if any(re.search(r'https?://|www\.|\$|\bguarantee[d]?\b',text,re.I) for text in
           [str(plan.get(k,'')) for k in ['summary','plan','assumptions']]+[text for _,text in brand_text(plan.get('brand'))]):
        flags.append('Check proposed wording')
    flags += check_drawing(geo, plan, rows)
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
    return render(job,RATES['PERMIT-LS']['cents'])
