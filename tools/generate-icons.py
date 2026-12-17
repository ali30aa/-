#!/usr/bin/env python3
"""توليد أيقونات تكسي العراق: خلفية خضراء، سيارة صفراء، شريط شطرنجي."""
import base64, os, textwrap
from PIL import Image, ImageDraw

ROOT = os.path.join(os.path.dirname(__file__), '..')

def draw(size, pad_ratio=0.0):
    S = size * 4
    img = Image.new('RGB', (S, S), (10, 122, 92))
    d = ImageDraw.Draw(img, 'RGBA')
    # توهج فيروزي
    for i in range(28):
        r = S * (0.75 - i * 0.02)
        d.ellipse([S/2-r, S*0.30-r, S/2+r, S*0.30+r], fill=(14, 180, 150, 6))
    p = S * pad_ratio
    u = (S - 2*p) / 512.0
    def X(v): return p + v*u
    def Y(v): return p + v*u
    # لافتة تكسي
    d.rounded_rectangle([X(196), Y(128), X(316), Y(182)], radius=16*u, fill=(255, 196, 0))
    d.rectangle([X(226), Y(182), X(286), Y(200)], fill=(30,30,30))
    # جسم السيارة
    d.rounded_rectangle([X(86), Y(268), X(426), Y(356)], radius=34*u, fill=(255, 196, 0))
    d.polygon([(X(140),Y(272)),(X(190),Y(196)),(X(330),Y(196)),(X(382),Y(272))], fill=(255, 196, 0))
    # نوافذ
    d.polygon([(X(168),Y(262)),(X(204),Y(212)),(X(246),Y(212)),(X(246),Y(262))], fill=(190,235,245))
    d.polygon([(X(262),Y(262)),(X(262),Y(212)),(X(318),Y(212)),(X(356),Y(262))], fill=(190,235,245))
    # شريط شطرنجي
    for i in range(10):
        x = X(96 + i*32)
        d.rectangle([x, Y(318), x+16*u, Y(334)], fill=(20,20,20))
        d.rectangle([x+16*u, Y(334), x+32*u, Y(350)], fill=(20,20,20))
    # عجلات ومصابيح
    for cx in (150, 362):
        d.ellipse([X(cx-42), Y(330), X(cx+42), Y(414)], fill=(22,28,26))
        d.ellipse([X(cx-19), Y(353), X(cx+19), Y(391)], fill=(225,232,230))
    d.ellipse([X(96), Y(284), X(128), Y(308)], fill=(255,244,190))
    d.ellipse([X(384), Y(284), X(416), Y(308)], fill=(255,244,190))
    return img.resize((size, size), Image.LANCZOS)

os.makedirs(os.path.join(ROOT, 'public', 'icons'), exist_ok=True)
specs = {'icon-192.png': (192, 0.0), 'icon-512.png': (512, 0.0),
         'icon-maskable-512.png': (512, 0.12), 'apple-touch-icon.png': (180, 0.0)}
for name, (size, pad) in specs.items():
    draw(size, pad).save(os.path.join(ROOT, 'public', 'icons', name))
# تضمين base64 حتى تصل الأيقونات مع أي رفع نصي
out = ["'use strict';", "// أيقونات تكسي العراق مضمّنة كنص وتُخدَم من الخادم", "module.exports = {"]
for name in specs:
    data = base64.b64encode(open(os.path.join(ROOT, 'public', 'icons', name), 'rb').read()).decode()
    chunks = "\n".join(f"    '{c}' +" for c in textwrap.wrap(data, 100))
    out.append(f"  '{name}':\n{chunks[:-2]},")
out.append("};")
open(os.path.join(ROOT, 'icons-data.js'), 'w').write("\n".join(out) + "\n")
print('icons done')
