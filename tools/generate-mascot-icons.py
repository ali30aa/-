#!/usr/bin/env python3
"""أيقونتا الشخصية المعتمدتان من علي (v135):
الزبون: دبوس برتقالي يلوّح ويمه تكسي فيروزي وكلمة «وصلني» فيروزية تحتها
(نقاط مصححة: ن نقطة فوق، ي نقطتان تحت). السائق أ: نفس الشخصية
فيروزية وتكسي برتقالي وكلمة برتقالية. قصّ نظيف حول المحتوى بلا هوامش
الخلفية الرمادية ولا إطار الصورة، على أبيض كامل الحواف.
يولّد ملفات الزبون والسائق فقط (PWA + آيفون + شاشات بداية) وينسخ 512
إلى مجلد أيقونات APK. بعدها شغّل tools/compress-icons.py للتضمين.
الاستعمال: python3 tools/generate-mascot-icons.py
"""
import os
import shutil
from collections import deque

from PIL import Image

ROOT = os.path.join(os.path.dirname(__file__), '..')
ICONS = os.path.join(ROOT, 'public', 'icons')
PLAY = os.path.join(ROOT, '..', 'wassalni-google-play')

APPS = {
    'customer': {
        'src': '~/workspace/imagine_media/'
               'media-generation-fix-only-the-arabic-word-at-bo-0-'
               '8a73cf40-591a-489c-a7f0-c0c347d1c417.webp',
        'files': {'icon-192.png': 192, 'icon-512.png': 512,
                  'icon-1024.png': 1024, 'apple-touch-icon.png': 180},
        'maskable': 'icon-maskable-512.png',
        'splash': 'splash-{w}x{h}.png',
        'apk': 'icon-customer-512.png',
    },
    'driver': {
        'src': '~/workspace/imagine_media/'
               'media-generation-driver-app-icon-model-a-like-c-0-'
               '4e987af2-38a6-4c4e-bb14-7062146f4e50.webp',
        'files': {'driver-192.png': 192, 'driver-512.png': 512,
                  'driver-apple-touch-icon.png': 180},
        'maskable': 'driver-maskable-512.png',
        'splash': 'driver-splash-{w}x{h}.png',
        'apk': 'icon-driver-512.png',
    },
}


def master(src):
    im = Image.open(os.path.expanduser(src)).convert('RGB')
    px = im.load()
    w, h = im.size
    xs, ys = [], []
    for y in range(h):
        for x in range(w):
            r, g, b = px[x, y]
            if max(r, g, b) - min(r, g, b) > 35 or r + g + b < 600:
                xs.append(x)
                ys.append(y)
    x0, x1, y0, y1 = min(xs), max(xs) + 1, min(ys), max(ys) + 1
    side = int(max(x1 - x0, y1 - y0) * 1.11)  # هامش أمان ~5.5% لكل جهة
    cx, cy = (x0 + x1) // 2, (y0 + y1) // 2
    box = (cx - side // 2, cy - side // 2,
           cx - side // 2 + side, cy - side // 2 + side)
    im = im.crop(box)
    # فيض من الزوايا عبر الفاتح غير المشبّع فقط: يمحو ظل إطار الصورة
    # الرمادي في الزوايا ويبيّض الخلفية، دون مساس بالشخصية أو ظل التكسي.
    w, h = im.size
    px = im.load()
    seen = [[False] * w for _ in range(h)]
    q = deque()
    for sx, sy in ((0, 0), (w - 1, 0), (0, h - 1), (w - 1, h - 1)):
        q.append((sx, sy)); seen[sy][sx] = True
    while q:
        x, y = q.popleft()
        px[x, y] = (255, 255, 255)
        for nx, ny in ((x + 1, y), (x - 1, y), (x, y + 1), (x, y - 1)):
            if 0 <= nx < w and 0 <= ny < h and not seen[ny][nx]:
                r, g, b = px[nx, ny]
                if min(r, g, b) > 198 and max(r, g, b) - min(r, g, b) < 26:
                    seen[ny][nx] = True
                    q.append((nx, ny))
    return im


def save(img, name):
    path = os.path.join(ICONS, name)
    img.save(path, optimize=True)
    print(name, img.size, os.path.getsize(path))


def splash(m, w, h):
    bg = Image.new('RGB', (w, h), (255, 255, 255))
    size = int(w * 0.78)
    icon = m.resize((size, size), Image.LANCZOS)
    bg.paste(icon, ((w - size) // 2, int(h * 0.30)))
    return bg


def main():
    for app, cfg in APPS.items():
        m = master(cfg['src'])
        print(app, 'master cropped', m.size)
        for name, size in cfg['files'].items():
            save(m.resize((size, size), Image.LANCZOS), name)
        canvas = Image.new('RGB', (512, 512), (255, 255, 255))
        canvas.paste(m.resize((410, 410), Image.LANCZOS), (51, 51))
        save(canvas, cfg['maskable'])
        for w, h in ((750, 1334), (1170, 2532), (1290, 2796)):
            save(splash(m, w, h), cfg['splash'].format(w=w, h=h))
        apk_icon = os.path.join(PLAY, 'icons', cfg['apk'])
        shutil.copyfile(os.path.join(ICONS, cfg['files'] and
                                     [n for n, s in cfg['files'].items()
                                      if s == 512][0]), apk_icon)
        print('APK icon ->', apk_icon)
    # أيقونة متجر Play للزبون
    shutil.copyfile(os.path.join(ICONS, 'icon-512.png'),
                    os.path.join(PLAY, 'icon-512.png'))


if __name__ == '__main__':
    main()
