#!/usr/bin/env python3
"""قصّ صور خدمات الرئيسية الواقعية من لوحتين مولّدتين وتضمينها base64.

اللوحتان في tools/service-art-src/ (كل واحدة 2x2 بأرباع دقيقة 1024x1024).
الناتج public/service-art.js — ملف نصي يصل عبر رفع GitHub النصي،
وكل صورة 384x216 WebP مضغوطة حتى يبقى التحميل سريعاً.
"""
import base64
import io
import json
from pathlib import Path

from PIL import Image

ROOT = Path(__file__).resolve().parent.parent
SRC = ROOT / "tools" / "service-art-src"
SHEET1 = SRC / "media-generation-create-one-square-photorealist-0-4f54fa5d-5394-42b3-b6dc-19de9d9b0455.webp"
SHEET2 = SRC / "media-generation-create-one-square-photorealist-0-d5e4b1a8-a2b4-4866-8b43-205684e06026.webp"

# (اللوحة، إزاحة الربع x/y، قصّ علوي داخل الربع) — القص 1024x576 بنسبة 16:9
PANELS = {
    "taxi": (SHEET1, 0, 0, 140),
    "restaurant": (SHEET1, 1024, 0, 180),
    "market": (SHEET1, 0, 1024, 380),
    "intercity": (SHEET1, 1024, 1024, 300),
    "parcel": (SHEET2, 0, 0, 190),
    "hourly": (SHEET2, 1024, 0, 170),
    "moving": (SHEET2, 0, 1024, 230),
    "shared": (SHEET2, 1024, 1024, 210),
}


def main() -> None:
    sheets = {}
    art = {}
    for name, (sheet, ox, oy, top) in PANELS.items():
        if sheet not in sheets:
            sheets[sheet] = Image.open(sheet).convert("RGB")
        img = sheets[sheet].crop((ox, oy + top, ox + 1024, oy + top + 576))
        img = img.resize((384, 216), Image.LANCZOS)
        buf = io.BytesIO()
        img.save(buf, "WEBP", quality=72, method=6)
        data = buf.getvalue()
        art[name] = "data:image/webp;base64," + base64.b64encode(data).decode()
        print(f"{name}: {len(data) / 1024:.1f} KB")
    out = (
        "'use strict';\n"
        "/* وصلني — صور خدمات الرئيسية الواقعية (WebP مضمّنة base64 حتى تصل\n"
        "   عبر الرفع النصي؛ تُبنى بـ tools/build-service-art.py) */\n"
        "window.WASSALNI_SERVICE_ART = " + json.dumps(art) + ";\n"
    )
    target = ROOT / "public" / "service-art.js"
    target.write_text(out, encoding="utf-8")
    print(f"total: {len(out) / 1024:.0f} KB -> {target}")


if __name__ == "__main__":
    main()
