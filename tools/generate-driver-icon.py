#!/usr/bin/env python3
"""أيقونة «وصلني سائق» الاحترافية (v86): مقود قيادة فخم بإطار ذهبي
متدرّج وغرز جلدية وميدالية «و» فوق طريق بمنظور، على بنيّ محروق عميق
بهوية السائق البرتقالية والذهبية — تدل فوراً على قيادة/تكسي حتى بحجم صغير.
يولّد ملفات السائق وحدها (PWA + آيفون + شاشات بداية)، يضمّنها في
icons-data.js دون مساس ببقية الأيقونات، وينسخ 512 إلى مجلد أيقونات APK.
الاستعمال: python3 tools/generate-driver-icon.py
"""
import base64, math, os, re, shutil
from PIL import Image, ImageDraw, ImageFilter, ImageFont

ROOT = os.path.join(os.path.dirname(__file__), '..')
ICONS = os.path.join(ROOT, 'public', 'icons')
APK_ICON = os.path.join(ROOT, '..', 'wassalni-google-play', 'icons',
                        'icon-driver-512.png')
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

def background():
    img = Image.new('RGB', (S, S))
    px = img.load()
    top, bot, glow = (122, 52, 8), (26, 10, 2), (249, 146, 32)
    for y in range(S):
        for x in range(0, S, 4):
            c = lerp(top, bot, (x * 0.35 + y) / (1.35 * S))
            d = math.hypot(x - S * 0.28, y - S * 0.12) / (S * 0.82)
            c = lerp(c, glow, max(0, 1 - d) ** 2 * 0.50)
            d2 = math.hypot(x - S * 0.90, y - S * 0.94) / (S * 0.78)
            c = lerp(c, (154, 62, 6), max(0, 1 - d2) ** 2 * 0.38)
            for dx in range(4):
                px[x + dx, y] = c
    d = ImageDraw.Draw(img, 'RGBA')
    # إطار ذهبي رفيع مزدوج داخل الحواف — لمسة فخامة كأيقونة التاجر
    d.rounded_rectangle([S*0.045, S*0.045, S*0.955, S*0.955],
                        radius=int(S*0.10), outline=(245, 197, 92, 150),
                        width=int(S*0.008))
    d.rounded_rectangle([S*0.068, S*0.068, S*0.932, S*0.932],
                        radius=int(S*0.085), outline=(245, 197, 92, 70),
                        width=int(S*0.004))
    for cx, cy, r in ((0.15, 0.19, 0.020), (0.86, 0.16, 0.026),
                      (0.89, 0.40, 0.015), (0.11, 0.48, 0.014)):
        x, y, rr = S*cx, S*cy, S*r
        d.polygon([(x, y-rr), (x+rr*0.28, y-rr*0.28), (x+rr, y),
                   (x+rr*0.28, y+rr*0.28), (x, y+rr), (x-rr*0.28, y+rr*0.28),
                   (x-rr, y), (x-rr*0.28, y-rr*0.28)],
                  fill=(255, 226, 150, 220))
    return img

def gold(top=(255, 226, 140), bot=(198, 124, 18)):
    return vgrad((S, S), top, bot)

def master():
    img = background().convert('RGBA')
    cx, cy, R = S * 0.5, S * 0.465, S * 0.305
    rim = S * 0.058  # سماكة إطار المقود

    # طريق بمنظور أسفل المقود: أسفلت داكن بحواف ذهبية وخط وسط متقطع
    road = Image.new('L', (S, S), 0)
    ImageDraw.Draw(road).polygon(
        [(cx - S*0.115, S*0.795), (cx + S*0.115, S*0.795),
         (cx + S*0.285, S*0.905), (cx - S*0.285, S*0.905)], fill=255)
    paste_masked(img, vgrad((S, S), (64, 34, 14), (24, 12, 5)).convert('RGBA'),
                 road)
    d = ImageDraw.Draw(img, 'RGBA')
    d.line([cx - S*0.115, S*0.795, cx - S*0.285, S*0.905],
           fill=(245, 197, 92, 255), width=int(S*0.011))
    d.line([cx + S*0.115, S*0.795, cx + S*0.285, S*0.905],
           fill=(245, 197, 92, 255), width=int(S*0.011))
    for t0, t1, w in ((0.06, 0.30, 0.008), (0.44, 0.68, 0.012),
                      (0.82, 1.0, 0.017)):
        y0 = S*0.795 + (S*0.905 - S*0.795) * t0
        y1 = S*0.795 + (S*0.905 - S*0.795) * t1
        d.line([cx, y0, cx, y1], fill=(255, 240, 205, 255),
               width=int(S*w))

    # ظل المقود
    sh = Image.new('RGBA', (S, S), (0, 0, 0, 0))
    ImageDraw.Draw(sh).ellipse([cx-R, cy-R+S*0.018, cx+R, cy+R+S*0.018],
                               fill=(0, 0, 0, 150))
    img.alpha_composite(sh.filter(ImageFilter.GaussianBlur(34)))

    # قرص زجاجي داكن داخل المقود
    disc = Image.new('L', (S, S), 0)
    ImageDraw.Draw(disc).ellipse([cx-R+rim*0.4, cy-R+rim*0.4,
                                  cx+R-rim*0.4, cy+R-rim*0.4], fill=255)
    paste_masked(img, vgrad((S, S), (92, 42, 10), (34, 15, 4)).convert('RGBA'),
                 disc)

    # أذرع المقود الثلاثة المدبّبة (يسار/يمين مائلان للأسفل وذراع سفلية)
    spokes = Image.new('L', (S, S), 0)
    sd = ImageDraw.Draw(spokes)
    hub_r = S * 0.108
    for ang in (168, 12, 90):  # درجات: يسار، يمين، أسفل
        a = math.radians(ang)
        # اتجاه الذراع ووحدة العرض العمودية عليه
        ux, uy = math.cos(a), math.sin(a)
        px_, py_ = -uy, ux
        near, far = hub_r * 0.55, R - rim * 0.35
        w_near, w_far = S * 0.052, S * 0.034
        sd.polygon([
            (cx + ux*near + px_*w_near, cy + uy*near + py_*w_near),
            (cx + ux*far + px_*w_far, cy + uy*far + py_*w_far),
            (cx + ux*far - px_*w_far, cy + uy*far - py_*w_far),
            (cx + ux*near - px_*w_near, cy + uy*near - py_*w_near),
        ], fill=255)
    paste_masked(img, gold((255, 214, 110), (186, 112, 16)).convert('RGBA'),
                 spokes)

    # إطار المقود الذهبي المتدرج (حلقة)
    ring = Image.new('L', (S, S), 0)
    rd = ImageDraw.Draw(ring)
    rd.ellipse([cx-R, cy-R, cx+R, cy+R], fill=255)
    rd.ellipse([cx-R+rim, cy-R+rim, cx+R-rim, cy+R-rim], fill=0)
    paste_masked(img, gold().convert('RGBA'), ring)
    d = ImageDraw.Draw(img, 'RGBA')
    # حدود الإطار ولمعة علوية وظل سفلي
    d.ellipse([cx-R, cy-R, cx+R, cy+R], outline=(255, 244, 205, 255),
              width=int(S*0.006))
    d.ellipse([cx-R+rim, cy-R+rim, cx+R-rim, cy+R-rim],
              outline=(120, 66, 8, 220), width=int(S*0.006))
    d.arc([cx-R+rim*0.22, cy-R+rim*0.22, cx+R-rim*0.22, cy+R-rim*0.22],
          195, 320, fill=(255, 250, 225, 235), width=int(S*0.016))
    d.arc([cx-R+rim*0.22, cy-R+rim*0.22, cx+R-rim*0.22, cy+R-rim*0.22],
          25, 140, fill=(146, 82, 10, 200), width=int(S*0.014))
    # غرز جلدية حول الإطار
    for i in range(36):
        a = math.radians(i * 10 + 5)
        rr = R - rim * 0.5
        x, y = cx + rr * math.cos(a), cy + rr * math.sin(a)
        tx, ty = -math.sin(a), math.cos(a)
        ln = S * 0.011
        d.line([x - tx*ln, y - ty*ln, x + tx*ln, y + ty*ln],
               fill=(110, 58, 6, 190), width=int(S*0.005))

    # ميدالية المركز الداكنة بحلقة ذهبية وحرف «و»
    sh2 = Image.new('RGBA', (S, S), (0, 0, 0, 0))
    ImageDraw.Draw(sh2).ellipse([cx-hub_r, cy-hub_r+S*0.010,
                                 cx+hub_r, cy+hub_r+S*0.010],
                                fill=(0, 0, 0, 140))
    img.alpha_composite(sh2.filter(ImageFilter.GaussianBlur(18)))
    hub = Image.new('L', (S, S), 0)
    ImageDraw.Draw(hub).ellipse([cx-hub_r, cy-hub_r, cx+hub_r, cy+hub_r],
                                fill=255)
    paste_masked(img, vgrad((S, S), (84, 38, 8), (30, 13, 3)).convert('RGBA'),
                 hub)
    d = ImageDraw.Draw(img, 'RGBA')
    d.ellipse([cx-hub_r, cy-hub_r, cx+hub_r, cy+hub_r],
              outline=(255, 232, 160, 255), width=int(S*0.010))
    d.ellipse([cx-hub_r*0.84, cy-hub_r*0.84, cx+hub_r*0.84, cy+hub_r*0.84],
              outline=(245, 197, 92, 170), width=int(S*0.005))
    font = ImageFont.truetype(FONT, int(S*0.150))
    d.text((cx, cy - S*0.006), 'و', font=font, fill=(255, 226, 140, 255),
           anchor='mm')
    return img.convert('RGB')

def emit(img):
    files = {}
    for fname, size in {'driver-192.png': 192, 'driver-512.png': 512,
                        'driver-apple-touch-icon.png': 180}.items():
        p = os.path.join(ICONS, fname)
        img.resize((size, size), Image.LANCZOS).save(p, optimize=True)
        files[fname] = p
    small = img.resize((410, 410), Image.LANCZOS)
    canvas = Image.new('RGB', (512, 512), img.getpixel((8, 8)))
    canvas.paste(small, (51, 51))
    p = os.path.join(ICONS, 'driver-maskable-512.png')
    canvas.save(p, optimize=True)
    files['driver-maskable-512.png'] = p
    for w, h in ((1290, 2796), (1170, 2532), (750, 1334)):
        splash = Image.new('RGB', (w, h), img.getpixel((8, 8)))
        icon = img.resize((int(w*0.42), int(w*0.42)), Image.LANCZOS)
        splash.paste(icon, ((w-icon.width)//2, (h-icon.height)//2))
        fname = f'driver-splash-{w}x{h}.png'
        p = os.path.join(ICONS, fname)
        splash.save(p, optimize=True)
        files[fname] = p
    return files

def embed(files):
    """تكميم ملفات السائق وحدها وتحديث أسطرها في icons-data.js فقط."""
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
        shutil.copyfile(files['driver-512.png'], APK_ICON)
        print('APK icon:', APK_ICON)

if __name__ == '__main__':
    main()
