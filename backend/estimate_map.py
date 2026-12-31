"""Maps for the branded estimate: ground heights over the aerial, and the proposed work drawn on it."""
import base64
import io
import math
from pathlib import Path
from PIL import Image, ImageChops, ImageDraw, ImageFilter, ImageFont, ImageOps

SIZE = (1400, 1120)
FONTS = Path(__file__).with_name('assets') / 'fonts'
NAVY, ORANGE, RUST = (27, 37, 64), (240, 128, 24), (171, 80, 16)
# Low to high ground.
RAMP = [(31, 78, 156), (72, 146, 212), (150, 216, 198), (250, 232, 152), (247, 163, 77), (196, 74, 24)]
# Kind of work: line color, label color.
INK = {'drain': ((34, 196, 112), (36, 105, 58)), 'pipe': ((52, 152, 236), (24, 84, 158)), 'channel': (ORANGE, RUST),
       'grade': ((132, 200, 52), (78, 122, 25)), 'check': (ORANGE, RUST), 'outlet': (ORANGE, RUST)}


def _tall(geo):
    """Height of the aerial for a width of one."""
    with Image.open(io.BytesIO(base64.b64decode(geo['aerial']))) as image:
        return image.height / image.width


def _inside(ring, u, v, tall, slack=.012):
    """On the lot, or within about a line's width of its edge."""
    inside, near = False, False
    for (x0, y0), (x1, y1) in zip(ring, ring[1:] + ring[:1]):
        if (y0 > v) != (y1 > v) and u < (x1 - x0) * (v - y0) / (y1 - y0) + x0:
            inside = not inside
        dx, dy, px, py = x1 - x0, (y1 - y0) * tall, u - x0, (v - y0) * tall
        at = min(1, max(0, (px * dx + py * dy) / (dx * dx + dy * dy or 1)))
        near = near or (px - at * dx) ** 2 + (py - at * dy) ** 2 <= slack ** 2
    return inside or near


def _height(grid, u, v):
    """Ground height at a map point, between the four nearest readings."""
    nx, ny, z = grid['nx'], grid['ny'], grid['z']
    x, y = min(max(u * nx - .5, 0), nx - 1), min(max((1 - v) * ny - .5, 0), ny - 1)
    i, j = min(int(x), nx - 2), min(int(y), ny - 2)
    a, b = x - i, y - j
    return ((z[j * nx + i] * (1 - a) + z[j * nx + i + 1] * a) * (1 - b)
            + (z[(j + 1) * nx + i] * (1 - a) + z[(j + 1) * nx + i + 1] * a) * b)


def survey(geo, spots, marks):
    """The proposed spots and marks that sit on the lot, as map points. Heights come from the lidar grid, never from the writer."""
    ring = [tuple(p) for p in geo.get('boundary') or []]
    if not geo.get('verified') or not geo.get('aerial') or len(ring) < 3:
        return [], []
    tall = _tall(geo)

    def place(p):
        u, v = float(p['x']) / 100, 1 - float(p['y']) / 100
        return [round(u, 4), round(v, 4)] if _inside(ring, u, v, tall) else None

    def words(text, limit):
        return ' '.join(str(text or '').replace('$', '').split())[:limit].strip()
    def stays(line):
        # Both ends of a segment can be on a lot with a notch in it while the middle is not.
        # Points sit closer together than the slack at the edge, so a narrow notch is seen too.
        for (x0, y0), (x1, y1) in zip(line, line[1:]):
            n = max(2, math.ceil(math.hypot(x1 - x0, (y1 - y0) * tall) / .003))
            if not all(_inside(ring, x0 + (x1 - x0) * i / n, y0 + (y1 - y0) * i / n, tall) for i in range(1, n)):
                return False
        return True
    kept = []
    for spot in (spots or [])[:4]:
        at, name = place(spot), words(spot.get('name'), 18)
        if at and name and geo.get('grid'):
            kept.append({'name': name, 'u': at[0], 'v': at[1], 'z': round(_height(geo['grid'], *at), 1)})
    drawn = []
    for mark in (marks or [])[:6]:
        points, line = [place(p) for p in (mark.get('points') or [])[:6]], mark.get('kind') not in ('check', 'outlet')
        if mark.get('kind') in INK and words(mark.get('label'), 26) and all(points) and len(points) >= (2 if line else 1) and (not line or stays(points)):
            drawn.append({'kind': mark['kind'], 'label': words(mark['label'], 26), 'points': points if line else points[:1]})
    return kept if len(kept) >= 3 else [], drawn


def drawn_feet(geo, points):
    """Length of a drawn run on the ground."""
    tall = _tall(geo)
    return (geo.get('width_ft') or 0) * sum(((x1 - x0) ** 2 + ((y1 - y0) * tall) ** 2) ** .5
                                            for (x0, y0), (x1, y1) in zip(points, points[1:]))


def _font(size):
    return ImageFont.truetype(str(FONTS / 'Inter-Bold.ttf'), size)


def _open(encoded):
    """The aerial, cut to the frame's shape. Returns it with a function that moves map points along."""
    with Image.open(io.BytesIO(base64.b64decode(encoded))) as raw:
        w, h = raw.size
        image = ImageOps.fit(raw.convert('RGB'), SIZE, Image.LANCZOS)
    scale = max(SIZE[0] / w, SIZE[1] / h)
    dx, dy = (w * scale - SIZE[0]) / 2, (h * scale - SIZE[1]) / 2
    # Map points count up from the south edge; pixels count down from the top.
    return image, lambda u, v: (u * w * scale - dx, (1 - v) * h * scale - dy), w * scale


def _dashed(draw, points, color, width=5, dash=17, gap=11, closed=True):
    for (x0, y0), (x1, y1) in zip(points, points[1:] + points[:1] * closed):
        length = ((x1 - x0) ** 2 + (y1 - y0) ** 2) ** .5
        at = 0
        while at < length:
            end = min(length, at + dash)
            draw.line([(x0 + (x1 - x0) * t / length, y0 + (y1 - y0) * t / length) for t in (at, end)], fill=color, width=width)
            at += dash + gap


def _overlap(a, b):
    return a[0] < b[2] and b[0] < a[2] and a[1] < b[3] and b[1] < a[3]


def _label(draw, taken, x, y, text, font, near, pad=9):
    """The first free box around a point, inside the picture."""
    left, top, right, bottom = draw.textbbox((0, 0), text, font=font)
    w, h = right - left + 2 * pad, bottom - top + 2 * pad
    options = [(x + dx * near - (w if dx < 0 else 0), y + dy * near - (h if dy < 0 else 0))
               for dx, dy in ((.2, -1), (-.2, -1), (.2, 1), (-.2, 1), (1, -1), (-1, 1), (2, -2), (-2, 2))]
    boxes = []
    for px, py in options:
        px, py = min(max(px, 12), SIZE[0] - w - 12), min(max(py, 12), SIZE[1] - h - 12)
        boxes.append((px, py, px + w, py + h))
    box = next((b for b in boxes if not any(_overlap(b, t) for t in taken)), boxes[0])
    taken.append(box)
    return box, (box[0] + pad - left, box[1] + pad - top)


def _furniture(image, geo, width, taken):
    """Scale bar and north arrow."""
    draw = ImageDraw.Draw(image, 'RGBA')
    feet = geo.get('width_ft')
    if feet:
        step = next((s for s in (5, 10, 20, 50, 100, 200, 500) if s * width / feet >= 130), 1000)
        bar = step * width / feet
        box = (23, 1044, 23 + bar + 24, 1092)
        draw.rectangle(box, fill=(255, 255, 255, 235))
        draw.text((34, 1050), '0', font=_font(18), fill=NAVY)
        draw.text((34 + bar, 1050), f'{step} ft', font=_font(18), fill=NAVY, anchor='ra')
        draw.rectangle((34, 1074, 34 + bar, 1082), fill=(255, 255, 255), outline=NAVY, width=2)
        draw.rectangle((34, 1074, 34 + bar / 2, 1082), fill=NAVY)
        taken.append(box)
    draw.ellipse((1304, 1021, 1380, 1097), fill=(255, 255, 255, 240))
    draw.polygon([(1342, 1028), (1354, 1068), (1342, 1060), (1330, 1068)], fill=NAVY)
    draw.text((1342, 1090), 'N', font=_font(17), fill=NAVY, anchor='ms')
    taken.append((1304, 1021, 1380, 1097))


def _jpeg(image):
    out = io.BytesIO()
    image.save(out, 'JPEG', quality=86)
    out.seek(0)
    return out


def _ground(image, grid):
    """Color the aerial by ground height, with contour lines."""
    nx, ny, z = grid['nx'], grid['ny'], grid['z']
    field = Image.new('F', (nx, ny))
    field.putdata([float(v) for v in z])
    field = field.resize(SIZE, Image.BICUBIC)
    ordered = sorted(z)
    low, high = ordered[int(len(z) * .02)], ordered[int(len(z) * .98)]
    if high - low < .5:
        middle = (high + low) / 2
        low, high = middle - .25, middle + .25
    k, b = 255 / (high - low), -low * 255 / (high - low)
    shade = field.point(lambda v: v * k + b).convert('L').convert('P')
    palette = []
    for i in range(256):
        at = i / 255 * (len(RAMP) - 1)
        n = min(int(at), len(RAMP) - 2)
        palette += [round(p + (q - p) * (at - n)) for p, q in zip(RAMP[n], RAMP[n + 1])]
    shade.putpalette(palette)
    image = Image.blend(image, shade.convert('RGB'), .58)
    step = next((s for s in (.25, .5, 1, 2, 5, 10) if (high - low) / s <= 7), 25)
    level = (low // step + 1) * step
    while level < high:
        k2, b2 = 4096, 128 - level * 4096
        above = field.point(lambda v: v * k2 + b2).convert('L').point(lambda v: 255 if v > 127 else 0)
        edge = ImageChops.difference(above.filter(ImageFilter.MaxFilter(3)), above)
        image.paste(Image.new('RGB', SIZE, (255, 255, 255)), mask=edge.point(lambda v: v * 170 // 255))
        level += step
    return image, low, high, palette


def _legend(image, low, high, palette, taken):
    draw = ImageDraw.Draw(image, 'RGBA')
    box = (25, 25, 385, 137)
    draw.rectangle(box, fill=(255, 255, 255, 214))
    for x in range(321):
        n = round(x / 320 * 255) * 3
        draw.line((44 + x, 44, 44 + x, 72), fill=tuple(palette[n:n + 3]))
    draw.rectangle((43, 43, 365, 73), outline=NAVY, width=1)
    for i in range(4):
        x = 44 + 320 * i / 3
        draw.line((x, 73, x, 79), fill=NAVY, width=1)
        draw.text((x, 82), f'{low + (high - low) * i / 3:.1f}', font=_font(16), fill=NAVY, anchor='la' if not i else 'ra' if i == 3 else 'ma')
    draw.text((204, 106), 'Ground elevation, ft NAVD88', font=_font(16), fill=NAVY, anchor='ma')
    taken.append(box)


def ground_map(geo, spots=None):
    image, place, width = _open(geo['aerial'])
    taken, scale = [], None
    if geo.get('grid'):
        image, *scale = _ground(image, geo['grid'])
    draw = ImageDraw.Draw(image, 'RGBA')
    _dashed(draw, [place(*p) for p in geo['boundary']], (255, 255, 255))
    if scale:
        _legend(image, *scale, taken)
    _furniture(image, geo, width, taken)
    font = _font(23)
    points = [(*place(s['u'], s['v']), s) for s in spots or geo.get('spots') or []]
    taken += [(x - 14, y - 14, x + 14, y + 14) for x, y, _ in points]
    for x, y, spot in points:
        box, at = _label(draw, taken, x, y, f"{spot['name']}  {spot['z']:.1f} ft", font, 20)
        draw.rounded_rectangle(box, 5, fill=(255, 255, 255, 238))
        draw.text(at, f"{spot['name']}  {spot['z']:.1f} ft", font=font, fill=NAVY)
        draw.ellipse((x - 9, y - 9, x + 9, y + 9), fill='white', outline=NAVY, width=3)
    return _jpeg(image)


def _middle(points):
    """Halfway along a run."""
    parts = [((x1 - x0) ** 2 + (y1 - y0) ** 2) ** .5 for (x0, y0), (x1, y1) in zip(points, points[1:])]
    left = sum(parts) / 2
    for ((x0, y0), (x1, y1)), part in zip(zip(points, points[1:]), parts):
        if part and left <= part:
            return x0 + (x1 - x0) * left / part, y0 + (y1 - y0) * left / part
        left -= part
    return points[0]


def work_map(geo, marks):
    """The proposed work on the aerial: colored runs, rings at the points to check, and a label for each."""
    image, place, width = _open(geo['aerial'])
    marks = [{**m, 'points': [place(*p) for p in m['points']]} for m in marks]
    ground = Image.new('RGBA', SIZE)
    under = ImageDraw.Draw(ground)
    for m in (m for m in marks if m['kind'] == 'grade'):
        fill = (*INK['grade'][0], 190)
        under.line(m['points'], fill=fill, width=24, joint='curve')
        for x, y in (m['points'][0], m['points'][-1]):
            under.ellipse((x - 12, y - 12, x + 12, y + 12), fill=fill)
    image.paste(ground, mask=ground)
    draw, taken = ImageDraw.Draw(image, 'RGBA'), []
    _dashed(draw, [place(*p) for p in geo['boundary']], ORANGE, 4)
    _furniture(image, geo, width, taken)
    for m in marks:
        points = m['points']
        if m['kind'] in ('drain', 'pipe', 'channel'):
            _dashed(draw, points, INK[m['kind']][0], 8, 14, 10, closed=False)
        for (x0, y0), (x1, y1) in zip(points, points[1:]):
            # Labels stay off the drawn work.
            for n in range(9):
                x, y = x0 + (x1 - x0) * n / 8, y0 + (y1 - y0) * n / 8
                taken.append((x - 16, y - 16, x + 16, y + 16))
        if len(points) == 1:
            x, y = points[0]
            taken.append((x - 24, y - 24, x + 24, y + 24))
    font = _font(23)
    placed = []
    for m in marks:
        x, y = _middle(m['points']) if len(m['points']) > 1 else m['points'][0]
        placed.append((m, x, y, *_label(draw, taken, x, y, m['label'], font, 74)))
    for m, x, y, box, _ in placed:
        edge = (min(max(x, box[0]), box[2]), min(max(y, box[1]), box[3]))
        draw.line([(x, y), edge], fill=(255, 255, 255), width=5)
        draw.line([(x, y), edge], fill=INK[m['kind']][1], width=2)
        if len(m['points']) == 1:
            draw.ellipse((x - 16, y - 16, x + 16, y + 16), outline=ORANGE, width=5)
            draw.ellipse((x - 6, y - 6, x + 6, y + 6), fill='white', outline=NAVY, width=2)
    for m, _, _, box, at in placed:
        draw.rounded_rectangle(box, 6, fill=(*INK[m['kind']][1], 242))
        draw.text(at, m['label'], font=font, fill='white')
    return _jpeg(image)


def check_map(geo):
    image, place, width = _open(geo['aerial'])
    taken = []
    draw = ImageDraw.Draw(image, 'RGBA')
    _dashed(draw, [place(*p) for p in geo['boundary']], ORANGE)
    _furniture(image, geo, width, taken)
    font = _font(23)
    points = [(*place(s['u'], s['v']), s) for s in geo.get('spots') or []]
    taken += [(x - 20, y - 20, x + 20, y + 20) for x, y, _ in points]
    for x, y, spot in points:
        text = 'Check ' + spot['name'].lower()
        box, at = _label(draw, taken, x, y, text, font, 62)
        edge = (min(max(x, box[0]), box[2]), min(max(y, box[1]), box[3]))
        draw.line([(x, y), edge], fill=(255, 255, 255), width=5)
        draw.line([(x, y), edge], fill=RUST, width=2)
        draw.rounded_rectangle(box, 5, fill=(*RUST, 240))
        draw.text(at, text, font=font, fill='white')
        draw.ellipse((x - 16, y - 16, x + 16, y + 16), outline=ORANGE, width=6)
        draw.ellipse((x - 5, y - 5, x + 5, y + 5), fill='white', outline=NAVY, width=1)
    return _jpeg(image)
