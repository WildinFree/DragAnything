"""Arrange unmodified popup screenshots into README/gallery boards.

Requires Pillow. Run from any directory after capturing docs/images/popup-*.png.
"""
from pathlib import Path
from PIL import Image, ImageDraw, ImageFont

OUT = Path(__file__).resolve().parents[1] / 'images'


def font(size, bold=False):
    name = 'segoeuib.ttf' if bold else 'segoeui.ttf'
    try:
        return ImageFont.truetype('C:/Windows/Fonts/' + name, size)
    except OSError:
        return ImageFont.load_default(size=size)


def paste_popup(canvas, name, center, top):
    popup = Image.open(OUT / name).convert('RGBA')
    mask = Image.new('L', popup.size)
    ImageDraw.Draw(mask).rounded_rectangle((0, 0, popup.width-1, popup.height-1), radius=20, fill=255)
    popup.putalpha(mask)
    canvas.paste(popup, (center-popup.width//2, top), popup)


board = Image.new('RGB', (1000, 535), '#f1edf7')
draw = ImageDraw.Draw(board)
draw.rectangle((500, 0, 1000, 535), fill='#231f2b')
draw.text((62, 32), 'LIGHT', fill='#6750a4', font=font(15, True))
draw.text((562, 32), 'DARK', fill='#d0bcff', font=font(15, True))
draw.text((62, 58), 'One little control center.', fill='#30263f', font=font(22, True))
draw.text((562, 58), 'Ready for after hours.', fill='#f1eafa', font=font(22, True))
paste_popup(board, 'popup-fig.png', 250, 118)
paste_popup(board, 'popup-dark.png', 750, 118)
board.save(OUT / 'ui-overview.png', optimize=True)

palettes = Image.new('RGB', (1456, 475), '#faf9fc')
draw = ImageDraw.Draw(palettes)
for i, (name, color) in enumerate([('Fig','#6750a4'),('Sage','#386a20'),('Clay','#9a4523'),('Tide','#006876')]):
    center = 182 + i*364
    draw.text((center, 24), name, fill=color, font=font(20, True), anchor='mt')
    paste_popup(palettes, f'popup-{name.lower()}.png', center, 68)
palettes.save(OUT / 'palettes.png', optimize=True)
print('Built ui-overview.png and palettes.png')
