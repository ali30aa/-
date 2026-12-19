#!/usr/bin/env python3
"""أيقونة «وصلني تاجر» الاحترافية (v85): واجهة متجر فخمة بمظلة مخططة
ذهبية/كريمية وميدالية «و» ذهبية على بنفسجي عميق — هوية التاجر البنفسجية
والذهبية، وتدل فوراً على متجر/تجارة حتى بحجم صغير.
يولّد ملفات التاجر وحدها (PWA + آيفون + شاشات بداية)، يضمّنها في
icons-data.js دون مساس ببقية الأيقونات، وينسخ 512 إلى مجلد أيقونات APK.
الاستعمال: python3 tools/generate-merchant-icon.py
"""
import base64, math, os, re, shutil
from PIL import Image, ImageDraw, ImageFilter, ImageFont

ROOT = os.path.join(os.path.dirname(__file__), '..')
ICONS = os.path.join(ROOT, 'public', 'icons')
APK_ICON = os.path.join(ROOT, '..', 'wassalni-google-play', 'icons',
                        'icon-merchant-512.png')
FONT = '/usr/share/fonts/truetype/noto/NotoKufiArabic-Black.ttf'
S = 2048

def lerp(a, b, t):
    return tuple(int(a[i] + (b[i] - a[i]) * t) for i in range(3))

def vgrad(size, top, bot):
    img = Image.new('RGB', size)
    px = img.load()
    for y in range(size[1]):
        c = lerp(top, bot, y / max(1, size[1] - 1))
        for x in range(size[0]):
            px[x, y] = c
    return img

def paste_masked(base, overlay, mask):
    base.paste(overlay, (0, 0), mask)
    return base

def rounded_mask(box, radius):
    m = Image.new('L', (S, S), 0)
    ImageDraw.Draw(m).rounded_rectangle(box, radius=radius, fill=255)
    return m

def background():
    img = Image.new('RGB', (S, S))
    px = img.load()
    top, bot, glow = (86, 33, 138), (30, 8, 58), (168, 85, 247)
    for y in range(S):
        for x in range(0, S, 4):
            c = lerp(top, bot, (x * 0.35 + y) / (1.35 * S))
            d = math.hypot(x - S * 0.30, y - S * 0.14) / (S * 0.80)
            c = lerp(c, glow, max(0, 1 - d) ** 2 * 0.55)
            d2 = math.hypot(x - S * 0.88, y - S * 0.92) / (S * 0.75)
            c = lerp(c, (120, 53, 15), max(0, 1 - d2) ** 2 * 0.35)
            for dx in range(4):
                px[x + dx, y] = c
    d = ImageDraw.Draw(img, 'RGBA')
    # إطار ذهبي رفيع مزدوج داخل الحواف — لمسة فخامة
    d.rounded_rectangle([S*0.045, S*0.045, S*0.955, S*0.955],
                        radius=int(S*0.10), outline=(240, 199, 102, 150),
                        width=int(S*0.008))
    d.rounded_rectangle([S*0.068, S*0.068, S*0.932, S*0.932],
                        radius=int(S*0.085), outline=(240, 199, 102, 70),
                        width=int(S*0.004))
    # نجوم/بريق ذهبي خفيف
    for cx, cy, r in ((0.16, 0.20, 0.020), (0.85, 0.17, 0.026),
                      (0.88, 0.42, 0.016), (0.12, 0.52, 0.014)):
        x, y, rr = S*cx, S*cy, S*r
        d.polygon([(x, y-rr), (x+rr*0.28, y-rr*0.28), (x+rr, y),
                   (x+rr*0.28, y+rr*0.28), (x, y+rr), (x-rr*0.28, y+rr*0.28),
                   (x-rr, y), (x-rr*0.28, y-rr*0.28)],
                  fill=(255, 224, 150, 220))
    return img

def gold(top=(255, 224, 138), bot=(206, 138, 28)):
    return vgrad((S, S), top, bot)

def master():
    img = background().convert('RGBA')
    cx = S * 0.5
    # ظل أرضي
    sh = Image.new('RGBA', (S, S), (0, 0, 0, 0))
    ImageDraw.Draw(sh).ellipse([S*0.20, S*0.80, S*0.80, S*0.90],
                               fill=(0, 0, 0, 150))
    img.alpha_composite(sh.filter(ImageFilter.GaussianBlur(42)))

    # واجهة المتجر
    fx0, fx1, fy0, fy1 = S*0.255, S*0.745, S*0.34, S*0.845
    facade = rounded_mask([fx0, fy0, fx1, fy1], int(S*0.035))
    paste_masked(img, vgrad((S, S), (94, 42, 148), (43, 15, 77)).convert('RGBA'),
                 facade)
    d = ImageDraw.Draw(img, 'RGBA')
    d.rounded_rectangle([fx0, fy0, fx1, fy1], radius=int(S*0.035),
                        outline=(240, 199, 102, 255), width=int(S*0.011))
    # كورنيش ذهبي أعلى الواجهة
    cornice = rounded_mask([fx0 - S*0.018, fy0 - S*0.012, fx1 + S*0.018,
                            fy0 + S*0.045], int(S*0.02))
    paste_masked(img, gold().convert('RGBA'), cornice)
    d = ImageDraw.Draw(img, 'RGBA')

    # نوافذ مقوّسة مضيئة بدفء + باب زجاجي وسطي
    def arched(x0, x1, y0, y1, top, bot):
        m = Image.new('L', (S, S), 0)
        md = ImageDraw.Draw(m)
        r = (x1 - x0) / 2
        md.pieslice([x0, y0, x1, y0 + 2*r], 180, 360, fill=255)
        md.rectangle([x0, y0 + r, x1, y1], fill=255)
        paste_masked(img, vgrad((S, S), top, bot).convert('RGBA'), m)
        dd = ImageDraw.Draw(img, 'RGBA')
        dd.arc([x0, y0, x1, y0 + 2*r], 180, 360,
               fill=(240, 199, 102, 255), width=int(S*0.010))
        dd.line([x0, y0 + r, x0, y1], fill=(240, 199, 102, 255),
                width=int(S*0.010))
        dd.line([x1, y0 + r, x1, y1], fill=(240, 199, 102, 255),
                width=int(S*0.010))
        dd.line([x0, y1, x1, y1], fill=(240, 199, 102, 255),
                width=int(S*0.010))
        return dd
    wy0, wy1 = S*0.565, S*0.775
    for wx0, wx1 in ((S*0.305, S*0.425), (S*0.575, S*0.695)):
        dd = arched(wx0, wx1, wy0, wy1, (255, 236, 180), (245, 176, 65))
        mx = (wx0 + wx1) / 2
        dd.line([mx, wy0 + S*0.01, mx, wy1], fill=(74, 30, 110, 200),
                width=int(S*0.008))
        dd.line([wx0, S*0.685, wx1, S*0.685], fill=(74, 30, 110, 200),
                width=int(S*0.008))
    dd = arched(S*0.452, S*0.548, S*0.545, S*0.845,
                (196, 141, 255), (88, 40, 140))
    dd.ellipse([S*0.522, S*0.705, S*0.538, S*0.721],
               fill=(255, 224, 138, 255))  # مقبض الباب

    # مظلة المتجر المخططة (ذهبي/كريمي) بحافة مموّجة
    ax0, ax1 = S*0.205, S*0.795
    ay0, ay1 = S*0.395, S*0.525
    inset = S*0.055
    stripes = 7
    for i in range(stripes):
        t0, t1 = i / stripes, (i + 1) / stripes
        top_x0 = ax0 + inset + (ax1 - ax0 - 2*inset) * t0
        top_x1 = ax0 + inset + (ax1 - ax0 - 2*inset) * t1
        bot_x0 = ax0 + (ax1 - ax0) * t0
        bot_x1 = ax0 + (ax1 - ax0) * t1
        m = Image.new('L', (S, S), 0)
        md = ImageDraw.Draw(m)
        md.polygon([(top_x0, ay0), (top_x1, ay0), (bot_x1, ay1), (bot_x0, ay1)],
                   fill=255)
        # نصف دائرة الحافة المموّجة
        r = (bot_x1 - bot_x0) / 2
        md.pieslice([bot_x0, ay1 - r, bot_x1, ay1 + r], 0, 180, fill=255)
        col = gold() if i % 2 == 0 else vgrad((S, S), (255, 248, 230),
                                               (238, 220, 188))
        paste_masked(img, col.convert('RGBA'), m)
    d = ImageDraw.Draw(img, 'RGBA')
    # ظل تحت المظلة
    sh2 = Image.new('RGBA', (S, S), (0, 0, 0, 0))
    ImageDraw.Draw(sh2).rectangle([fx0, ay1 + S*0.02, fx1, ay1 + S*0.075],
                                  fill=(0, 0, 0, 90))
    img.alpha_composite(sh2.filter(ImageFilter.GaussianBlur(18)))
    d = ImageDraw.Draw(img, 'RGBA')
    d.line([ax0 + inset, ay0, ax1 - inset, ay0], fill=(255, 240, 200, 255),
           width=int(S*0.010))

    # درجات/قاعدة ذهبية
    for i, (w, y) in enumerate(((0.56, 0.845), (0.63, 0.875))):
        m = rounded_mask([cx - S*w/2, S*y, cx + S*w/2, S*(y + 0.032)],
                         int(S*0.014))
        paste_masked(img, gold((255, 214, 110), (190, 122, 22)).convert('RGBA'), m)

    # ميدالية «و» الذهبية فوق المظلة
    mr, my = S*0.105, S*0.345
    sh3 = Image.new('RGBA', (S, S), (0, 0, 0, 0))
    ImageDraw.Draw(sh3).ellipse([cx-mr, my-mr+S*0.012, cx+mr, my+mr+S*0.012],
                                fill=(0, 0, 0, 140))
    img.alpha_composite(sh3.filter(ImageFilter.GaussianBlur(20)))
    med = Image.new('L', (S, S), 0)
    ImageDraw.Draw(med).ellipse([cx-mr, my-mr, cx+mr, my+mr], fill=255)
    paste_masked(img, gold((255, 232, 160), (214, 144, 32)).convert('RGBA'), med)
    d = ImageDraw.Draw(img, 'RGBA')
    d.ellipse([cx-mr, my-mr, cx+mr, my+mr], outline=(255, 248, 220, 255),
              width=int(S*0.007))
    d.ellipse([cx-mr*0.84, my-mr*0.84, cx+mr*0.84, my+mr*0.84],
              outline=(146, 92, 16, 160), width=int(S*0.005))
    font = ImageFont.truetype(FONT, int(S*0.145))
    d.text((cx, my - S*0.006), 'و', font=font, fill=(58, 18, 92, 255),
           anchor='mm')
    return img.convert('RGB')

def emit(img):
    files = {}
    for fname, size in {'merchant-192.png': 192, 'merchant-512.png': 512,
                        'merchant-apple-touch-icon.png': 180}.items():
        p = os.path.join(ICONS, fname)
        img.resize((size, size), Image.LANCZOS).save(p, optimize=True)
        files[fname] = p
    small = img.resize((410, 410), Image.LANCZOS)
    canvas = Image.new('RGB', (512, 512), img.getpixel((8, 8)))
    canvas.paste(small, (51, 51))
    p = os.path.join(ICONS, 'merchant-maskable-512.png')
    canvas.save(p, optimize=True)
    files['merchant-maskable-512.png'] = p
    for w, h in ((1290, 2796), (1170, 2532), (750, 1334)):
        splash = Image.new('RGB', (w, h), img.getpixel((8, 8)))
        icon = img.resize((int(w*0.42), int(w*0.42)), Image.LANCZOS)
        splash.paste(icon, ((w-icon.width)//2, (h-icon.height)//2))
        fname = f'merchant-splash-{w}x{h}.png'
        p = os.path.join(ICONS, fname)
        splash.save(p, optimize=True)
        files[fname] = p
    return files

def embed(files):
    """تكميم ملفات التاجر وحدها وتحديث أسطرها في icons-data.js فقط."""
    data_path = os.path.join(ROOT, 'icons-data.js')
    js = open(data_path, encoding='utf8').read()
    for fname, path in files.items():
        im = Image.open(path).convert('RGB')
        if 'apple-touch-icon' in fname:
            im.save(path, optimize=True)  # آيفون: ألوان حقيقية معتمة
        else:
            im.quantize(colors=96, method=Image.MEDIANCUT).save(
                path, optimize=True)
        b64 = base64.b64encode(open(path, 'rb').read()).decode()
        js, n = re.subn(rf"^  '{re.escape(fname)}': '[^']*',$",
                        f"  '{fname}': '{b64}',", js, flags=re.M)
        assert n == 1, fname
        print(fname, im.size, os.path.getsize(path))
    open(data_path, 'w', encoding='utf8').write(js)
    print('icons-data.js', os.path.getsize(data_path))

def main():
    img = master()
    files = emit(img)
    embed(files)
    if os.path.isdir(os.path.dirname(APK_ICON)):
        shutil.copyfile(files['merchant-512.png'], APK_ICON)
        print('APK icon:', APK_ICON)

if __name__ == '__main__':
    main()
