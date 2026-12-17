#!/usr/bin/env python3
"""أيقونتا «وصلني سائق» (عجلة قيادة ذهبية على برتقالي داكن) و«وصلني تاجر»
(حقيبة تسوق ذهبية على بنفسجي عميق) — مختلفتان عن الزبون الأخضر والإدارة الكحلية."""
import base64, math, os, textwrap
from PIL import Image, ImageDraw, ImageFilter, ImageFont

ROOT = os.path.join(os.path.dirname(__file__), '..')
FONT = '/usr/share/fonts/truetype/noto/NotoKufiArabic-Black.ttf'
S = 2048

def lerp(a, b, t):
    return tuple(int(a[i] + (b[i] - a[i]) * t) for i in range(3))

def background(top, bot, glow):
    img = Image.new('RGB', (S, S))
    px = img.load()
    for y in range(S):
        for x in range(0, S, 4):
            c = lerp(top, bot, (x + y) / (2 * S))
            d = math.hypot(x - S * 0.28, y - S * 0.16) / (S * 0.85)
            c = lerp(c, glow, max(0, 1 - d) ** 2 * 0.5)
            for dx in range(4):
                px[x + dx, y] = c
    return img

def gold_layer(mask):
    gold = Image.new('RGB', (S, S))
    gp = gold.load()
    for y in range(S):
        c = lerp((255, 214, 110), (214, 144, 32), y / S)
        for x in range(0, S, 4):
            for dx in range(4):
                gp[x + dx, y] = c
    return gold, mask

def shadowed(img, draw_fn):
    sh = Image.new('RGBA', (S, S), (0, 0, 0, 0))
    draw_fn(ImageDraw.Draw(sh), (0, 0, 0, 130), 44)
    img = Image.alpha_composite(img.convert('RGBA'),
                                sh.filter(ImageFilter.GaussianBlur(38))).convert('RGB')
    mask = Image.new('L', (S, S), 0)
    draw_fn(ImageDraw.Draw(mask), 255, 0)
    gold, mask = gold_layer(mask)
    img.paste(gold, (0, 0), mask)
    return img

def driver_master():
    img = background((122, 52, 8), (62, 24, 4), (249, 115, 22))
    cx, cy, R = S * 0.5, S * 0.5, S * 0.335
    def wheel(d, fill, dy):
        w = int(S * 0.052)
        d.ellipse([cx - R, cy - R + dy, cx + R, cy + R + dy], outline=fill, width=w)
        hub = R * 0.30
        d.ellipse([cx - hub, cy - hub + dy, cx + hub, cy + hub + dy], fill=fill)
        for ang in (200, 340, 90):  # أضلع عجلة القيادة
            a = math.radians(ang)
            d.line([cx + math.cos(a) * hub * 0.6, cy + math.sin(a) * hub * 0.6 + dy,
                    cx + math.cos(a) * (R - w * 0.4), cy + math.sin(a) * (R - w * 0.4) + dy],
                   fill=fill, width=int(S * 0.046))
    img = shadowed(img, wheel)
    d = ImageDraw.Draw(img, 'RGBA')
    hub = R * 0.30
    d.ellipse([cx - hub * 0.55, cy - hub * 0.55, cx + hub * 0.55, cy + hub * 0.55],
              fill=(62, 24, 4, 255))
    font = ImageFont.truetype(FONT, int(S * 0.16))
    d.text((cx, cy - S * 0.008), 'و', font=font, fill=(255, 230, 170, 255), anchor='mm')
    return img

def merchant_master():
    img = background((76, 29, 120), (38, 12, 66), (168, 85, 247))
    cx, top, bot, hw = S * 0.5, S * 0.36, S * 0.82, S * 0.27
    def bag(d, fill, dy):
        d.rounded_rectangle([cx - hw, top + dy, cx + hw, bot + dy],
                            radius=int(S * 0.045), fill=fill)
        d.arc([cx - hw * 0.52, top - S * 0.17 + dy, cx + hw * 0.52, top + S * 0.10 + dy],
              start=180, end=360, fill=fill, width=int(S * 0.042))
    img = shadowed(img, bag)
    d = ImageDraw.Draw(img, 'RGBA')
    for dx in (-hw * 0.52, hw * 0.52):  # نقاط تثبيت المقبض
        r = S * 0.022
        d.ellipse([cx + dx - r, top + S * 0.055 - r, cx + dx + r, top + S * 0.055 + r],
                  fill=(38, 12, 66, 255))
    font = ImageFont.truetype(FONT, int(S * 0.27))
    d.text((cx, (top + bot) / 2 + S * 0.02), 'و', font=font,
           fill=(255, 255, 255, 255), anchor='mm')
    return img

def emit(name, master):
    out = {}
    sizes = {f'{name}-192.png': 192, f'{name}-512.png': 512,
             f'{name}-apple-touch-icon.png': 180}
    for fname, size in sizes.items():
        p = os.path.join(ROOT, 'public', 'icons', fname)
        master.resize((size, size), Image.LANCZOS).save(p, optimize=True)
        out[fname] = p
    # maskable: محتوى داخل منطقة الأمان
    small = master.resize((410, 410), Image.LANCZOS)
    canvas = Image.new('RGB', (512, 512), master.getpixel((8, 8)))
    canvas.paste(small, (51, 51))
    p = os.path.join(ROOT, 'public', 'icons', f'{name}-maskable-512.png')
    canvas.save(p, optimize=True)
    out[f'{name}-maskable-512.png'] = p
    for w, h in ((1290, 2796), (1170, 2532), (750, 1334)):
        splash = Image.new('RGB', (w, h), master.getpixel((8, 8)))
        icon = master.resize((int(w * 0.42), int(w * 0.42)), Image.LANCZOS)
        splash.paste(icon, ((w - icon.width) // 2, (h - icon.height) // 2))
        fname = f'{name}-splash-{w}x{h}.png'
        p = os.path.join(ROOT, 'public', 'icons', fname)
        splash.save(p, optimize=True)
        out[fname] = p
    return out

def main():
    files = {}
    files.update(emit('driver', driver_master()))
    files.update(emit('merchant', merchant_master()))
    # دمج في icons-data.js (استبدال أي إدخال سابق لنفس الاسم)
    data_path = os.path.join(ROOT, 'icons-data.js')
    src = open(data_path, encoding='utf8').read()
    for fname, p in files.items():
        b64 = base64.b64encode(open(p, 'rb').read()).decode()
        chunks = ' +\n    '.join(f"'{c}'" for c in textwrap.wrap(b64, 100))
        entry = f"  '{fname}':\n    {chunks},\n"
        if f"'{fname}'" in src:
            start = src.index(f"  '{fname}':")
            end = src.index(",\n", src.rindex("'", start, src.index('\n};', start))) + 2
            src = src[:start] + entry + src[end:]
        else:
            src = src.replace('\n};', '\n' + entry + '};')
        print(fname, os.path.getsize(p))
    open(data_path, 'w', encoding='utf8').write(src)

if __name__ == '__main__':
    main()
