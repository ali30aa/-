#!/usr/bin/env python3
"""إزالة الخلفية البيضاء من صور المجسّمات الواقعية (تعبئة من الحواف فقط
حتى لا تتأثر المناطق البيضاء داخل الصورة مثل قميص الشخصية)،
ثم قصّ وتصغير وحفظ PNG شفافة في public/icons/ وتضمينها في icons-data.js."""
import base64
import os
import re

import numpy as np
from PIL import Image, ImageFilter
from scipy import ndimage

ROOT = os.path.join(os.path.dirname(__file__), '..')
SRC = os.path.join(ROOT, 'tools', 'marker-src')
OUT = os.path.join(ROOT, 'public', 'icons')

JOBS = [
    # (ملف المصدر، اسم الإخراج، أقصى بعد بالبكسل)
    ('media-generation-photorealistic-top-down-aerial-0-aeeff290-b5be-4ef4-b613-be917c5a2e0a.webp',
     'marker-taxi.png', 240),
    ('media-generation-photorealistic-top-down-aerial-0-f950ce90-f5a0-4890-adbc-5b41eaf5d908.webp',
     'marker-bike.png', 240),
    ('media-generation-photorealistic-full-body-studi-0-8bb57016-7faa-44ad-a4dd-a074409f2451.webp',
     'marker-person.png', 300),
]


def cutout(path):
    img = Image.open(path).convert('RGB')
    a = np.asarray(img).astype(np.int16)
    # بكسل «أبيض خلفية»: فاتح جداً وقليل التشبع
    mx = a.max(axis=2)
    mn = a.min(axis=2)
    near_white = (mn > 232) & ((mx - mn) < 26)
    # الخلفية = مكوّنات بيضاء متصلة بحواف الصورة فقط
    labels, _ = ndimage.label(near_white)
    border = np.unique(np.concatenate([
        labels[0, :], labels[-1, :], labels[:, 0], labels[:, -1]]))
    border = border[border != 0]
    bg = np.isin(labels, border)
    alpha = np.where(bg, 0, 255).astype(np.uint8)
    # تنعيم الحواف: تآكل خفيف ثم تمويه غاوسي للقناة
    alpha_img = Image.fromarray(alpha).filter(ImageFilter.MinFilter(3))
    alpha_img = alpha_img.filter(ImageFilter.GaussianBlur(1.2))
    out = img.convert('RGBA')
    out.putalpha(alpha_img)
    # إزالة هالة البياض من بكسلات الحافة شبه الشفافة (unmultiply تقريبي)
    arr = np.asarray(out).astype(np.float32)
    al = arr[:, :, 3:4] / 255.0
    edge = (al > 0.02) & (al < 0.98)
    rgb = arr[:, :, :3]
    fixed = np.clip((rgb - 255.0 * (1 - al)) / np.maximum(al, 0.02), 0, 255)
    arr[:, :, :3] = np.where(edge, fixed, rgb)
    return Image.fromarray(arr.astype(np.uint8), 'RGBA')


def main():
    os.makedirs(OUT, exist_ok=True)
    encoded = {}
    for src_name, out_name, max_dim in JOBS:
        img = cutout(os.path.join(SRC, src_name))
        bbox = img.getchannel('A').getbbox()
        img = img.crop(bbox)
        # هامش صغير حول المجسّم
        pad = 6
        canvas = Image.new('RGBA', (img.width + pad * 2, img.height + pad * 2), (0, 0, 0, 0))
        canvas.paste(img, (pad, pad))
        img = canvas
        img.thumbnail((max_dim, max_dim), Image.LANCZOS)
        # تقليل الألوان مع الحفاظ على الشفافية لحجم صغير على الهاتف
        img = img.quantize(colors=256, method=Image.Quantize.FASTOCTREE).convert('RGBA')
        dest = os.path.join(OUT, out_name)
        img.save(dest, optimize=True)
        with open(dest, 'rb') as f:
            encoded[out_name] = base64.b64encode(f.read()).decode()
        print(out_name, img.size, os.path.getsize(dest), 'bytes')

    # تضمين في icons-data.js (استبدال أو إضافة)
    data_path = os.path.join(ROOT, 'icons-data.js')
    with open(data_path, encoding='utf-8') as f:
        text = f.read()
    for name, b64 in encoded.items():
        chunks = ' +\n    '.join(
            "'" + b64[i:i + 100] + "'" for i in range(0, len(b64), 100))
        entry = "  '%s':\n    %s,\n" % (name, chunks)
        pattern = re.compile(r"  '%s':\n(?:.*\n)*?    '[^']*',\n" % re.escape(name))
        if pattern.search(text):
            text = pattern.sub(entry, text, count=1)
        else:
            text = text.replace('};\n', entry + '};\n', 1) if text.rstrip().endswith('};') \
                else text + entry
    with open(data_path, 'w', encoding='utf-8') as f:
        f.write(text)
    print('icons-data.js updated', os.path.getsize(data_path))


if __name__ == '__main__':
    main()
