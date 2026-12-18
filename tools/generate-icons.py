#!/usr/bin/env python3
"""أيقونة «وصلني» القديمة للزبون (v52): دبوس ذهبي بحرف «و» أبيض
على مركز زمردي وخلفية زمردية متدرجة ومسار وصول منقّط.
تُولّد PNG بكل الأحجام وشاشات بداية آيفون، وتُضمّن base64 مضغوطة
في icons-data.js مع الحفاظ على أيقونات السائق والتاجر والإدارة.
"""
import math, os, subprocess, sys
from PIL import Image, ImageDraw, ImageFilter, ImageFont

ROOT = os.path.join(os.path.dirname(__file__), '..')
ICONS = os.path.join(ROOT, 'public', 'icons')
FONT = '/usr/share/fonts/truetype/noto/NotoKufiArabic-Black.ttf'
S = 2048
os.makedirs(ICONS, exist_ok=True)

def lerp(a, b, t):
    return tuple(int(a[i] + (b[i] - a[i]) * t) for i in range(3))

def background():
    img = Image.new('RGB', (S, S)); px = img.load()
    for y in range(S):
        for x in range(0, S, 4):
            c = lerp((6, 95, 74), (3, 46, 38), (x + y) / (2 * S))
            d = math.hypot(x - S * .30, y - S * .14) / (S * .9)
            c = lerp(c, (10, 168, 126), max(0, 1 - d) ** 2 * .55)
            for dx in range(4): px[x + dx, y] = c
    return img

def pin_mask(dy=0):
    m = Image.new('L', (S, S), 0); d = ImageDraw.Draw(m)
    cx, cy, r = S * .5, S * .43 + dy, S * .285
    d.ellipse([cx - r, cy - r, cx + r, cy + r], fill=255)
    d.polygon([(cx - r * .72, cy + r * .68), (cx + r * .72, cy + r * .68),
               (cx, S * .88 + dy)], fill=255)
    return m

def master_icon():
    img = background(); d = ImageDraw.Draw(img, 'RGBA')
    # مسار وصول منقّط ذهبي أسفل الدبوس
    for i in range(9):
        t = i / 8; x = S * (.16 + .68 * t); y = S * (.91 - .10 * math.sin(t * math.pi))
        r = S * (.012 + .010 * t)
        d.ellipse([x-r, y-r, x+r, y+r], fill=(255, 198, 26, 210))
    # ظل ثم دبوس ذهبي متدرج
    shadow = Image.new('RGBA', (S, S), (0,0,0,0))
    shadow.paste((0,0,0,150), (0,0), pin_mask(int(S*.018)))
    img = Image.alpha_composite(img.convert('RGBA'), shadow.filter(ImageFilter.GaussianBlur(34))).convert('RGB')
    gold = Image.new('RGB', (S, S)); gp = gold.load()
    for y in range(S):
        c = lerp((255, 214, 110), (214, 144, 32), y / S)
        for x in range(0, S, 4):
            for dx in range(4): gp[x+dx, y] = c
    img.paste(gold, (0,0), pin_mask())
    d = ImageDraw.Draw(img, 'RGBA'); cx, cy, r = S*.5, S*.43, S*.185
    d.ellipse([cx-r, cy-r, cx+r, cy+r], fill=(4,63,52,255))
    d.ellipse([cx-r, cy-r, cx+r, cy+r], outline=(255,255,255,220), width=int(S*.008))
    font = ImageFont.truetype(FONT, int(S*.30))
    d.text((cx, cy - S*.012), 'و', font=font, fill=(255,255,255,255), anchor='mm')
    return img

def rounded(img, ratio=.18):
    img = img.convert('RGBA'); mask = Image.new('L', img.size, 0)
    ImageDraw.Draw(mask).rounded_rectangle([0,0,img.width,img.height], radius=int(img.width*ratio), fill=255)
    img.putalpha(mask); return img

master = master_icon(); files = {}
def save(img, name):
    path = os.path.join(ICONS, name); img.convert('RGB').save(path, optimize=True)
    print(name, img.size, os.path.getsize(path)); files[name]=path

for name, size in {'icon-192.png':192,'icon-512.png':512,'icon-1024.png':1024,'apple-touch-icon.png':180}.items():
    save(master.resize((size,size), Image.LANCZOS), name)
canvas = Image.new('RGB',(512,512),(4,63,52))
inner = rounded(master.resize((410,410), Image.LANCZOS)); canvas.paste(inner,(51,51),inner)
save(canvas,'icon-maskable-512.png')
for sw,sh in ((1290,2796),(1170,2532),(750,1334)):
    splash = Image.new('RGB',(sw,sh),(244,248,246)); side=int(sw*.46)
    icon=rounded(master.resize((side,side),Image.LANCZOS))
    splash.paste(icon,((sw-side)//2,(sh-side)//2),icon)
    save(splash,f'splash-{sw}x{sh}.png')
subprocess.run([sys.executable, os.path.join(ROOT,'tools','compress-icons.py')], check=True)
print('icons done', len(files))
