"""The FloGuard plan and estimate PDF.

The layout copies the branded estimates FloGuard sent by hand in December 2026. Distances are
the points measured in those files. A block keeps its original place when its text fits and
moves down, or to a new page with the same header and footer, when it does not.
"""
import base64
import io
import json
import logging
import re
from datetime import date
from functools import lru_cache
from pathlib import Path
from reportlab.lib.colors import HexColor
from reportlab.lib.utils import ImageReader
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont
from reportlab.pdfgen.canvas import Canvas
from estimate_map import check_map, ground_map, work_map

log = logging.getLogger('estimatepdf')
ASSETS = Path(__file__).with_name('assets')
NAVY, ORANGE, INK, GREY, LINE = '#1C2B52', '#EC7A1C', '#1B2540', '#59647A', '#D9E2F0'
AMBER, MIST, BLUE, GREEN, RED = '#F08A33', '#C9D3EA', '#1F6FD1', '#277829', '#B3262B'
LEFT, RIGHT, TOP, BOTTOM = 50.25, 561.75, 712.5, 60
LIGHT, MEDIUM, SEMI, BOLD = 'Lexend-Light', 'Lexend-Medium', 'Lexend-SemiBold', 'Lexend-Bold'
PHONE = '(386) 259-0023'
CHECKS = {'ELEV-LS', 'CAM-LS'}
SETUP = {'MOB-LS', 'LOC-LS'}
NUMBER = {1: 'One', 2: 'Two', 3: 'Three', 4: 'Four', 5: 'Five', 6: 'Six'}
# Customer wording for the rate book. The rate book's own labels are written for the office.
WORK = {
    'MOB-LS': 'Equipment, site preparation and cleanup',
    'LOC-LS': 'Utility coordination',
    'CAM-LS': 'Hose test and camera inspection of the accessible drains',
    'ELEV-LS': 'Laser levels at the affected area and comparison points',
    'CHANNEL-LF': 'Channel drain across the paving, including patching (~{q} ft allowance)',
    'GRADE-LF': 'Grade correction at the foundation (~{q} ft allowance)',
    'SWALE-LF': 'Shape a shallow grass swale (~{q} ft at an assumed 6 ft width)',
    'HAUL-CY': 'Load and haul excess soil (allow {q} cu yd)',
    'PAVER-SF': 'Lift and reset existing pavers (~{q} sq ft)',
    'BASE-CY': 'Paver base and bedding sand (allow {q} cu yd)',
    'JOINT-LS': 'Repair existing drain joints (allowance)',
    'SOLID4-LF': 'Buried 4 in. solid pipe (~{q} ft)',
    'POPUP-EA': ('{n} pop-up outlet in the lawn', '{n} pop-up outlets in the lawn'),
    'TRENCH-LF': 'Curtain drain trench, 24–30 in. deep (~{q} ft)',
    'FABRIC-SY': 'Filter fabric (~{q} sq yd)',
    'STONE57-CY': 'Washed stone, placed (allow {q} cu yd)',
    'PERF4-LF': '4 in. perforated pipe (~{q} ft)',
    'CO-EA': ('{n} cleanout for maintenance access', '{n} cleanouts for maintenance access'),
    'FRENCH-LF': 'Exterior French drain with stone and fabric (~{q} ft allowance)',
    'SUMPB-EA': ('{n} outdoor sump basin with lid', '{n} outdoor sump basins with lids'),
    'PUMP-EA': ('{n} submersible pump with float switch', '{n} submersible pumps with float switches'),
    'CV-EA': ('{n} check valve', '{n} check valves'),
    'SUMPSYS-EA': ('Sump basin, pump with float switch and check valve',
                   '{n} sump systems: basin, pump with float switch and check valve'),
    'DISCH2-LF': 'Buried 2 in. discharge line (~{q} ft)',
    'ALARM-EA': ('High-water alarm', '{n} high-water alarms'),
    'BATT-EA': ('Battery backup pump system', '{n} battery backup pump systems'),
    'GFCI-LS': 'Dedicated outdoor GFCI circuit by a licensed electrician',
    'SOD-SF': 'Restore disturbed grass with St. Augustine sod (~{q} sq ft)',
    'BED-LS': 'Planting bed restoration (allowance)',
    'OUTFALL-LS': 'Seawall outlet, only with municipal approval (allowance)',
    'PERMIT-LS': 'Permit fees at cost (allowance)',
}


@lru_cache(maxsize=1)
def fonts():
    """Register the brand fonts once. Returns the characters every one of them can draw."""
    drawable = None
    for path in sorted((ASSETS / 'fonts').glob('*.ttf')):
        font = TTFont(path.stem, str(path))
        pdfmetrics.registerFont(font)
        known = set(font.face.charToGlyph)
        drawable = known if drawable is None else drawable & known
    return drawable


def clean(text):
    text = ' '.join(str(text or '').split()).replace("'", '’')
    known = fonts()
    return ''.join(c if ord(c) in known else '?' for c in text)


def dollars(cents):
    return f'${cents / 100:,.0f}' if cents % 100 == 0 else f'${cents / 100:,.2f}'


def width(text, font, size, spacing=0):
    return pdfmetrics.stringWidth(text, font, size) + spacing * len(text)


def wrap(text, font, size, limit, first=None):
    """Lines that fit the limit. The first line can be shorter, after a bold lead-in."""
    lines, line, room = [], '', limit if first is None else first
    for word in clean(text).split():
        while width(word, font, size) > limit:
            cut = next(n for n in range(len(word) - 1, 0, -1) if width(word[:n], font, size) <= limit)
            lines += [line] * bool(line) + [word[:cut]]
            line, word, room = '', word[cut:], limit
        trial = (line + ' ' + word).strip()
        if width(trial, font, size) <= room:
            line = trial
        else:
            lines.append(line)
            line, room = word, limit
    return lines + [line] if line else lines


def fit(text, font, size, limit):
    """One line, cut with an ellipsis when it is too long."""
    text = clean(text)
    while text and width(text, font, size) > limit:
        text = text[:-2].rstrip(' ,.…') + '…'
    return text


def names(value):
    items = value if isinstance(value, (list, tuple)) else [value]
    return ', '.join(str(x).strip() for x in items if str(x or '').strip())


# Work that is done together shares a price line, as in the branded estimates. The later ones only shorten a long list.
TOGETHER = (
    (('HAUL-CY', 'SOD-SF'), 'Haul excess soil (~{HAUL-CY} cu yd) and restore sod (~{SOD-SF} sq ft)'),
    (('SUMPSYS-EA', 'ALARM-EA', 'GFCI-LS'), 'Sump basin and pump ({SUMPSYS-EA}), high-water alarm ({ALARM-EA}) and GFCI circuit'),
    (('SOLID4-LF', 'POPUP-EA'), 'Buried 4 in. solid pipe (~{SOLID4-LF} ft) and lawn pop-ups ({POPUP-EA})'),
    (('FRENCH-LF', 'CO-EA'), 'French drain with stone and fabric (~{FRENCH-LF} ft allowance) and cleanouts ({CO-EA})'),
)
LONG_LIST = 7


def work_rows(rows):
    """One price line per row, with setup, utility coordination and the level check on the same line as before."""
    out, codes = [], {r['code'] for r in rows}
    if SETUP <= codes:
        level = 'ELEV-LS' in codes
        setup = SETUP | {'ELEV-LS'} if level else SETUP
        out.append(('Site setup, utility coordination and laser level checks' if level else 'Equipment, site preparation, utility coordination and cleanup',
                    sum(r['extended'] for r in rows if r['code'] in setup)))
        rows = [r for r in rows if r['code'] not in setup]
    shared, count = {}, len(out) + len(rows)
    for n, (group, text) in enumerate(TOGETHER):
        found = {r['code']: r for r in rows if r['code'] in group}
        if len(found) == len(group) and (n == 0 or count > LONG_LIST):
            for code, r in found.items():
                text = text.replace('{' + code + '}', f"{r['qty']:,g}")
            head = next(r for r in rows if r['code'] in group)
            shared.update({code: None for code in group})
            shared[head['code']] = (text, sum(r['extended'] for r in found.values()))
            count -= len(group) - 1
    for r in rows:
        if r['code'] in shared:
            out += [shared[r['code']]] if shared[r['code']] else []
            continue
        text = WORK.get(r['code'], r['label'])
        if isinstance(text, tuple):
            text = text[r['qty'] != 1]
        out.append((text.format(q=f"{r['qty']:,g}", n=NUMBER.get(r['qty'], f"{r['qty']:g}")), r['extended']))
    return out


def stages(rows, brand):
    """Split the priced rows into the first step and what the full system adds. The sum never changes."""
    codes = [r['code'] for r in rows]

    def among(kinds):
        return {i for i, code in enumerate(codes) if code in kinds}
    # Positions, because the same item can be priced once in each stage.
    everything, checks, setup = set(range(len(rows))), among(CHECKS), among(SETUP)
    first = {i for i, r in enumerate(rows) if r.get('phase') == 'start'}
    if first != everything:
        # With all of it in the first step, it is one job with one price. Nothing is held back as conditional.
        if not first:
            # Without a split, the checks come first, as in the December estimates.
            first = checks or everything
        if first - checks - setup:
            # Setup and checks belong with the first work that needs them.
            first |= checks | setup
        elif first & checks:
            first -= setup
    return ([r for i, r in enumerate(rows) if i in first], [r for i, r in enumerate(rows) if i not in first],
            'fast_fix' if first - checks else 'site_assessment')


def prices(rows):
    """The two prices a customer sees, in cents. The PDF, the email, their page and the CRM all take them from here."""
    start, full, kind = stages(rows, {})
    fix, total = kind == 'fast_fix', sum(r['extended'] for r in rows)
    return dict(first_label='Fast fix' if fix else 'Site assessment', first=sum(r['extended'] for r in start),
                # An assessment alone has no full price until we know the cause.
                full=total if full or fix else None)


def price_lines(p):
    """The same two prices in words, for pages without the PDF's layout."""
    if not p or not p.get('first'):
        return []
    if p['full'] == p['first']:
        return [('Full job', dollars(p['full']))]
    return [(p['first_label'], dollars(p['first'])), ('Full system', dollars(p['full']) if p['full'] else 'After review')]


def told_us(answers):
    facts = [('You reported: {}.', 'issues'), ('Where it shows up: {}.', 'water_location'),
             ('How long the water stays: {}.', 'water_duration'), ('Drainage already there: {}.', 'existing_drainage')]
    found = [line.format(names(answers.get(key))) for line, key in facts if names(answers.get(key))]
    return found[:4] or ['You asked us for a drainage estimate.']


def content(job):
    """Everything the page says, from the reviewed plan, with plain wording for older drafts."""
    answers, geo, plan = job['answers'], job.get('geo') or {}, job['plan']
    brand = {} if plan.get('budget_only') else plan.get('brand') or {}
    start, full, kind = stages(job['rows'], brand)
    fix = kind == 'fast_fix'
    whole = fix and not full
    label = 'fast fix' if fix else 'site assessment'
    shown = prices(job['rows'])
    maps = not plan.get('budget_only') and bool(geo.get('aerial')) and len(geo.get('boundary') or []) >= 3
    spots = (plan.get('spots') or geo.get('spots') or []) if maps else []
    marks = (plan.get('marks') or []) if maps else []
    if not maps:
        found = 'No verified aerial was available. Confirm the property location before relying on this draft.'
        note = 'We’ll read ground heights and look for a safe outlet at the site walk.'
    else:
        found = brand.get('found') or (
            f"Public terrain data puts your lot between {geo['low']:.1f} and {geo['high']:.1f} ft." if geo.get('samples')
            else 'The county aerial shows your lot. Ground heights were unavailable.')
        note = brand.get('found_note') or 'Map data does not show pipe slope, buried conditions or survey lines.'
    if full:
        lead = ('The full price includes the fast fix. We’ll confirm which work is needed and check the route before you commit to an installation.'
                if fix else 'The first price covers the assessment. The full price includes it and the conditional repairs shown below. We’ll confirm the scope before starting any work.')
    elif whole:
        lead = 'One price covers the whole job below. We’ll confirm the route and quantities before you commit to an installation.'
    else:
        lead = 'The numbered steps below cover this price. We’ll provide a separate price for any further repairs once we can identify the cause.'
    steps = [s for s in brand.get('steps') or [] if s.get('title') and s.get('body')]
    address = names(answers.get('address'))
    city = names(answers.get('location'))
    street, _, rest = address.partition(',')
    if city:
        # People often type the town, state and ZIP too. Say the town once, and keep the ZIP.
        def bare(text):
            return ' '.join(re.sub(r'\b(?:fl|florida)\b|\b\d{5}(?:-\d{4})?\b', ' ', text.lower().replace('.', ' ')).split())
        town, extra, code = bare(city), [], ''
        for part in filter(None, map(str.strip, rest.split(','))):
            said = bare(part)
            if said and said != town and not town.startswith(said + ' '):
                extra.append(part)
            elif found_zip := re.search(r'\b\d{5}(?:-\d{4})?\b', part):
                code = found_zip[0]
        if code and code not in city:
            city += ', FL ' + code
        rest = ', '.join(extra + ([] if town and f' {bare(street)}'.endswith(' ' + town) else [city]))
    credit = geo.get('credit') or 'county imagery'
    intro, name = brand.get('intro') or plan.get('summary', ''), names(answers.get('name'))
    if intro.lower().startswith('you') and name and not any(x in name.lower() for x in ('&', ' and ', ',')):
        intro = f'{name.split()[0]}, y{intro[1:]}'
    return dict(
        title=brand.get('title') or ('Your Drainage Budget' if plan.get('budget_only') else 'Your Drainage Plan'),
        name=name, street=street.strip() or city, rest=rest.strip() if street.strip() else '',
        kind=label, start=work_rows(start), full=work_rows(full), start_total=shown['first'], total=shown['full'],
        start_note=brand.get('start_note') or ('Start with the first repairs' if fix else 'Check the affected area'),
        full_note=(brand.get('full_note') or 'Complete the work if needed') if full else 'One price covers the whole job' if whole else 'Confirm the scope on site',
        whole=whole,
        intro=intro,
        told=[x for x in brand.get('told_us') or [] if x] or told_us(answers),
        found=found, note=note, spots=spots, marks=marks, maps=maps, lead=lead,
        callout_title=brand.get('callout_title') or 'What we need to confirm.',
        callout=brand.get('callout') or plan.get('assumptions', ''),
        steps=steps or [dict(title='Recommended approach', body=plan.get('plan', ''), phase='start' if not full else 'full')],
        changes=[x for x in brand.get('changes') or [] if x] or ['Measurements taken at the site walk', 'Utilities, roots and buried pipe',
                                                                  'Access for equipment', 'Where the water can safely drain'],
        storm=[x for x in brand.get('storm') or [] if x] or ['Photograph where water first appears.', 'Note how long it stays.',
                                                              'Keep sprinklers off the wet area.', 'Clear leaves from existing drains.'],
        permit='PERMIT-LS' not in {r['code'] for r in job['rows']} and bool(fix or full),
        ground_caption=('USGS 3DEP lidar (ft, NAVD88) on the ' + credit + '. Warm colors show higher ground.') if geo.get('grid')
        else f'{credit}. The dashed outline is the approximate parcel.',
        check_caption='The marks show work areas. The price includes route allowances beyond the segments shown.' if marks
        else 'Orange marks show where we’ll check levels. The dashed outline is the approximate parcel.' if spots
        else 'The dashed outline is the approximate parcel.',
        fine=(f'Based on {credit} and USGS 3DEP terrain. ' if maps else 'Based on the information you submitted. ')
        + 'Final quantities and price follow field checks. ' + (names(plan.get('assumptions')).rstrip('. ') + '. ' if brand.get('callout') and plan.get('assumptions') else '') + (brand.get('excluded') or 'Work not listed above is excluded.')
        + ' Any outlet depends on field levels and permission. This preliminary estimate is not a contract or an engineering design.')


class Page:
    """A canvas that knows the FloGuard page: its header, footer, headings and tables."""

    def __init__(self, job, text, pages):
        self.out, self.text, self.pages, self.number = io.BytesIO(), text, pages, 0
        self.c = Canvas(self.out, pagesize=(612, 792), pageCompression=1)
        self.c.setTitle('FloGuard LLC | Plan + Estimate | ' + clean(text['name'] or text['street']))
        self.c.setAuthor('FloGuard LLC')
        self.c.setCreator('FloGuard LLC')
        self.c.setSubject(clean(text['title']))
        self.c.setKeywords(job['_id'][:12])

    def put(self, x, y, text, font=LIGHT, size=10.5, color=INK, spacing=0, right=False):
        text = clean(text)
        if right:
            x -= width(text, font, size, spacing) - spacing
        t = self.c.beginText(x, y)
        t.setFont(font, size)
        t.setFillColor(HexColor(color))
        t.setCharSpace(spacing)
        t.textOut(text)
        t.setCharSpace(0)
        self.c.drawText(t)
        return x + width(text, font, size, spacing)

    def lines(self, x, y, lines, lead, **style):
        """Draw lines and return the baseline of the last one."""
        for i, line in enumerate(lines):
            self.put(x, y - i * lead, line, **style)
        return y - max(0, len(lines) - 1) * lead

    def box(self, x, y, w, h, color=None, radius=7.5, line=None):
        self.c.saveState()
        if color:
            self.c.setFillColor(HexColor(color))
        if line:
            self.c.setStrokeColor(HexColor(line))
            self.c.setLineWidth(.75)
        self.c.roundRect(x, y, w, h, radius, stroke=int(bool(line)), fill=int(bool(color)))
        self.c.restoreState()

    def rule(self, y, color=LINE, end=RIGHT):
        self.c.setStrokeColor(HexColor(color))
        self.c.setLineWidth(.65)
        self.c.line(LEFT, y, end, y)

    def picture(self, image, x, y, w, h, radius):
        self.c.saveState()
        path = self.c.beginPath()
        path.roundRect(x, y, w, h, radius)
        self.c.clipPath(path, stroke=0, fill=0)
        self.c.drawImage(ImageReader(image), x, y, w, h)
        self.c.restoreState()

    def start(self):
        """A new page with the header and footer."""
        if self.number:
            self.c.showPage()
        self.number += 1
        text = self.text
        self.picture(str(ASSETS / 'floguard-mark.png'), LEFT, 731.25, 24, 24, 4)
        self.put(81.12, 744, 'FloGuard LLC', 'Inter-Bold', 8.25, NAVY)
        self.put(81.12, 736.5, 'FLOOD SOLUTIONS & MANAGEMENT', 'Inter-SemiBold', 5.25, ORANGE, 1.04)
        self.put(RIGHT, 744.75, 'PLAN + ESTIMATE', 'Inter-Medium', 5.625, GREY, .74, right=True)
        who = ' · '.join(filter(None, [text['street'], text['name']]))
        self.put(RIGHT, 738, fit(who, 'Inter-SemiBold', 5.625, 260), 'Inter-SemiBold', 5.625, NAVY, right=True)
        self.c.setFillColor(HexColor(ORANGE))
        self.c.rect(LEFT, 724.5, 511.5, 1.5, stroke=0, fill=1)
        self.box(LEFT, 35.25, 511.5, 17.25, NAVY, 3)
        x = self.put(59.25, 42, 'FloGuard LLC', 'Inter-Bold', 5.625, '#FFFFFF')
        self.put(x + width(' ', 'Inter-Regular', 5.625), 42, f'· 5114 S Ridgewood Ave, Port Orange, FL 32127 · {PHONE} · floguardfl.com', 'Inter-Regular', 5.625, MIST)
        self.put(552.75, 42, f'Page {self.number} of {self.pages}', 'Inter-SemiBold', 5.625, AMBER, right=True)

    def heading(self, y, text):
        self.put(LEFT, y, text, BOLD, 11.5, spacing=.65)
        self.c.setFillColor(HexColor(ORANGE))
        self.c.rect(LEFT, y - 7.5, 511.5, 1.5, stroke=0, fill=1)

    def badge(self, x, y, text, color, solid=False):
        w = width(text, BOLD, 7, .72) + 9.8
        self.box(x, y - 2.5, w, 11.1, color if solid else '#FFFFFF', 5.5, color)
        self.put(x + 5.25, y, text, BOLD, 7, '#FFFFFF' if solid else color, .72)

    def map(self, image, top, caption):
        self.picture(image, 363, top - 158.65, 198, 158.25, 5.6)
        self.box(362.55, top - 159.08, 198.85, 159.08, None, 5.6, LINE)
        return self.lines(362.55, top - 171.35, wrap(caption, LIGHT, 8, 199), 11.35, size=8, color=GREY)

    def table(self, y, title, rows, total=None, start_here=False):
        """A price table from the title's baseline. Long tables carry on over the page, title repeated."""
        def head(at, more=''):
            x = self.put(56.25, at, title + more, SEMI, 7.8, GREY, 1)
            if start_here and not more:
                self.badge(x + 9.5, at + .45, 'START HERE', ORANGE, True)
            self.put(555.75, at, 'PRICE', SEMI, 7.8, GREY, 1, right=True)
            self.rule(at - 7.5, NAVY)
            return at - 22.2
        y = head(y)
        for i, (label, price) in enumerate(rows):
            wrapped = wrap(label, LIGHT, 9.6, 410)
            # Keep the total on the page with the last row.
            after = 22.2 if total and i == len(rows) - 1 else 0
            if y - (len(wrapped) - 1) * 12 - after < BOTTOM:
                self.start()
                y = head(TOP - 1.5, ' (CONTINUED)')
            self.put(555.75, y, price if isinstance(price, str) else dollars(price), SEMI, 9.6, right=True)
            y = self.lines(56.25, y, wrapped, 12, size=9.6)
            self.rule(y - 7.5)
            y -= 22.2
        if total:
            label, detail, price = total
            self.box(LEFT, y - 7.5, 511.5, 22.2, '#FDF2E7', 0)
            x = self.put(56.25, y, label, SEMI, 9.6)
            self.put(x + width(' ', LIGHT, 9.6), y, detail, LIGHT, 9.6)
            self.put(555.75, y, price, SEMI, 9.6, right=True)
            self.rule(y - 7.5)
            y -= 22.2
        return y + 22.2


def hero(p, t, when):
    c = p.c
    c.saveState()
    path = c.beginPath()
    path.roundRect(LEFT, 625.5, 511.5, 98.25, 9)
    c.clipPath(path, stroke=0, fill=0)
    c.radialGradient(523, 686, 99, [HexColor('#58413F'), HexColor(NAVY)], extend=True)
    c.restoreState()
    p.put(69.75, 698.25, 'PLAN + ESTIMATE · DRAINAGE & WATER CONTROL', SEMI, 8.5, AMBER, 1.8)
    size = 25
    while width(clean(t['title']), BOLD, size) > 472 and size > 14:
        size -= .5
    p.put(69.75, 667.5, fit(t['title'], BOLD, size, 472), BOLD, size, '#FFFFFF')
    parts = []
    if t['name']:
        parts.append([('Prepared for ', LIGHT, MIST), (t['name'], MEDIUM, '#FFFFFF')])
    if t['street']:
        parts.append([(t['street'], MEDIUM, '#FFFFFF'), (', ' + t['rest'] if t['rest'] else '', LIGHT, MIST)])
    parts.append([(when, LIGHT, MIST)])

    def length(line, size):
        return sum(width(clean(s) + ' ' * (len(s) - len(s.rstrip())), f, size) for part in line for s, f, _ in part) + 2 * size * (len(line) - 1)
    # A long name and address take a line each instead of running off the panel.
    lines, y = ([parts], 643.5) if length(parts, 8) <= 480 else ([parts[:1], parts[1:]], 649.5)
    size = 9.5
    while any(length(line, size) > 480 for line in lines) and size > 5:
        size -= .25
    for line in lines:
        x = 69.75
        for part in line:
            for text, font, color in part:
                if text:
                    p.put(x, y, text, font, size, color)
                    x += width(clean(text), font, size) + (width(' ', font, size) if text.endswith(' ') else 0)
            x += 1.96 * size
        y -= 13


def cards(p, t):
    full = dollars(t['total']) if t['total'] else 'After review'
    first = dollars(t['start_total']) if t['start_total'] else 'Pending'
    for x, w, back, ink, label, value, note in [
            (LEFT, 165.75, ORANGE, '#FFFFFF', t['kind'].upper() + ' · START HERE', first, t['start_note']),
            (223.5, 165, NAVY, '#FFFFFF', 'FULL SYSTEM', full, t['full_note']),
            (396, 165.75, '#EEF1F6', INK, 'CONFIRMED', 'At the site walk', 'We verify locations and quantities')]:
        p.box(x, 534.75, w, 80.25, back)
        spacing = .95
        while width(label, MEDIUM, 7.6, spacing) > w - 21 and spacing > 0:
            spacing -= .05
        p.put(x + 10.6, 598.5, label, MEDIUM, 7.6, ink, spacing)
        p.put(x + 10.6, 575.25, value, BOLD, 16, ink)
        p.lines(x + 10.6, 558.75, wrap(note, LIGHT, 8.3, w - 21)[:2], 11.25, size=8.3, color=ink)


def found(p, t, y, image):
    """What we found, from the heading's baseline. Returns the last baseline used."""
    column = 298.5 if image else 511.5
    p.heading(y, 'WHAT WE FOUND')
    end = p.lines(LEFT, y - 24, wrap(t['found'], LIGHT, 10.5, column), 15.3)
    if t['spots']:
        at = min(y - 93, end - 38.4)
        p.put(56.25, at, 'SPOT', SEMI, 7.8, GREY, 1)
        p.put(342.75, at, 'GROUND HEIGHT', SEMI, 7.8, GREY, 1, right=True)
        p.rule(at - 7.5, NAVY, 348.75)
        at -= 22.5
        for spot in t['spots']:
            p.put(56.25, at, spot['name'], LIGHT, 9.6)
            p.put(342.75, at, f"{spot['z']:.1f} ft", SEMI, 9.6, right=True)
            p.rule(at - 7.3, LINE, 348.75)
            at -= 22.25
        end = at + 22.25
    end = p.lines(LEFT, end - 27, wrap(t['note'], LIGHT, 10.5, column), 15.25)
    return min(end, p.map(image, y - 13.85, t['ground_caption'])) if image else end


def found_height(t, image):
    column = 298.5 if image else 511.5
    text = 24 + 15.3 * (len(wrap(t['found'], LIGHT, 10.5, column)) - 1)
    if t['spots']:
        text = max(93, text + 38.4) + 22.5 + 22.25 * (len(t['spots']) - 1)
    text += 27 + 15.25 * (len(wrap(t['note'], LIGHT, 10.5, column)) - 1)
    return max(text, 210 if image else 0)


def build(job, t, images, pages):
    p = Page(job, t, pages)
    ground, check, concept = images
    try:
        day = date.fromisoformat(job['date'])
        when = f'{day:%B} {day.day}, {day.year}'
    except ValueError:
        when = job['date']
    p.start()
    hero(p, t, when)
    cards(p, t)
    y = p.lines(LEFT, 512.25, wrap(t['intro'], LIGHT, 11, 511.5), 16, size=11)
    y = min(438, y - 30)
    p.heading(y, 'WHAT YOU TOLD US')
    y -= 24
    for item in t['told']:
        lines = wrap(item, LIGHT, 10.5, 498)
        p.put(LEFT, y, '•')
        y = p.lines(63.75, y, lines, 15.3) - 17.65
    y = min(304.5, y - 12)
    if y - found_height(t, ground) < BOTTOM:
        p.start()
        y = TOP - 6
    found(p, t, y, ground)

    p.start()
    y = p.lines(LEFT, TOP, wrap(t['lead'], LIGHT, 10.5, 511.5), 15.15)
    if t['callout']:
        # The reviewer's caution stays in full, so the box grows with it.
        title = clean(t['callout_title']).rstrip('.:')
        title += '' if title.endswith(('?', '!')) else '.'
        indent = width(title + ' ', SEMI, 9.8)
        lines = wrap(t['callout'], LIGHT, 9.8, 484, 484 - indent)
        height = max(57, 29 + 14 * (len(lines) - 1))
        top = min(679.5, y - 17.85)
        p.box(LEFT, top - height, 511.5, height, BLUE, 6)
        p.box(51.75, top - height, 510, height, '#EAF1FB', 5)
        p.put(63.75, top - 18, title, SEMI, 9.8, BLUE)
        p.put(63.75 + indent, top - 18, lines[0] if lines else '', size=9.8)
        p.lines(63.75, top - 32, lines[1:], 14, size=9.8)
        y = top - height
    y = min(600, y - 22.5)
    p.heading(y, 'WHAT WE PROPOSE')
    lowest = p.map(check, y - 13.85, t['check_caption']) if check else y
    column = 268.5 if check else 481.5
    top, slots = y, [24.75, 139.5, 223.5]
    for i, step in enumerate(t['steps']):
        lines = wrap(step['body'], LIGHT, 10.5, column)
        y = min(top - slots[i] if i < 3 and top else y, y - (24.75 if not i else 32))
        if y - 15.75 - 15.25 * (len(lines) - 1) < BOTTOM:
            p.start()
            y, top, lowest, column = TOP - 6, 0, TOP, 481.5
        p.c.setFillColor(HexColor(NAVY))
        p.c.circle(60.5, y + .45, 10.15, stroke=0, fill=1)
        p.put(60.5 - width(str(i + 1), BOLD, 11) / 2, y - 3.8, str(i + 1), BOLD, 11, '#FFFFFF')
        title = fit(step['title'], SEMI, 10.8, column - 90)
        x = p.put(80.25, y, title, SEMI, 10.8)
        full = step.get('phase') == 'full' and t['full']
        p.badge(x + 9, y + .6, 'FULL SYSTEM' if full else 'FAST FIX' if t['kind'] == 'fast fix' else 'SITE CHECK', GREEN if full else BLUE)
        y = p.lines(80.25, y - 15.75, lines, 15.25)
    y = min(y, lowest)
    y = min(251.25, y - 40) if p.number == 2 else y - 40
    pending = [('Confirm the scope and quantities at the site walk', 'Pending')]
    kind = t['kind'].capitalize()
    # The heading, the title row, one price and the total stay together.
    if y - 27 - 22.2 * 3 < BOTTOM:
        p.start()
        y = TOP - 6
    p.heading(y, 'ESTIMATE')
    p.table(y - 27, t['kind'].upper(), t['start'] or pending,
            (kind + ' total', '', dollars(t['start_total']) if t['start_total'] else 'Pending'), True)

    p.start()
    y = p.table(TOP - 1.5, 'FULL SYSTEM ADDS', t['full'] or [('Nothing more to add', 'Included') if t['whole'] else ('Confirm the repair scope and quantities at the site walk', 'Pending')],
                ('Full system total', f"(includes the {t['kind']})", dollars(t['total']) if t['total'] else 'After review'))
    if y - 29.5 - 22.2 < BOTTOM:
        p.start()
        y = TOP + 28
    y = p.table(y - 29.5, 'OPTIONAL ADD-ONS', [('Permit fees only if required, billed at cost', 'About ' + dollars(t['permit_cents']))]
                if t['permit'] else [('No optional work included in this estimate', '—')])

    changes = [wrap(x, LIGHT, 10.5, 285) for x in t['changes']]
    storm = [wrap(x, LIGHT, 10.5, 163) for x in t['storm']]
    height = max(180, 35.65 + sum(17.78 + 15.23 * (len(x) - 1) for x in storm) + 6,
                 28.9 + sum(17.8 + 15.3 * (len(x) - 1) for x in changes))
    fine = wrap(t['fine'], LIGHT, 8.2, 511.5)
    closing = height + 10.9 + 74.25 + 24 + 22.5 + 12 * (len(fine) - 1)
    top = min(463.9, y - 24)
    if top - closing < BOTTOM:
        p.start()
        top = TOP
    p.put(LEFT, top - 10.9, 'What could change these numbers:', SEMI)
    y = top - 28.9
    for lines in changes:
        p.put(LEFT, y, '•')
        y = p.lines(63.75, y, lines, 15.3) - 17.8
    p.box(362.55, top - height, 198.85, height, None, 7.5, LINE)
    p.put(375.3, top - 17.65, 'BEFORE THE NEXT STORM', BOLD, 9, RED, 1.26)
    y = top - 35.65
    for i, lines in enumerate(storm, 1):
        p.put(386.9, y, f'{i}.', right=True)
        y = p.lines(388.8, y, lines, 15.23) - 17.78
    top -= height + 10.9
    p.box(LEFT, top - 74.25, 511.5, 74.25, NAVY, 8.7)
    p.put(66.75, top - 26.25, 'Next step: a short site walk', BOLD, 14, '#FFFFFF')
    p.lines(66.75, top - 43.5, ['Call or text us to choose a time. We’ll check the wet area, take measurements', 'and explain what we recommend.'],
            14.15, size=9.6, color='#D7DEEE')
    p.put(545.25, top - 34.5, PHONE, SEMI, 13, AMBER, right=True)
    p.put(545.25, top - 50.25, 'floguardfl.com', LIGHT, 9.5, '#FFFFFF', right=True)
    y = top - 98.25
    x = p.put(LEFT, y, 'Heath Daniel', SEMI, 11)
    p.put(x, y, ', Founder, FloGuard LLC', LIGHT, 10)
    p.lines(LEFT, y - 22.5, fine, 12, size=8.2, color=GREY)

    if concept:
        p.start()
        p.heading(TOP - 6, 'WHAT IT COULD LOOK LIKE')
        with_size = ImageReader(concept)
        w, h = with_size.getSize()
        w, h = min(511.5, 480 * w / h), min(480, 511.5 * h / w)
        concept.seek(0)
        p.picture(concept, LEFT, TOP - 28 - h, w, h, 7.5)
        p.lines(LEFT, TOP - 50 - h, wrap('AI-generated illustration of a possible finished appearance. This is not a photograph of completed work or a measured installation plan.',
                                         LIGHT, 10.5, 511.5), 15.3)
    p.c.save()
    return p.out.getvalue(), p.number


def render(job, permit_cents):
    fonts()
    t = {**content(job), 'permit_cents': permit_cents}
    ground = check = concept = None
    if t['maps']:
        ground = ground_map(job['geo'], t['spots'])
        check = work_map(job['geo'], t['marks']) if t['marks'] else check_map({**job['geo'], 'spots': t['spots']})
    if job.get('concept') and not job['plan'].get('budget_only'):
        concept = io.BytesIO(base64.b64decode(job['concept']))

    def draw(pages):
        for image in (ground, check, concept):
            if image:
                image.seek(0)
        return build(job, t, (ground, check, concept), pages)
    # The footer says "Page 1 of 3", so count the pages first.
    pages = draw(0)[1]
    return draw(pages)[0]
