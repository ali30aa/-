#!/usr/bin/env python3
"""توليد أيقونة «وصلني»: دبوس موقع ذهبي يحمل حرف «و» على زمردي عميق،
مع مسار وصول منقّط وحلقة وصول — مرسومة بالكود وتُضمّن base64 في icons-data.js."""
import base64, math, os, textwrap
from PIL import Image, ImageDraw, ImageFilter, ImageFont

ROOT = os.path.join(os.path.dirname(__file__), '..')
FONT = '/usr/share/fonts/truetype/noto/NotoKufiArabic-Black.ttf'
S = 2048

def lerp(a, b, t):
    return tuple(int(a[i] + (b[i] - a[i]) * t) for i in range(3))

def background():
    img = Image.new('RGB', (S, S))
    px = img.load()
    top, bot, glow = (6, 84, 66), (3, 46, 38), (16, 185, 140)
    for y in range(S):
        for x in range(0, S, 4):
            c = lerp(top, bot, (x + y) / (2 * S))
            d = math.hypot(x - S * 0.28, y - S * 0.18) / (S * 0.85)
            c = lerp(c, glow, max(0, 1 - d) ** 2 * 0.55)
            for dx in range(4):
                px[x + dx, y] = c
    return img

def master():
    img = background()
    d = ImageDraw.Draw(img, 'RGBA')
    for i in range(26):  # مسار وصول منقّط يقترب من الدبوس
        t = i / 25
        x = S * (0.10 + 0.55 * t)
        y = S * (0.86 - 0.34 * math.sin(t * math.pi * 0.72))
        r = S * 0.008 * (0.7 + t)
        d.ellipse([x - r, y - r, x + r, y + r], fill=(255, 255, 255, 70))
    cx, cy, R = S * 0.52, S * 0.42, S * 0.30
    shadow = Image.new('RGBA', (S, S), (0, 0, 0, 0))
    sd = ImageDraw.Draw(shadow)
    sd.ellipse([cx - R, cy - R + 40, cx + R, cy + R + 40], fill=(0, 0, 0, 120))
    sd.polygon([(cx - R * 0.62, cy + R * 0.72 + 40), (cx + R * 0.62, cy + R * 0.72 + 40),
                (cx, cy + R * 1.62 + 40)], fill=(0, 0, 0, 120))
    img = Image.alpha_composite(img.convert('RGBA'),
                                shadow.filter(ImageFilter.GaussianBlur(36))).convert('RGB')
    mask = Image.new('L', (S, S), 0)  # جسم الدبوس بتدرج ذهبي
    md = ImageDraw.Draw(mask)
    md.ellipse([cx - R, cy - R, cx + R, cy + R], fill=255)
    md.polygon([(cx - R * 0.60, cy + R * 0.70), (cx + R * 0.60, cy + R * 0.70),
                (cx, cy + R * 1.60)], fill=255)
    gold = Image.new('RGB', (S, S))
    gp = gold.load()
    for y in range(S):
        c = lerp((255, 222, 92), (243, 156, 18), y / S)
        for x in range(S):
            gp[x, y] = c
    img.paste(gold, (0, 0), mask)
    d = ImageDraw.Draw(img, 'RGBA')
    d.ellipse([cx - R * 0.72, cy - R * 0.82, cx - R * 0.05, cy - R * 0.25],
              fill=(255, 255, 255, 70))  # لمعة علوية
    r2 = R * 0.66
    d.ellipse([cx - r2, cy - r2, cx + r2, cy + r2], fill=(4, 63, 52, 255))
    d.ellipse([cx - r2, cy - r2, cx + r2, cy + r2], outline=(255, 255, 255, 60), width=6)
    font = ImageFont.truetype(FONT, int(r2 * 1.62))
    bbox = d.textbbox((0, 0), 'و', font=font)
    tw, th = bbox[2] - bbox[0], bbox[3] - bbox[1]
    d.text((cx - tw / 2 - bbox[0], cy - th / 2 - bbox[1] - r2 * 0.06), 'و',
           font=font, fill=(255, 255, 255, 255))
    ty = cy + R * 1.60  # حلقة الوصول تحت طرف الدبوس
    d.ellipse([cx - S * 0.045, ty - S * 0.012, cx + S * 0.045, ty + S * 0.012],
              outline=(255, 217, 77, 220), width=10)
    return img

MASTER = master()

def draw(size, pad_ratio=0.0):
    if pad_ratio:
        inner = int(S * (1 - 2 * pad_ratio))
        img = background()
        img.paste(MASTER.resize((inner, inner), Image.LANCZOS),
                  ((S - inner) // 2, (S - inner) // 2))
    else:
        img = MASTER
    return img.resize((size, size), Image.LANCZOS)

os.makedirs(os.path.join(ROOT, 'public', 'icons'), exist_ok=True)
specs = {'icon-192.png': (192, 0.0), 'icon-512.png': (512, 0.0),
         'icon-maskable-512.png': (512, 0.12), 'apple-touch-icon.png': (180, 0.0)}
for name, (size, pad) in specs.items():
    draw(size, pad).save(os.path.join(ROOT, 'public', 'icons', name))
out = ["'use strict';", "// أيقونات «وصلني» مضمّنة كنص وتُخدَم من الخادم", "module.exports = {"]
for name in specs:
    data = base64.b64encode(open(os.path.join(ROOT, 'public', 'icons', name), 'rb').read()).decode()
    chunks = "\n".join(f"    '{c}' +" for c in textwrap.wrap(data, 100))
    out.append(f"  '{name}':\n{chunks[:-2]},")
out.append("};")
open(os.path.join(ROOT, 'icons-data.js'), 'w').write("\n".join(out) + "\n")
print('icons done')
