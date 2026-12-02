"""Render the existing popup mascot as a transparent, seamless README GIF.

Requires Python 3.10+ and Pillow. Geometry is read from src/popup.html;
the extension's mascot and product files are never changed.
"""
from pathlib import Path
import math
import re
from PIL import Image, ImageDraw

ROOT = Path(__file__).resolve().parents[2]
OUT = ROOT / 'docs' / 'images'
OUT.mkdir(parents=True, exist_ok=True)
html = (ROOT / 'src' / 'popup.html').read_text(encoding='utf-8')
body_path = re.search(r'class="mascot-body" d="([^"]+)"', html)[1]
cursor_path = re.search(r'class="cursor-fill" d="([^"]+)"', html)[1]


def flatten(path):
    tokens = re.findall(r'[MLQZ]|-?\d+(?:\.\d+)?', path)
    points, i, current = [], 0, (0, 0)
    while i < len(tokens):
        command = tokens[i]
        i += 1
        if command in ('M', 'L'):
            current = (float(tokens[i]), float(tokens[i + 1]))
            points.append(current)
            i += 2
        elif command == 'Q':
            control = (float(tokens[i]), float(tokens[i + 1]))
            end = (float(tokens[i + 2]), float(tokens[i + 3]))
            start = current
            for j in range(1, 13):
                t = j / 12
                points.append(tuple((1-t)**2*start[k] + 2*(1-t)*t*control[k] + t*t*end[k] for k in (0, 1)))
            current = end
            i += 4
        elif command == 'Z':
            points.append(points[0])
        else:
            raise ValueError(command)
    return points


BODY, CURSOR = flatten(body_path), flatten(cursor_path)
SIZE, SS = 240, 3
SCALE = 2.2 * SS
OFFSET = 10 * SS


def point(p):
    return (p[0]*SCALE + OFFSET, p[1]*SCALE + OFFSET)


def smooth(t):
    return t*t*(3-2*t)


def tween(t, start, end):
    return smooth(max(0, min(1, (t-start)/(end-start))))


def frame(t):
    image = Image.new('RGBA', (SIZE*SS, SIZE*SS), (0, 0, 0, 0))
    draw = ImageDraw.Draw(image)
    draw.polygon([point(p) for p in BODY], fill='#7554E6')
    glance = tween(t, 2.3, 2.7) - tween(t, 3.7, 4.1)
    curious = tween(t, 5.8, 6.2) - tween(t, 6.8, 7.3)
    blink = 1.0
    for at in (1.5, 4.65, 5.0):
        distance = abs(t-at)
        if distance < .12:
            blink = min(blink, .10 + .90*distance/.12)
    for x, y, w, h, angle in [(31.1,30.9,8.2,18.6,11), (46.1,33.5,8.2,19.4,13)]:
        height = h*blink*(1 + .13*curious)
        eye = Image.new('RGBA', (int(28*SCALE), int(34*SCALE)))
        ed = ImageDraw.Draw(eye)
        cx, cy = eye.width/2, eye.height/2
        ed.rounded_rectangle((cx-w*SCALE/2,cy-height*SCALE/2,cx+w*SCALE/2,cy+height*SCALE/2), radius=min(w,height)*SCALE/2, fill='white')
        eye = eye.rotate(-angle, resample=Image.Resampling.BICUBIC)
        center = point((x+w/2 + 2.2*glance, y+h/2 - .7*curious))
        image.alpha_composite(eye, (round(center[0]-eye.width/2), round(center[1]-eye.height/2)))
    coords = [point(p) for p in CURSOR]
    draw.line(coords, fill='white', width=round(7.5*SCALE), joint='curve')
    radius = 3.75*SCALE
    for x, y in coords:
        draw.ellipse((x-radius,y-radius,x+radius,y+radius), fill='white')
    draw.polygon(coords, fill='#1D1B20')
    return image.resize((SIZE, SIZE), Image.Resampling.LANCZOS)


rgba_frames = [frame(i/20) for i in range(160)]
palette = rgba_frames[0].convert('RGB').quantize(colors=254)
frames = []
for rgba in rgba_frames:
    indexed = rgba.convert('RGB').quantize(palette=palette, dither=Image.Dither.NONE)
    indexed.paste(255, mask=rgba.getchannel('A').point(lambda a: 255 if a < 128 else 0))
    colors = indexed.getpalette()
    colors += [0]*(768-len(colors))
    colors[765:768] = [0, 0, 0]
    indexed.putpalette(colors)
    indexed.info['transparency'] = 255
    frames.append(indexed)
frames[0].save(OUT/'mascot.gif', save_all=True, append_images=frames[1:], duration=50, loop=0, transparency=255, disposal=2, optimize=False)
rgba_frames[0].save(OUT/'mascot.png', optimize=True)
svg = f'''<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 110 110" role="img" aria-labelledby="title">
  <title id="title">DragAnything blob mascot</title>
  <path fill="#7554E6" d="{body_path}"/>
  <g fill="white">
    <rect x="31.1" y="30.9" width="8.2" height="18.6" rx="4.1" transform="rotate(11 35.2 40.2)"/>
    <rect x="46.1" y="33.5" width="8.2" height="19.4" rx="4.1" transform="rotate(13 50.2 43.2)"/>
  </g>
  <path fill="#1D1B20" stroke="white" stroke-width="7.5" stroke-linejoin="round" paint-order="stroke" d="{cursor_path}"/>
</svg>
'''
(OUT/'mascot.svg').write_text(svg, encoding='utf-8')
print(f'Built {OUT / "mascot.gif"} ({(OUT / "mascot.gif").stat().st_size:,} bytes)')
