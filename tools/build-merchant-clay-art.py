#!/usr/bin/env python3
"""v132: قصّ أيقونات نموذج «هادئة 1» الطينية من صورته المعتمدة وتضمينها في merchant.js."""
import base64, io, json, re
from pathlib import Path
from PIL import Image

ROOT = Path(__file__).resolve().parent.parent
SRC = ROOT / "tools" / "merchant-art-src-v132" / "model-calm1.webp"
# (center x, center y, half-size) في صورة النموذج 1008×2128
CROPS = {
    "store": (492, 300, 50),
    "preparing": (745, 982, 62),
    "ready": (505, 982, 62),
    "delivered": (265, 982, 62),
    "products": (765, 1682, 62),
    "orders": (575, 1682, 62),
    "reports": (390, 1682, 62),
    "wallet": (220, 1682, 62),
}

def main():
    im = Image.open(SRC).convert("RGB")
    art = {}
    for name, (x, y, r) in CROPS.items():
        tile = im.crop((x - r, y - r, x + r, y + r)).resize((180, 180), Image.LANCZOS)
        buf = io.BytesIO(); tile.save(buf, "WEBP", quality=80, method=6)
        art[name] = "data:image/webp;base64," + base64.b64encode(buf.getvalue()).decode()
        print(f"{name}: {len(buf.getvalue())/1024:.1f} KB")
    block = ("/* v132-merchant-clay-art:start */\n"
             "  const MERCHANT_CLAY_ART = " + json.dumps(art) + ";\n"
             "  /* v132-merchant-clay-art:end */")
    path = ROOT / "public" / "merchant.js"
    text = path.read_text(encoding="utf-8")
    text, n = re.subn(r"/\* v132-merchant-clay-art:start \*/.*?/\* v132-merchant-clay-art:end \*/",
                      lambda _: block, text, flags=re.S)
    assert n == 1, "علامتا v132 غير موجودتين في merchant.js"
    path.write_text(text, encoding="utf-8")
    print(f"total: {len(block)/1024:.0f} KB")

if __name__ == "__main__":
    main()
