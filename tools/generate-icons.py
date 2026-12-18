#!/usr/bin/env python3
"""أيقونة «وصلني» الرسمية للزبون (v49): تكسي ودلفري أمام زقورة أور.

المصدر صورة اختارها علي؛ تُقصّ بلا هوامش بيضاء وتُولّد PNG بكل الأحجام
وشاشات بداية آيفون، وتُضمّن base64 في icons-data.js مع الحفاظ على
أيقونات السائق والتاجر والإدارة المميزة الموجودة فيه.
الاستعمال: python3 tools/generate-icons.py [مسار الصورة المصدر]
"""
import os, subprocess, sys
from PIL import Image, ImageDraw

ROOT = os.path.join(os.path.dirname(__file__), '..')
DEFAULT_SRC = os.path.join(ROOT, '..', 'imagine_media',
    'media-generation-wassalni-taxi-1-0-c3c90072-1e6e-4f67-a2c3-26a71c301427.webp')
SRC = sys.argv[1] if len(sys.argv) > 1 else DEFAULT_SRC
ICONS = os.path.join(ROOT, 'public', 'icons')
os.makedirs(ICONS, exist_ok=True)

src = Image.open(SRC).convert('RGB')
w, h = src.size
box = (int(w * 0.097), int(h * 0.097), int(w * 0.903), int(h * 0.903))
master = src.crop(box)

def save(img, name):
    path = os.path.join(ICONS, name)
    img.convert('RGB').save(path, optimize=True)
    print(name, img.size, os.path.getsize(path))
    return path

def rounded(img, radius_ratio=0.18):
    img = img.convert('RGBA')
    mask = Image.new('L', img.size, 0)
    ImageDraw.Draw(mask).rounded_rectangle(
        [0, 0, img.width, img.height], radius=int(img.width * radius_ratio), fill=255)
    img.putalpha(mask)
    return img

files = {}
for name, size in {'icon-192.png': 192, 'icon-512.png': 512,
                   'icon-1024.png': 1024, 'apple-touch-icon.png': 180}.items():
    files[name] = save(master.resize((size, size), Image.LANCZOS), name)

canvas = Image.new('RGB', (512, 512), (0, 157, 168))
inner = rounded(master.resize((410, 410), Image.LANCZOS))
canvas.paste(inner, (51, 51), inner)
files['icon-maskable-512.png'] = save(canvas, 'icon-maskable-512.png')

for sw, sh in ((1290, 2796), (1170, 2532), (750, 1334)):
    splash = Image.new('RGB', (sw, sh), (255, 250, 245))
    side = int(sw * 0.46)
    icon = rounded(master.resize((side, side), Image.LANCZOS))
    splash.paste(icon, ((sw - side) // 2, (sh - side) // 2), icon)
    name = f'splash-{sw}x{sh}.png'
    files[name] = save(splash, name)

# كل PNG في مجلد الأيقونات تُضغط وتُضمّن نصياً: النشر من GitHub لا يحمل
# ملفات ثنائية، فبدونها تختفي أيقونات الأدوار وشاشات بدايتهم في الإنتاج،
# وبلا ضغط يتجاوز الرفع حد الحجم (HTTP 413)
subprocess.run([sys.executable, os.path.join(ROOT, 'tools', 'compress-icons.py')],
               check=True)
print('icons done', len(files))
