#!/usr/bin/env python3
"""تضمين ملفات APK الأربعة نصياً لاستضافتها من خادم وصلني نفسه.

السبب: نشر GitHub النصي (snapshot) لا يقبل ملفات ثنائية، وروابط
/updates/wassalni-<app>.apk كانت ترجع 404 لأن APK غير مستضافة.
هنا نضغط كل APK بـgzip ونرمّزه base64 في updates-data/<app>.b64
(نص UTF-8 يقبله النشر)، والخادم يفكّه ويقدّمه ملف APK حقيقياً
عند طلب التحديث داخل التطبيق، فيثبت فوق القديم دون حذف.

التجديد عند كل إصدار APK جديد:
  python3 tools/embed-apks.py
ثم حدّث versionCode/versionName في APP_RELEASES داخل server.js
وادفع الملفات المتغيرة (updates-data/* وserver.js) كالمعتاد.
"""
import base64
import gzip
import hashlib
import json
import os
import sys

APPS = ["customer", "driver", "merchant", "admin"]
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SRC_DIR = os.path.join(os.path.dirname(ROOT), "wassalni-google-play")
OUT_DIR = os.path.join(ROOT, "updates-data")


def main() -> int:
    os.makedirs(OUT_DIR, exist_ok=True)
    manifest = {}
    for app in APPS:
        src = os.path.join(SRC_DIR, f"wassalni-{app}.apk")
        if not os.path.exists(src):
            print(f"مفقود: {src}", file=sys.stderr)
            return 1
        raw = open(src, "rb").read()
        if raw[:2] != b"PK":
            print(f"ليس APK صالحاً: {src}", file=sys.stderr)
            return 1
        packed = gzip.compress(raw, compresslevel=9, mtime=0)
        encoded = base64.encodebytes(packed).decode("ascii")
        out = os.path.join(OUT_DIR, f"{app}.b64")
        with open(out, "w", encoding="ascii", newline="\n") as fh:
            fh.write(encoded)
        manifest[app] = {
            "file": f"wassalni-{app}.apk",
            "size": len(raw),
            "sha256": hashlib.sha256(raw).hexdigest(),
        }
        print(f"{app}: {len(raw)} بايت -> {len(encoded)} حرف base64")
    with open(os.path.join(OUT_DIR, "manifest.json"), "w", encoding="utf-8") as fh:
        json.dump(manifest, fh, ensure_ascii=False, indent=2)
        fh.write("\n")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
