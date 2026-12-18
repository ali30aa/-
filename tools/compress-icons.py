#!/usr/bin/env python3
"""ضغط أيقونات «وصلني» وشاشات البداية وتضمينها نصياً بحجم صغير.

رفع GitHub دفعة واحدة فشل بـ HTTP 413 حين بلغ icons-data.js نحو 2.77MB.
هنا تُكمَّم كل PNG إلى لوحة ألوان محدودة (80–128 لوناً بحسب الحجم والدور،
جودة بصرية مفحوصة) مع بقاء الأسماء والأبعاد والصيغة PNG كما هي، ثم يُعاد
كتابة icons-data.js بسطر واحد لكل ملف بلا فواصل تجزئة base64 زائدة.
الاستعمال: python3 tools/compress-icons.py
"""
import base64
import os

from PIL import Image

ROOT = os.path.join(os.path.dirname(__file__), '..')
ICONS = os.path.join(ROOT, 'public', 'icons')


def color_budget(name):
    # صورة الزبون فوتوغرافية: الكبيرة وشاشات البداية 80 لوناً تكفي بصرياً،
    # والمتوسطة 96 والصغيرة 128 حتى تبقى الحواف نظيفة بحجم العرض الفعلي.
    if name.startswith(('icon-', 'apple-touch', 'splash-')):
        if '1024' in name or 'splash' in name:
            return 80
        if '512' in name:
            return 96
        return 128
    # أيقونات الأدوار مسطّحة بتدرّج: 96 لوناً تحفظ التدرّج والذهب.
    return 96


def main():
    entries = []
    total_before = total_after = 0
    for fname in sorted(os.listdir(ICONS)):
        if not fname.endswith('.png'):
            continue
        path = os.path.join(ICONS, fname)
        total_before += os.path.getsize(path)
        img = Image.open(path).convert('RGB')
        if 'apple-touch-icon' in fname:
            # أيقونة الشاشة الرئيسية في آيفون: PNG حقيقي الألوان معتم
            # بلا لوحة ألوان ولا شفافية — الصيغة الأسلم لسفاري.
            img.save(path, optimize=True)
        else:
            img.quantize(colors=color_budget(fname),
                         method=Image.MEDIANCUT).save(path, optimize=True)
        data = open(path, 'rb').read()
        total_after += len(data)
        entries.append((fname, base64.b64encode(data).decode()))
        print(fname, img.size, len(data))
    body = '\n'.join(f"  '{name}': '{b64}'," for name, b64 in entries)
    js = ("'use strict';\n"
          "// أيقونات «وصلني» مضمّنة كنص مضغوط وتُخدَم من الخادم\n"
          "// تُولّد بـ tools/compress-icons.py — لا تحرّر يدوياً\n"
          f"module.exports = {{\n{body}\n}};\n")
    data_path = os.path.join(ROOT, 'icons-data.js')
    open(data_path, 'w', encoding='utf8').write(js)
    print(f'icons {len(entries)}: PNG {total_before} -> {total_after} bytes; '
          f'icons-data.js {os.path.getsize(data_path)} bytes')


if __name__ == '__main__':
    main()
