#!/usr/bin/env python3
"""أيقونة «وصلني إدارة» الرابعة المختارة (v134): لوحة مهام وتقارير
بيضاء وفيروزية على برتقالي، مقصوصة نظيفاً من صورتها بلا هوامش بيضاء
(الزوايا تُملأ ببرتقالي الأيقونة نفسه حتى تكون كاملة الحواف).
يولّد ملفات الإدارة وحدها (PWA + آيفون + شاشات بداية)، وينسخ 512
إلى مجلد أيقونات APK. بعدها شغّل tools/compress-icons.py للتضمين.
الاستعمال: python3 tools/generate-admin-icon.py
"""
import os
import shutil
from collections import deque

from PIL import Image, ImageDraw, ImageFont

ROOT = os.path.join(os.path.dirname(__file__), '..')
ICONS = os.path.join(ROOT, 'public', 'icons')
APK_ICON = os.path.join(ROOT, '..', 'wassalni-google-play', 'icons',
                        'icon-admin-512.png')
SRC = os.path.expanduser(
    '~/workspace/imagine_media/'
    'media-generation-clean-flat-vector-app-icon-cle-0-'
    'b087c325-671c-4a54-bddb-65b10576a15a.webp')
FONT = '/usr/share/fonts/truetype/noto/NotoKufiArabic-Black.ttf'


def master():
    im = Image.open(SRC).convert('RGB')
    px = im.load()
    w, h = im.size
    # صندوق البرتقالي: كل ما ليس أبيض تقريباً
    xs, ys = [], []
    for y in range(0, h, 4):
        for x in range(0, w, 4):
            r, g, b = px[x, y]
            if r + g + b < 720:
                xs.append(x)
                ys.append(y)
    box = (min(xs), min(ys), max(xs) + 1, max(ys) + 1)
    im = im.crop(box)
    # ملء الزوايا البيضاء خارج المستطيل المدوّر ببرتقالي الأيقونة:
    # فيض من الزوايا الأربع عبر البكسلات الفاتحة فقط، فلا يمس اللوحة البيضاء.
    w, h = im.size
    px = im.load()
    orange_top = px[w // 2, 6]
    orange_bot = px[w // 2, h - 7]
    seen = [[False] * w for _ in range(h)]
    q = deque()
    for sx, sy in ((0, 0), (w - 1, 0), (0, h - 1), (w - 1, h - 1)):
        q.append((sx, sy))
        seen[sy][sx] = True
    while q:
        x, y = q.popleft()
        t = y / max(1, h - 1)
        px[x, y] = tuple(int(orange_top[i] + (orange_bot[i] - orange_top[i]) * t)
                         for i in range(3))
        for nx, ny in ((x + 1, y), (x - 1, y), (x, y + 1), (x, y - 1)):
            if 0 <= nx < w and 0 <= ny < h and not seen[ny][nx]:
                r, g, b = px[nx, ny]
                if r > 235 and g > 225 and b > 215:
                    seen[ny][nx] = True
                    q.append((nx, ny))
    return im


def save(img, name):
    path = os.path.join(ICONS, name)
    img.save(path, optimize=True)
    print(name, img.size, os.path.getsize(path))


def splash(m, w, h):
    bg = Image.new('RGB', (w, h), (8, 22, 56))
    d = ImageDraw.Draw(bg)
    for y in range(h):
        t = y / h
        d.line([(0, y), (w, y)], fill=(int(8 + 10 * t), int(22 + 14 * t),
                                       int(56 + 30 * t)))
    size = int(w * 0.42)
    icon = m.resize((size, size), Image.LANCZOS)
    mask = Image.new('L', (size, size), 0)
    ImageDraw.Draw(mask).rounded_rectangle(
        [0, 0, size - 1, size - 1], radius=int(size * 0.22), fill=255)
    x, y = (w - size) // 2, int(h * 0.36)
    bg.paste(icon, (x, y), mask)
    font = ImageFont.truetype(FONT, int(w * 0.085))
    text = 'وصلني إدارة'
    bbox = d.textbbox((0, 0), text, font=font)
    d.text(((w - (bbox[2] - bbox[0])) // 2 - bbox[0],
            y + size + int(h * 0.025)),
           text, font=font, fill=(255, 255, 255))
    return bg


def main():
    m = master()
    print('master cropped', m.size)
    save(m.resize((192, 192), Image.LANCZOS), 'admin-192.png')
    save(m.resize((512, 512), Image.LANCZOS), 'admin-512.png')
    # maskable: الأيقونة داخل منطقة الأمان على برتقاليها نفسه
    canvas = Image.new('RGB', (512, 512), m.getpixel((m.size[0] // 2, 6)))
    inner = m.resize((410, 410), Image.LANCZOS)
    canvas.paste(inner, (51, 51))
    save(canvas, 'admin-maskable-512.png')
    save(m.resize((180, 180), Image.LANCZOS), 'admin-apple-touch-icon.png')
    for w, h in ((750, 1334), (1170, 2532), (1290, 2796)):
        save(splash(m, w, h), f'admin-splash-{w}x{h}.png')
    shutil.copyfile(os.path.join(ICONS, 'admin-512.png'), APK_ICON)
    print('APK icon ->', APK_ICON)


if __name__ == '__main__':
    main()
