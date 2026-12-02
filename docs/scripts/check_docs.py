"""Check repository documentation links, image integrity, and GIF playback metadata.

Requires Pillow. This is a documentation asset check, not an extension test suite.
"""
from pathlib import Path
from urllib.parse import unquote, urlsplit
import re
from PIL import Image

ROOT = Path(__file__).resolve().parents[2]
documents = [ROOT/'README.md', *sorted((ROOT/'docs').rglob('*.md'))]
errors, links = [], 0
for document in documents:
    text = document.read_text(encoding='utf-8')
    targets = re.findall(r'\[[^\]]*\]\(([^)]+)\)', text)
    targets += re.findall(r'(?:src|href)="([^"]+)"', text)
    for target in targets:
        url = urlsplit(target)
        if url.scheme or not url.path:
            continue
        links += 1
        file = document.parent / unquote(url.path)
        if not file.is_file():
            errors.append(f'{document.relative_to(ROOT)}: missing {target}')

for file in sorted((ROOT/'docs').rglob('*')):
    if file.suffix.lower() not in ('.png','.gif','.webp','.jpg','.jpeg'):
        continue
    with Image.open(file) as img:
        img.verify()
    if file.suffix.lower() == '.gif' or file.name == 'mascot.png':
        with Image.open(file) as img:
            count, duration = img.n_frames, 0
            if count < 2 or img.info.get('loop') != 0:
                errors.append(f'{file.name}: expected multiple frames and infinite looping')
            for frame in range(count):
                img.seek(frame)
                duration += img.info.get('duration', 0)
            print(f'{file.relative_to(ROOT)}: {img.size}, {count} frames, {duration/1000:.2f}s, loop=0')

print(f'Checked {len(documents)} Markdown files and {links} local links; decoded all raster documentation assets.')
if errors:
    raise SystemExit('\n'.join(errors))
print('Documentation checks passed.')
