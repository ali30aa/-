#!/usr/bin/env python3
"""قصّ صور خدمات الرئيسية v34 من لوحتين مولّدتين وتضمينها base64.
اللوحتان في tools/service-art-src-v34/ (كل واحدة 2x2، 1600x1600، أرباع 800).
الناتج public/service-art.js — كل صورة 420x315 WebP (4:3) سريعة التحميل."""
import base64, io, json
from pathlib import Path
from PIL import Image

ROOT = Path(__file__).resolve().parent.parent
SRC = ROOT / "tools" / "service-art-src-v34"
SHEET1 = SRC / "media-generation-create-one-square-photorealist-0-06106056-823b-44f4-a682-8734e3b9879b.webp"
SHEET2 = SRC / "media-generation-create-one-square-photorealist-0-7d1096ee-35ab-4551-9134-392edd91a8ed.webp"
# (اللوحة، إزاحة الربع x/y، قصّ علوي داخل الربع) — القص 800x600 بنسبة 4:3
PANELS = {
    "taxi": (SHEET1, 0, 0, 90), "restaurant": (SHEET1, 800, 0, 150),
    "market": (SHEET1, 0, 800, 120), "intercity": (SHEET1, 800, 800, 150),
    "parcel": (SHEET2, 0, 0, 110), "hourly": (SHEET2, 800, 0, 100),
    "moving": (SHEET2, 0, 800, 130), "shared": (SHEET2, 800, 800, 110),
}

def main():
    sheets, art = {}, {}
    for name, (sheet, ox, oy, top) in PANELS.items():
        sheets.setdefault(sheet, Image.open(sheet).convert("RGB"))
        img = sheets[sheet].crop((ox, oy + top, ox + 800, oy + top + 600))
        img = img.resize((420, 315), Image.LANCZOS)
        buf = io.BytesIO(); img.save(buf, "WEBP", quality=76, method=6)
        art[name] = "data:image/webp;base64," + base64.b64encode(buf.getvalue()).decode()
        print(f"{name}: {len(buf.getvalue())/1024:.1f} KB")
    out = ("'use strict';\n/* وصلني — صور خدمات الرئيسية الواقعية v34 (WebP مضمّنة base64\n"
           "   حتى تصل عبر الرفع النصي؛ تُبنى بـ tools/build-service-art.py) */\n"
           "window.WASSALNI_SERVICE_ART = " + json.dumps(art) + ";\n")
    (ROOT / "public" / "service-art.js").write_text(out, encoding="utf-8")
    print(f"total: {len(out)/1024:.0f} KB")

if __name__ == "__main__":
    main()
